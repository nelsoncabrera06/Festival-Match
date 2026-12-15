#!/usr/bin/env node
'use strict';

// Tests de métricas de interés por festival (migración 028).
//
// No usa red ni base real: intercepta `pg` con un pool falso para verificar:
//   - el UPSERT diario es parametrizado y suma 1 al evento correcto,
//   - un festival inexistente devuelve false sin romper la FK,
//   - los eventos fuera de la whitelist se rechazan,
//   - el ranking y los totales se mapean bien y aceptan solo 7/30/90 días,
//   - /go/* está excluido del rewrite SPA de Vercel.
//
// Uso: node scripts/verify-festival-metrics.js

const assert = require('assert');
const fs = require('fs');
const Module = require('module');
const path = require('path');

const state = {
  queries: [],
  festivalFound: true,
  websiteRow: { website: 'https://example.com/tickets' },
  totals: [],
  ranking: [],
};

class Pool {
  constructor() {
    this.on = () => {};
  }

  async query(sql, params = []) {
    const flat = String(sql).replace(/\s+/g, ' ').trim();
    state.queries.push({ sql: flat, params });

    if (flat.startsWith('INSERT INTO public.festival_metrics_daily')) {
      return { rows: state.festivalFound ? [{ count: 1 }] : [], rowCount: state.festivalFound ? 1 : 0 };
    }
    if (flat.startsWith('SELECT event_type, COALESCE(SUM(count)')) {
      return { rows: state.totals, rowCount: state.totals.length };
    }
    if (flat.startsWith('SELECT f.id, f.name, f.dates')) {
      return { rows: state.ranking, rowCount: state.ranking.length };
    }
    if (flat.startsWith('SELECT website FROM public.festivals')) {
      return { rows: state.websiteRow ? [state.websiteRow] : [], rowCount: state.websiteRow ? 1 : 0 };
    }
    return { rows: [], rowCount: 0 };
  }
}

const realLoad = Module._load;
Module._load = function (request) {
  if (request === 'pg') return { Pool };
  return realLoad.apply(this, arguments);
};

process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
const db = require(path.join(__dirname, '..', 'server', 'db.js'));

function reset(overrides = {}) {
  state.queries = [];
  state.festivalFound = true;
  state.websiteRow = { website: 'https://example.com/tickets' };
  state.totals = [];
  state.ranking = [];
  Object.assign(state, overrides);
}

async function main() {
  // ---------- UPSERT de eventos ----------
  reset();
  assert.strictEqual(await db.recordFestivalEvent('sonar', 'festival_view'), true);
  let q = state.queries[0];
  assert.ok(q.sql.startsWith('INSERT INTO public.festival_metrics_daily'), 'usa UPSERT diario');
  assert.strictEqual(q.sql.includes('sonar'), false, 'el id del festival no se interpola en el SQL');
  assert.deepStrictEqual(q.params, ['sonar', 'festival_view', 'anonymous']);
  assert.match(q.sql, /ON CONFLICT \(festival_id, day, event_type, role_group\)/);
  assert.match(q.sql, /NOW\(\) AT TIME ZONE 'UTC'\)::date/, 'el día se calcula en UTC');
  assert.match(q.sql, /count = festival_metrics_daily\.count \+ 1/);

  reset();
  assert.strictEqual(await db.recordFestivalEvent('sonar', 'website_click', 'admin'), true);
  assert.strictEqual(state.queries[0].params[2], 'admin', 'guarda el grupo de rol');

  reset({ festivalFound: false });
  assert.strictEqual(await db.recordFestivalEvent('no-existe', 'ticket_click'), false, 'festival inexistente devuelve false');
  assert.strictEqual(state.queries[0].params[1], 'ticket_click');

  await assert.rejects(() => db.recordFestivalEvent('sonar', 'otro_evento'), /evento inválido/);
  await assert.rejects(() => db.recordFestivalEvent('', 'festival_view'), /festivalId inválido/);
  await assert.rejects(() => db.recordFestivalEvent('sonar', 'festival_view', 'raro'), /rol de métrica inválido/);

  // ---------- Totales y ranking ----------
  reset({
    totals: [
      { event_type: 'festival_view', total: 120 },
      { event_type: 'ticket_click', total: 8 },
      { event_type: 'website_click', total: 15 },
    ],
    ranking: [
      { id: 'nos-alive', name: 'NOS Alive', dates: '8-10 Julio 2027', festival_views: 70, ticket_clicks: 6, website_clicks: 9 },
      { id: 'sonar', name: 'Sónar', dates: '17-19 Junio 2027', festival_views: 50, ticket_clicks: 2, website_clicks: 6 },
    ],
  });
  const metrics = await db.getFestivalMetrics(30);
  assert.strictEqual(metrics.days, 30);
  assert.deepStrictEqual(metrics.roles, ['anonymous', 'user'], 'por defecto excluye admin/dev');
  assert.deepStrictEqual(metrics.totals, { festivalViews: 120, ticketClicks: 8, websiteClicks: 15, all: 143 });
  assert.strictEqual(metrics.festivals.length, 2);
  assert.deepStrictEqual(metrics.festivals[0], {
    festivalId: 'nos-alive',
    festivalName: 'NOS Alive',
    dates: '8-10 Julio 2027',
    festivalViews: 70,
    ticketClicks: 6,
    websiteClicks: 9,
    total: 85,
  });
  assert.strictEqual(metrics.festivals[1].total, 58);
  const totalsQuery = state.queries.find(item => item.sql.startsWith('SELECT event_type, COALESCE(SUM(count)'));
  const rankingQuery = state.queries.find(item => item.sql.startsWith('SELECT f.id, f.name, f.dates'));
  assert.deepStrictEqual(totalsQuery.params, [30, ['anonymous', 'user']]);
  assert.deepStrictEqual(rankingQuery.params, [30, ['anonymous', 'user']]);
  assert.match(totalsQuery.sql, /role_group = ANY\(\$2::text\[\]\)/);
  assert.match(rankingQuery.sql, /m\.role_group = ANY\(\$2::text\[\]\)/);
  assert.match(rankingQuery.sql, /FILTER \(WHERE m\.event_type = 'festival_view'\)/);
  assert.match(rankingQuery.sql, /ORDER BY SUM\(m\.count\) DESC/);

  // El admin puede activar todos los roles o solo algunos.
  reset();
  const withAdmin = await db.getFestivalMetrics(30, ['anonymous', 'user', 'admin']);
  assert.deepStrictEqual(withAdmin.roles, ['anonymous', 'user', 'admin']);
  assert.deepStrictEqual(state.queries[0].params, [30, ['anonymous', 'user', 'admin']]);

  reset();
  const anonymousOnly = await db.getFestivalMetrics(30, ['anonymous']);
  assert.deepStrictEqual(anonymousOnly.roles, ['anonymous']);

  // Rango inválido cae a 30; los rangos permitidos se respetan.
  reset();
  assert.strictEqual((await db.getFestivalMetrics(7)).days, 7);
  assert.strictEqual((await db.getFestivalMetrics(90)).days, 90);
  assert.strictEqual((await db.getFestivalMetrics(999)).days, 30);
  assert.deepStrictEqual(db.METRIC_RANGES, [7, 30, 90]);
  assert.deepStrictEqual(db.FESTIVAL_METRIC_EVENTS, ['festival_view', 'ticket_click', 'website_click']);
  assert.deepStrictEqual(db.METRIC_ROLE_GROUPS, ['anonymous', 'user', 'admin']);
  assert.deepStrictEqual(db.DEFAULT_METRIC_ROLES, ['anonymous', 'user']);

  // ---------- Website para redirects ----------
  reset();
  assert.strictEqual(await db.getFestivalWebsite('sonar'), 'https://example.com/tickets');
  assert.deepStrictEqual(state.queries[0].params, ['sonar']);
  reset({ websiteRow: { website: '' } });
  assert.strictEqual(await db.getFestivalWebsite('sonar'), '', 'festival sin website devuelve string vacío');
  reset({ websiteRow: null });
  assert.strictEqual(await db.getFestivalWebsite('no-existe'), null, 'festival inexistente devuelve null');

  // ---------- Config de Vercel ----------
  const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8'));
  const rewrite = vercel.rewrites && vercel.rewrites[0] && vercel.rewrites[0].source;
  assert.ok(rewrite && rewrite.includes('go/'), 'vercel.json no debe mandar /go/* a index.html');

  // ---------- Frontend: tracking y links ----------
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.ok(appJs.includes("trackFestivalEvent(festival.id, 'festival_view')"), 'la ficha registra la vista');
  assert.ok(appJs.includes('/api/festival-events'), 'el frontend manda eventos al endpoint');
  assert.ok(appJs.includes('/go/entradas/'), 'el botón de entradas pasa por /go/entradas');
  assert.ok(appJs.includes('/go/sitio/'), 'el link de sitio oficial pasa por /go/sitio');

  // ---------- Filtros de rol en el admin ----------
  const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('data-metrics-role="anonymous" checked'), 'Anónimos viene activado');
  assert.ok(indexHtml.includes('data-metrics-role="user" checked'), 'Usuarios viene activado');
  assert.ok(indexHtml.includes('data-metrics-role="admin">'), 'Admin/Dev viene desactivado por defecto');

  console.log('OK: métricas de interés por festival (UPSERT con rol, ranking, redirects y filtros).');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
