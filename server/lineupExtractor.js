'use strict';

// Extractor con IA del radar de lineups (fase 4, paso 14).
//
// Toma una observación (el extracto de texto que el scanner guardó cuando
// cambió una fuente oficial) y le pide a un modelo un JSON con la grilla
// propuesta. **No escribe en la base y no publica nada**: devuelve datos
// validados para que `scripts/lineup-extract.js` decida qué persistir y para
// que el panel admin (paso 15) decida qué aprobar.
//
// Principio de diseño: el modelo es un lector, no una fuente de verdad.
// - Solo puede copiar nombres que estén en el texto; el prompt lo exige y el
//   validador descarta contradicciones (por ejemplo "unannounced" con artistas).
// - La normalización (acentos, duplicados, espacios) la hace este archivo.
// - Todo lo que no encaja en el esquema se rechaza con un error explícito; una
//   propuesta inválida se guarda como fallo visible y nunca se publica.

const crypto = require('crypto');

const { MAX_EXCERPT_CHARS, normalizeForMatch } = require('./lineupHtml');
const { parseDateRange } = require('./dateRange');
const { DEFAULT_MODEL, DEFAULT_PRICING } = require('./aiModels');

const EXTRACTION_SCHEMA_VERSION = 1;
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MAX_ARTISTS = 300;
const MAX_EVIDENCE = 5;
const MAX_UNCERTAINTY = 5;
const MAX_QUOTE_CHARS = 400;
const DEFAULT_MAX_COMPLETION_TOKENS = 8000;
// Umbral para el panel admin: por debajo, la propuesta se muestra pero no se
// ofrece para aprobación rápida. No bloquea nada por sí solo.
const MIN_CONFIDENCE_FOR_REVIEW = 0.6;

// Precio en USD por token. El modelo elegido en Admin -> IA trae su precio
// desde OpenRouter y se pasa como `pricing`; este es el fallback del modelo
// default (se mantiene igual para no cambiar los reportes históricos).
const PRICING_PER_TOKEN = DEFAULT_PRICING;

const LINEUP_STATUSES = ['confirmed', 'partial', 'unannounced'];
const TICKET_STATUSES = ['on_sale', 'presale', 'sold_out', 'coming_soon', 'not_mentioned'];

// Esquema que se manda como `response_format` (JSON Schema strict). El modelo
// no puede devolver texto libre: o cumple esto o la API rechaza la respuesta.
function proposalJsonSchema() {
  const isoDate = { type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
  return {
    type: 'object',
    additionalProperties: false,
    required: [
      'lineup_status', 'artists', 'dates_text', 'lineup_announcement',
      'tickets', 'page_edition_year', 'evidence', 'confidence', 'uncertainty',
    ],
    properties: {
      lineup_status: { type: 'string', enum: LINEUP_STATUSES },
      artists: {
        type: 'array',
        maxItems: MAX_ARTISTS,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'day'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 200 },
            day: isoDate,
          },
        },
      },
      dates_text: { type: ['string', 'null'], maxLength: 200 },
      lineup_announcement: {
        type: 'object',
        additionalProperties: false,
        required: ['announced_at', 'quote'],
        properties: {
          announced_at: isoDate,
          quote: { type: ['string', 'null'], maxLength: MAX_QUOTE_CHARS },
        },
      },
      tickets: {
        type: 'object',
        additionalProperties: false,
        required: ['status', 'on_sale_at', 'quote'],
        properties: {
          status: { type: 'string', enum: TICKET_STATUSES },
          on_sale_at: isoDate,
          quote: { type: ['string', 'null'], maxLength: MAX_QUOTE_CHARS },
        },
      },
      page_edition_year: { type: ['integer', 'null'], minimum: 1990, maximum: 2100 },
      evidence: {
        type: 'array',
        maxItems: MAX_EVIDENCE,
        items: { type: 'string', minLength: 1, maxLength: MAX_QUOTE_CHARS },
      },
      confidence: { type: 'number', minimum: 0, maximum: 1 },
      uncertainty: {
        type: 'array',
        maxItems: MAX_UNCERTAINTY,
        items: { type: 'string', minLength: 1, maxLength: 300 },
      },
    },
  };
}

const SYSTEM_PROMPT = `Sos un extractor de grillas de festivales de música. Recibís el texto visible de una página oficial y devolvés una propuesta estructurada.

Reglas estrictas:
1. Copiá los nombres de artistas EXACTAMENTE como aparecen en el texto. No traduzcas, no corrijas la ortografía, no completes nombres y nunca agregues artistas que conozcas de memoria pero que no estén en el texto.
2. Si el texto no lista artistas (por ejemplo "próximamente", "lineup coming soon", "stay tuned"), devolvé lineup_status "unannounced" y artists [].
   OJO: varias webs (por ejemplo los Lollapalooza) muestran la grilla como imagen/flyer. Que no aparezcan nombres en el texto NO prueba que el lineup no esté anunciado. Si el texto menciona la grilla ("Conheça o line-up", "line-up por dia", etc.) pero no trae nombres, o si el catálogo ya tiene artistas, no afirmes "unannounced" con seguridad: bajá la confianza y agregá en "uncertainty" que la grilla puede estar en una imagen/flyer no legible. Reservá "unannounced" para cuando el texto diga explícitamente que la grilla todavía no se anunció.
3. Usá "partial" si el texto indica que el cartel no está cerrado ("primera ola", "fase 1", "más artistas por confirmar", "más nombres pronto"). Usá "confirmed" solo si la página presenta la grilla como completa.
4. El campo "day" (YYYY-MM-DD) solo se completa si el texto asocia explícitamente ese artista a una fecha. Si no, null. No deduzcas el día por posición en la lista.
5. lineup_announcement.announced_at solo si el texto declara cuándo se anuncia la grilla (por ejemplo "el lineup se anuncia el 5 de noviembre"). Si no, null. "quote" es la frase textual que lo dice.
6. tickets describe solo lo que dice el texto sobre entradas. Si no menciona entradas, status "not_mentioned", on_sale_at null y quote null. No interpretes "próximamente" como venta activa.
7. page_edition_year es el año de la edición que muestra la página, si surge del texto o del título. Si no es claro, null.
8. evidence: entre 1 y 5 citas cortas y TEXTUALES que justifiquen el estado y los artistas. No parafrasees.
9. confidence: número entre 0 y 1 según qué tan inequívoco es el texto.
10. uncertainty: dudas concretas y breves (por ejemplo "el cartel parece de la edición anterior").
11. dates_text: copiá el rango de fechas tal como aparece en el texto ("13-15.05.2027", "13-15 Mayo 2027", "June 11-13, 2027"). No lo traduzcas ni lo reformatees. Si el texto no trae fechas, null. La interpretación a fechas reales la hace el código, no vos.
12. Devolvé únicamente el JSON del esquema. Sin markdown, sin explicaciones, sin comentarios.

Forma exacta de la respuesta (todas las claves son obligatorias):
{"lineup_status":"confirmed|partial|unannounced","artists":[{"name":"texto","day":"YYYY-MM-DD o null"}],"dates_text":"texto o null","lineup_announcement":{"announced_at":"YYYY-MM-DD o null","quote":"texto o null"},"tickets":{"status":"on_sale|presale|sold_out|coming_soon|not_mentioned","on_sale_at":"YYYY-MM-DD o null","quote":"texto o null"},"page_edition_year":2027,"evidence":["cita textual"],"confidence":0.9,"uncertainty":["duda"]}`;

function truncate(value, max) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function cleanArtistName(value) {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .replace(/^[\s•·*|]+/, '')
    .replace(/[\s,;•·|]+$/, '')
    .trim()
    .slice(0, 200);
}

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// Año de la edición del catálogo: las fechas estructuradas mandan; si faltan,
// se busca un año de 4 dígitos en el texto libre de `dates`.
function targetYearOf(festival = {}) {
  const startsOn = festival.startsOn || festival.starts_on || null;
  if (startsOn) {
    const year = Number(String(startsOn).slice(0, 4));
    if (Number.isInteger(year) && year > 1990) return year;
  }
  const match = String(festival.dates || '').match(/\b(19|20)\d{2}\b/);
  return match ? Number(match[0]) : null;
}

function buildPrompt({ festival, observation, maxExcerptChars = MAX_EXCERPT_CHARS }) {
  const lineup = Array.isArray(festival.lineup) ? festival.lineup : [];
  const targetYear = targetYearOf(festival);
  const sample = lineup.slice(0, 15).join(', ');
  const excerpt = truncate(observation.excerpt || '', maxExcerptChars);
  const context = [
    `Festival: ${festival.name || festival.id}`,
    festival.city || festival.country ? `Ubicación: ${[festival.city, festival.country].filter(Boolean).join(', ')}` : null,
    `Edición del catálogo: ${targetYear || 'año desconocido'}${festival.dates ? ` (${festival.dates})` : ''}`,
    `Estado actual en el catálogo: ${festival.lineupStatus || festival.lineup_status || 'desconocido'}`,
    `Artistas ya guardados en el catálogo: ${lineup.length}${sample ? ` (${sample}${lineup.length > 15 ? ', …' : ''})` : ''}`,
    `URL de la fuente: ${observation.sourceUrl || observation.source_url || ''}`,
    observation.title ? `Título de la página: ${observation.title}` : null,
  ].filter(Boolean);

  const userContent = [
    ...context,
    '',
    '--- TEXTO VISIBLE DE LA PÁGINA ---',
    excerpt || '(vacío)',
    '--- FIN DEL TEXTO ---',
  ].join('\n');

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: userContent },
  ];
}

// ---------------------------------------------------------------------------
// Extracción desde el flyer (imagen).
// ---------------------------------------------------------------------------
//
// Mismo esquema y misma validación que la extracción de texto; solo cambia la
// entrada: en vez de un extracto de página se manda la URL del cartel como
// `image_url`. El modelo ya acepta imagen (DeepSeek V4.1 Flash, input text+image).
//
// No descarga la imagen: OpenRouter la pide. La URL viene de `festivals.flyer`,
// que el admin confirmó a mano. Esto NO publica nada: devuelve una propuesta que
// sigue el mismo circuito de revisión (Admin → Propuestas de lineup).

const FLYER_INSTRUCTION = [
  'La imagen adjunta es el cartel/flyer oficial de la edición.',
  'Transcribí los nombres de artistas que se ven en la imagen, agrupados por día si el cartel los separa.',
  'No inventes ni completes nombres que no estén escritos. Si el cartel dice "and many more to be announced", usá lineup_status "partial".',
  'En dates_text copiá el rango de fechas tal como está impreso en el cartel. Si el año de la edición aparece abreviado (por ejemplo "\'27"), completalo al año de cuatro dígitos (2027); no agregues años que el cartel no indique.',
].join(' ');

// Normaliza `dates_text` de un flyer para que el parser determinístico pueda
// compararlo: los carteles usan separadores tipográficos ("8·9·10 JUL") y a
// veces omiten el año porque ya está en el logo ("NOS alive '27"). No inventa:
// usa el año de la edición del catálogo y solo si el texto no trae uno.
function normalizeFlyerDatesText(datesText, targetYear) {
  if (typeof datesText !== 'string') return datesText;
  const text = datesText.trim();
  if (!text || !targetYear) return text;
  if (/\b(19|20)\d{2}\b/.test(text)) return text;
  const normalized = text.replace(/[·•]/g, '-').replace(/\s+/g, ' ').trim();
  return `${normalized} ${targetYear}`;
}

function flyerSeenHash(festival, imageUrl) {
  return crypto.createHash('sha256')
    .update(`flyer:${festival.id || festival.festivalId || ''}:${imageUrl}`)
    .digest('hex');
}

function buildFlyerPrompt({ festival, imageUrl }) {
  const lineup = Array.isArray(festival.lineup) ? festival.lineup : [];
  const targetYear = targetYearOf(festival);
  const sample = lineup.slice(0, 15).join(', ');
  const context = [
    `Festival: ${festival.name || festival.id}`,
    festival.city || festival.country ? `Ubicación: ${[festival.city, festival.country].filter(Boolean).join(', ')}` : null,
    `Edición del catálogo: ${targetYear || 'año desconocido'}${festival.dates ? ` (${festival.dates})` : ''}`,
    `Estado actual en el catálogo: ${festival.lineupStatus || festival.lineup_status || 'desconocido'}`,
    `Artistas ya guardados en el catálogo: ${lineup.length}${sample ? ` (${sample}${lineup.length > 15 ? ', …' : ''})` : ''}`,
    FLYER_INSTRUCTION,
  ].filter(Boolean);

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: [
        { type: 'text', text: context.join('\n') },
        { type: 'image_url', image_url: { url: imageUrl } },
      ],
    },
  ];
}

async function extractFromFlyer({
  festival, imageUrl, apiKey, model = DEFAULT_MODEL, pricing, fetchImpl,
  timeoutMs = 60000,
} = {}) {
  if (!imageUrl) throw new Error('El festival no tiene flyer confirmado.');

  // Observación sintética: no hay una fila en lineup_source_observations porque
  // no hubo un cambio de texto. El hash del flyer es estable por festival+URL y
  // es lo que hace idempotente la propuesta.
  const observation = {
    id: null,
    sourceUrl: imageUrl,
    seenHash: flyerSeenHash(festival, imageUrl),
    hashVersion: 0,
    title: `${festival.name || festival.id} — flyer`,
    excerpt: '',
  };

  const messages = buildFlyerPrompt({ festival, imageUrl });
  const response = await requestProposal({ apiKey, model, messages, fetchImpl, timeoutMs });
  const validation = validateExtraction(response.extraction, { festival, observation });
  const usage = estimateCost(response.usage, pricing);
  const warnings = [...validation.warnings];
  if (response.format === 'json_object') {
    warnings.push('El proveedor no aceptó el esquema estricto: se usó json_object.');
  }

  // El panel compara fechas interpretadas. Un flyer sin año ("8·9·10 JUL")
  // quedaría "sin interpretar"; se completa con el año de la edición.
  if (validation.ok && validation.proposal) {
    const original = validation.proposal.datesText;
    validation.proposal.datesText = normalizeFlyerDatesText(
      original,
      validation.proposal.targetYear || targetYearOf(festival),
    );
    if (validation.proposal.datesText !== original) {
      warnings.push(`dates_text normalizado para comparar: "${original}" → "${validation.proposal.datesText}".`);
    }
  }

  const record = buildProposalRecord({
    festival,
    observation,
    proposal: validation.ok ? validation.proposal : null,
    model: response.model || model,
    error: validation.ok ? null : validation.errors.join(' '),
  });

  return {
    ok: validation.ok,
    record,
    proposal: validation.proposal,
    // Un flyer ya aprobado no debería generar otra propuesta si no cambió nada.
    unchanged: validation.ok ? isUnchangedProposal(validation.proposal, festival) : false,
    errors: validation.errors,
    warnings,
    usage,
    model: response.model || model,
    format: response.format,
    observation,
  };
}

function stripFences(content) {
  return String(content)
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
}

// Convierte la respuesta cruda de OpenRouter en la extracción. Falla fuerte y
// con un mensaje corto: el CLI lo guarda como `extraction_error`.
function parseCompletion(body) {
  const choice = body && Array.isArray(body.choices) ? body.choices[0] : null;
  if (!choice) throw new Error('La respuesta del modelo no trae choices.');
  if (choice.finish_reason === 'length') {
    throw new Error('La respuesta se cortó por el límite de tokens.');
  }
  if (choice.finish_reason === 'content_filter') {
    throw new Error('El proveedor filtró la respuesta.');
  }
  const message = choice.message || {};
  if (message.refusal) throw new Error(`El modelo rechazó la extracción: ${truncate(message.refusal, 200)}`);
  let content = message.content;
  if (Array.isArray(content)) content = content.map((part) => (part && part.text) || '').join('');
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('La respuesta del modelo está vacía.');
  }
  let extraction;
  try {
    extraction = JSON.parse(stripFences(content));
  } catch {
    throw new Error('El contenido devuelto no es JSON válido.');
  }
  return {
    extraction,
    usage: body.usage || null,
    model: body.model || null,
    finishReason: choice.finish_reason || null,
  };
}

// Valida la extracción contra el contrato que espera la DB. Devuelve
// `{ ok, errors, warnings, proposal }`; con `ok === false` no se persiste una
// propuesta utilizable, solo el fallo.
function validateExtraction(raw, { festival = {}, observation = {} } = {}) {
  const errors = [];
  const warnings = [];
  const fail = (message) => { errors.push(message); };

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['La extracción no es un objeto.'], warnings, proposal: null };
  }

  const lineupStatus = raw.lineup_status;
  if (!LINEUP_STATUSES.includes(lineupStatus)) {
    fail(`lineup_status inválido: ${JSON.stringify(lineupStatus)}.`);
  }

  const rawArtists = Array.isArray(raw.artists) ? raw.artists : null;
  if (!rawArtists) fail('artists debe ser un array.');
  if (rawArtists && rawArtists.length > MAX_ARTISTS) {
    fail(`artists supera el máximo de ${MAX_ARTISTS} nombres (${rawArtists.length}).`);
  }

  const artists = [];
  const seen = new Set();
  let duplicates = 0;
  let discarded = 0;
  for (const entry of rawArtists || []) {
    if (!entry || typeof entry !== 'object') { discarded += 1; continue; }
    const name = cleanArtistName(entry.name);
    if (!name) { discarded += 1; continue; }
    const day = entry.day ?? null;
    if (day !== null && !isValidIsoDate(day)) {
      fail(`Fecha inválida para "${name}": ${JSON.stringify(day)}.`);
      continue;
    }
    const key = normalizeForMatch(name);
    if (!key) { discarded += 1; continue; }
    if (seen.has(key)) { duplicates += 1; continue; }
    seen.add(key);
    artists.push({ name, day });
  }
  if (duplicates) warnings.push(`${duplicates} artistas duplicados descartados.`);
  if (discarded) warnings.push(`${discarded} entradas de artistas vacías descartadas.`);

  // Contradicciones que no se pueden publicar ni revisar con sentido.
  if (lineupStatus === 'unannounced' && artists.length > 0) {
    fail('lineup_status "unannounced" con artistas: el modelo se contradice.');
  }
  if ((lineupStatus === 'confirmed' || lineupStatus === 'partial') && artists.length === 0) {
    fail(`lineup_status "${lineupStatus}" sin artistas: propuesta vacía.`);
  }

  const datesText = raw.dates_text == null ? null : truncate(String(raw.dates_text).trim(), 200) || null;

  const announcement = raw.lineup_announcement && typeof raw.lineup_announcement === 'object'
    ? raw.lineup_announcement : {};
  const announcedAt = announcement.announced_at ?? null;
  if (announcedAt !== null && !isValidIsoDate(announcedAt)) {
    fail(`lineup_announcement.announced_at inválido: ${JSON.stringify(announcedAt)}.`);
  }
  const announcementQuote = announcement.quote == null
    ? null : truncate(String(announcement.quote).trim(), MAX_QUOTE_CHARS) || null;

  const tickets = raw.tickets && typeof raw.tickets === 'object' ? raw.tickets : {};
  const ticketStatus = tickets.status ?? 'not_mentioned';
  if (!TICKET_STATUSES.includes(ticketStatus)) {
    fail(`tickets.status inválido: ${JSON.stringify(ticketStatus)}.`);
  }
  const ticketsOnSaleAt = tickets.on_sale_at ?? null;
  if (ticketsOnSaleAt !== null && !isValidIsoDate(ticketsOnSaleAt)) {
    fail(`tickets.on_sale_at inválido: ${JSON.stringify(ticketsOnSaleAt)}.`);
  }
  const ticketsQuote = tickets.quote == null
    ? null : truncate(String(tickets.quote).trim(), MAX_QUOTE_CHARS) || null;
  if (ticketStatus === 'not_mentioned' && (ticketsOnSaleAt || ticketsQuote)) {
    warnings.push('tickets.status "not_mentioned" con datos de venta: se ignoran las fechas.');
  }

  const pageEditionYear = raw.page_edition_year == null ? null : Number(raw.page_edition_year);
  if (pageEditionYear !== null && (!Number.isInteger(pageEditionYear) || pageEditionYear < 1990 || pageEditionYear > 2100)) {
    fail(`page_edition_year inválido: ${JSON.stringify(raw.page_edition_year)}.`);
  }

  const evidence = (Array.isArray(raw.evidence) ? raw.evidence : [])
    .filter((item) => typeof item === 'string' && item.trim())
    .slice(0, MAX_EVIDENCE)
    .map((item) => truncate(item.trim(), MAX_QUOTE_CHARS));
  if (artists.length > 0 && evidence.length === 0) {
    fail('Sin evidencia textual para una propuesta con artistas.');
  }

  const confidence = typeof raw.confidence === 'number' ? raw.confidence : Number.NaN;
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    fail(`confidence inválida: ${JSON.stringify(raw.confidence)}.`);
  }

  const uncertainty = (Array.isArray(raw.uncertainty) ? raw.uncertainty : [])
    .filter((item) => typeof item === 'string' && item.trim())
    .slice(0, MAX_UNCERTAINTY)
    .map((item) => truncate(item.trim(), 300));

  const targetYear = targetYearOf(festival);
  const editionMatchesTarget = pageEditionYear === null || targetYear === null
    ? null : pageEditionYear === targetYear;
  if (editionMatchesTarget === false) {
    warnings.push(`La página muestra la edición ${pageEditionYear} y el catálogo es ${targetYear}.`);
  }
  if (Number.isFinite(confidence) && confidence < MIN_CONFIDENCE_FOR_REVIEW) {
    warnings.push(`Confianza baja (${confidence}).`);
  }

  if (errors.length) {
    return { ok: false, errors, warnings, proposal: null };
  }

  return {
    ok: true,
    errors,
    warnings,
    proposal: {
      lineupStatus,
      artists,
      datesText,
      lineupAnnouncement: { announcedAt, quote: announcementQuote },
      tickets: {
        status: ticketStatus,
        onSaleAt: ticketStatus === 'not_mentioned' ? null : ticketsOnSaleAt,
        quote: ticketStatus === 'not_mentioned' ? null : ticketsQuote,
      },
      pageEditionYear,
      editionMatchesTarget,
      targetYear,
      evidence,
      confidence,
      uncertainty,
      observationId: observation.id ?? null,
    },
  };
}

// Compara una extracción válida contra el catálogo y responde si no hay nada
// nuevo que publicar (lineup, fechas, entradas y anuncio). El workflow la usa
// para consumir la observación sin crear una propuesta cuando un cambio de la
// página fue solo marketing (por ejemplo un banner de Black Friday). El panel
// admin no se toca: si el extractor no crea propuesta, no hay nada que revisar.
//
// Es deliberadamente conservadora: ante cualquier dato que no se pueda comparar
// (fechas sin interpretar, edición distinta, aviso de anuncio) devuelve `false`
// y la propuesta se crea. La incertidumbre del modelo no bloquea la supresión:
// si el lineup, las fechas y las entradas son iguales, no hay nada que publicar.
// El caso "la grilla podría estar en una imagen" sigue cubierto por las
// candidatas a flyer, que se guardan aparte.
function normalizeArtistKeys(names) {
  const keys = new Set();
  for (const entry of Array.isArray(names) ? names : []) {
    const raw = typeof entry === 'string' ? entry : entry && entry.name;
    const key = normalizeForMatch(cleanArtistName(raw));
    if (key) keys.add(key);
  }
  return keys;
}

function sameArtistSet(proposalArtists, catalogLineup) {
  const proposed = normalizeArtistKeys(proposalArtists);
  const current = normalizeArtistKeys(catalogLineup);
  if (proposed.size !== current.size) return false;
  for (const key of proposed) {
    if (!current.has(key)) return false;
  }
  return true;
}

function toIsoDay(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    // pg devuelve DATE como Date a medianoche local. Usar los componentes
    // locales evita correr el día en zonas horarias positivas (UTC+).
    const mm = String(value.getMonth() + 1).padStart(2, '0');
    const dd = String(value.getDate()).padStart(2, '0');
    return `${value.getFullYear()}-${mm}-${dd}`;
  }
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
}

function isUnchangedProposal(proposal, festival = {}) {
  if (!proposal || typeof proposal !== 'object') return false;
  // Una página de otra edición siempre se muestra: el admin tiene que verla.
  if (proposal.editionMatchesTarget === false) return false;

  const catalogStatus = festival.lineupStatus ?? festival.lineup_status ?? null;
  if ((proposal.lineupStatus ?? null) !== catalogStatus) return false;

  const catalogLineup = Array.isArray(festival.lineup) ? festival.lineup : [];
  if (!sameArtistSet(proposal.artists, catalogLineup)) return false;

  // Si la propuesta trae texto de fechas, tiene que interpretarse igual que el
  // catálogo. Sin texto de fechas no hay cambio que publicar.
  if (proposal.datesText) {
    const proposed = parseDateRange(proposal.datesText);
    const catalog = parseDateRange(festival.dates || '');
    const catalogStarts = toIsoDay(festival.startsOn ?? festival.starts_on) || catalog.startsOn;
    const catalogEnds = toIsoDay(festival.endsOn ?? festival.ends_on) || catalog.endsOn;
    if (!proposed.startsOn || !proposed.endsOn || !catalogStarts || !catalogEnds) return false;
    if (proposed.startsOn !== catalogStarts || proposed.endsOn !== catalogEnds) return false;
  }

  // `not_mentioned` (o la ausencia de dato) nunca pisa el catálogo (ver
  // approveLineupProposal), así que tampoco cuenta como cambio.
  const proposedTickets = proposal.tickets || {};
  const proposedStatus = proposedTickets.status || null;
  const hasTicketInfo = Boolean(proposedStatus) && proposedStatus !== 'not_mentioned';
  const catalogTickets = festival.tickets && typeof festival.tickets === 'object'
    ? festival.tickets.status
    : (festival.ticketsStatus ?? festival.tickets_status ?? null);
  if (hasTicketInfo && proposedStatus !== (catalogTickets || null)) return false;

  if (hasTicketInfo && proposedTickets.onSaleAt) {
    const catalogOnSaleAt = festival.tickets && typeof festival.tickets === 'object'
      ? festival.tickets.onSaleAt
      : (festival.ticketsOnSaleAt ?? festival.tickets_on_sale_at ?? null);
    if (toIsoDay(proposedTickets.onSaleAt) !== toIsoDay(catalogOnSaleAt)) return false;
  }

  // Un aviso de fecha de anuncio es información nueva para el admin.
  const announcement = proposal.lineupAnnouncement || {};
  if (announcement.announcedAt || announcement.quote) return false;

  return true;
}

function estimateCost(usage, pricing = PRICING_PER_TOKEN) {
  if (!usage) return null;
  const rates = pricing && typeof pricing === 'object' ? pricing : {};
  const promptRate = Number.isFinite(Number(rates.prompt)) ? Number(rates.prompt) : PRICING_PER_TOKEN.prompt;
  const completionRate = Number.isFinite(Number(rates.completion)) ? Number(rates.completion) : PRICING_PER_TOKEN.completion;
  const cacheRate = Number.isFinite(Number(rates.cacheRead)) ? Number(rates.cacheRead) : PRICING_PER_TOKEN.cacheRead;
  const prompt = Number(usage.prompt_tokens) || 0;
  const completion = Number(usage.completion_tokens) || 0;
  const cached = Number(usage.prompt_tokens_details?.cached_tokens ?? usage.cache_read_input_tokens) || 0;
  const billablePrompt = Math.max(prompt - cached, 0);
  const cost = billablePrompt * promptRate
    + cached * cacheRate
    + completion * completionRate;
  return {
    promptTokens: prompt,
    completionTokens: completion,
    cachedTokens: cached,
    totalTokens: prompt + completion,
    costUsd: Number(cost.toFixed(6)),
  };
}

// Llamada a OpenRouter. `fetchImpl` es inyectable para testear sin red.
//
// El formato preferido es `json_schema` con `strict: true`: la API rechaza la
// respuesta si no cumple el esquema. Si el proveedor no lo soporta (400
// mencionando response_format/structured), se reintenta una vez con
// `json_object`; el esquema también está escrito en el system prompt para que
// el modelo sepa qué forma devolver en ese caso. La validación de código es la
// misma en los dos caminos: nunca se confía en el formato para validar.
const STRICT_FORMAT = {
  type: 'json_schema',
  json_schema: { name: 'lineup_proposal', strict: true, schema: proposalJsonSchema() },
};
const JSON_OBJECT_FORMAT = { type: 'json_object' };

async function sendRequest({ apiKey, fetchImpl, body, timeoutMs }) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetchImpl(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'X-Title': 'Festival Match Radar',
        'HTTP-Referer': 'https://festivalmatch.vercel.app',
      },
      body: JSON.stringify(body),
      signal: controller ? controller.signal : undefined,
    });
    const text = await response.text();
    if (!response.ok) {
      const error = new Error(`OpenRouter respondió ${response.status}: ${truncate(text, 300)}`);
      error.status = response.status;
      throw error;
    }
    let parsed;
    try { parsed = JSON.parse(text); } catch {
      throw new Error('OpenRouter devolvió una respuesta que no es JSON.');
    }
    return parseCompletion(parsed);
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error(`OpenRouter no respondió en ${Math.round(timeoutMs / 1000)} s.`);
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function requestProposal({
  apiKey, model = DEFAULT_MODEL, messages, fetchImpl = globalThis.fetch,
  timeoutMs = 120000, maxCompletionTokens = DEFAULT_MAX_COMPLETION_TOKENS,
} = {}) {
  if (!apiKey) throw new Error('Falta OPENROUTER_API_KEY en el entorno.');
  if (typeof fetchImpl !== 'function') throw new Error('No hay fetch disponible en este runtime.');

  const body = {
    model,
    messages,
    temperature: 0,
    max_completion_tokens: maxCompletionTokens,
    response_format: STRICT_FORMAT,
  };
  try {
    const result = await sendRequest({ apiKey, fetchImpl, body, timeoutMs });
    return { ...result, format: 'json_schema' };
  } catch (error) {
    const unsupported = error && error.status === 400
      && /response_format|json_schema|structured/i.test(error.message);
    if (!unsupported) throw error;
    const result = await sendRequest({
      apiKey, fetchImpl, timeoutMs, body: { ...body, response_format: JSON_OBJECT_FORMAT },
    });
    return { ...result, format: 'json_object' };
  }
}

// Arma la fila que va a `lineup_proposals`. Se separa de la persistencia para
// poder testear el mapeo sin base de datos.
function buildProposalRecord({ festival, observation, proposal, model, schemaVersion = EXTRACTION_SCHEMA_VERSION, error = null }) {
  if (error) {
    return {
      festivalId: festival.id,
      observationId: observation.id ?? null,
      sourceUrl: observation.sourceUrl || observation.source_url || '',
      seenHash: observation.seenHash || observation.seen_hash || '',
      hashVersion: observation.hashVersion || observation.hash_version || 0,
      model,
      schemaVersion,
      lineupStatus: null,
      artistsCount: 0,
      confidence: null,
      payload: {},
      extractionError: truncate(error, 500),
    };
  }
  return {
    festivalId: festival.id,
    observationId: observation.id ?? null,
    sourceUrl: observation.sourceUrl || observation.source_url || '',
    seenHash: observation.seenHash || observation.seen_hash || '',
    hashVersion: observation.hashVersion || observation.hash_version || 0,
    model,
    schemaVersion,
    lineupStatus: proposal.lineupStatus,
    artistsCount: proposal.artists.length,
    confidence: proposal.confidence,
    payload: proposal,
    extractionError: null,
  };
}

module.exports = {
  DEFAULT_MAX_COMPLETION_TOKENS,
  DEFAULT_MODEL,
  EXTRACTION_SCHEMA_VERSION,
  LINEUP_STATUSES,
  MAX_ARTISTS,
  MIN_CONFIDENCE_FOR_REVIEW,
  OPENROUTER_URL,
  PRICING_PER_TOKEN,
  SYSTEM_PROMPT,
  TICKET_STATUSES,
  buildFlyerPrompt,
  buildPrompt,
  buildProposalRecord,
  cleanArtistName,
  estimateCost,
  extractFromFlyer,
  flyerSeenHash,
  isValidIsoDate,
  isUnchangedProposal,
  normalizeFlyerDatesText,
  parseCompletion,
  proposalJsonSchema,
  requestProposal,
  sendRequest,
  targetYearOf,
  validateExtraction,
};
