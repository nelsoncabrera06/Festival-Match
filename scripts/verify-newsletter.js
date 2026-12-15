#!/usr/bin/env node
'use strict';

// Tests del newsletter semanal. Sin red ni base: se simulan los datos y el fetch.

const assert = require('assert');

const {
  buildNewsletter, escapeHtml, unsubscribeToken, unsubscribeUrlFor, verifyUnsubscribeToken,
} = require('../server/newsletter');
const { sendNewsletterEmail } = require('../server/mailer');

const APP_URL = 'https://festivalmatch.vercel.app';
const SECRET = 'test-secret';
const USER = { id: 5, email: 'nelson@example.com', name: 'Nelson' };
const SINCE = new Date('2026-11-23T00:00:00.000Z');

function sampleData(overrides = {}) {
  return {
    festivals: [{
      id: 'quilmes-rock',
      name: 'Quilmes Rock',
      dates: '16-18 Abril 2027',
      lineup: ['Tame Impala', 'The Strokes', 'Daft Punk'],
      lineupStatus: 'confirmed',
      ticketsStatus: 'on_sale',
      ticketsOnSaleAt: '2026-11-20',
      ticketsUpdatedAt: new Date('2026-11-25T12:00:00.000Z'),
    }],
    lineupProposals: [{
      festivalId: 'quilmes-rock',
      lineupStatus: 'confirmed',
      artistsCount: 3,
      reviewedAt: new Date('2026-11-25T10:00:00.000Z'),
    }],
    factProposals: [{
      festivalId: 'quilmes-rock',
      reviewedAt: new Date('2026-11-26T10:00:00.000Z'),
    }],
    artists: ['Tame Impala', 'Otro Artista'],
    ...overrides,
  };
}

function fakeFetch(handler) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  impl.calls = calls;
  return impl;
}

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

(async () => {
  // ---------- token de baja ----------
  const token = unsubscribeToken(USER.id, SECRET);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.strictEqual(verifyUnsubscribeToken(USER.id, token, SECRET), true);
  assert.strictEqual(verifyUnsubscribeToken(USER.id, 'falso', SECRET), false);
  assert.strictEqual(verifyUnsubscribeToken(USER.id + 1, token, SECRET), false);
  assert.strictEqual(verifyUnsubscribeToken(USER.id, token, 'otro-secret'), false);
  assert.throws(() => unsubscribeToken(1, ''), /NEWSLETTER_SECRET/);
  const unsubUrl = unsubscribeUrlFor(USER.id, SECRET, APP_URL);
  assert.match(unsubUrl, /^https:\/\/festivalmatch\.vercel\.app\/api\/newsletter\/unsubscribe\?u=5&t=[a-f0-9]{64}$/);

  // ---------- email con novedades ----------
  const newsletter = buildNewsletter({
    user: USER, data: sampleData(), since: SINCE, appUrl: APP_URL, unsubscribeUrl: unsubUrl,
  });
  assert.strictEqual(newsletter.hasNews, true);
  assert.strictEqual(newsletter.subject, 'Festival Match: Quilmes Rock');
  assert.strictEqual(newsletter.items.length, 1, 'un solo grupo por festival');
  assert.strictEqual(newsletter.items[0].festivalName, 'Quilmes Rock');
  assert.deepStrictEqual(
    newsletter.items[0].events.map((event) => event.type),
    ['lineup', 'tickets', 'dates'],
    'las tres novedades van agrupadas en el mismo festival',
  );
  assert.match(newsletter.html, /Quilmes Rock/);
  assert.match(newsletter.html, /Se publicó el lineup/);
  assert.match(newsletter.html, /Entradas: A la venta/);
  assert.match(newsletter.html, /Se actualizaron las fechas/);
  assert.match(newsletter.html, /Incluye a Tame Impala\./);
  assert.match(newsletter.html, /https:\/\/festivalmatch\.vercel\.app\/img\/festival-match-logo\.png/);
  assert.strictEqual((newsletter.html.match(/Ver festival →/g) || []).length, 1,
    'un solo link "Ver festival" para un festival con varias novedades');
  assert.match(newsletter.html, /Desuscribirme/);
  assert.ok(newsletter.html.includes(unsubUrl.replace(/&/g, '&amp;')), 'el link de baja va en el HTML');
  assert.match(newsletter.text, /Desuscribirme: https:\/\/festivalmatch\.vercel\.app\/api\/newsletter\/unsubscribe/);
  assert.ok(!newsletter.text.includes('<'), 'el texto plano no tiene HTML');

  // Un solo grupo usa el nombre del festival en el asunto.
  const onlyLineup = buildNewsletter({
    user: USER,
    data: sampleData({ factProposals: [], festivals: [{ ...sampleData().festivals[0], ticketsStatus: null, ticketsUpdatedAt: null }] }),
    since: SINCE,
    appUrl: APP_URL,
    unsubscribeUrl: unsubUrl,
  });
  assert.strictEqual(onlyLineup.subject, 'Festival Match: Quilmes Rock');
  assert.strictEqual(onlyLineup.items.length, 1);

  // ---------- sin novedades ----------
  const empty = buildNewsletter({
    user: USER,
    data: {
      festivals: [{
        id: 'quilmes-rock', name: 'Quilmes Rock', lineup: [], dates: '2027',
        ticketsStatus: 'not_mentioned', ticketsUpdatedAt: null,
      }],
      lineupProposals: [],
      factProposals: [],
      artists: [],
    },
    since: SINCE,
    appUrl: APP_URL,
    unsubscribeUrl: unsubUrl,
  });
  assert.strictEqual(empty.hasNews, false);
  assert.match(empty.html, /No hay novedades esta semana/);
  assert.strictEqual(empty.items.length, 0);

  // Una propuesta `unannounced` con 0 artistas (aprobada solo para publicar
  // entradas) NO debe anunciarse como "Se publicó el lineup".
  const unannouncedOnly = buildNewsletter({
    user: USER,
    data: {
      festivals: [{
        id: 'ultra-buenos-aires', name: 'Ultra Buenos Aires', lineup: [], dates: '2-3 Abril 2027',
        lineupStatus: 'unannounced', ticketsStatus: null, ticketsUpdatedAt: null,
      }],
      lineupProposals: [{
        festivalId: 'ultra-buenos-aires', lineupStatus: 'unannounced', artistsCount: 0,
        reviewedAt: new Date('2026-12-07T18:59:21.000Z'),
      }],
      factProposals: [],
      artists: [],
    },
    since: SINCE,
    appUrl: APP_URL,
    unsubscribeUrl: unsubUrl,
  });
  assert.strictEqual(unannouncedOnly.hasNews, false, 'unannounced con 0 artistas no es novedad de lineup');
  assert.ok(!unannouncedOnly.html.includes('Se publicó el lineup'));

  const ultraWithTickets = buildNewsletter({
    user: USER,
    data: {
      festivals: [{
        id: 'ultra-buenos-aires', name: 'Ultra Buenos Aires', lineup: [], dates: '2-3 Abril 2027',
        lineupStatus: 'unannounced', ticketsStatus: 'on_sale', ticketsUpdatedAt: new Date('2026-12-07T18:59:21.000Z'),
      }],
      lineupProposals: [{
        festivalId: 'ultra-buenos-aires', lineupStatus: 'unannounced', artistsCount: 0,
        reviewedAt: new Date('2026-12-07T18:59:21.000Z'),
      }],
      factProposals: [],
      artists: [],
    },
    since: SINCE,
    appUrl: APP_URL,
    unsubscribeUrl: unsubUrl,
  });
  assert.strictEqual(ultraWithTickets.hasNews, true);
  assert.deepStrictEqual(ultraWithTickets.items[0].events.map((event) => event.type), ['tickets']);
  assert.ok(!ultraWithTickets.html.includes('Se publicó el lineup'));
  assert.match(ultraWithTickets.html, /Entradas: A la venta/);

  // Entradas viejas (antes de `since`) no cuentan.
  const oldTickets = buildNewsletter({
    user: USER,
    data: {
      festivals: [{
        id: 'x', name: 'Viejo', lineup: [], dates: '2027',
        ticketsStatus: 'on_sale', ticketsUpdatedAt: new Date('2026-01-01T00:00:00.000Z'),
      }],
      lineupProposals: [], factProposals: [], artists: [],
    },
    since: SINCE,
    appUrl: APP_URL,
    unsubscribeUrl: unsubUrl,
  });
  assert.strictEqual(oldTickets.hasNews, false);

  // ---------- muestra para el test ----------
  const sample = buildNewsletter({
    user: USER,
    data: { festivals: [], lineupProposals: [], factProposals: [], artists: [] },
    since: SINCE,
    appUrl: APP_URL,
    unsubscribeUrl: unsubUrl,
    sample: true,
  });
  assert.strictEqual(sample.hasNews, true);
  assert.strictEqual(sample.subject, 'Festival Match: novedades de tus festivales');
  assert.strictEqual(sample.items[0].events[0].type, 'sample');
  assert.match(sample.html, /Esto es una prueba del newsletter/);

  // ---------- escape ----------
  assert.strictEqual(escapeHtml('<b>"x"</b>'), '&lt;b&gt;&quot;x&quot;&lt;/b&gt;');

  // ---------- mailer (Resend) ----------
  const fetchImpl = fakeFetch(() => response({ id: 'email_123' }));
  const sent = await sendNewsletterEmail({
    to: USER.email,
    subject: newsletter.subject,
    html: newsletter.html,
    text: newsletter.text,
    unsubscribeUrl: unsubUrl,
    fetchImpl,
    env: { RESEND_API_KEY: 're_test', NEWSLETTER_FROM: 'Festival Match <hola@example.com>' },
  });
  assert.deepStrictEqual(sent, { id: 'email_123' });
  const call = fetchImpl.calls[0];
  assert.strictEqual(call.url, 'https://api.resend.com/emails');
  assert.strictEqual(call.init.method, 'POST');
  assert.strictEqual(call.init.headers.Authorization, 'Bearer re_test');
  const body = JSON.parse(call.init.body);
  assert.strictEqual(body.from, 'Festival Match <hola@example.com>');
  assert.deepStrictEqual(body.to, [USER.email]);
  assert.strictEqual(body.subject, newsletter.subject);
  assert.ok(body.headers['List-Unsubscribe'].startsWith('<https://festivalmatch.vercel.app/api/newsletter/unsubscribe'));
  assert.strictEqual(body.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.strictEqual(body.attachments.length, 1, 'el logo va embebido como adjunto inline');
  assert.strictEqual(body.attachments[0].filename, 'festival-match-logo.png');
  assert.strictEqual(body.attachments[0].content_id, 'festival-match-logo');
  assert.strictEqual(body.attachments[0].content_type, 'image/png');
  assert.ok(body.attachments[0].content.length > 1000, 'el PNG viaja en base64');

  await assert.rejects(
    () => sendNewsletterEmail({ to: USER.email, subject: 'x', html: 'x', fetchImpl, env: {} }),
    /RESEND_API_KEY/,
  );
  await assert.rejects(
    () => sendNewsletterEmail({
      to: USER.email, subject: 'x', html: 'x',
      fetchImpl: fakeFetch(() => response('no autorizado', 401)),
      env: { RESEND_API_KEY: 're_test' },
    }),
    /401/,
  );

  console.log('OK verify-newsletter: token, builder, HTML/texto, muestra, sin novedades, unannounced sin lineup y Resend.');
})().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exit(1);
});
