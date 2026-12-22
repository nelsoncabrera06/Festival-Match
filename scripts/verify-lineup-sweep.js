#!/usr/bin/env node
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const { fetchSource, isPublicAddress, resolvePublic, validateUrl } = require('../server/lineupSourceFetcher');
const {
  RELEVANT_HASH_VERSION, analyzeHtml, analyzeRelevantContent, analyzeRelevantJson,
  extractImageCandidates, extractTitle, findLineupHits, htmlToRelevantText, htmlToVisibleText,
  jsonToRelevantText, normalizeForMatch, refineTriageWithLineup,
} = require('../server/lineupHtml');
const { formatDate, formatDateTime, parseArgs, renderMarkdown, scanRows } = require('./lineup-sweep');

async function main() {
  for (const address of [
    '0.0.0.0', '10.2.3.4', '100.64.0.1', '127.0.0.1', '169.254.1.1',
    '172.20.0.1', '192.168.1.1', '198.18.0.1', '224.0.0.1', '::1', 'fc00::1',
    'fe80::1', '::ffff:127.0.0.1', '2001:db8::1',
  ]) assert.strictEqual(isPublicAddress(address), false, `${address} debe bloquearse`);
  for (const address of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) {
    assert.strictEqual(isPublicAddress(address), true, `${address} debe ser pública`);
  }
  assert.deepStrictEqual(await resolvePublic('[2606:4700:4700::1111]'), [
    { address: '2606:4700:4700::1111', family: 6 },
  ]);

  assert.throws(() => validateUrl('http://example.com'), /HTTPS/);
  assert.throws(() => validateUrl('https://user:pass@example.com'), /credenciales/);
  assert.throws(() => parseArgs(['--limit=0']), /entre 1 y 63/);
  assert.throws(() => parseArgs(['--apply']), /desconocido/);
  assert.strictEqual(parseArgs(['--dry', '--limit=2']).limit, 2);
  assert.strictEqual(parseArgs(['--report-out=radar.md']).reportOut, 'radar.md');
  // Formato humano del reporte: DD-MM-YYYY y hora UTC.
  assert.strictEqual(formatDate('2026-12-08T03:19:16.169Z'), '08-12-2026');
  assert.strictEqual(formatDate(new Date('2026-01-02T23:00:00Z')), '02-01-2026');
  assert.strictEqual(formatDateTime('2026-11-08T03:36:23.903Z'), '08-11-2026 03:36:23 UTC');
  assert.strictEqual(formatDate(null), '');
  const sample = renderMarkdown({
    mode: 'dry-run',
    generatedAt: '2026-11-08T03:36:23.903Z',
    summary: { total: 63, checked: 0, skipped: 63, ok: 0, notModified: 0, errors: 0, candidateHtml: 0 },
    results: [],
    skipped: [{ id: 'amf', name: 'AMF', nextCheckAt: '2026-12-08T03:19:16.169Z' }],
  });
  assert.match(sample, /- \*\*Generado:\*\* 08-11-2026 03:36:23 UTC/);
  assert.match(sample, /- \*\*Salteadas por cadencia:\*\* 63/);
  assert.match(sample, /\| 08-12-2026 \|/);
  assert.throws(() => parseArgs(['--report-out=']), /ruta/);
  assert.throws(() => parseArgs(['--observe']), /--apply-state/);

  const repeatedCopy = '<p>Festival schedule and artist information for this edition.</p>'.repeat(8);
  const htmlA = `<html><head><title>FEP &amp; Más</title><script>const now = 1;</script></head><body><h1>Line-up</h1><p>Artists: Björk<br>Rosalía</p>${repeatedCopy}</body></html>`;
  const htmlB = `<html>\n<head><title>FEP &#38; Más</title><script>const now = 999;</script></head>\n<body><h1> Line-up </h1> <p>Artists: Björk<br/> Rosalía </p>${repeatedCopy}</body></html>`;
  const analysisA = analyzeHtml(htmlA);
  const analysisB = analyzeHtml(htmlB);
  assert.strictEqual(analysisA.title, 'FEP & Más');
  assert.strictEqual(analysisA.triage, 'candidate_html');
  assert.deepStrictEqual(analysisA.lineupSignals, ['lineup', 'artists']);
  assert.strictEqual(analysisA.visibleTextHash, analysisB.visibleTextHash, 'el hash ignora tags, espacios y scripts volátiles');
  const futureNotice = analyzeHtml(`<html><body><h1>Festival info</h1><p>Artists will be announced later this year.</p>${repeatedCopy}</body></html>`);
  assert.strictEqual(futureNotice.triage, 'announcement_only');
  assert.strictEqual(futureNotice.announcementOnly, true);

  assert.strictEqual(normalizeForMatch('Björk & Rosalía'), 'bjork and rosalia');
  const lineupHtml = '<h1>Line-up 2027</h1><p>Artists: Björk<br>ROSALÍA<br>AC/DC</p>' + repeatedCopy;
  const lineupHits = findLineupHits(htmlToVisibleText(lineupHtml), ['Björk', 'Rosalía', 'AC/DC', 'The Strokes']);
  assert.deepStrictEqual(lineupHits.hits, ['Björk', 'Rosalía', 'AC/DC']);
  assert.deepStrictEqual(lineupHits.missing, ['The Strokes']);
  assert.strictEqual(lineupHits.total, 4);
  assert.strictEqual(lineupHits.ratio, 0.75);
  // "Muse" no debe coincidir con la palabra "museo" ni dentro de otro nombre.
  assert.strictEqual(findLineupHits('Visita el museo del festival', ['Muse']).matched, 0);
  assert.strictEqual(findLineupHits('Muse en vivo', ['Muse']).matched, 1);
  // Sin lineup en el catálogo no se inventa cobertura.
  assert.strictEqual(findLineupHits('cualquier texto', []).ratio, null);

  // El triage se corrige con evidencia: 0/N artistas y palabras clave es falso positivo,
  // artistas visibles sin palabras clave es falso negativo.
  const keywordOnly = analyzeHtml('<h1>Line-up</h1><p>Artists</p>' + repeatedCopy);
  assert.strictEqual(keywordOnly.triage, 'candidate_html');
  assert.strictEqual(refineTriageWithLineup(keywordOnly, findLineupHits('sin nombres', ['A', 'B', 'C'])).triage, 'lineup_not_in_html');
  const noKeywords = analyzeHtml('<h1>Programa</h1><p>Björk, Rosalía y AC/DC</p>' + repeatedCopy);
  assert.notStrictEqual(noKeywords.triage, 'candidate_html');
  assert.strictEqual(refineTriageWithLineup(noKeywords, findLineupHits('Björk, Rosalía y AC/DC', ['Björk', 'Rosalía', 'AC/DC'])).triage, 'candidate_html');
  // Un aviso de "se anunciará más adelante" nunca se convierte en candidato.
  assert.strictEqual(refineTriageWithLineup(futureNotice, findLineupHits('sin nombres', ['A', 'B', 'C'])).triage, 'announcement_only');
  // Sin lineup en el catálogo se respeta el triage léxico.
  assert.strictEqual(refineTriageWithLineup(keywordOnly, findLineupHits('x', [])).triage, keywordOnly.triage);
  assert.strictEqual(extractTitle('<html><head><title> FEP &amp; Más </title></head></html>'), 'FEP & Más');

  // Candidatas a flyer: el caso real de NOS Alive. "cartaz" no dice "lineup",
  // el cartel 2027 vive en uploads/2026/11 y la página también tiene ediciones
  // viejas y logos que NO deben sugerirse.
  const flyerHtml = `<html><body>
    <header><img src="/wp-content/uploads/2026/07/NA27_Logo_Branco.png" alt="logo-light"></header>
    <section>
      <img src="https://nosalive.com/wp-content/uploads/2026/11/NA27_Cartaz_Geral_EN-1-scaled.jpg" alt="">
      <img src="https://nosalive.com/wp-content/uploads/2026/11/NA27_LineUp_LandingPage_Desktop_Diario_EN-1-scaled.png" alt="">
      <img src="https://nosalive.com/wp-content/uploads/2024/07/NA24_Cartaz_EN-2-scaled-600x600.jpg" alt="lineup nos alive 2024 lisboa portugal">
      <img src="https://nosalive.com/wp-content/uploads/2023/07/NA23_NOS_mupi_EN_FINAL_-1-scaled-600x600.jpg" alt="NOS Alive 2023">
    </section>
    <footer><img src="https://nosalive.com/wp-content/uploads/2026/08/nos-alive-footer_premios-2026.png" alt=""></footer>
  </body></html>`;
  const flyerCandidates = extractImageCandidates(flyerHtml, {
    pageUrl: 'https://nosalive.com/en/nosalive-lineup/', year: 2027,
  });
  const flyerUrls = flyerCandidates.map((candidate) => candidate.url).join('\n');
  assert.match(flyerUrls, /NA27_Cartaz_Geral_EN/, 'encuentra el cartel general 2027');
  assert.match(flyerUrls, /NA27_LineUp_LandingPage/, 'encuentra el lineup por dia 2027');
  assert.doesNotMatch(flyerUrls, /NA24_|NA23_/, 'descarta carteles de ediciones viejas');
  assert.doesNotMatch(flyerUrls, /Logo|premios/, 'descarta logos y premios');
  assert.ok(flyerCandidates[0].score > 0 && flyerCandidates[0].reasons.length > 0, 'la sugerencia trae score y motivos');
  // URL relativa se resuelve contra la página.
  const relative = extractImageCandidates('<img src="/img/2027-poster.jpg" alt="">', {
    pageUrl: 'https://example.com/festival/lineup', year: 2027,
  });
  assert.strictEqual(relative[0].url, 'https://example.com/img/2027-poster.jpg');
  // Un background-image inline también cuenta.
  const background = extractImageCandidates(
    '<div style="background-image:url(https://example.com/2027-cartel.jpg)"></div>',
    { pageUrl: 'https://example.com/', year: 2027 },
  );
  assert.strictEqual(background.length, 1);
  assert.match(background[0].url, /2027-cartel\.jpg$/);
  // Sin pistas de cartel no se inventan candidatas.
  assert.deepStrictEqual(extractImageCandidates(
    '<img src="https://example.com/hero.jpg"><img src="https://example.com/logo.png">',
    { pageUrl: 'https://example.com/', year: 2027 },
  ), []);

  // Contenido relevante: la navegación, cabecera, pie y formularios no deben
  // cambiar el hash. Solo cambia cuando cambia el contenido (por ejemplo, la grilla).
  const pageA = `<html><head><title>Festival</title></head><body>
    <header><p>Menú</p><p>Comprar entradas</p></header>
    <nav><a>Inicio</a><a>Lineup</a><a>Info</a></nav>
    <main><h1>Line-up 2027</h1><p>Björk</p><p>Rosalía</p></main>
    <footer><p>© 2026 Festival</p><p>Cookies</p></footer></body></html>`;
  const pageB = `<html><head><title>Festival</title></head><body>
    <header><p>Menú distinto</p><p>Comprar entradas ya!</p></header>
    <nav><a>Inicio</a><a>Programa</a><a>Info</a><a>Noticias</a></nav>
    <main><h1>Line-up 2027</h1><p>Björk</p><p>Rosalía</p></main>
    <footer><p>© 2027 Festival</p><p>Aviso legal</p></footer></body></html>`;
  const pageC = pageA.replace('<p>Rosalía</p>', '<p>Rosalía</p><p>Caroline Polachek</p>');
  const relevantA = analyzeRelevantContent(pageA);
  const relevantB = analyzeRelevantContent(pageB);
  const relevantC = analyzeRelevantContent(pageC);
  assert.strictEqual(relevantA.hash, relevantB.hash, 'el chrome no debe cambiar el hash relevante');
  assert.notStrictEqual(relevantA.hash, relevantC.hash, 'un artista nuevo debe cambiar el hash');
  assert.strictEqual(relevantA.hashVersion, RELEVANT_HASH_VERSION);
  assert.ok(!htmlToRelevantText(pageB).includes('Comprar entradas ya'), 'la cabecera se descarta');
  assert.ok(htmlToRelevantText(pageB).includes('Rosalía'));
  assert.ok(relevantA.text.length <= 12000);

  // Requests condicionales: si hay ETag/Last-Modified se envían, y un 304 no
  // descarga cuerpo ni produce hash nuevo.
  let conditionalHeaders = null;
  const notModified = await fetchSource('https://source.example/lineup', {
    resolve: async () => [{ address: '8.8.8.8', family: 4 }],
    etag: '"v1"',
    lastModified: 'Wed, 21 Oct 2026 07:28:00 GMT',
    request: async (_url, _addresses, _timeout, _maxBytes, headers) => {
      conditionalHeaders = headers;
      return { status: 304, headers: {}, body: Buffer.alloc(0) };
    },
  });
  assert.strictEqual(conditionalHeaders['if-none-match'], '"v1"');
  assert.strictEqual(conditionalHeaders['if-modified-since'], 'Wed, 21 Oct 2026 07:28:00 GMT');
  assert.strictEqual(notModified.notModified, true);
  assert.strictEqual(notModified.status, 304);
  assert.strictEqual(notModified.hash, null);
  assert.strictEqual(notModified.bytes, 0);

  // Errores HTTP: status y Retry-After quedan disponibles para el scheduler.
  const rateLimited = await fetchSource('https://source.example/lineup', {
    resolve: async () => [{ address: '8.8.8.8', family: 4 }],
    request: async () => ({ status: 429, headers: { 'retry-after': '120' }, body: Buffer.alloc(0) }),
  }).then(() => null, (error) => error);
  assert.strictEqual(rateLimited.status, 429);
  assert.strictEqual(rateLimited.retryAfterMs, 120000);

  let requested = 0;
  const result = await fetchSource('https://source.example/lineup', {
    resolve: async () => [{ address: '8.8.8.8', family: 4 }],
    request: async () => {
      requested += 1;
      return {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8', etag: '"v1"' },
        body: Buffer.from('<h1>Lineup</h1>'),
      };
    },
  });
  assert.strictEqual(requested, 1);
  assert.strictEqual(result.contentType, 'text/html');
  assert.strictEqual(result.etag, '"v1"');
  assert.strictEqual(result.hash, crypto.createHash('sha256').update('<h1>Lineup</h1>').digest('hex'));

  let redirectLookup = 0;
  await assert.rejects(fetchSource('https://source.example/', {
    resolve: async (host) => {
      redirectLookup += 1;
      return [{ address: host === 'source.example' ? '8.8.8.8' : '127.0.0.1', family: 4 }];
    },
    request: async () => ({ status: 302, headers: { location: 'https://internal.example/' }, body: Buffer.alloc(0) }),
  }), /no pública/);
  assert.strictEqual(redirectLookup, 2, 'cada redirect debe volver a validar DNS');

  await assert.rejects(fetchSource('https://source.example/', {
    resolve: async () => [{ address: '8.8.8.8', family: 4 }],
    request: async () => ({ status: 200, headers: { 'content-type': 'image/png' }, body: Buffer.from('x') }),
  }), /Content-Type no permitido/);

  // Fuentes JSON (API de Parookaville): el sweep convierte los items en texto
  // con nombres separados por "·" y los hashea igual que el HTML relevante.
  const parooJson = JSON.stringify({
    count: 3,
    items: [
      { type: 'artist', label: 'Steve Aoki', properties: { name: 'Steve Aoki', day: [59] } },
      { type: 'artist', label: 'Calvin Harris', properties: { name: 'Calvin Harris', day: [61] } },
      { type: 'artist', label: 'Dimitri Vegas', properties: { name: 'Dimitri Vegas', day: [61] } },
    ],
  });
  assert.strictEqual(
    jsonToRelevantText(parooJson),
    'Line-Up · Steve Aoki · Calvin Harris · Dimitri Vegas',
  );
  assert.strictEqual(jsonToRelevantText('{"items":[]}'), null);
  assert.strictEqual(jsonToRelevantText('no es json'), null);
  assert.strictEqual(jsonToRelevantText('{"items":[{"foo":"bar"}]}'), null);
  const jsonRelevantA = analyzeRelevantJson(parooJson);
  const jsonRelevantB = analyzeRelevantJson(parooJson.replace('"day":[59]', '"day":[60]'));
  const jsonRelevantC = analyzeRelevantJson(parooJson.replaceAll('Steve Aoki', 'Steve Aoki & Friends'));
  assert.strictEqual(jsonRelevantA.hash, jsonRelevantB.hash, 'metadatos volátiles no cambian el hash');
  assert.notStrictEqual(jsonRelevantA.hash, jsonRelevantC.hash, 'un cambio de nombre cambia el hash');
  assert.strictEqual(jsonRelevantA.hashVersion, RELEVANT_HASH_VERSION);
  assert.match(jsonRelevantA.text, /Steve Aoki · Calvin Harris/);

  // scanRows con una respuesta application/json: triage con artistas visibles,
  // texto relevante con los nombres y sin candidatas a flyer (no hay HTML).
  const jsonScan = await scanRows([{
    id: 'parookaville', name: 'Parookaville', lineupSourceUrl: 'https://source.example/api',
    lineup: ['Steve Aoki', 'Calvin Harris', 'Dimitri Vegas'], dates: '2027', startsOn: null,
    endsOn: null, lineupStatus: 'partial', state: null, flyer: null,
  }], {
    fetch: async () => ({
      status: 200, contentType: 'application/json', bytes: parooJson.length,
      hash: 'rawhash', body: Buffer.from(parooJson), etag: null, lastModified: null,
      finalUrl: 'https://source.example/api',
    }),
  });
  assert.strictEqual(jsonScan[0].triage, 'candidate_html');
  assert.match(jsonScan[0].relevantText, /Steve Aoki/);
  assert.strictEqual(jsonScan[0].lineupArtistMatched, 3);
  assert.deepStrictEqual(jsonScan[0].flyerCandidates, []);

  console.log('OK: lineup sweep valida destinos, redirecciones, tipos de contenido, hash y CLI.');
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exit(1);
});
