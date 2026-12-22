'use strict';

// Configuración del modelo de IA del radar (Admin -> IA, 22/12/2026).
//
// Se guarda en `public.app_settings` (key `ai_model`, migración 031) como JSONB
// con el id del modelo, su label y el precio que devolvió OpenRouter al
// elegirlo. Todos los extractores (lineups, flyer y datos de festivales) leen
// de acá; no hay caché: un cambio en el panel aplica a la próxima extracción
// sin deploy.
//
// Prioridad:
//   1. `--model=<id>` del CLI (override puntual para una corrida),
//   2. selección guardada desde el panel,
//   3. `LINEUP_AI_MODEL` en el entorno,
//   4. `DEFAULT_MODEL` del código.
//
// Si la tabla no existe (migración 031 sin aplicar) la lectura cae al fallback
// sin romper nada; guardar desde el panel devuelve un error legible.

const { DEFAULT_MODEL, DEFAULT_PRICING } = require('./aiModels');

const APP_SETTINGS_KEY = 'ai_model';
const ENV_MODEL_VAR = 'LINEUP_AI_MODEL';

function cleanModel(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizePricingSnapshot(pricing) {
  if (!pricing || typeof pricing !== 'object') return null;
  const prompt = Number(pricing.prompt);
  const completion = Number(pricing.completion);
  const cacheRead = Number(pricing.cacheRead ?? 0);
  if (![prompt, completion, cacheRead].every((value) => Number.isFinite(value) && value >= 0)) {
    return null;
  }
  return { prompt, completion, cacheRead };
}

function rowToSavedConfig(row) {
  if (!row) return null;
  const value = row.value && typeof row.value === 'object' ? row.value : {};
  const model = cleanModel(value.model);
  if (!model) return null;
  return {
    model,
    label: cleanModel(value.label) || model,
    pricing: normalizePricingSnapshot(value.pricing),
    updatedAt: row.updated_at || value.updatedAt || null,
    updatedBy: row.updated_by ?? value.updatedBy ?? null,
  };
}

// Función pura para testear prioridad y fallback sin base.
function resolveAiConfig({ saved = null, env = process.env } = {}) {
  const savedModel = cleanModel(saved && saved.model);
  if (savedModel) {
    return {
      model: savedModel,
      label: cleanModel(saved.label) || savedModel,
      pricing: normalizePricingSnapshot(saved.pricing),
      source: 'panel',
      updatedAt: saved.updatedAt || null,
      updatedBy: saved.updatedBy || null,
    };
  }
  const envModel = cleanModel(env && env[ENV_MODEL_VAR]);
  if (envModel) {
    return {
      model: envModel,
      label: envModel,
      pricing: null,
      source: 'env',
      updatedAt: null,
      updatedBy: null,
    };
  }
  return {
    model: DEFAULT_MODEL,
    label: DEFAULT_MODEL,
    pricing: DEFAULT_PRICING,
    source: 'default',
    updatedAt: null,
    updatedBy: null,
  };
}

async function readSavedAiConfig(queryFn) {
  try {
    const result = await queryFn(
      `SELECT value, updated_at, updated_by
         FROM public.app_settings
        WHERE key = $1`,
      [APP_SETTINGS_KEY]
    );
    return rowToSavedConfig(result && result.rows && result.rows[0]);
  } catch (error) {
    if (error && error.code === '42P01') return null;
    throw error;
  }
}

async function getAiConfig(queryFn, { env = process.env } = {}) {
  const saved = await readSavedAiConfig(queryFn);
  return resolveAiConfig({ saved, env });
}

async function saveAiConfig(queryFn, entry, updatedBy = null) {
  const model = cleanModel(entry && (entry.model || entry.id));
  if (!model) throw new Error('Falta el id del modelo.');
  const value = {
    model,
    label: cleanModel(entry.label) || model,
    pricing: normalizePricingSnapshot(entry.pricing),
  };
  try {
    await queryFn(
      `INSERT INTO public.app_settings (key, value, updated_at, updated_by)
       VALUES ($1, $2::jsonb, NOW(), $3)
       ON CONFLICT (key) DO UPDATE SET
         value = EXCLUDED.value,
         updated_at = NOW(),
         updated_by = EXCLUDED.updated_by`,
      [APP_SETTINGS_KEY, JSON.stringify(value), updatedBy || null]
    );
  } catch (error) {
    if (error && error.code === '42P01') {
      const missing = new Error('Falta migrations/031_app_settings.sql. Aplicá la migración antes de guardar el modelo.');
      missing.statusCode = 500;
      throw missing;
    }
    throw error;
  }
  return value;
}

async function resetAiConfig(queryFn) {
  try {
    await queryFn('DELETE FROM public.app_settings WHERE key = $1', [APP_SETTINGS_KEY]);
  } catch (error) {
    if (error && error.code === '42P01') return;
    throw error;
  }
}

// Estado para el tab "IA" del admin. No incluye la API key, solo si está
// cargada en el entorno.
async function getAdminAiState(queryFn, env = process.env) {
  const saved = await readSavedAiConfig(queryFn);
  const current = resolveAiConfig({ saved, env });
  return {
    current,
    fallback: resolveAiConfig({ saved: null, env }),
    defaultModel: DEFAULT_MODEL,
    envModel: cleanModel(env && env[ENV_MODEL_VAR]) || null,
    hasKey: Boolean(env && env.OPENROUTER_API_KEY),
  };
}

module.exports = {
  APP_SETTINGS_KEY,
  ENV_MODEL_VAR,
  getAdminAiState,
  getAiConfig,
  readSavedAiConfig,
  resetAiConfig,
  resolveAiConfig,
  rowToSavedConfig,
  saveAiConfig,
};
