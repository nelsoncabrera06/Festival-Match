#!/usr/bin/env node
'use strict';

// Tests del selector de modelo de IA (Admin -> IA, 22/12/2026).
// Sin red ni base real: fetch y pg se inyectan/simulan.

const assert = require('assert');

const {
  DEFAULT_MODEL, DEFAULT_PRICING, clearOpenRouterCatalogCache, isEligibleModel,
  loadOpenRouterCatalog, mapOpenRouterModel, normalizePricing,
} = require('../server/aiModels');
const {
  getAdminAiState, getAiConfig, readSavedAiConfig, resetAiConfig, resolveAiConfig,
  saveAiConfig,
} = require('../server/aiSettings');
const { estimateCost } = require('../server/lineupExtractor');

const RAW_CATALOG = {
  data: [
    {
      id: 'deepseek/deepseek-v4.1-flash-1214',
      name: 'DeepSeek: DeepSeek V4.1 Flash 1214',
      context_length: 128000,
      pricing: { prompt: '0.00000015', completion: '0.0000006', input_cache_read: '0.000000003' },
      architecture: { input_modalities: ['text', 'image'] },
      supported_parameters: ['response_format', 'structured_outputs', 'temperature'],
    },
    {
      id: 'deepseek/deepseek-v4.1-flash-1017',
      name: 'DeepSeek: DeepSeek V4.1 Flash 1017',
      pricing: { prompt: '0.000000098', completion: '0.000000294', input_cache_read: '0.00000000294' },
      architecture: { input_modalities: ['text', 'image'] },
      supported_parameters: ['response_format', 'structured_outputs'],
    },
    {
      id: 'some/text-only-model',
      name: 'Text Only',
      pricing: { prompt: '0.000001', completion: '0.000002' },
      architecture: { input_modalities: ['text'] },
      supported_parameters: ['response_format'],
    },
    {
      id: 'some/no-format-model',
      name: 'No Format',
      pricing: { prompt: '0.000001', completion: '0.000002' },
      architecture: { input_modalities: ['text', 'image'] },
      supported_parameters: ['temperature'],
    },
  ],
};

function fakeFetch(body = RAW_CATALOG, { status = 200, calls = [] } = {}) {
  const impl = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    };
  };
  impl.calls = calls;
  return impl;
}

function fakeQuery(result = { rows: [] }, { error = null, calls = [] } = {}) {
  const impl = async (sql, params) => {
    calls.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params });
    if (error) throw error;
    return result;
  };
  impl.calls = calls;
  return impl;
}

async function main() {
  // ---------- catálogo OpenRouter ----------
  clearOpenRouterCatalogCache();
  assert.strictEqual(DEFAULT_MODEL, 'deepseek/deepseek-v4.1-flash-1017');
  assert.deepStrictEqual(normalizePricing({ prompt: '0.00000015', completion: '0.0000006', input_cache_read: '0.000000003' }), {
    prompt: 0.00000015, completion: 0.0000006, cacheRead: 0.000000003,
  });
  // Valores inválidos/negativos no rompen el precio.
  assert.deepStrictEqual(normalizePricing({ prompt: '-1', completion: 'abc' }), {
    prompt: 0, completion: 0, cacheRead: 0,
  });

  const mapped = mapOpenRouterModel(RAW_CATALOG.data[0]);
  assert.strictEqual(mapped.id, 'deepseek/deepseek-v4.1-flash-1214');
  assert.strictEqual(mapped.label, 'DeepSeek: DeepSeek V4.1 Flash 1214');
  assert.strictEqual(mapped.vision, true);
  assert.strictEqual(mapped.responseFormat, true);
  assert.strictEqual(mapped.structuredOutputs, true);
  assert.strictEqual(mapped.eligible, true);
  assert.strictEqual(mapped.pricing.prompt, 0.00000015);
  assert.strictEqual(isEligibleModel(RAW_CATALOG.data[0]), true);
  assert.strictEqual(isEligibleModel(RAW_CATALOG.data[2]), false);
  assert.strictEqual(isEligibleModel(RAW_CATALOG.data[3]), false);

  const calls = [];
  const catalog = await loadOpenRouterCatalog({ fetchImpl: fakeFetch(RAW_CATALOG, { calls }), useCache: false, now: 1000 });
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].url, 'https://openrouter.ai/api/v1/models');
  assert.strictEqual(catalog.cached, false);
  assert.strictEqual(catalog.total, 4);
  assert.deepStrictEqual(catalog.models.map((model) => model.id), [
    'deepseek/deepseek-v4.1-flash-1017',
    'deepseek/deepseek-v4.1-flash-1214',
  ]);
  assert.ok(catalog.models.every((model) => model.eligible && model.vision));
  assert.strictEqual(catalog.models[1].pricing.cacheRead, 0.000000003);

  // Caché: segunda llamada dentro del TTL no vuelve a pedir el catálogo.
  clearOpenRouterCatalogCache();
  const cacheCalls = [];
  const cacheFetch = fakeFetch(RAW_CATALOG, { calls: cacheCalls });
  const first = await loadOpenRouterCatalog({ fetchImpl: cacheFetch, now: 1000 });
  assert.strictEqual(first.cached, false);
  assert.strictEqual(cacheCalls.length, 1);
  const second = await loadOpenRouterCatalog({ fetchImpl: cacheFetch, now: 1000 + 60 * 1000 });
  assert.strictEqual(second.cached, true);
  assert.strictEqual(cacheCalls.length, 1);
  const forced = await loadOpenRouterCatalog({ fetchImpl: cacheFetch, force: true, now: 1000 + 60 * 1000 });
  assert.strictEqual(forced.cached, false);
  assert.strictEqual(cacheCalls.length, 2);
  clearOpenRouterCatalogCache();

  await assert.rejects(
    loadOpenRouterCatalog({ fetchImpl: fakeFetch('error', { status: 500 }), useCache: false }),
    /OpenRouter respondió 500/
  );
  await assert.rejects(
    loadOpenRouterCatalog({ fetchImpl: fakeFetch('no es json'), useCache: false }),
    /no es json|JSON/ // mensaje real: "catálogo que no es JSON"
  );
  await assert.rejects(
    loadOpenRouterCatalog({ fetchImpl: fakeFetch({ data: [] }), useCache: false }),
    /vacío/
  );

  // ---------- prioridad y fallback ----------
  const saved1214 = {
    model: 'deepseek/deepseek-v4.1-flash-1214',
    label: 'DeepSeek: DeepSeek V4.1 Flash 1214',
    pricing: { prompt: 0.00000015, completion: 0.0000006, cacheRead: 0.000000003 },
  };
  const fromPanel = resolveAiConfig({
    saved: saved1214,
    env: { LINEUP_AI_MODEL: 'otro/modelo', OPENROUTER_API_KEY: 'k' },
  });
  assert.strictEqual(fromPanel.source, 'panel');
  assert.strictEqual(fromPanel.model, 'deepseek/deepseek-v4.1-flash-1214');
  assert.deepStrictEqual(fromPanel.pricing, saved1214.pricing);

  const fromEnv = resolveAiConfig({
    saved: null,
    env: { LINEUP_AI_MODEL: '  deepseek/deepseek-v4.1-flash-1214  ' },
  });
  assert.strictEqual(fromEnv.source, 'env');
  assert.strictEqual(fromEnv.model, 'deepseek/deepseek-v4.1-flash-1214');
  assert.strictEqual(fromEnv.pricing, null);

  const fromDefault = resolveAiConfig({ saved: null, env: {} });
  assert.strictEqual(fromDefault.source, 'default');
  assert.strictEqual(fromDefault.model, DEFAULT_MODEL);
  assert.deepStrictEqual(fromDefault.pricing, DEFAULT_PRICING);

  // ---------- lectura/escritura en app_settings ----------
  const readCalls = [];
  const savedRow = await readSavedAiConfig(fakeQuery({
    rows: [{
      value: saved1214,
      updated_at: new Date('2026-12-22T12:00:00Z'),
      updated_by: 'admin@example.com',
    }],
  }, { calls: readCalls }));
  assert.strictEqual(savedRow.model, saved1214.model);
  assert.strictEqual(savedRow.updatedBy, 'admin@example.com');
  assert.match(readCalls[0].sql, /FROM public\.app_settings/);
  assert.deepStrictEqual(readCalls[0].params, ['ai_model']);

  const missingTable = Object.assign(new Error('relation does not exist'), { code: '42P01' });
  assert.strictEqual(await readSavedAiConfig(fakeQuery(undefined, { error: missingTable })), null);
  const fallbackConfig = await getAiConfig(fakeQuery(undefined, { error: missingTable }), { env: {} });
  assert.strictEqual(fallbackConfig.model, DEFAULT_MODEL);
  assert.strictEqual(fallbackConfig.source, 'default');

  const writeCalls = [];
  await saveAiConfig(fakeQuery(undefined, { calls: writeCalls }), mapped, 'admin@example.com');
  assert.strictEqual(writeCalls.length, 1);
  assert.match(writeCalls[0].sql, /INSERT INTO public\.app_settings/);
  assert.match(writeCalls[0].sql, /ON CONFLICT \(key\) DO UPDATE/);
  assert.strictEqual(writeCalls[0].params[0], 'ai_model');
  const written = JSON.parse(writeCalls[0].params[1]);
  assert.strictEqual(written.model, 'deepseek/deepseek-v4.1-flash-1214');
  assert.strictEqual(written.label, 'DeepSeek: DeepSeek V4.1 Flash 1214');
  assert.deepStrictEqual(written.pricing, saved1214.pricing);
  assert.strictEqual(writeCalls[0].params[2], 'admin@example.com');

  await assert.rejects(
    saveAiConfig(fakeQuery(undefined, { error: missingTable }), mapped, 'admin'),
    /migrations\/031_app_settings\.sql/
  );

  const deleteCalls = [];
  await resetAiConfig(fakeQuery(undefined, { calls: deleteCalls }));
  assert.match(deleteCalls[0].sql, /DELETE FROM public\.app_settings/);
  assert.deepStrictEqual(deleteCalls[0].params, ['ai_model']);
  // Tabla faltante en reset: no es un error.
  await resetAiConfig(fakeQuery(undefined, { error: missingTable }));

  const adminState = await getAdminAiState(fakeQuery({
    rows: [{ value: saved1214, updated_at: null, updated_by: 'admin' }],
  }), { OPENROUTER_API_KEY: 'clave', LINEUP_AI_MODEL: 'env/model' });
  assert.strictEqual(adminState.current.source, 'panel');
  assert.strictEqual(adminState.current.model, saved1214.model);
  assert.strictEqual(adminState.fallback.source, 'env');
  assert.strictEqual(adminState.fallback.model, 'env/model');
  assert.strictEqual(adminState.defaultModel, DEFAULT_MODEL);
  assert.strictEqual(adminState.envModel, 'env/model');
  assert.strictEqual(adminState.hasKey, true);

  const adminNoKey = await getAdminAiState(fakeQuery({ rows: [] }), {});
  assert.strictEqual(adminNoKey.current.source, 'default');
  assert.strictEqual(adminNoKey.hasKey, false);

  // ---------- costo con el precio del modelo elegido ----------
  // Precio de deepseek-v4.1-flash-1214 en OpenRouter: $0.15 / $0.60 por 1M.
  const cost1214 = estimateCost(
    { prompt_tokens: 1000, completion_tokens: 1000 },
    saved1214.pricing
  );
  assert.strictEqual(cost1214.costUsd, 0.00075);
  const cached1214 = estimateCost(
    { prompt_tokens: 1000, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 1000 } },
    saved1214.pricing
  );
  assert.strictEqual(cached1214.costUsd, 0.000003);
  // Sin pricing explícito sigue usando el fallback histórico (tests previos).
  assert.strictEqual(estimateCost({ prompt_tokens: 1000, completion_tokens: 1000 }).costUsd, 0.000506);

  console.log('OK: selector de modelo IA (catálogo OpenRouter, prioridad, app_settings, precio y costo).');
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exit(1);
});
