'use strict';

// Subida de flyers a Supabase Storage.
//
// Por que Storage y no el filesystem: Vercel es read-only y efimero, y guardar
// el binario en Postgres (BYTEA/base64) infla la base y las respuestas del
// catalogo. Storage es una carpeta del mismo proyecto de Supabase que ya usamos.
//
// Configuracion (solo server, NUNCA al frontend):
//   SUPABASE_URL                 -> https://<project-ref>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY    -> service_role JWT o secret key (sb_secret_...)
//
// Si falta SUPABASE_URL se deriva del username de DATABASE_URL
// (`postgres.<project-ref>`), que es lo que usa el pooler. Es un fallback para
// no duplicar la configuracion; lo recomendable es definir SUPABASE_URL.
//
// Bucket `festival-flyers`, publico para lectura. La subida usa la key secreta
// del server (bypassea RLS); el anon/publishable key no sirve para esto.

const crypto = require('crypto');

const BUCKET = 'festival-flyers';
const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

function supabaseProjectUrl(env = process.env) {
  const explicit = typeof env.SUPABASE_URL === 'string' ? env.SUPABASE_URL.trim() : '';
  if (explicit) return explicit.replace(/\/+$/, '');

  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) return null;
  try {
    const user = new URL(databaseUrl).username || '';
    const ref = user.includes('.') ? user.split('.')[1] : '';
    if (!/^[a-z0-9]{10,}$/.test(ref)) return null;
    return `https://${ref}.supabase.co`;
  } catch {
    return null;
  }
}

function supabaseSecretKey(env = process.env) {
  const value = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || '';
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalizeContentType(contentType) {
  return String(contentType || '').toLowerCase().split(';')[0].trim();
}

function extensionFor(contentType) {
  return ALLOWED_TYPES[normalizeContentType(contentType)] || null;
}

function publicObjectUrl(projectUrl, objectPath) {
  return `${projectUrl}/storage/v1/object/public/${BUCKET}/${objectPath}`;
}

function buildObjectPath(festivalId, contentType) {
  const ext = extensionFor(contentType);
  if (!ext) throw new Error('Formato de imagen no permitido (usá JPG, PNG o WebP).');
  const safeId = String(festivalId || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!safeId) throw new Error('Festival inválido para el flyer.');
  const stamp = Date.now();
  const random = crypto.randomBytes(4).toString('hex');
  return `flyers/${safeId}/${stamp}-${random}.${ext}`;
}

async function uploadFlyer({
  festivalId, buffer, contentType, fetchImpl = globalThis.fetch, env = process.env,
} = {}) {
  const projectUrl = supabaseProjectUrl(env);
  const key = supabaseSecretKey(env);
  if (!projectUrl) throw new Error('Falta SUPABASE_URL (o un DATABASE_URL válido para derivarla).');
  if (!key) throw new Error('Falta SUPABASE_SERVICE_ROLE_KEY en el entorno.');
  if (typeof fetchImpl !== 'function') throw new Error('No hay fetch disponible en este runtime.');
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error('La imagen está vacía.');
  if (buffer.length > MAX_BYTES) throw new Error('La imagen supera los 5 MB.');

  const normalizedType = normalizeContentType(contentType);
  if (!extensionFor(normalizedType)) {
    throw new Error('Formato de imagen no permitido (usá JPG, PNG o WebP).');
  }

  // El bucket tiene que existir y ser público: la ficha muestra la URL pública
  // sin token. Si está privado, la subida funcionaría pero la imagen no carga.
  const bucketResponse = await fetchImpl(`${projectUrl}/storage/v1/bucket/${BUCKET}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${key}` },
  });
  if (!bucketResponse.ok) {
    throw new Error(
      `No se pudo leer el bucket "${BUCKET}" (HTTP ${bucketResponse.status}). `
      + 'Revisá que exista y que la key sea service_role/secret (no la publishable).',
    );
  }
  let bucket = null;
  try { bucket = await bucketResponse.json(); } catch { bucket = null; }
  if (!bucket || bucket.public !== true) {
    throw new Error(`El bucket "${BUCKET}" no es público. Activalo en Supabase → Storage → ${BUCKET} → Settings.`);
  }

  const objectPath = buildObjectPath(festivalId, normalizedType);
  const response = await fetchImpl(`${projectUrl}/storage/v1/object/${BUCKET}/${objectPath}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': normalizedType,
      'x-upsert': 'false',
      // 1 hora: suficiente para la ficha, sin dejar un flyer borrado cacheado
      // por un año en el CDN.
      'Cache-Control': 'public, max-age=3600',
    },
    body: buffer,
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Supabase Storage respondió ${response.status}: ${text.slice(0, 200)}`);
  }

  return {
    url: publicObjectUrl(projectUrl, objectPath),
    path: objectPath,
    bucket: BUCKET,
  };
}

// Borra un objeto del bucket si la URL es nuestra. Se usa para la limpieza de
// flyers vencidos; si la URL es externa (NOS Alive), no hace nada.
async function deleteFlyerByUrl({ url, fetchImpl = globalThis.fetch, env = process.env } = {}) {
  const projectUrl = supabaseProjectUrl(env);
  const key = supabaseSecretKey(env);
  if (!projectUrl || !key || !url) return false;

  const prefix = `${projectUrl}/storage/v1/object/public/${BUCKET}/`;
  if (!String(url).startsWith(prefix)) return false;

  const objectPath = String(url).slice(prefix.length);
  const response = await fetchImpl(`${projectUrl}/storage/v1/object/${BUCKET}/${objectPath}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${key}` },
  });
  return response.ok;
}

module.exports = {
  ALLOWED_TYPES,
  BUCKET,
  MAX_BYTES,
  buildObjectPath,
  deleteFlyerByUrl,
  extensionFor,
  normalizeContentType,
  publicObjectUrl,
  supabaseProjectUrl,
  supabaseSecretKey,
  uploadFlyer,
};
