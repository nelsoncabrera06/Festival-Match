'use strict';

// Catálogo dinámico de modelos de OpenRouter para el radar (22/12/2026).
//
// El modelo con el que se extraen lineups/flyers/datos de festivales ya no
// queda fijo en el código: se elige desde Admin -> IA y se guarda en
// `app_settings`. Este módulo consulta el catálogo público de OpenRouter
// (GET https://openrouter.ai/api/v1/models), que no requiere API key, y lo
// filtra a modelos compatibles con el extractor:
//   - visión: el mismo modelo lee el texto y la imagen del flyer;
//   - `response_format`: el extractor manda JSON Schema estricto (o json_object
//     como fallback), así que un modelo que no lo soporte no sirve.
//
// El precio viene del mismo endpoint (USD por token) y se guarda junto al
// modelo elegido para estimar el costo en los reportes sin volver a pedirlo.
//
// La lista se cachea en memoria 10 minutos por instancia de Vercel. Si el
// catálogo no responde, el panel muestra el error y no se puede cambiar el
// modelo; el radar sigue usando el modelo guardado/fallback sin depender de
// este endpoint (el catálogo solo se consulta al abrir/actualizar el tab y al
// guardar una selección).

const DEFAULT_MODEL = 'deepseek/deepseek-v4.1-flash-1017';
// Precio histórico del default (USD por token). Se mantiene como fallback para
// cuando no hay precio guardado (por ejemplo `LINEUP_AI_MODEL` por env).
const DEFAULT_PRICING = {
  prompt: 0.000000006,
  completion: 0.0000005,
  cacheRead: 0.000000005,
};

const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';
const CATALOG_TTL_MS = 10 * 60 * 1000;
const CATALOG_TIMEOUT_MS = 10000;

let catalogCache = null; // { fetchedAt, models, total }

function toPrice(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

// OpenRouter manda los precios como strings por token:
//   prompt, completion, input_cache_read
function normalizePricing(raw) {
  const pricing = raw && typeof raw === 'object' ? raw : {};
  return {
    prompt: toPrice(pricing.prompt),
    completion: toPrice(pricing.completion),
    cacheRead: toPrice(pricing.input_cache_read ?? pricing.cacheRead ?? pricing.cache_read),
  };
}

function isEligibleModel(model) {
  const architecture = model && model.architecture && typeof model.architecture === 'object'
    ? model.architecture : {};
  const modalities = Array.isArray(architecture.input_modalities) ? architecture.input_modalities : [];
  const params = Array.isArray(model && model.supported_parameters) ? model.supported_parameters : [];
  return modalities.includes('image') && params.includes('response_format');
}

function mapOpenRouterModel(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim();
  if (!id) return null;
  const architecture = raw.architecture && typeof raw.architecture === 'object' ? raw.architecture : {};
  const modalities = Array.isArray(architecture.input_modalities) ? architecture.input_modalities : [];
  const params = Array.isArray(raw.supported_parameters) ? raw.supported_parameters : [];
  const vision = modalities.includes('image');
  const responseFormat = params.includes('response_format');
  return {
    id,
    label: String(raw.name || id).trim(),
    contextLength: Number(raw.context_length) || null,
    pricing: normalizePricing(raw.pricing),
    vision,
    responseFormat,
    structuredOutputs: params.includes('structured_outputs'),
    eligible: vision && responseFormat,
  };
}

async function fetchOpenRouterModels({ fetchImpl = globalThis.fetch, timeoutMs = CATALOG_TIMEOUT_MS } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('No hay fetch disponible en este runtime.');
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetchImpl(OPENROUTER_MODELS_URL, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Title': 'Festival Match Radar',
        'HTTP-Referer': 'https://festivalmatch.vercel.app',
      },
      signal: controller ? controller.signal : undefined,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`OpenRouter respondió ${response.status}: ${String(text).slice(0, 200)}`);
    }
    let body;
    try { body = JSON.parse(text); } catch {
      throw new Error('OpenRouter devolvió un catálogo que no es JSON.');
    }
    const data = Array.isArray(body && body.data) ? body.data : [];
    if (!data.length) throw new Error('El catálogo de OpenRouter llegó vacío.');
    return data;
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error(`OpenRouter no respondió el catálogo en ${Math.round(timeoutMs / 1000)} s.`);
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Devuelve solo los modelos compatibles con el extractor, ordenados por
// nombre. `useCache=false` es para tests: no lee ni escribe la caché global.
async function loadOpenRouterCatalog({
  fetchImpl = globalThis.fetch, force = false, now = Date.now(), useCache = true,
  timeoutMs = CATALOG_TIMEOUT_MS,
} = {}) {
  if (useCache && !force && catalogCache && (now - catalogCache.fetchedAt) < CATALOG_TTL_MS) {
    return { models: catalogCache.models, total: catalogCache.total, fetchedAt: new Date(catalogCache.fetchedAt).toISOString(), cached: true };
  }
  const rawModels = await fetchOpenRouterModels({ fetchImpl, timeoutMs });
  const mapped = rawModels.map(mapOpenRouterModel).filter(Boolean);
  const eligible = mapped
    .filter((model) => model.eligible)
    .sort((a, b) => a.label.localeCompare(b.label, 'en') || a.id.localeCompare(b.id));
  const entry = { fetchedAt: now, models: eligible, total: mapped.length };
  if (useCache) catalogCache = entry;
  return { models: eligible, total: mapped.length, fetchedAt: new Date(now).toISOString(), cached: false };
}

function clearOpenRouterCatalogCache() {
  catalogCache = null;
}

module.exports = {
  CATALOG_TTL_MS,
  DEFAULT_MODEL,
  DEFAULT_PRICING,
  OPENROUTER_MODELS_URL,
  clearOpenRouterCatalogCache,
  fetchOpenRouterModels,
  isEligibleModel,
  loadOpenRouterCatalog,
  mapOpenRouterModel,
  normalizePricing,
};
