#!/usr/bin/env node
'use strict';

// Newsletter semanal.
//
// Uso:
//   node scripts/newsletter.js                 # dry run (default): muestra quién tiene novedades
//   node scripts/newsletter.js --apply         # envía a los suscriptos con novedades
//   node scripts/newsletter.js --test=mail@x   # manda una prueba (con item de muestra si no hay news)
//   node scripts/newsletter.js --user=5        # limita a un usuario
//
// Necesita DATABASE_URL, NEWSLETTER_SECRET y (para enviar) RESEND_API_KEY.
// No publica nada en el catálogo: solo lee y manda emails.

const path = require('path');

// dotenv ANTES de db.js: el pool se crea al importar y necesita DATABASE_URL.
require('dotenv').config({ path: path.join(__dirname, '..', '.env.local') });
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const db = require('../server/db');
const { buildNewsletter, unsubscribeUrlFor } = require('../server/newsletter');
const { LOGO_CID, sendNewsletterEmail } = require('../server/mailer');

const DAY = 24 * 60 * 60 * 1000;

const USAGE = `Uso: node scripts/newsletter.js [opciones]

  --dry                 muestra las novedades sin enviar (default)
  --apply               envía el newsletter a los usuarios suscriptos
  --test=<email>        envía una prueba a ese email (con muestra si no hay novedades)
  --user=<id>           limita a un usuario
  --help                muestra esta ayuda

Requiere DATABASE_URL, NEWSLETTER_SECRET y, para enviar, RESEND_API_KEY.`;

function parseArgs(argv) {
  const options = { apply: false, test: null, user: null, help: false };
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--dry') options.apply = false;
    else if (arg === '--apply') options.apply = true;
    else if (arg.startsWith('--test=')) options.test = arg.slice('--test='.length).trim();
    else if (arg.startsWith('--user=')) options.user = Number(arg.slice('--user='.length));
    else throw new Error(`Argumento desconocido: ${arg}`);
  }
  if (options.test !== null && !options.test) throw new Error('--test necesita un email.');
  if (options.user !== null && (!Number.isInteger(options.user) || options.user <= 0)) {
    throw new Error('--user necesita un id válido.');
  }
  return options;
}

// Ventana de novedades: desde el último envío (o 7 días), con tope de 30 días.
function sinceFor(user, now = Date.now()) {
  const last = user.lastSentAt ? new Date(user.lastSentAt).getTime() : null;
  const since = last ? Math.max(last, now - 30 * DAY) : now - 7 * DAY;
  return new Date(since);
}

function appUrl() {
  return (process.env.APP_URL || 'https://festivalmatch.vercel.app').replace(/\/+$/, '');
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\n\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  const secret = process.env.NEWSLETTER_SECRET;
  if (!secret) throw new Error('Falta NEWSLETTER_SECRET en el entorno.');
  const base = appUrl();

  if (options.test) {
    const user = await db.getUserByEmail(options.test.toLowerCase());
    const since = new Date(Date.now() - 7 * DAY);
    const data = user
      ? await db.getNewsletterData(user.id, since)
      : { festivals: [], lineupProposals: [], factProposals: [], artists: [] };
    const testUser = user || { id: 0, email: options.test, name: 'Prueba' };
    const unsubscribeUrl = unsubscribeUrlFor(testUser.id, secret, base);
    const newsletter = buildNewsletter({
      user: testUser, data, since, appUrl: base, unsubscribeUrl, sample: true, logoSrc: `cid:${LOGO_CID}`,
    });
    const sent = await sendNewsletterEmail({
      to: options.test,
      subject: newsletter.subject,
      html: newsletter.html,
      text: newsletter.text,
      unsubscribeUrl,
    });
    console.log(`Prueba enviada a ${options.test}: "${newsletter.subject}" (${newsletter.items.length} novedades, id ${sent.id || '—'}).`);
    return 0;
  }

  const users = await db.getNewsletterUsers();
  const candidates = users.filter((user) => (options.user ? user.id === options.user : user.optIn));
  if (!candidates.length) {
    console.log('No hay usuarios suscriptos al newsletter.');
    return 0;
  }

  let withNews = 0;
  let sentCount = 0;
  let failed = 0;

  for (const user of candidates) {
    if (!user.email || user.email.endsWith('.invalid')) continue;
    const since = sinceFor(user);
    const data = await db.getNewsletterData(user.id, since);
    const unsubscribeUrl = unsubscribeUrlFor(user.id, secret, base);
    const newsletter = buildNewsletter({
      user, data, since, appUrl: base, unsubscribeUrl, logoSrc: `cid:${LOGO_CID}`,
    });

    if (!newsletter.hasNews) {
      console.log(`- ${user.email}: sin novedades desde ${since.toISOString().slice(0, 10)}`);
      continue;
    }

    withNews += 1;
    const summary = newsletter.items
      .map((group) => `${group.festivalName}: ${(group.events || []).map((event) => event.title).join(', ')}`)
      .join(' | ');
    console.log(`- ${user.email}: ${newsletter.items.length} festival(es) con novedades — ${summary}`);

    if (!options.apply) continue;
    try {
      await sendNewsletterEmail({
        to: user.email,
        subject: newsletter.subject,
        html: newsletter.html,
        text: newsletter.text,
        unsubscribeUrl,
      });
      await db.markNewsletterSent(user.id);
      sentCount += 1;
      console.log('  enviado.');
    } catch (error) {
      failed += 1;
      console.error(`  ERROR: ${error.message}`);
    }
  }

  console.log(`\nResumen: ${withNews} con novedades, ${options.apply ? sentCount : 0} enviados, ${failed} fallos.`);
  return failed ? 1 : 0;
}

main()
  .then(async (code) => {
    await db.pool.end().catch(() => {});
    process.exit(code);
  })
  .catch(async (error) => {
    console.error(error && error.stack ? error.stack : String(error));
    await db.pool.end().catch(() => {});
    process.exit(1);
  });
