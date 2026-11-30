#!/usr/bin/env node
'use strict';

// Tests de Supabase Storage para flyers. Sin red ni credenciales reales: el
// fetch se simula y se verifican URL, headers, validaciones y limpieza.

const assert = require('assert');

const {
  MAX_BYTES, buildObjectPath, deleteFlyerByUrl, extensionFor, normalizeContentType,
  supabaseProjectUrl, supabaseSecretKey, uploadFlyer,
} = require('../server/supabaseStorage');

const ENV = {
  SUPABASE_URL: 'https://abcdefghijklmnop.supabase.co/',
  DATABASE_URL: 'postgresql://postgres.abcdefghijklmnop:secret@aws-0-us-east-2.pooler.supabase.com:6543/postgres',
  SUPABASE_SERVICE_ROLE_KEY: 'service-key',
};

// fetch simulado. `handler(url, init, index)` devuelve { ok, status, json, text }.
function fakeFetch(handler) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    const result = await handler(url, init, calls.length - 1);
    return {
      ok: result.ok !== false,
      status: result.status || (result.ok === false ? 400 : 200),
      json: async () => result.json || {},
      text: async () => result.text || '',
    };
  };
  impl.calls = calls;
  return impl;
}

function bucketPublic() {
  return { ok: true, json: { public: true } };
}

(async () => {
  // ---------- URL y key ----------
  assert.strictEqual(supabaseProjectUrl(ENV), 'https://abcdefghijklmnop.supabase.co');
  assert.strictEqual(
    supabaseProjectUrl({ DATABASE_URL: ENV.DATABASE_URL }),
    'https://abcdefghijklmnop.supabase.co',
    'SUPABASE_URL se puede derivar del username del pooler',
  );
  assert.strictEqual(supabaseProjectUrl({}), null);
  assert.strictEqual(supabaseSecretKey(ENV), 'service-key');
  assert.strictEqual(supabaseSecretKey({ SUPABASE_SECRET_KEY: 'sb_secret_x' }), 'sb_secret_x');
  assert.strictEqual(supabaseSecretKey({}), null);

  // ---------- tipos y path ----------
  assert.strictEqual(extensionFor('image/jpeg'), 'jpg');
  assert.strictEqual(extensionFor('image/png; charset=binary'), 'png');
  assert.strictEqual(extensionFor('image/webp'), 'webp');
  assert.strictEqual(extensionFor('image/gif'), null);
  assert.strictEqual(normalizeContentType('Image/JPEG; q=1'), 'image/jpeg');
  const objectPath = buildObjectPath('quilmes-rock', 'image/jpeg');
  assert.match(objectPath, /^flyers\/quilmes-rock\/\d+-[a-f0-9]{8}\.jpg$/);
  assert.ok(!buildObjectPath('../../x', 'image/png').includes('..'), 'el id se sanitiza');
  assert.throws(() => buildObjectPath('', 'image/png'), /Festival inválido/);
  assert.throws(() => buildObjectPath('x', 'image/gif'), /Formato/);

  // ---------- subida correcta ----------
  const successFetch = fakeFetch((url, init, index) => (
    index === 0 ? bucketPublic() : { ok: true, json: { Key: 'flyers/nos-alive/x.jpg' } }
  ));
  const uploaded = await uploadFlyer({
    festivalId: 'nos-alive',
    buffer: Buffer.from('fake-image'),
    contentType: 'image/jpeg',
    fetchImpl: successFetch,
    env: ENV,
  });
  assert.match(
    uploaded.url,
    /^https:\/\/abcdefghijklmnop\.supabase\.co\/storage\/v1\/object\/public\/festival-flyers\/flyers\/nos-alive\/\d+-[a-f0-9]{8}\.jpg$/,
  );
  assert.strictEqual(successFetch.calls.length, 2);
  assert.match(successFetch.calls[0].url, /\/storage\/v1\/bucket\/festival-flyers$/);
  assert.strictEqual(successFetch.calls[1].init.method, 'POST');
  assert.strictEqual(successFetch.calls[1].init.headers['Content-Type'], 'image/jpeg');
  assert.strictEqual(successFetch.calls[1].init.headers.Authorization, 'Bearer service-key');
  assert.deepStrictEqual(successFetch.calls[1].init.body, Buffer.from('fake-image'));

  // ---------- validaciones ----------
  await assert.rejects(
    () => uploadFlyer({
      festivalId: 'x', buffer: Buffer.from('a'), contentType: 'image/png',
      fetchImpl: fakeFetch(() => bucketPublic()), env: { SUPABASE_URL: ENV.SUPABASE_URL },
    }),
    /SUPABASE_SERVICE_ROLE_KEY/,
  );
  await assert.rejects(
    () => uploadFlyer({
      festivalId: 'x', buffer: Buffer.from('a'), contentType: 'image/png',
      fetchImpl: fakeFetch(() => bucketPublic()), env: { SUPABASE_SERVICE_ROLE_KEY: 'k' },
    }),
    /SUPABASE_URL/,
  );
  await assert.rejects(
    () => uploadFlyer({
      festivalId: 'x', buffer: Buffer.alloc(0), contentType: 'image/png',
      fetchImpl: fakeFetch(() => bucketPublic()), env: ENV,
    }),
    /vacía/,
  );
  await assert.rejects(
    () => uploadFlyer({
      festivalId: 'x', buffer: Buffer.alloc(MAX_BYTES + 1), contentType: 'image/png',
      fetchImpl: fakeFetch(() => bucketPublic()), env: ENV,
    }),
    /5 MB/,
  );
  await assert.rejects(
    () => uploadFlyer({
      festivalId: 'x', buffer: Buffer.from('a'), contentType: 'image/gif',
      fetchImpl: fakeFetch(() => bucketPublic()), env: ENV,
    }),
    /Formato/,
  );
  await assert.rejects(
    () => uploadFlyer({
      festivalId: 'x', buffer: Buffer.from('a'), contentType: 'image/png',
      fetchImpl: fakeFetch(() => ({ ok: true, json: { public: false } })), env: ENV,
    }),
    /no es público/,
  );
  await assert.rejects(
    () => uploadFlyer({
      festivalId: 'x', buffer: Buffer.from('a'), contentType: 'image/png',
      fetchImpl: fakeFetch(() => ({ ok: false, status: 404 })), env: ENV,
    }),
    /No se pudo leer el bucket/,
  );

  // ---------- borrado ----------
  const deleteFetch = fakeFetch(() => ({ ok: true }));
  const ownUrl = 'https://abcdefghijklmnop.supabase.co/storage/v1/object/public/festival-flyers/flyers/a/1.jpg';
  assert.strictEqual(await deleteFlyerByUrl({ url: ownUrl, fetchImpl: deleteFetch, env: ENV }), true);
  assert.strictEqual(deleteFetch.calls[0].init.method, 'DELETE');
  const externalFetch = fakeFetch(() => ({ ok: true }));
  assert.strictEqual(
    await deleteFlyerByUrl({ url: 'https://nosalive.com/x.jpg', fetchImpl: externalFetch, env: ENV }),
    false,
  );
  assert.strictEqual(externalFetch.calls.length, 0, 'una URL externa no se toca');

  console.log('OK verify-flyer-storage: URL, key, tipos, path, subida, validaciones y borrado.');
})().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exit(1);
});
