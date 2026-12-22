'use strict';

const crypto = require('crypto');

const ENTITY_MAP = {
  amp: '&', apos: "'", copy: '©', gt: '>', hellip: '…', lt: '<', mdash: '—',
  nbsp: ' ', ndash: '–', quot: '"', reg: '®', rsquo: '’', lsquo: '‘',
  rdquo: '”', ldquo: '“', trade: '™',
};

function decodeEntity(entity) {
  if (entity[0] !== '#') return ENTITY_MAP[entity.toLowerCase()] ?? `&${entity};`;
  const hex = entity[1]?.toLowerCase() === 'x';
  const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return `&${entity};`;
  try { return String.fromCodePoint(code); } catch { return `&${entity};`; }
}

function decodeHtmlEntities(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi, (_, entity) => decodeEntity(entity));
}

function htmlToVisibleText(html) {
  return decodeHtmlEntities(String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|template|noscript|svg|canvas)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, ' ')
    .replace(/<br\b[^>]*\/?\s*>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|section|article|tr|td|th|main)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, ' '))
    .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\ufeff]/g, '')
    .normalize('NFC')
    .replace(/[\t\r\f\v ]+/g, ' ')
    .replace(/ *\n+ */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function extractTitle(html) {
  const match = String(html).match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  return match ? htmlToVisibleText(match[1]).replace(/\s+/g, ' ').slice(0, 240) : '';
}

// Normaliza para comparar nombres de artistas contra el texto visible: sin
// acentos, minúsculas, "&" como "and" y todo lo no alfanumérico como espacio.
// Permite "Björk" = "bjork" y "AC/DC" = "ac dc".
function normalizeForMatch(value) {
  return String(value ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Mide cuántos artistas del lineup guardado en la DB aparecen textualmente en la
// página. Es la señal objetiva para separar candidatos reales de falsos positivos
// del triage léxico: una página con "Line up" y cero artistas no sirve todavía.
function findLineupHits(visibleText, lineup) {
  const haystack = ` ${normalizeForMatch(visibleText)} `;
  const names = [...new Set((Array.isArray(lineup) ? lineup : [])
    .map((name) => String(name ?? '').trim()).filter(Boolean))];
  const hits = [];
  const missing = [];
  for (const name of names) {
    const needle = normalizeForMatch(name);
    if (!needle) continue;
    if (haystack.includes(` ${needle} `)) hits.push(name);
    else missing.push(name);
  }
  return {
    total: names.length,
    matched: hits.length,
    ratio: names.length ? Number((hits.length / names.length).toFixed(3)) : null,
    hits,
    missing,
  };
}

function analyzeHtml(html) {
  return analyzeVisibleText(htmlToVisibleText(html), extractTitle(html));
}

// Contenido "relevante" para el scanner: se sacan los bloques de navegación,
// cabecera, pie, formularios y embeds, que cambian por banners/fechas/menús y
// ensucian el hash. No se intenta entender el HTML: solo reducir ruido.
// Versión 2 del hash; la 1 era el texto visible completo.
const RELEVANT_HASH_VERSION = 2;
const MAX_EXCERPT_CHARS = 12000;

function htmlToRelevantText(html) {
  const withoutChrome = String(html)
    .replace(/<(nav|header|footer|aside|form|dialog|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[a-z][^>]*\brole=["'](?:navigation|banner|contentinfo|search)["'][^>]*>[\s\S]*?<\/[a-z]+\s*>/gi, ' ');
  return htmlToVisibleText(withoutChrome);
}

function normalizeRelevantText(text) {
  return String(text ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
}

function hashRelevantText(text) {
  return crypto.createHash('sha256').update(normalizeRelevantText(text)).digest('hex');
}

// ---------------------------------------------------------------------------
// Candidatas a flyer (cartel) de la edición.
//
// El caso real: NOS Alive publica "NA27_Cartaz_Geral_EN-1-scaled.jpg" y el
// extractor de texto no la ve. "Cartaz" es "póster" en portugués, así que no
// alcanza con buscar "lineup". Además el año de la edición NO está en la carpeta
// de upload (el cartel 2027 vive en uploads/2026/11/), por eso se mira el nombre
// del archivo y el alt, nunca la ruta completa.
//
// Devuelve las mejores candidatas con score y motivos. El admin confirma una;
// esto solo sugiere. No se descarga ninguna imagen.
// ---------------------------------------------------------------------------
const FLYER_KEYWORDS = [
  'cartaz', 'cartel', 'poster', 'flyer', 'lineup', 'line up', 'affiche',
  'plakat', 'grilla', 'programme', 'programa',
];
const FLYER_SECONDARY_KEYWORDS = ['geral', 'diario', 'daily', 'official', 'oficial'];
const FLYER_EXCLUDE_KEYWORDS = [
  'logo', 'sponsor', 'partner', 'icon', 'favicon', 'sprite', 'blank',
  'pixel', 'avatar', 'thumb',
];
const MAX_FLYER_CANDIDATES = 8;

function attrMap(tag) {
  const attrs = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let match;
  while ((match = re.exec(tag)) !== null) {
    attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attrs;
}

function firstSrcsetUrl(value) {
  const first = String(value || '').split(',')[0] || '';
  return first.trim().split(/\s+/)[0] || '';
}

function basenameOf(url) {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split('/').filter(Boolean);
    return decodeURIComponent(parts[parts.length - 1] || '');
  } catch {
    return String(url || '').split('/').pop() || '';
  }
}

function hostOf(url) {
  try { return new URL(url).host.toLowerCase(); } catch { return ''; }
}

function isHttpImageUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function collectImageTags(html) {
  // Sacamos chrome que solo aporta logos/sponsors. Las ediciones viejas quedan,
  // pero el scoring por año las descarta.
  const withoutChrome = String(html)
    .replace(/<(nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');

  const found = [];
  const imgRe = /<img\b[^>]*>/gi;
  let match;
  while ((match = imgRe.exec(withoutChrome)) !== null) {
    const attrs = attrMap(match[0]);
    const src = attrs.src || attrs['data-src'] || attrs['data-lazy-src'] || firstSrcsetUrl(attrs.srcset);
    if (!src) continue;
    found.push({
      src: src.trim(),
      alt: attrs.alt || '',
      width: Number(attrs.width) || null,
      height: Number(attrs.height) || null,
    });
  }

  // background-image inline (algunos builders no usan <img>).
  const bgRe = /background(?:-image)?\s*:\s*url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi;
  while ((match = bgRe.exec(withoutChrome)) !== null) {
    found.push({ src: match[2].trim(), alt: '', width: null, height: null });
  }

  return found;
}

function scoreFlyerCandidate({ url, alt, width, height }, { pageUrl, year }) {
  const basename = basenameOf(url);
  const haystack = `${basename} ${alt}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const compact = haystack.replace(/[^a-z0-9]+/g, ' ');
  const reasons = [];

  if (FLYER_EXCLUDE_KEYWORDS.some((word) => compact.includes(word))) return null;

  let score = 0;
  const strong = FLYER_KEYWORDS.find((word) => compact.includes(word));
  if (strong) {
    score += 40;
    reasons.push(`nombre contiene "${strong}"`);
  }
  for (const word of FLYER_SECONDARY_KEYWORDS) {
    if (compact.includes(word)) {
      score += 12;
      reasons.push(`nombre contiene "${word}"`);
    }
  }
  if (!strong && !reasons.length) return null;

  if (year) {
    const yearText = String(year);
    const lastTwo = yearText.slice(-2);
    if (new RegExp(`(?:^|[^0-9])${yearText}(?:[^0-9]|$)`).test(haystack)) {
      score += 30;
      reasons.push(`año ${yearText} en el nombre`);
    } else if (new RegExp(`[a-z]{2,}${lastTwo}(?:[^0-9]|$)`).test(haystack)) {
      score += 20;
      reasons.push(`posible edición ${yearText} (${lastTwo})`);
    } else {
      // Un año 4 dígitos a ±1 del objetivo puede ser la fecha de upload
      // (uploads/2026/11 para la edición 2027), no una edición vieja: no se
      // penaliza. Más lejos sí es otra edición.
      const otherYear = (haystack.match(/(?:^|[^0-9])(20[0-9]{2})(?:[^0-9]|$)/) || [])[1];
      if (otherYear && otherYear !== yearText
        && Math.abs(Number(otherYear) - Number(yearText)) > 1) {
        score -= 60;
        reasons.push(`parece otra edición (${otherYear})`);
      }
      // El código de edición ("NA24", "PKP26") es más específico: cualquier
      // año distinto del objetivo es otra edición.
      const otherEdition = (haystack.match(/(?:^|[^a-z0-9])[a-z]{2,}(\d{2})(?:[^0-9]|$)/) || [])[1];
      if (otherEdition && otherEdition !== lastTwo) {
        score -= 45;
        reasons.push(`parece otra edición (${otherEdition})`);
      }
    }
  }

  if (/-\d{3,4}x\d{3,4}\./.test(basename)) {
    score -= 25;
    reasons.push('miniatura');
  }

  if (width && height && height > width) {
    score += 10;
    reasons.push('imagen vertical');
  }
  if ((width && width >= 800) || (height && height >= 1000)) {
    score += 8;
    reasons.push('imagen grande');
  }
  if (pageUrl) {
    const sameHost = hostOf(url) === hostOf(pageUrl);
    if (sameHost) score += 5;
    else score -= 10;
  }

  return score > 0 ? { url, score, reasons } : null;
}

function extractImageCandidates(html, { pageUrl = '', year = null } = {}) {
  const seen = new Set();
  const candidates = [];

  for (const image of collectImageTags(html)) {
    let url;
    try {
      url = new URL(image.src, pageUrl || undefined).toString();
    } catch {
      continue;
    }
    if (!isHttpImageUrl(url)) continue;
    const key = url.split('#')[0];
    if (seen.has(key)) continue;
    seen.add(key);

    const scored = scoreFlyerCandidate({ ...image, url: key }, { pageUrl, year });
    if (scored) candidates.push(scored);
  }

  return candidates
    .sort((a, b) => b.score - a.score || a.url.localeCompare(b.url))
    .slice(0, MAX_FLYER_CANDIDATES);
}

function analyzeRelevantContent(html) {
  const text = htmlToRelevantText(html);
  return {
    text: normalizeRelevantText(text).slice(0, MAX_EXCERPT_CHARS),
    hash: hashRelevantText(text),
    hashVersion: RELEVANT_HASH_VERSION,
  };
}

// Algunas webs cargan la grilla por JavaScript desde una API JSON (Parookaville:
// /search/artist?... devuelve { items: [...] }). El HTML de la página no tiene
// los nombres, así que para esas fuentes el sweep convierte el JSON en texto
// plano con los artistas separados por "·" (un separador que sobrevive a
// normalizeRelevantText, que colapsa espacios y saltos de línea).
// Devuelve null si el JSON no tiene una lista de artistas reconocible.
function jsonToRelevantText(bodyText) {
  let data;
  try { data = JSON.parse(String(bodyText ?? '')); } catch { return null; }
  const items = Array.isArray(data)
    ? data
    : (data && typeof data === 'object' && Array.isArray(data.items) ? data.items : null);
  if (!items || !items.length) return null;

  const names = [];
  const seen = new Set();
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const props = item.properties && typeof item.properties === 'object' ? item.properties : null;
    const raw = (props && (props.name || props.title)) || item.name || item.label || item.title;
    if (typeof raw !== 'string') continue;
    const name = raw.trim();
    if (!name) continue;
    const key = name.normalize('NFC').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  if (!names.length) return null;
  return `Line-Up · ${names.join(' · ')}`;
}

function analyzeRelevantJson(bodyText) {
  const text = jsonToRelevantText(bodyText);
  if (!text) return null;
  return {
    text: normalizeRelevantText(text).slice(0, MAX_EXCERPT_CHARS),
    hash: hashRelevantText(text),
    hashVersion: RELEVANT_HASH_VERSION,
  };
}

// Corrige el triage léxico con evidencia dura: cuántos artistas del catálogo
// aparecen en el texto. Un triage que dice "candidato" con 0/N artistas es un
// falso positivo (contenido por JavaScript, edición equivocada o página de
// aviso); una página sin palabras clave pero con artistas visibles es un falso
// negativo. Solo se aplica cuando hay lineup en el catálogo para comparar.
function refineTriageWithLineup(analysis, hits) {
  if (!hits || !hits.total || analysis.announcementOnly) return analysis;
  if (hits.matched === 0) return { ...analysis, triage: 'lineup_not_in_html' };
  if (hits.matched >= 3 && hits.ratio >= 0.2) return { ...analysis, triage: 'candidate_html' };
  return analysis;
}

// Separado de analyzeHtml para que un llamador que ya extrajo el texto visible
// (por ejemplo el sweep, que también compara artistas) no lo procese dos veces.
function analyzeVisibleText(visibleText, title = '') {
  const lowerText = visibleText.toLocaleLowerCase('en');
  const signals = [
    ['lineup', /\bline[ -]?up\b/],
    ['artists', /\bartists?\b/],
    ['artistas', /\bartistas?\b/],
    ['programme', /\bprogram(?:me|a)\b/],
    ['cartel', /\bcartel(?:a)?\b/],
    ['grilla', /\bgrilla\b/],
    ['acts', /\bacts?\b/],
    ['anuncio', /\b(?:announced|anunciad[oa]s?)\b/],
  ].filter(([, pattern]) => pattern.test(lowerText)).map(([name]) => name);
  const announcementOnly = /(?:line[ -]?up|artists?|artistas?|cartel|grilla)[\s\S]{0,100}(?:will be announced|announced later|to be announced|later this year|anunciar[aá]n|se anunciar[aá]|más adelante|próximamente)|(?:will be announced|announced later|to be announced|later this year|anunciar[aá]n|se anunciar[aá]|más adelante|próximamente)[\s\S]{0,100}(?:line[ -]?up|artists?|artistas?|cartel|grilla)/i.test(visibleText);
  let triage = 'generic_or_social';
  if (visibleText.length < 300) triage = 'possibly_js_or_blocked';
  else if (announcementOnly) triage = 'announcement_only';
  else if (signals.includes('lineup') && (signals.includes('artists') || signals.includes('artistas') || signals.includes('grilla') || signals.includes('cartel'))) {
    triage = 'candidate_html';
  } else if (signals.length) triage = 'needs_review';
  return {
    title,
    visibleTextLength: visibleText.length,
    visibleTextHash: crypto.createHash('sha256').update(`${title.normalize('NFC')}\n${visibleText}`).digest('hex'),
    lineupSignals: signals,
    announcementOnly,
    triage,
  };
}

module.exports = {
  MAX_EXCERPT_CHARS,
  MAX_FLYER_CANDIDATES,
  RELEVANT_HASH_VERSION,
  analyzeHtml, analyzeRelevantContent, analyzeRelevantJson, analyzeVisibleText, decodeHtmlEntities, extractTitle,
  extractImageCandidates, findLineupHits, hashRelevantText, htmlToRelevantText,
  htmlToVisibleText, jsonToRelevantText, normalizeForMatch, normalizeRelevantText, refineTriageWithLineup,
};
