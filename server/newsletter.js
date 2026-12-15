'use strict';

// Newsletter semanal (30/11/2026).
//
// Arma un email por usuario con las novedades de SUS festivales favoritos:
// - lineup aprobado (propuestas del radar),
// - entradas a la venta / preventa / agotadas,
// - fechas actualizadas (propuestas de datos aprobadas).
//
// Solo se envía si `items.length > 0`. La personalización de artistas es simple:
// si alguno de tus artistas aparece en el lineup nuevo, se menciona.
//
// Este archivo NO toca la base ni la red: recibe datos ya cargados y devuelve
// el email. Así se puede testear sin Postgres ni Resend.

const crypto = require('crypto');

const TICKET_LABELS = {
  on_sale: 'A la venta',
  presale: 'Preventa',
  sold_out: 'Agotadas',
  coming_soon: 'Próximamente',
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeArtist(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function unsubscribeToken(userId, secret) {
  if (!secret) throw new Error('Falta NEWSLETTER_SECRET para firmar el link de baja.');
  return crypto.createHmac('sha256', String(secret)).update(String(userId)).digest('hex');
}

function verifyUnsubscribeToken(userId, token, secret) {
  if (!secret || !token) return false;
  const expected = unsubscribeToken(userId, secret);
  const a = Buffer.from(String(token));
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function unsubscribeUrlFor(userId, secret, appUrl) {
  const base = String(appUrl || '').replace(/\/+$/, '');
  return `${base}/api/newsletter/unsubscribe?u=${encodeURIComponent(userId)}&t=${unsubscribeToken(userId, secret)}`;
}

function buildNewsletter({
  user = {}, data = {}, since = new Date(0), appUrl = '', unsubscribeUrl = '',
  sample = false, logoSrc = null,
} = {}) {
  const festivals = Array.isArray(data.festivals) ? data.festivals : [];
  const lineupProposals = Array.isArray(data.lineupProposals) ? data.lineupProposals : [];
  const factProposals = Array.isArray(data.factProposals) ? data.factProposals : [];
  const artists = Array.isArray(data.artists) ? data.artists : [];
  const artistSet = new Set(artists.map(normalizeArtist).filter(Boolean));
  const groups = new Map();

  const ensureGroup = (festival) => {
    if (!groups.has(festival.id)) {
      groups.set(festival.id, {
        festivalId: festival.id,
        festivalName: festival.name,
        url: `${appUrl}/festival/${festival.id}`,
        events: [],
      });
    }
    return groups.get(festival.id);
  };
  const addEvent = (festival, event) => {
    ensureGroup(festival).events.push(event);
  };

  // Lineups: solo la propuesta aprobada más nueva por festival que realmente
  // traiga una grilla. Aprobar una propuesta `unannounced` con 0 artistas
  // (por ejemplo, para publicar solo el estado de las entradas) NO es un
  // lineup nuevo y no debe anunciarse como "Se publicó el lineup".
  const lineupSeen = new Set();
  for (const proposal of lineupProposals) {
    if (lineupSeen.has(proposal.festivalId)) continue;
    const status = proposal.lineupStatus;
    if (status !== 'confirmed' && status !== 'partial') continue;
    const festival = festivals.find((f) => f.id === proposal.festivalId);
    if (!festival) continue;
    const lineup = Array.isArray(festival.lineup) ? festival.lineup : [];
    const artistsCount = lineup.length || Number(proposal.artistsCount) || 0;
    if (artistsCount <= 0) continue;
    lineupSeen.add(proposal.festivalId);
    const matchedArtists = lineup.filter((name) => artistSet.has(normalizeArtist(name))).slice(0, 3);
    addEvent(festival, {
      type: 'lineup',
      title: 'Se publicó el lineup',
      detail: `${status === 'confirmed' ? 'Cartel confirmado' : 'Cartel parcial'} · ${artistsCount} artistas`,
      matchedArtists,
    });
  }

  // Entradas: el estado actual, si cambió después de la última corrida.
  for (const festival of festivals) {
    if (!festival.ticketsStatus || !TICKET_LABELS[festival.ticketsStatus]) continue;
    const updatedAt = festival.ticketsUpdatedAt instanceof Date
      ? festival.ticketsUpdatedAt
      : new Date(festival.ticketsUpdatedAt);
    if (Number.isNaN(updatedAt.getTime()) || updatedAt <= since) continue;
    addEvent(festival, {
      type: 'tickets',
      title: `Entradas: ${TICKET_LABELS[festival.ticketsStatus]}`,
      detail: festival.ticketsOnSaleAt ? `Fecha: ${festival.ticketsOnSaleAt}` : '',
      matchedArtists: [],
    });
  }

  // Fechas: propuestas de datos aprobadas (una por festival).
  const factSeen = new Set();
  for (const fact of factProposals) {
    if (factSeen.has(fact.festivalId)) continue;
    factSeen.add(fact.festivalId);
    const festival = festivals.find((f) => f.id === fact.festivalId);
    if (!festival) continue;
    addEvent(festival, {
      type: 'dates',
      title: 'Se actualizaron las fechas',
      detail: festival.dates ? `Ahora: ${festival.dates}` : '',
      matchedArtists: [],
    });
  }

  const items = Array.from(groups.values());

  // Un test sin novedades reales necesita algo para mostrar.
  if (sample && items.length === 0) {
    items.push({
      festivalId: null,
      festivalName: 'Festival Match',
      url: appUrl,
      events: [{
        type: 'sample',
        title: 'Esto es una prueba del newsletter',
        detail: 'Cuando haya novedades reales de tus festivales favoritos, las vas a recibir acá.',
        matchedArtists: [],
      }],
    });
  }

  const hasNews = items.length > 0;
  // El grupo de muestra ("Festival Match") no tiene festivalId: no repetir el
  // nombre en el asunto.
  const subject = items.length === 1 && items[0].festivalId
    ? `Festival Match: ${items[0].festivalName}`
    : 'Festival Match: novedades de tus festivales';

  return {
    hasNews,
    subject,
    items,
    html: renderNewsletterHtml({ user, items, appUrl, unsubscribeUrl, logoSrc }),
    text: renderNewsletterText({ user, items, appUrl, unsubscribeUrl }),
  };
}

function renderNewsletterHtml({
  user = {}, items = [], appUrl = '', unsubscribeUrl = '', logoSrc = null,
} = {}) {
  const name = String(user.name || '').trim();
  const greeting = name ? `Hola ${escapeHtml(name)},` : 'Hola,';
  const base = String(appUrl || '').replace(/\/+$/, '');
  const logo = logoSrc || `${base}/img/festival-match-logo.png`;

  const groupsHtml = items.map((group) => {
    const eventsHtml = (group.events || []).map((event) => `
      <div style="margin:0 0 12px;">
        <p style="margin:0;font-size:14px;line-height:1.4;font-weight:700;color:#f3f5ef;">${escapeHtml(event.title)}</p>
        ${event.detail ? `<p style="margin:3px 0 0;font-size:13px;line-height:1.45;color:#a8b2aa;">${escapeHtml(event.detail)}</p>` : ''}
        ${Array.isArray(event.matchedArtists) && event.matchedArtists.length
          ? `<p style="margin:5px 0 0;font-size:13px;color:#768178;">Incluye a ${event.matchedArtists.map(escapeHtml).join(', ')}.</p>`
          : ''}
      </div>
    `).join('');
    const linkLabel = group.festivalId ? 'Ver festival →' : 'Abrir la app →';
    return `
      <div style="border-top:1px solid #26382b;padding:18px 0;">
        <h2 style="margin:0 0 10px;font-size:17px;line-height:1.3;color:#d8f27a;">${escapeHtml(group.festivalName)}</h2>
        ${eventsHtml}
        <p style="margin:10px 0 0;font-size:14px;"><a href="${escapeHtml(group.url)}" style="color:#d8f27a;font-weight:700;text-decoration:none;">${linkLabel}</a></p>
      </div>
    `;
  }).join('');

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
</head>
<body style="margin:0;padding:24px;background:#0c100f;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
  <div style="max-width:600px;margin:0 auto;background:#131917;border:1px solid #26382b;border-radius:14px;overflow:hidden;color:#f3f5ef;">
    <div style="background:#0c100f;padding:16px 20px;border-bottom:1px solid #26382b;">
      <img src="${escapeHtml(logo)}" alt="Festival Match" width="210" style="display:block;width:210px;max-width:100%;height:auto;border:0;">
    </div>
    <div style="padding:22px;">
      <p style="margin:0 0 4px;font-size:13px;color:#768178;">Novedades de tus festivales favoritos</p>
      <p style="margin:0 0 12px;font-size:15px;color:#f3f5ef;">${greeting}</p>
      ${groupsHtml || '<p style="font-size:14px;color:#a8b2aa;">No hay novedades esta semana.</p>'}
      <p style="margin:24px 0 0;font-size:12px;line-height:1.5;color:#768178;">
        Recibís este email porque estás suscripto al newsletter de Festival Match.
        <a href="${escapeHtml(unsubscribeUrl)}" style="color:#a8b2aa;">Desuscribirme</a>
        · <a href="${escapeHtml(appUrl)}" style="color:#a8b2aa;">Abrir la app</a>
      </p>
    </div>
  </div>
</body>
</html>`;
}

function renderNewsletterText({ user = {}, items = [], appUrl = '', unsubscribeUrl = '' } = {}) {
  const name = String(user.name || '').trim();
  const lines = [
    'Festival Match — Novedades de tus festivales favoritos',
    '',
    name ? `Hola ${name},` : 'Hola,',
    '',
  ];
  if (!items.length) lines.push('No hay novedades esta semana.');
  for (const group of items) {
    lines.push(`${group.festivalName}`);
    for (const event of group.events || []) {
      lines.push(`  - ${event.title}`);
      if (event.detail) lines.push(`    ${event.detail}`);
      if (Array.isArray(event.matchedArtists) && event.matchedArtists.length) {
        lines.push(`    Incluye a ${event.matchedArtists.join(', ')}.`);
      }
    }
    lines.push(`  ${group.url}`, '');
  }
  lines.push(`Desuscribirme: ${unsubscribeUrl}`, `Abrir la app: ${appUrl}`);
  return lines.join('\n');
}

function renderUnsubscribePage({ ok, message, appUrl }) {
  const color = ok ? '#2f6b45' : '#a33b3b';
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>Newsletter — Festival Match</title></head>
<body style="margin:0;padding:48px 24px;background:#f4f6ef;font-family:Arial,Helvetica,sans-serif;">
  <div style="max-width:520px;margin:0 auto;background:#fff;border-radius:12px;padding:28px;color:#1f3b2b;">
    <h1 style="margin:0 0 10px;font-size:22px;color:${color};">Festival Match</h1>
    <p style="margin:0 0 18px;font-size:15px;line-height:1.5;">${escapeHtml(message)}</p>
    <p style="margin:0;font-size:14px;"><a href="${escapeHtml(appUrl || '/')}" style="color:#2f6b45;">Volver a Festival Match</a></p>
  </div>
</body></html>`;
}

module.exports = {
  TICKET_LABELS,
  buildNewsletter,
  escapeHtml,
  normalizeArtist,
  renderNewsletterHtml,
  renderNewsletterText,
  renderUnsubscribePage,
  unsubscribeToken,
  unsubscribeUrlFor,
  verifyUnsubscribeToken,
};
