# Festival Match — AGENTS.md

Instrucciones persistentes para cualquier sesión de AI (o persona) que trabaje en este repo.
**Actualizar el checklist de migración al avanzar.** Es la única fuente de verdad del estado del proyecto.

### Selector de modelo de IA para el radar (22/12/2026)

- [x] **Problema:** el modelo de extracción estaba fijo en `DEFAULT_MODEL` (`deepseek/deepseek-v4.1-flash-1017`) en `server/lineupExtractor.js`; cambiarlo requería editar código/deploy (y el workflow semanal no pasaba `--model`).
- [x] `migrations/031_app_settings.sql` (aplicada en Supabase 22/12/2026): tabla `public.app_settings (key, value JSONB, updated_at, updated_by)` con RLS sin policies y sin permisos para `anon`/`authenticated`. Aditiva; la lectura tolera que falte.
- [x] `server/aiModels.js`: catálogo dinámico desde `https://openrouter.ai/api/v1/models` (público, sin key), cacheado 10 min por instancia, filtrado a modelos con visión (`input_modalities` incluye `image`) y `response_format`. Incluye `DEFAULT_MODEL`, `DEFAULT_PRICING` y normalización de precios por token.
- [x] `server/aiSettings.js`: guarda/lee/resetea el modelo en `app_settings` (key `ai_model`, valor `{ model, label, pricing }`). Prioridad: `--model` del CLI > panel > `LINEUP_AI_MODEL` > default.
- [x] Consumidores: `scripts/lineup-extract.js` (workflow semanal), `scripts/festival-facts.js` y `POST /api/admin/festivals/:id/extract-flyer-lineup` leen el modelo elegido; `estimateCost` acepta el precio del modelo elegido (fallback al histórico).
- [x] Endpoints admin (requireAuth + requireAdmin): `GET /api/admin/ai-model` (estado, fallback, hasKey), `GET /api/admin/ai-models` (catálogo cacheado; `?refresh=1`), `PATCH /api/admin/ai-model` (valida contra el catálogo), `DELETE /api/admin/ai-model` (vuelve al fallback).
- [x] Admin: nuevo tab **IA** con modelo activo/origen/precio, buscador y lista de modelos compatibles, guardar y volver al default. Sin key: aviso visible (no se expone).
- [x] Tests: `npm run test:ai` (catálogo, caché, prioridad, fallback, `app_settings`, costo con precio de 1214); pasa el resto de la suite. `test:dates` tiene una falla previa no relacionada (falta fixture para "30 Julio - 1 Agosto 2027").
- [ ] **Pendiente después del deploy:** elegir `deepseek/deepseek-v4.1-flash-1214` en Admin -> IA y guardar (la tabla quedó vacía: sigue el default 1017 hasta que se guarde).

### Radar de lineups — fuentes JSON (22/12/2026)

- [x] Parookaville carga la grilla por JS desde `https://www.parookaville.com/search/artist?region=GB&language=en&page=1&limit=120&preFilter%5B%5D=festival-17` (48 artistas). El HTML de `/en/line-up` solo tiene "Line-Up so far · Subject to changes."; por eso la propuesta 51 quedó como error de extracción (`partial` sin artistas) y se rechazó.
- [x] `server/lineupHtml.js`: `jsonToRelevantText()` / `analyzeRelevantJson()` convierten respuestas `application/json` con `items` de artistas en texto `Line-Up · Nombre · Nombre…` (separador `·` para que sobreviva a `normalizeRelevantText`) y calculan el mismo hash relevante v2.
- [x] `scripts/lineup-sweep.js`: si `contentType === 'application/json'` usa el analizador JSON; no busca candidatas a flyer en JSON. Tests nuevos en `npm run test:sweep` (extracción, hash estable, `scanRows` con JSON).
- [x] Propuesta 54 aprobada a mano (48 artistas, `partial`, sin tocar fechas ni entradas) porque el radar todavía no leía la API.
- [x] `migrations/030_parookaville_json_source.sql`: cambia `lineup_source_url` de Parookaville a la API y resetea la línea base de `festival_source_checks`. **Aplicada en Supabase el 22/12/2026** después del push/deploy. Dry run posterior: 48/48 artistas en texto, `candidate_html`, hash guardado como línea base en la próxima corrida.
- [ ] **Idea futura (no empezada): nota por festival para el extractor.** Campo tipo `festivals.lineup_source_note` editable en el admin y concatenado al prompt del extractor (no reemplaza al system prompt). Ejemplos: "la grilla está solo en el flyer", "dice Line-Up so far → partial", "la página muestra la edición anterior", "fechas en DD.MM". Aclaración: ayuda a interpretar lo que hay en el texto, pero no inventa artistas que no están en la fuente; para fuentes que cargan por JS la solución es la URL correcta (como Parookaville 030) o visión.

### Radar de lineups — propuestas sin cambios (07/12/2026)

- [x] **Bug de fechas corregido:** `server/dateRange.js` ahora interpreta dos fines de semana
      con el mes primero, `May 14-16 & 21-23, 2027` (formato de EDC Las Vegas). Antes devolvía
      `null` y el panel mostraba "(no se pudo interpretar automáticamente)" para una fecha
      idéntica a la del catálogo (`14-16 & 21-23 Mayo 2027`). `datesChanged` pasa a `false` y el
      panel ya no ofrece actualizar fechas. Casos nuevos en `npm run test:dates`.
- [x] **No se crean propuestas que no cambian nada.** `isUnchangedProposal()` en
      `server/lineupExtractor.js` compara la extracción contra el catálogo: estado del lineup,
      artistas (sin importar orden ni acentos), fechas interpretadas, entradas (ignora
      `not_mentioned`) y aviso de anuncio. Si todo es igual, el CLI no inserta en
      `lineup_proposals`, marca la observación como procesada y lo reporta como "sin cambios".
      Aplica a `lineup-extract.js` y al botón "Extraer flyer" (la API responde `unchanged: true`
      y el panel avisa; no se crea propuesta).
- [x] **Por qué:** un cambio de marketing (banner de Black Friday → "PASSES ON SALE NOW!") cambia
      el hash del texto visible y generaba una propuesta idéntica al catálogo. El caso real fue
      EDC Las Vegas (propuesta 29, rechazada): `unannounced`/0 artistas, mismas fechas y
      `on_sale` ya publicado el 30/11.
- [x] **Límite asumido:** la incertidumbre del modelo no bloquea la supresión. Si la grilla
      estuviera solo en una imagen, las candidatas a flyer se siguen guardando y reportando por
      su propio canal. Fechas sin interpretar, edición distinta o un aviso de anuncio sí fuerzan
      la propuesta.
- [x] Tests: `npm run test:extract` cubre la comparación, la omisión de guardado y el reporte
      "sin cambios". `test:dates`, `test:approval`, `test:sweep`, `test:radar`, `test:facts` y
      `test:rollover` siguen pasando.

### Radar de lineups (07/11/2026) — Fases 1 y 2 cerradas

- [x] Fechas estructuradas (`starts_on` / `ends_on` DATE) agregadas a `festivals` con la migración
  incremental `migrations/012_festival_dates.sql` (aplicada en Supabase el 07/11/2026).
- [x] Parser de fechas en español `server/dateRange.js` con cobertura completa (37 formatos reales del catálogo + 12 casos borde). Testeado en `scripts/verify-date-range.js` (`npm run test:dates`).
- [x] `db.createFestival()` y `db.updateFestival()` calculan automáticamente `starts_on`/`ends_on` cuando reciben `dates` en el body.
- [x] **No expuestos en runtime**: las columnas nuevas NO se exponen en `rowToFestival()` para preservar el contrato con el frontend, no romper el test deep-equal del catálogo (`scripts/verify-festivals-roundtrip.js`), ni obligar al admin a tipear fechas normalizadas. `dates` (texto libre) sigue siendo la única fuente de verdad editable.
- [x] **Rollover atómico e idempotente**: `db.rolloverFestival(id, nextYear)` conserva el `id` original (para no romper favoritos de usuarios en `user_festivals`), resetea `lineup = '{}'`, `lineup_status = 'unannounced'`, deja en `NULL` las fechas estructuradas y pasa `dates` a `'<año+1> (fecha por anunciar)'`. Los flyers ya no existen como columnas (migración 022), así que no hay nada que limpiar ahí.
- [x] Generador de reportes en Markdown (`server/rolloverReport.js`) compartido entre CLI, admin panel y workflow.
- [x] CLI `scripts/lineup-rollover.js` con soporte para `--dry` (default), `--apply`, `--festival=<id>`, `--today=YYYY-MM-DD` y `--report-out=<path>`. Exporta variables a `$GITHUB_OUTPUT`. Testeado en `scripts/verify-rollover-report.js` (`npm run test:rollover`).
- [x] Endpoint admin `POST /api/admin/lineup-rollover` protegido con `requireAuth` + `requireAdmin` (`?dry=1` devuelve preview sin escribir; sin `dry`, ejecuta el rollover).
- [x] Interfaz en panel admin: botón "Rotar festivales vencidos" en la sección de festivales y modal de previsualización con confirmación explícita y render semántico del reporte.
- [x] Workflow semanal de GitHub Actions (`.github/workflows/lineup-rollover.yml`): corre los lunes a las 11:17 UTC (08:17 ART) y por `workflow_dispatch`. Publica un GitHub Issue asignado a `@nelsoncabrera06` **solo si hay novedades** (`has_news == 'true'`) y siempre escribe el reporte en `$GITHUB_STEP_SUMMARY`.
- [x] **Regla crítica de migraciones**: `002_festivals.sql` NO debe re-aplicarse (su `ON CONFLICT` sobreescribiría las 63 filas borrando ediciones manuales y rotaciones). La migración 012 es incremental.
- [x] **Dirección futura (Fases 3-4)**: Extractor de grillas con IA en GitHub Actions (API de LLM, cadencia individual con `next_check_at` y hash de cambios en webs oficiales). Las grillas propuestas se guardarán en una tabla de propuestas (`lineup_proposals`) y requerirán aprobación humana desde el panel admin antes de publicarse (mismo patrón que `festival_suggestions`).

### Radar de lineups — Fase 3, paso 1 en curso (07/11/2026)

- [x] Decisión: guardar una URL oficial específica en `festivals.lineup_source_url`, separada de `website` y sin exponerla en `rowToFestival()`.
- [x] Código local: migración incremental `013_festival_lineup_source.sql`, lectura limitada al endpoint admin y edición/preview en el modal de festivales.
- [x] Inventario inicial de 63 fuentes en `agent-plan/lineup-sources.md` (archivo local ignorado por Git): 44 rutas oficiales específicas candidatas y 19 portadas oficiales como fallback. No se afirma todavía que sean legibles automáticamente.
- [x] El usuario confirmó que `013_festival_lineup_source.sql` se aplicó correctamente en Supabase.
- [x] Código local: el panel admin permite editar y previsualizar la fuente; el campo no modifica el objeto público del festival.
- [x] Revisar técnicamente la estabilidad y el método de lectura de cada fuente; no habilitar el scanner todavía.
- [x] `014_seed_lineup_source_urls.sql` aplicada en Supabase; lectura posterior confirmó 63/63 fuentes y cero NULL.
- [x] `016_refine_tomorrowland_and_madcool_sources.sql` aplicada en Supabase: Tomorrowland pasó al FAQ oficial de Bélgica 2027 (puede devolver 403 transitorio) y Mad Cool a `/noticias` porque `/line-up/` todavía sirve el cartel 2026. El segundo barrido completo volvió a dar 63/63 respuestas 200.

### Radar de lineups — Fase 3, pasos 12-13 (07-08/11/2026)

- [x] Definición inicial: estado operativo separado en una tabla companion por festival (`last_checked_at`, `next_check_at`, hash, ETag/Last-Modified, status HTTP y error); no sumar estos campos a `rowToFestival()`.
- [x] CLI local `scripts/lineup-sweep.js`: `--dry` por defecto, lectura desde Supabase en transacción `READ ONLY`, `--festival`, `--limit`, reporte Markdown y opcional JSON local. No persiste hashes ni estado.
- [x] Fetcher con HTTPS solamente, DNS validado y pinneado para evitar rebinding, validación de cada redirect, límites de DNS 5 s/request 15 s/2 MiB, 3 redirects, content types permitidos y concurrencia máxima 2.
- [x] `server/lineupHtml.js` genera texto visible heurístico, título, señales y SHA-256 normalizado (título + texto, sin tags/scripts/styles ni diferencias de espacios). No guarda el contenido HTML.
- [x] Pruebas simuladas: rangos de IP pública/privada, IPv6, URL HTTPS, redirects privados, MIME, normalización estable, aviso futuro, hash y argumentos. `npm run test:sweep` pasó.
- [x] Barrido final de las 63 fuentes: 63 `200 text/html`, cero errores tras corregir Sónar condicionalmente con migración 015 hacia `https://sonar.es/en`. Triage: 11 señales candidatas HTML, 27 por revisar, 4 avisos de anuncio futuro, 15 páginas genéricas/sociales y 6 con poco o ningún texto visible.
- [x] Reporte detallado local ignorado por Git: `agent-plan/lineup-sweep-20261108.json` (URLs, status, títulos, triage, conteo de texto y hashes normalizados).
- [x] Prueba preliminar de 8 páginas oficiales con visor web: 3 mostraron lineup como texto visible (Rock am Ring, Cosquín Rock, Estéreo Picnic); Awakenings y Sziget muestran estado oficial “lineup más adelante”; Lollapalooza Chicago aún presenta la edición 2026; Lollapalooza Brasil muestra 2027; Primavera Sound no devolvió texto legible.
- [x] Revisión de candidatas con evidencia dura (08/11/2026): el sweep compara el texto visible con el lineup guardado en el catálogo (normalizado sin acentos/mayúsculas) y refina el triage con `lineup_not_in_html` (hay lineup en DB pero la página no lo muestra) y `candidate_html` (hay artistas visibles aunque falten palabras clave). Tests en `npm run test:sweep`.
- [x] Resultado: 12 fuentes confirman artistas en HTML visible (Open'er, Rock Werchter, Roskilde —antes falso negativo—, Ultra Miami, Cosquín Rock, Steelfest, Estéreo Picnic, Hurricane, Southside, Rock am Ring, Rock im Park y Provinssi). 8 falsos positivos quedan en `lineup_not_in_html`: Corona Capital, Creamfields Argentina, Lollapalooza Brasil/Chile, NOS Alive, Primavera Sound, Primavera Sound Buenos Aires y Tuska; en Primavera Sound y Lolla Brasil algunos nombres están dentro de scripts, no en texto visible.
- [x] Hallazgo importante: **Sónar (30 artistas), AMF, Ilosaarirock (parcial) y Time Warp ya publicaron lineup 2027 visible** aunque el catálogo los tenga `unannounced` y sin lineup. Mad Cool y Quilmes Rock son fuentes de anuncios, no de grilla. Ver `agent-plan/lineup-sources.md` y `agent-plan/lineup-sweep-20261108-post016.json` (local, ignorado por Git).
- [x] Revisión de `robots.txt` (08/11/2026): ninguna de las 16 fuentes con artistas visibles bloquea su ruta objetivo; Rock am Ring, Rock im Park y Sónar no publican robots, y Roskilde responde sin `Content-Type`. El chequeo no interpreta precedencia de `Allow`; es condición necesaria, no autorización contractual. Detalle en `agent-plan/lineup-sources.md`.
- [x] Estado persistido implementado (08/11/2026): `migrations/017_festival_source_checks.sql` crea la tabla companion con `last_checked_at`, `next_check_at`, `last_seen_hash`, `last_processed_hash`, `etag`, `last_modified`, `last_http_status`, `last_error` y `consecutive_failures`, más RLS y revocación de permisos a `anon`/`authenticated`. **La 017 está aplicada** (confirmado por Nelson): 63 filas de estado, 0 fallos y 4 en `hiatus` (Bonnaroo, Glastonbury, Mysteryland, Rock in Rio). La primera corrida completa dejó `next_check_at` a 7 días para temporada activa y 30 para el resto. **Actualización 09/11/2026:** `hiatus` ya no se pausa para siempre; `migrations/020_resume_hiatus_checks.sql` reactiva esas filas y el scheduler los revisa cada 30 días.
- [x] `server/sourceSchedule.js`: cadencia 7 días en temporada activa (edición sin terminar o a <=45 días de empezar), 30 fuera de temporada/sin fechas, **30 días para `hiatus`** (no pausa infinita), backoff 1/2/4/7 días y `Retry-After` por encima del backoff. Fetcher con `If-None-Match`/`If-Modified-Since`, 304 como éxito y `status`/`retryAfterMs` en errores.
- [x] CLI `--apply-state` (respeta `next_check_at`, guarda hash/ETag/status/error y próximo chequeo) y `--force` (revisa aunque no esté vencida). El default sigue siendo dry run y **nunca publica lineups**. Tests en `npm run test:sweep` (incluye `verify-source-schedule.js`). El SQL y las tres variantes de UPSERT se validaron contra Supabase con `ROLLBACK`.
- [x] Scanner de cambios sin IA (paso 13): `htmlToRelevantText()` descarta `nav`/`header`/`footer`/`aside`/`form`/`dialog`/`iframe` y roles de navegación; el hash **versión 2** se calcula sobre ese texto normalizado. `--observe` (requiere `--apply-state`) crea una fila en `lineup_source_observations` solo cuando el hash relevante cambió. La primera corrida con una versión nueva de hash es línea base y no genera observaciones falsas. No se llama a ningún LLM ni se publica nada.
- [x] `migrations/018_lineup_source_observations.sql` agrega `festival_source_checks.hash_version` y crea `lineup_source_observations` (`previous_hash`, `seen_hash`, `hash_version`, `title`, `excerpt`, `detected_at`, `processed_at`, único por festival+hash, RLS y sin permisos para `anon`/`authenticated`). **Aplicada en Supabase** (08/11/2026) y validada antes con `ROLLBACK`. Las 63 fuentes quedaron en línea base con `hash_version = 2`, 0 fallos y 0 observaciones. El scanner reintenta sin condicional si un 304 trae hash de versión vieja, para no perder el primer cambio real.
- [x] Prueba real del scanner (08/11/2026): se forzó un hash sintético en AMF y `--apply-state --observe --force` creó una observación con extracto; después se borró la fila de prueba. La corrida definitiva dejó **63/63 en `hash_version = 2`, 0 observaciones, 0 fallos**; Tomorrowland se recuperó del 403 transitorio (200, `consecutive_failures = 0`).
- [x] Workflow `.github/workflows/lineup-scan.yml`: lunes **11:45 UTC** (unos 28 minutos después del rollover), `workflow_dispatch`, concurrencia `lineup-scan` y `timeout-minutes: 25`. Corre el barrido (`--apply-state --observe`), el chequeo de datos de festivales en hiatus (`festival-facts.js --apply --limit=20`), el extractor (`--apply --limit=10`) y genera el reporte semanal. **Desde el 09/11/2026 abre un issue semanal en modo prueba aunque no haya novedades** (ver paso 16); el modo normal será solo con propuestas nuevas, cambios de datos o fallos de extracción. El reporte va siempre al `$GITHUB_STEP_SUMMARY`. El cron está activo en `main` y Nelson ya lo corrió a mano. Las métricas van una por línea y las fechas se muestran `DD-MM-YYYY` (hora UTC en "Generado"/"Detectado"); el almacenamiento sigue en ISO/UTC.
### Radar de lineups — fase 4 cerrada (pasos 14-17)

**Decisión tomada (08/11/2026):** proveedor **OpenRouter** con el modelo
`deepseek/deepseek-v4.1-flash-1017` (precio verificado: $0,006 por millón de tokens de entrada y
$0,50 por millón de salida; soporta `structured_outputs` y `response_format`). La key va en
`.env` local **y** como secret `OPENROUTER_API_KEY` del repo en GitHub Actions, con límite de
gasto bajo en OpenRouter. Se descartaron los modelos `:free` para producción (rate limits y
soporte irregular de salida estructurada), aunque sirven para una comparación puntual.

**Código local listo, migración sin aplicar (08/11/2026):**

- [x] `migrations/019_lineup_proposals.sql`: tabla `lineup_proposals` con `payload JSONB`,
      `lineup_status`/`artists_count`/`confidence` en columnas propias para el panel admin,
      `model` + `schema_version` para auditar, `extraction_error` para fallos visibles,
      `review_status` (`pending`/`approved`/`rejected`/`superseded`), único por
      `(festival_id, seen_hash)` y un `CHECK` que exige "propuesta usable **o** fallo", nunca
      las dos cosas a medias. RLS sin políticas y sin permisos para `anon`/`authenticated`.
      Validada contra Supabase dentro de una transacción con `ROLLBACK` (tabla, columnas, RLS,
      privilegios, `CHECK` y `UNIQUE`), sin dejar nada escrito.
- [x] `server/lineupExtractor.js`: esquema JSON estricto (`json_schema` + `strict`), prompt que
      prohíbe inventar/traducir/corregir nombres, y validación de código que rechaza
      contradicciones (`unannounced` con artistas, `confirmed` sin artistas, fechas no ISO,
      `confidence` fuera de 0-1, propuesta con artistas sin evidencia). Si el proveedor no
      acepta el esquema estricto, reintenta una vez con `json_object`; la validación es la
      misma en los dos caminos.
- [x] Campos nuevos pedidos por Nelson: `lineup_announcement` (`announced_at` + cita) para el
      caso "todavía no hay lineup pero el sitio dice cuándo se anuncia", y `tickets`
      (`on_sale`/`presale`/`sold_out`/`coming_soon`/`not_mentioned`, `on_sale_at` + cita) para
      el caso "early birds a la venta sin grilla". **Van solo a la propuesta**: `festivals` no
      tiene esas columnas y `rowToFestival()` no se toca. Publicarlas al sitio sería una
      decisión aparte con su propia migración.
- [x] `page_edition_year` + `edition_matches_target`: marca las propuestas que salen de una
      edición distinta a la del catálogo (el caso Lollapalooza Chicago 2026 vs 2027).
- [x] `scripts/lineup-extract.js`: dry run por defecto (consulta al modelo **sí**, escribe
      **no**), `--apply`, `--retry-failed`, `--festival`, `--observation`, `--limit` (1-10,
      default 5), `--model`, `--json-out`, `--report-out`. Marca `processed_at` solo en
      extracciones válidas: un fallo queda visible y no se reintenta solo (para no gastar
      tokens en una fuente rota). Reporte con tokens y costo estimado por corrida.
- [x] `npm run test:extract` (30+ casos: argumentos, esquema, prompt, validación, parseo,
      fallback, costo, persistencia sin interpolar valores en el SQL, reporte).
- [x] **`019_lineup_proposals.sql` aplicada en Supabase** (09/11/2026): tabla con 19 columnas,
      RLS activo, 0 filas al momento de aplicar.
- [x] Key de OpenRouter creada con límite de gasto y cargada en `.env`. El secret
      `OPENROUTER_API_KEY` quedó cargado en GitHub Actions (confirmado por Nelson el 09/11/2026;
      Settings → Secrets and variables → **Actions**, como *repository secret*: el workflow no
      declara `environment`).
- [x] Primera prueba real contra OpenRouter (09/11/2026): el modelo acepta `json_schema` strict
      sin fallback; con texto sintético copió los 6 nombres, dedujo `partial` y extrajo la fecha
      de anuncio y el estado de tickets. Costo USD 0,0004.
- [x] Prueba end-to-end con **texto real** de `https://sonar.es/en` (09/11/2026): 20 artistas,
      `partial`, confianza 0,90, fechas "17th, 18th and 19th June 2027", tickets `on_sale`.
      El modelo avisó solo de que la página dice "First 30 artists announced" pero el texto
      visible tiene 20 (los demás están en JS/carrusel o los recorta `htmlToRelevantText()`).
- [x] Prueba del camino de escritura (`--apply`) con una observación de prueba (id 2): la
      propuesta quedó en `lineup_proposals` (id 1, `pending`), la observación con `processed_at`,
      `last_processed_hash` actualizado y el catálogo **intacto** (0 artistas, `unannounced`).
      Segunda corrida: 0 pendientes y 0 tokens. Costo total de las pruebas: USD 0,0027.
      **Estado de datos:** quedan 1 observación y 1 propuesta de Sónar como primer caso para el
      paso 15; se pueden borrar con `DELETE` sin efecto en el catálogo.
- [x] Cargar el secret `OPENROUTER_API_KEY` en GitHub Actions (confirmado por Nelson, 09/11/2026).
- [x] Cablear el extractor al workflow semanal: `lineup-scan.yml` corre barrido → extracción →
      reporte, y abre un issue solo cuando el reporte marca novedades.
- [x] **Paso 15 implementado (09/11/2026)**: cuarto tab "Propuestas de lineup" en el panel admin
      con comparación lado a lado del catálogo actual y la propuesta, cambios resaltados
      (agregados/quitados), fuente enlazada, evidencia, confianza, fechas, tickets, edición de la
      página y textarea para corregir nombres antes de publicar.
- [x] Endpoints `GET /api/admin/lineup-proposals`, `POST /api/admin/lineup-proposals/:id/approve`
      y `POST /api/admin/lineup-proposals/:id/reject`, protegidos con `requireAuth` +
      `requireAdmin`. La aprobación corre en una transacción en `db.approveLineupProposal`:
      publica `lineup` + `lineup_status` (+ `dates`/`starts_on`/`ends_on` solo si el admin marca
      "actualizar fechas"), marca las demás pendientes del festival como `superseded` y guarda
      `reviewed_at`/`reviewed_by`. Un fallo hace `ROLLBACK` y no toca el catálogo.
- [x] `server/lineupApproval.js` limpia sufijos de formato al publicar (`(live)`, `DJ set`, `b2b`)
      y separa colaboraciones `b2b` en artistas independientes. La propuesta original conserva el
      texto crudo; la limpieza se aplica recién al aprobar y el admin puede editarla.
- [x] Guardas: no se aprueba una propuesta con `extraction_error`, ya revisada (`approved`/
      `rejected`/`superseded`), reemplazada por otra más nueva pendiente, ni una `unannounced`
      que borraría un lineup existente. Rechazar nunca modifica `festivals`.
- [x] Tests `npm run test:approval` con `pg` interceptado: limpieza de nombres, transacción,
      `applyDates`, errores, propuesta reemplazada, `unannounced` sin artistas y rechazo.
- [x] Validación real contra Supabase: la propuesta pendiente de Sónar se leyó desde la base y se
      ejecutó la transacción completa de aprobación con `ROLLBACK`. Después la fila volvió a
      `pending` y Sónar siguió con 0 artistas y `unannounced`.
- [x] **Paso 16 implementado (09/11/2026):** `server/radarReport.js` + `scripts/radar-report.js`
      generan el reporte semanal combinando barrido, extracción y el estado real de
      `lineup_proposals`. Incluye fuentes revisadas, errores, detecciones, propuestas nuevas,
      pendientes, aprobadas en los últimos 7 días y fallos de extracción. Usa
      `announced_at` solo si la fuente lo declara; si no, muestra `first_seen_at`.
- [x] El reporte distingue propuestas nuevas, pendientes, aprobadas y fallos. Una pendiente
      vieja no cuenta como novedad y cada propuesta enlaza su fuente oficial.
- [ ] **Modo prueba temporal (09/11/2026):** por pedido de Nelson, el workflow abre un issue
      **todas las semanas** durante las primeras corridas, aunque no haya novedades, para ver el
      output. En una semana sin cambios el título es "Radar de lineups — sin cambios (fecha)" y
      el cuerpo arranca con **Sin cambios que reportar.** Para volver al comportamiento normal,
      restaurar en `lineup-scan.yml` la condición `if: steps.report.outputs.has_news == 'true'`
      en el paso "Publicar issue semanal".
- [x] **Paso 17 cerrado (09/11/2026):** migraciones 012-019 aplicadas, código deployado en
      `main`, secret de OpenRouter cargado y workflow semanal cableado. Nelson corrió el
      workflow manualmente y funcionó completo: barrido → extracción → reporte → issue.
- [x] El reporte semanal registra modelo, tokens de entrada/salida y costo estimado por corrida
      sin exponer la key. `--limit=10` acota las observaciones procesadas por corrida y el límite
      de gasto está configurado en OpenRouter.
- [x] **No se limita la cobertura inicial:** las 63 fuentes ya se validaron en las fases 3-4 y el
      extractor solo crea propuestas. El riesgo de una propuesta mala está contenido por la
      aprobación humana, no por reducir la lista.
- [x] **Ningún lineup público puede cambiar sin aprobación admin:** el workflow no tiene ninguna
      llamada que actualice `festivals`; el único camino es `approveLineupProposal` desde el
      panel, con transacción y auditoría (`reviewed_at`/`reviewed_by`). El test del extractor
      verifica explícitamente que su SQL no incluya `UPDATE public.festivals`.
- [x] **Seguimiento operativo normal:** las corridas programadas ya se verificaron (ver abajo).
      Queda una sola decisión abierta: si el modo prueba de issues se vuelve a condicionar a
      `has_news == 'true'`.
- [x] **Crons programados: primera verificación — RESUELTA.** El 09/11/2026 no había corridas
      con `event: schedule` (causa: atraso en bloque de la cola de GitHub, no un bug nuestro).
      El `lineup-scan.yml` programado corrió con éxito el **09/11/2026** y el **16/11/2026**,
      ambos con atraso de ~9,5 h respecto del slot de 11:45 UTC (ejecutados ~21:15 UTC), igual
      que el keepalive. Los `schedule` de este repo llegan a la tarde; no se tocan los cron.
      Configuración, verificada y **no tocar**: `cron: '17 11 * * 1'` y `cron: '45 11 * * 1'`
      son correctos (lunes en UTC, `1` = lunes); ambos workflows están `active`, en `main` (rama
      por defecto, requisito de GitHub) y con `workflow_dispatch` como respaldo.
- [x] **Nota operativa del 16/11/2026:** la corrida generó 10 propuestas nuevas (9 aprobadas,
      1 rechazada por respuesta vacía del modelo) y dejó **3 observaciones en cola** (NOS Alive,
      Steelfest y Ultra Buenos Aires) porque `--limit=10` acota las observaciones procesadas por
      corrida. No es un bug: se procesan en el próximo lunes. Roskilde quedó con un 403
      transitorio (1 fallo consecutivo); el backoff lo resuelve solo.

### Radar de lineups — cadencia para festivales confirmados (17/11/2026)

- [x] `server/sourceSchedule.js`: si el festival está `confirmed`, tiene `ends_on` futuro y el lineup tiene artistas, el próximo chequeo queda en **`ends_on + 7 días`** (motivo `confirmed_lineup`). No se revisa semanalmente durante la temporada. Un lineup `partial` mantiene la cadencia normal; `unannounced`, `hiatus` y los fallos/backoff no cambian.
- [x] `scripts/lineup-sweep.js` pasa `lineupCount` a la cadencia. Tests nuevos en `npm run test:sweep` (caso confirmado, parcial, sin fecha de fin, cero artistas, edición terminada y prioridad del backoff).
- [x] `next_check_at` actualizado en Supabase para los **8 festivales confirmados** con fecha futura: Lollapalooza Brasil pasó de 23/11/2026 a **28/03/2027**, Lollapalooza Argentina/Chile a 21/03/2027, Cosquín Rock a 14/02/2027, Corona Capital a 29/11/2026, Primavera Sound BA a 06/12/2026, Primavera Sound a 12/06/2027 y Rock am Ring a 13/06/2027.
- [x] Prompt del extractor (`server/lineupExtractor.js`): advierte que varios **Lollapalooza muestran la grilla como imagen/flyer** y que la ausencia de nombres en el texto no prueba que el lineup no esté anunciado. Si el texto menciona la grilla sin listar nombres, el modelo debe bajar la confianza y anotar la duda en `uncertainty`. **Decisión de Nelson:** no se agrega una guarda automática que bloquee `unannounced` cuando hay lineup; se prefieren los falsos negativos visibles para corregir el código.
- [ ] **Pendiente:** OCR/visión para lineups en imagen. Hoy el hash se calcula sobre el HTML; si cambian el flyer pero mantienen la misma URL, el scanner no detecta el cambio.

### Cierre de proyecto (19/11/2026)

- [x] **Flyers eliminados del esquema (19/11/2026).** Primero se vaciaron los datos de los
      ocho festivales que todavía apuntaban a assets 2026 (Flow, Mad Cool, NOS Alive, Primavera
      Sound, Rock in Seine, Sziget, Tuska y Ultra Europe) y se quitaron las claves de
      `server/festivals.json`. Después se eliminó la columna `flyer` y `flyer_images` del
      código (`db.js`, `app.js`, tests, generador de la 002) y se agregó
      `migrations/022_drop_festival_flyers.sql`. **`image` se conserva**: es la foto de portada
      de las tarjetas y 60/63 festivales la tienen. La 022 **se aplicó en Supabase el 19/11/2026,
      después del deploy**: verificado con `information_schema` (0 columnas flyer), 63 festivales
      y producción en 200. Para el futuro, el orden siempre es deploy primero y migración después.
- [x] **Estado del radar al 19/11/2026:** 63/63 fuentes con `next_check_at` seteado, 0
      propuestas pendientes, 3 observaciones en cola para el próximo lunes y 1 fuente en backoff
      (Roskilde, 403 transitorio).
- [ ] **Decisión pendiente:** restaurar `if: steps.report.outputs.has_news == 'true'` en
      `lineup-scan.yml` para que el issue semanal se abra solo cuando haya novedades. Hoy sigue en
      modo prueba (issue todas las semanas). Se ofreció el 19/11/2026 y Nelson decidió no tocarlo
      todavía.
- [ ] **Mejoras de producto no empezadas (no bloquean el cierre):**
      - Exponer la fecha de anuncio del lineup en el sitio (los tickets ya se publican, ver
        "Entradas en la ficha del festival" más abajo).
      - OCR/visión para lineups publicados solo como imagen.
      - Revisión formal de la versión mobile.
      - Monetización por comisión de links de tickets.

### Contador de propuestas pendientes en el tab del admin (23/11/2026)

- [x] El tab **"Propuestas de lineup"** del panel admin muestra un contador con las propuestas
      pendientes (solo el número, en una píldora con `var(--accent)`, el mismo lima del botón activo
      "Pendientes"). Se oculta cuando el número es 0 para no dejar ruido.
- [x] El número es global (no depende del filtro activo) y se actualiza al abrir el panel, al entrar
      al tab, al cambiar de filtro y después de aprobar o rechazar una propuesta.
- [x] `GET /api/admin/lineup-proposals?counts=1` devuelve solo `{ counts }`, sin traer las propuestas
      completas: el badge se pinta al entrar al panel sin pagar ese costo. Sigue protegido con
      `requireAuth` + `requireAdmin`.
- [x] Solo UI: no toca la base, el extractor ni el flujo de aprobación.

### Link a la ficha pública desde el título de la propuesta (30/11/2026)

- [x] En "Propuestas de lineup", el nombre del festival del título (ej. "Sziget Festival" en
      "Sziget Festival - Parcial") ahora es un link que abre `/festival/<festivalId>` en otra pestaña
      (`target="_blank" rel="noopener noreferrer"`), para comparar la ficha antes y después de
      aprobar. El badge de estado queda fuera del link.
- [x] La URL es **relativa** (`/festival/sziget`), no `http://localhost:8080/...`: funciona igual en
      localhost y en producción y respeta la regla de no hardcodear dominios en `public/`.
- [x] Si la propuesta no trae `festivalId`, el nombre se muestra como texto plano (sin link roto).
      Estilo `.proposal-festival-link` en `styles.css`: sin flecha `↗`, sin subrayado; solo pasa a
      lima (`var(--accent)`) al hover/foco con una transición corta.
- [x] También se quitó el `↗` del link de **Fuente** de cada propuesta (queda el dominio limpio).
- [x] Solo UI: no toca la base, el extractor ni el flujo de aprobación.

### Anti-flash del router SPA en deep links (30/11/2026)

- [x] **No es Next.js.** El proyecto es vanilla JS + History API sin build step. `index.html`
      arranca con `#landing` visible y el router real decide la sección recién después de varios
      `await` en `init()` (`I18N.init()` → `initializeRegion()` → `updateCurrentYear()` →
      `checkAuth()` → `handleInitialRoute()`). Por eso al abrir `/festival/sziget` en otra pestaña
      se veía la landing un instante antes de la ficha.
- [x] Fix: un script inline en el `<head>` de `index.html` agrega `route-boot` a `<html>` cuando
      `location.pathname` no es `/` ni `/index.html`. `styles.css` oculta `#landing` y muestra
      `#loading` con `!important` mientras esa clase esté presente, así el primer paint ya es el
      loader correcto y no la home.
- [x] `showSection()` (primer paso del router) quita `route-boot`; desde ahí mandan los `display`
      inline de siempre. En `/` no se agrega la clase y la landing se ve instantánea como antes.
- [x] El script inline corre en el `<head>` después de las hojas de estilo (render-blocking), así
      que la clase queda puesta antes del primer paint. Solo UI: no toca backend ni datos.

### Fechas de propuestas: formato numérico y comparación con el catálogo (23/11/2026)

- [x] **Problema real:** Steelfest publica `13-15.05.2027` y el panel mostraba
      "(no se pudo interpretar automáticamente)" aunque el catálogo ya decía `13-15 Mayo 2027`.
      La IA no estaba equivocada: `dates_text` es copia textual de la página (la regla del prompt es
      no traducir ni reformatear, para no inventar fechas) y el intérprete determinístico
      `server/dateRange.js` solo entendía meses en español (`3-5 Junio 2027`).
- [x] `server/dateRange.js` ahora entiende formatos numéricos independientes del idioma:
      `13-15.05.2027`, `13.-15.05.2027`, `13–15.05.2027`, `13-15/05/2027`,
      `13.05.2027 - 15.05.2027`, `13.05. - 15.05.2027`, `13.05.2027`, `13/05/2027`, ISO
      `2027-05-13` / `2027-05-13 - 2027-05-15`, y rangos que cruzan mes o año. Un año suelto
      (`Lineup 2027. 13-15.05.2027`) no se lee como día, y `31.04.2027` sigue dando `null`.
- [x] También se aceptan meses en inglés, alemán, portugués, neerlandés y francés, y el orden
      "mes primero" de EE. UU. (`June 11-13, 2027`) con sufijos ordinales (`11th-13th June 2027`).
      Motivo: `dates_text` viene en el idioma de la fuente (Rock am Ring EN, Hurricane, Rock in Rio).
- [x] `rowToProposal()` calcula `datesChanged` comparando los rangos ya interpretados de la
      propuesta y del catálogo: `null` si falta interpretar alguno, `false` si es la misma fecha con
      otro formato. Exportado para test. Con `false` el panel muestra "iguales a las del catálogo" y
      **oculta el checkbox de actualizar fechas**: no hay nada que escribir.
- [x] Prompt del extractor: regla explícita para `dates_text` (copiar el texto tal cual, sin traducir
      ni reformatear; la interpretación la hace el código).
- [x] Tests: 26 casos nuevos en `npm run test:dates` (`CASOS_PROPUESTAS`) y 4 casos de `datesChanged`
      en `npm run test:approval`. Las 37 cadenas del catálogo siguen dando lo mismo.
- [ ] **Nit conocido:** si el admin aprueba con fechas distintas, `approveLineupProposal` escribe
      `dates_text` verbatim. Con fuentes numéricas el catálogo mostraría `14-16.05.2027` en vez de
      `14-16 Mayo 2027`. No urge porque las fechas iguales ya no ofrecen el checkbox; el formateador
      en español vive en `scripts/festival-facts.js` y compartirlo sería un refactor aparte.

### Parser: lista de 3+ días y abreviaturas de mes (30/11/2026)

- [x] **Caso real:** Pukkelpop publica `19-20-21-22 AUG 2027` y el catálogo dice `19-22 Agosto 2027`.
      Son la misma fecha, pero el panel mostraba "(no se pudo interpretar automáticamente)" y parecía
      una propuesta de cambio. `datesChanged` era `null` porque `parseDateRange()` devolvía `null`.
- [x] `server/dateRange.js` ahora entiende **listas de 3+ días con guiones** del mismo mes
      (`19-20-21-22`, también con en/em dash): toma el mínimo y el máximo, o sea 19–22. Antes
      `mismoMes` solo veía el último par (`21-22`) y, como el mes no estaba en la tabla, caía en null.
- [x] Se agregaron **abreviaturas de mes de 3 letras** (`JAN`…`DEC`; `MAY` ya existía) para que
      `AUG`, `JUN`, `SEP`, etc. se interpreten. Si la forma de 3+ días se reconoce pero el mes es
      desconocido, se devuelve `null` a propósito, sin dejar que `mismoMes` lea solo el último par.
- [x] Tests nuevos en `npm run test:dates` (`CASOS_PROPUESTAS`): `19-20-21-22 AUG 2027`,
      con prefijo de texto, 2026, en dash, 3 días, 2 días con abreviatura, mes desconocido y día
      inválido. `npm run test:dates` y `npm run test:approval` pasan.
- [x] **No cambia ninguna fecha del catálogo**: es interpretación pura. El panel pasa a mostrar
      "iguales a las del catálogo" y no ofrece actualizar fechas.

### Instagram oficial del festival (23/11/2026)

- [x] **Motivo:** Quilmes Rock 2027 anunció el lineup primero en Instagram (02/11/2026) mientras su
      web oficial sigue diciendo "antes de que se devele el lineup oficial". El radar no puede leer
      esa red: los nombres están en la imagen del carrusel y el CDN responde **403** a la descarga
      directa. Así que por ahora es un enlace para el usuario, no una fuente automática.
- [x] `migrations/024_festival_instagram.sql`: columna `instagram TEXT` en `festivals`. **NULL en 62
      de 63** a propósito: se carga de a uno cuando se confirma la cuenta oficial. Aplicada en
      Supabase el 23/11/2026; el único valor es `quilmes-rock →
      https://www.instagram.com/quilmesrock/` (cuenta oficial verificada).
- [x] **Orden de despliegue:** aplicar antes de deployar (igual que la 023): el código hace
      `SELECT ... instagram`. Incremental y sin backfill: no toca otras columnas.
- [x] `rowToFestival` expone `instagram` y **omite la clave** cuando es NULL (mismo criterio que
      `image`), así el contrato público del catálogo no cambia para los 62 restantes.
- [x] Panel admin: campo "Instagram" en el modal de edición, validado como URL HTTP/HTTPS sin
      credenciales. Vacío = borra el enlace.
- [x] Ficha pública: los enlaces van **debajo del título**, no pegados a él. `Sitio oficial ↗` como
      link de texto chico y el icono de Instagram al lado (18px, mismo trazo que el resto de los
      iconos). El título queda limpio, solo el nombre.
- [x] **Sin Instagram no se renderiza nada:** la columna es NULL en 62 festivales,
      `rowToFestival` **omite la clave** en vez de devolver `null` y el template corta con
      `festival.instagram ? ... : ''`. No queda un link vacío ni un icono roto. Al cargar el dato
      más adelante (campo del admin o migración) aparece solo, sin tocar código.
- [x] **Decisión de Nelson (23/11/2026): NO agregar un editor de lineup en el panel.** La carga de
      lineups tiene que ser automática; si alguna vez hace falta, lo edita a mano en la base. No
      proponer el textarea de nuevo.
- [ ] **Pendiente, decisión de Nelson:** completar el Instagram oficial de los otros 62 festivales.
      El campo ya existe y está vacío; no hay backfill automático porque el riesgo de asociar la
      cuenta equivocada es alto.
- [ ] **Pendiente de seguimiento (30/11/2026):** ver si la web oficial de Quilmes Rock publicó el
      lineup. Si sí, el radar lo detecta solo; si no, sigue `unannounced` en el catálogo aunque el
      lineup ya esté anunciado en redes.

### Contadores en los tabs del admin: Usuarios y Sugerencias (23/11/2026)

- [x] `Usuarios` muestra la cantidad en texto plano (`Usuarios: 5`), sin color ni píldora: es un
      dato informativo, no una tarea pendiente.
- [x] `Sugerencias` muestra el número de **pendientes**. En 0 va como texto plano (`Sugerencias: 0`);
      con > 0 se pinta con la misma píldora lima que "Propuestas de lineup".
- [x] `GET /api/admin/counts` (protegido con `requireAuth` + `requireAdmin`) devuelve
      `{ users, suggestions: { pending, total } }` en una sola query con subselects. El listado de
      usuarios y el de sugerencias siguen siendo endpoints aparte: el badge no los carga.
- [x] Se refresca al abrir el panel (`switchTab('admin')`), al cargar la tabla de usuarios y después
      de aprobar, rechazar o eliminar (los conteos cambian con esas acciones).
- [x] El tab de propuestas conserva su badge propio (`?counts=1` sobre `/api/admin/lineup-proposals`).
      Quedaron dos consultas al abrir el panel; unificarlas no valía el refactor.

### Entradas en la ficha del festival (23/11/2026)

- [x] **Problema real:** el estado de tickets que detecta el radar quedaba solo dentro de
      `lineup_proposals.payload`. El admin lo veía al revisar la propuesta (Ultra Buenos Aires y
      Steelfest mostraban `on_sale`) y después desaparecía: la ficha pública
      `/festival/ultra-buenos-aires` no decía nada. Un dato que no se muestra es un dato muerto.
- [x] `migrations/023_festival_tickets.sql` agrega a `festivals` tres columnas:
      `tickets_status` (CHECK con `on_sale`/`presale`/`sold_out`/`coming_soon`),
      `tickets_on_sale_at` (DATE) y `tickets_updated_at` (TIMESTAMPTZ). NULL = sin dato.
- [x] **Orden de despliegue: al revés que la 022.** `FESTIVAL_COLUMNS` ahora hace
      `SELECT ... tickets_status`, así que esta migración se aplica **antes** de deployar. Al revés
      (deploy primero) las queries del catálogo dan 500 por columna inexistente. Aplicarla antes es
      inofensivo para el código viejo, que ignora columnas nuevas.
- [x] **Backfill de propuestas ya aprobadas:** sin esto, Ultra Buenos Aires (aprobada el 22/11,
      antes de existir la columna) seguiría sin mostrar entradas. Se toma la propuesta aprobada más
      reciente por festival con estado publicable: son **3** (`ultra-buenos-aires`, `sonar`,
      `ilosaarirock`). Las pendientes no se tocan.
- [x] `db.approveLineupProposal` publica `tickets_status`/`tickets_on_sale_at` en la misma
      transacción que el lineup, y **`not_mentioned` nunca pisa el catálogo**: que una página deje
      de hablar de entradas no significa que se agotaron.
- [x] `rowToFestival` expone `tickets: { status, onSaleAt, updatedAt }` y **omite la clave** cuando
      no hay dato, con el mismo criterio que `image` (no rompe el round-trip del seed). Exportados
      `rowToFestival` y `rowToProposal` para testear sin base.
- [x] Panel admin: el modal de edición de festival tiene un select "Estado de las entradas"
      (Sin datos / A la venta / Preventa / Agotadas / Próximamente) para corregir a mano lo que
      propone el radar. `updateFestival` marca `tickets_updated_at` cuando cambia.
- [x] Tarjeta de propuesta: el estado se muestra traducido (`A la venta`) y con el aviso
      "se publica en la ficha al aprobar" mientras está pendiente.
- [x] **Steelfest** sigue en `pending` (id 13): al aprobarla se publican sus entradas. Las que ya
      estaban aprobadas antes de la 023 las recupera el backfill, no hace falta re-aprobar nada.
- [x] Ficha pública: bloque **Entradas** en la barra lateral con píldora de color por estado
      (verde a la venta, celeste preventa, ámbar próximamente, rojo agotadas), link al sitio
      oficial para comprar y la fecha del dato. Si no hay estado, el bloque no se renderiza.
- [x] i18n en los tres idiomas (`festival.tickets`, `ticketsOnSale`, `ticketsPresale`,
      `ticketsSoldOut`, `ticketsComingSoon`, `buyTickets`, `ticketsFrom`).
- [x] Tests: `npm run test:approval` cubre publicación de tickets al aprobar, que `not_mentioned`
      no borre el estado y el mapeo de `rowToFestival`. La aserción de "sin applyDates" pasó de
      contar parámetros a mirar las columnas del `SET` (el número se rompía al agregar campos).
- [x] **Aplicada en Supabase el 23/11/2026** (por el agente, con autorización de Nelson):
      3 columnas, CHECK correcto y backfill de 3 festivales. Verificado después:
      `ultra-buenos-aires`, `sonar` e `ilosaarirock` en `on_sale`; `/api/festivals` las expone y
      el resto (60) omite la clave `tickets`.
- [ ] **Fuera de alcance:** mostrar "próximo anuncio del lineup" (`lineup_announcement`) sigue
      solo en la propuesta. Es el mismo patrón y se puede resolver igual cuando se decida.

### Métricas de interés por festival (15/12/2026)

- [x] **Migración 028 aplicada en Supabase:** `festival_metrics_daily (festival_id, day, event_type, count)`, día UTC, RLS activo y sin permisos para `anon`/`authenticated`. Aditiva: aplicar antes de deployar el código que la consulta (ya aplicada).
- [x] Tres eventos agregados por día, sin IP ni usuario: `festival_view` (abrir `/festival/:id`), `ticket_click` (botón de entradas) y `website_click` (link "Sitio oficial").
- [x] `POST /api/festival-events` acepta solo `festival_view` desde el frontend (`sendBeacon`/`fetch keepalive`). Los clics salientes se registran server-side en `GET /go/entradas/:festivalId` y `GET /go/sitio/:festivalId`: 302 + `Cache-Control: no-store`, con fallback al `/festival/:id` si no hay website válido. `vercel.json` excluye `go/` del rewrite SPA.
- [x] `GET /api/admin/festival-metrics?days=7|30|90` (requireAuth + requireAdmin) devuelve totales y ranking por festival. Tab **Métricas** en el admin con tarjetas resumen, selector de rango y tabla con barra relativa al top. Sin librerías de gráficos.
- [x] `/go/entradas` hoy redirige a `festivals.website`; cuando se agregue `tickets_url` para afiliados solo cambia el destino, no el tracking.
- [x] Tests `npm run test:metrics`; `test:festivals`, `test:approval`, `test:newsletter` y `test:radar` siguen pasando. SQL validado contra Supabase con `ROLLBACK`.
- [x] **Fix newsletter: propuestas `unannounced` con 0 artistas (15/12/2026).** El newsletter anunciaba "Se publicó el lineup · Cartel parcial · 0 artistas" cuando se aprobaba una propuesta sin lineup (caso Ultra Buenos Aires, aprobada solo para publicar entradas). Ahora el evento `lineup` requiere `lineupStatus` `confirmed`/`partial` y al menos 1 artista real; si no, solo se anuncian las entradas/fechas. Test nuevo en `npm run test:newsletter`.
- [x] **Métricas por rol (15/12/2026):** `migrations/029_festival_metrics_roles.sql` aplicada. `festival_metrics_daily` ahora tiene `role_group` (`anonymous`/`user`/`admin`, parte de la PK); se registran todos los eventos. El rol se resuelve en el servidor desde la cookie de sesión (`getSession` ahora devuelve `role`), sin confiar en el cliente; los visitantes sin sesión cuentan como `anonymous`. En Admin → Métricas hay checkboxes Anónimos (on), Usuarios (on) y Admin/Dev (off por defecto); el endpoint acepta `roles=anonymous,user,admin`. Se borró la fila vieja de prueba (4 vistas de Awakenings que quedaron como anonymous antes de la migración).
- [ ] **Siguiente paso (no empezado):** investigar 5 festivales con más clics y ticketeras con programa de afiliados; agregar `tickets_url` + aviso de afiliación.

### Flyers: detección de candidatas + confirmación humana (30/11/2026)

- [x] **Se reintrodujo el flyer, pero como UNA URL, no galería.** La 022 había eliminado
      `flyer`/`flyer_images`; el problema era mantener muchos posters. Ahora
      `migrations/025_festival_flyer.sql` agrega `festivals.flyer TEXT` y una tabla
      `festival_flyer_candidates`. **Aplicada en Supabase el 30/11/2026** (column + tabla + RLS +
      revoke), antes del deploy: el código nuevo hace `SELECT ... flyer`. Verificado con
      `information_schema` y `pg_class`.
- [x] `rowToFestival` expone `flyer` y **omite la clave cuando es NULL** (mismo criterio que
      `image`/`instagram`). El admin puede cargarlo a mano en el modal de festival o vaciarlo.
- [x] `server/lineupHtml.js` (`extractImageCandidates`) detecta candidatas en `<img>` y
      `background-image` inline. Keywords multilingües (`cartaz`, `cartel`, `poster`, `flyer`,
      `lineup`, `affiche`, `plakat`, `geral`, `diario`...). **Ojo:** no alcanza con "lineup";
      `NA27_Cartaz_Geral_EN` es el caso real y "cartaz" es póster en portugués.
- [x] El año se busca en el **nombre/alt**, no en la carpeta de upload: el cartel 2027 vive en
      `uploads/2026/11/`. Se penalizan ediciones viejas (`NA24`, `2013`), logos, sponsors,
      miniaturas y hosts distintos. Prueba real sobre NOS Alive: 3 candidatas, top
      `NA27_Cartaz_Geral_EN` score 95 y las dos `NA27_LineUp...` score 85; el cartel de 2013 quedó
      fuera.
- [x] El barrido guarda candidatas **solo con `--apply-state`** y **solo cuando el texto no muestra
      el lineup** (`lineup_not_in_html` / `possibly_js_or_blocked`). UPSERT idempotente por
      `(festival_id, image_url)`; una candidata descartada o confirmada no se reactiva.
- [x] **Panel admin → tab "Flyers"** con badge de pendientes: agrupa por festival, muestra
      thumbnails, score y motivos. "Usar este flyer" escribe `festivals.flyer` en una transacción y
      descarta las demás sugeridas del festival; "Descartar" no toca el catálogo.
      `GET /api/admin/flyer-candidates` (+ `?counts=1`), `POST .../:id/confirm` y
      `POST .../:id/dismiss`, todos con `requireAuth` + `requireAdmin`.
- [x] **Ficha pública:** bloque "Cartel oficial" debajo del lineup, solo si `festival.flyer` existe.
      Reusa `.festival-footer-flyer`/`.festival-full-flyer` (que habían quedado huérfanas),
      `loading="lazy"` y `onerror` para ocultar si la URL muere. i18n es/en/fi.
- [x] **Rollover:** `rolloverFestival` pone `flyer = NULL` y borra las candidatas del festival.
      `clearEndedFestivalFlyers()` limpia además los festivales en hiatus (que el rollover normal
      saltea). Así no queda el cartel de una edición pasada.
- [x] **Reporte semanal:** sección "Flyers sugeridos" con previews y link a Admin → Flyers.
      `has_news` incluye candidatas descubiertas en los últimos 7 días; una candidata vieja sigue
      listada pero no reabre el issue.
- [x] Tests: `npm run test:sweep` (detección, ediciones viejas, URL relativa, background-image, sin
      falsos positivos), `npm run test:festivals` (flyer opcional + whitelist) y
      `npm run test:radar` (sección, `has_news`, candidata vieja). Todos pasan.
- [x] Validación real: migración y confirmación en Supabase con `ROLLBACK`; UPSERT de candidatas
      (insert/update/descartada que no revive) con `ROLLBACK`. Barrido dry run de NOS Alive con las
      3 candidatas correctas; corrida puntual `--apply-state --force --festival=nos-alive` dejó las
      candidatas ids 4-6 en la base para probar el panel.
- [x] **Fase 3 implementada (30/11/2026): extracción del lineup desde el flyer (visión).**
      `server/lineupExtractor.js` tiene `extractFromFlyer()`: manda la URL del flyer como
      `image_url` al mismo modelo (`deepseek-v4.1-flash-1017`, input text+image), con el mismo
      esquema estricto y la misma validación que el extractor de texto. No descarga la imagen.
      `normalizeFlyerDatesText()` convierte separadores de cartel (`8·9·10`) a guiones y completa el
      año del catálogo cuando el flyer solo dice `'27`, para que el panel pueda comparar fechas.
      **No publica nada**: crea una propuesta `pending` normal.
- [x] Endpoint `POST /api/admin/festivals/:id/extract-flyer-lineup` (requireAuth + requireAdmin).
      Exige `festivals.flyer`; guarda con `db.createLineupProposal()` (idempotente por
      festival+hash del flyer; si ya fue revisada devuelve 409). Botón **"Extraer flyer"** en la
      tabla de Festivales, visible solo si el festival tiene flyer. Al terminar ofrece ir a
      "Propuestas de lineup".
- [x] `vercel.json` sube `maxDuration` a 60 s para `app.js`: la extracción real tardó ~10 s y el
      default de Vercel puede cortar la función.
- [x] Prueba real con el cartel de NOS Alive: 22 artistas con día, `partial`, confianza 0.90-0.95,
      costo ~USD 0,00044-0,0007 por corrida. Se creó la propuesta id 25 (pending) para revisar. La
      ruta está cubierta en `npm run test:extract` con fetch simulado (prompt, `image_url`, hash y
      normalización de fechas), sin red.
- [x] **Acción de deploy resuelta (30/11/2026):** Nelson agregó `OPENROUTER_API_KEY` a Vercel.
      El botón "Extraer flyer" ya funciona en producción.

### Flyer manual y subida a Supabase Storage (30/11/2026)

- [x] **Cargar flyer a mano** en Admin → Flyers: panel **colapsable** (click en el título), con
      **buscador de festival** (mismo patrón que "Buscar Festival...", por nombre/ciudad/país) a la
      izquierda y **URL** a la derecha; **subida de imagen desde la PC** debajo con un **único
      botón**: dice "Elegir imagen" (abre el picker nativo, que está oculto) y pasa a
      **"Enviar imagen"** cuando hay archivo; el preview es clickeable para cambiar la imagen. La
      URL reusa el `PUT /api/admin/festivals/:id`; el archivo va a Storage.
- [x] **Subida desde la PC:** `server/supabaseStorage.js` sube a Supabase Storage (bucket
      `festival-flyers`) y guarda la URL pública en `festivals.flyer`. Endpoint
      `POST /api/admin/flyer-upload?festival=<id>` (requireAuth + requireAdmin) con cuerpo binario
      `image/*`; el parser `express.raw({ limit: '6mb' })` está en `app.js`. Acepta JPG/PNG/WebP
      hasta **5 MB**.
- [x] **Variables:** solo hace falta `SUPABASE_SERVICE_ROLE_KEY` (o `SUPABASE_SECRET_KEY`), server
      only. `SUPABASE_URL` **no es obligatoria**: se deriva del username de `DATABASE_URL`
      (`postgres.<project-ref>`); en este proyecto da `https://ujtkurimrtonnqeizucr.supabase.co`.
      La `DATABASE_URL` sola no sirve para Storage: es Postgres, no la API HTTP.
- [x] El módulo **verifica que el bucket exista y sea público** antes de subir; si no, devuelve un
      error claro ("El bucket no es público"). La ficha usa la URL pública sin token.
- [x] Botón **"Extraer lineup del flyer"** en el mismo formulario tras guardar/subir; también
      aparece en la tabla de Festivales. Flujo completo: subir imagen → extraer → propuesta →
      aprobar.
- [x] **Limpieza:** el rollover borra el objeto de Storage (best-effort) antes de poner
      `flyer = NULL`; si la URL es externa (NOS Alive), el helper no hace nada.
- [x] **Tabla de Festivales (30/11/2026):** el nombre es un link a `/festival/<id>` (abre en
      pestaña nueva); las acciones quedaron en **Editar / Eliminar**. "Extraer flyer" se movió al
      modal de edición, visible solo si hay flyer, con explicación: manda la imagen al modelo de
      visión y crea una propuesta **pendiente** en "Propuestas de lineup" (no publica nada).
- [x] **Tamaño del flyer (migration 026, aplicada 30/11/2026):**
      `festivals.flyer_width SMALLINT` con CHECK 0-100. `NULL` = CSS por defecto (hasta 800 px),
      `0` = oculto, `1-100` = `max-width: X%` en la ficha. En el modal se edita con un **slider**
      al lado del preview + checkbox "Usar tamaño por defecto" (NULL). La ficha lo aplica solo si
      hay valor. Tests de round-trip cubren que la clave se omite en NULL.
- [x] **Modal de edición (30/11/2026):** "Fuente oficial del lineup" **es el link** (se actualiza
      con el input, sin el enlace separado "Abrir fuente en una pestaña nueva").
- [x] Tests `npm run test:storage` (URL/key, tipos, path, subida, bucket privado/inexistente,
      validaciones y borrado). Pasan todos los demás.
- [x] **Config local verificada (30/11/2026):** bucket `festival-flyers` público y
      `SUPABASE_SERVICE_ROLE_KEY` (`sb_secret_...`) en `.env`. Prueba real: subida de un PNG 1x1,
      GET público 200 `image/png`, borrado y listado del bucket en 0 objetos. `SUPABASE_URL` se
      derivó bien (`https://ujtkurimrtonnqeizucr.supabase.co`).
- [x] **No sugerir flyers si el festival ya tiene uno (15/12/2026):** el barrido lee `festivals.flyer` y no extrae candidatas cuando ya hay un flyer confirmado (ni siquiera consulta las imágenes). `saveFlyerCandidates` revalida en la base antes de insertar. Cargar un flyer a mano descarta las candidatas sugeridas del festival; el listado admin y el reporte semanal también filtran sugeridas de festivales con flyer. Se descartaron las 3 candidatas viejas de NOS Alive (ids 7-9).
- [ ] **Falta en Vercel:** agregar `SUPABASE_SERVICE_ROLE_KEY` a Environment Variables (Production).
      `SUPABASE_URL` es opcional (se deriva de `DATABASE_URL`).

### Newsletter semanal (30/11/2026)

- [x] **Migración 027 aplicada en Supabase:** `users.newsletter_opt_in` (default FALSE),
      `newsletter_opted_at` y `newsletter_last_sent_at`. Nadie recibe nada hasta que el admin lo
      active en **Usuarios → Newsletter**.
- [x] **Contenido:** novedades de los festivales favoritos del usuario en la ventana desde el
      último envío (o 7 días, tope 30): lineups aprobados por el radar, entradas a la venta/
      preventa/agotadas/próximamente y fechas actualizadas. Si alguno de sus artistas aparece en el
      lineup nuevo, se menciona. **Solo se envía si hay al menos una novedad.**
- [x] **Panel:** sub-tab **Newsletter** dentro de Usuarios, con checkbox por usuario, contador de
      suscriptos y **"Enviar prueba a mi email"** (manda una muestra si no hay novedades). El
      newsletter real corre en el workflow semanal.
- [x] **CLI** `scripts/newsletter.js`: `--dry` (default, muestra quién tiene novedades),
      `--apply` (envía y marca `newsletter_last_sent_at`) y `--test=<email>`. El workflow
      `lineup-scan.yml` corre `--apply` después del reporte, con `continue-on-error`.
- [x] **Baja sin login:** link HMAC en cada email (`/api/newsletter/unsubscribe?u=&t=`), GET para
      el link y POST para el one-click de Gmail (`List-Unsubscribe-Post`). No toca lineups.
- [x] **Header y estilo (30/11/2026):** email verde oscuro con la paleta del tema. El logo real de
      la app va como **PNG embebido por CID** (`server/assets/festival-match-logo.png` + attachment
      inline de Resend), no como URL remota: los clientes bloquean imágenes externas y el header
      salía roto. El preview usa `public/img/festival-match-logo.png`. Logo 30% más chico (210 px).
      El grupo de muestra usa el asunto genérico, sin repetir "Festival Match".
- [x] **Proveedor: Resend** (HTTP, funciona desde Vercel y GitHub Actions). Variables:
      `RESEND_API_KEY`, `NEWSLETTER_SECRET` (firma de baja) y opcional `NEWSLETTER_FROM`
      (default `Festival Match <onboarding@resend.dev>`, que solo entrega al dueño de la cuenta).
      Para enviar a todos los usuarios hay que verificar un dominio en Resend y cambiar
      `NEWSLETTER_FROM`; el código no cambia.
- [x] **Nelson quedó suscripto** (`nelsoncabrera06@gmail.com`, id 13). Los demás usuarios siguen en
      FALSE hasta que se activen desde el panel.
- [x] Tests `npm run test:newsletter`: token HMAC, builder (lineup/entradas/fechas/artistas), sin
      novedades, muestra, HTML/texto y Resend con fetch simulado. Pasa toda la suite.
- [ ] **Setup pendiente:** crear la cuenta de Resend con `nelsoncabrera06@gmail.com`, generar una
      API key y agregar `RESEND_API_KEY` + `NEWSLETTER_SECRET` en `.env`, en **Vercel** (botón de
      prueba) y en **GitHub Actions** (workflow semanal). Generar el secreto con
      `openssl rand -hex 32`.

- [x] **Caso Quilmes Rock (diagnóstico 30/11/2026):** la fuente oficial es
      `https://www.quilmesrock.com.ar/faqs` y se revisó hoy (HTTP 200, sin errores); el FAQ no
      publica la grilla. El lineup está solo en Instagram, y el radar no lee Instagram (CDN 403).
      Por eso sigue `unannounced` con 0 artistas. Con "Cargar flyer a mano" se puede subir la
      captura del post, extraer el lineup con visión y aprobarlo.

### Radar de lineups — paso 18: datos de festivales en hiatus (09/11/2026)

- [x] Causa raíz encontrada: `hiatus` se usaba como pausa infinita (`next_check_at = NULL`) y el
      scanner solo miraba lineups, no fechas. Glastonbury y Mysteryland quedaron congelados con
      `dates = '2027 (confirmado)'` aunque ya tenían fechas oficiales.
- [x] `server/festivalFactsExtractor.js` + `scripts/festival-facts.js`: revisan SOLO los festivales
      en `hiatus`, empiezan por la web oficial y siguen hasta 2 links del mismo dominio con el año
      objetivo o palabras como ticket/news/info. La fuente de lineup se usa como respaldo si la
      portada no alcanza (necesario para Rock in Rio, cuya home es un redirect).
- [x] **Propuestas persistidas:** `migrations/021_festival_fact_proposals.sql` crea
      `festival_fact_proposals` y `festival-facts.js --apply` guarda una propuesta por
      festival/hash. Nada se publica solo.
- [x] **Aprobación admin:** nuevo tab "Datos de festival" con comparación actual vs propuesta,
      fechas editables, estado, fuente y evidencia. Aprobar actualiza `dates`, `lineup_status`,
      `starts_on` y `ends_on` en una transacción; rechazar no toca `festivals`.
- [x] Las fechas se normalizan al formato español del catálogo (`23-27 Junio 2027`,
      `27-29 Agosto 2027`, `Septiembre 2028`) para que `dateRange.js` derive las columnas
      estructuradas.
- [x] El reporte semanal y el issue muestran "Datos de festivales en hiatus" con actual vs
      detectado, sugerencia, cambios, evidencia y fuente, y enlazan al tab de admin.
      `has_news` también se activa con cambios de datos, no solo con propuestas de lineup.
- [x] `migrations/020_resume_hiatus_checks.sql`: pone `next_check_at = NOW()` en las filas hiatus
      que estaban en NULL. **Aplicada por Nelson el 09/11/2026.**
- [x] `migrations/021_festival_fact_proposals.sql`: tabla de propuestas de datos.
      **Aplicada en Supabase** (verificado el 19/11/2026: la tabla existe y tiene 3 propuestas
      aprobadas).
- [x] Prueba real (09/11/2026, 4 festivales, USD 0,0009): **Glastonbury** 23-27 junio 2027,
      **Mysteryland** 27-29 agosto 2027, **Bonnaroo** sin edición 2027, **Rock in Rio** septiembre
      2028. El dato de Google que parecía decir Rock in Rio 2027 probablemente era Rock in Rio
      Lisboa; la web oficial de Río dice 2028. Esto refuerza que la fuente de verdad debe ser la
      web oficial.
- [x] Tests `npm run test:facts` (contexto de página, links, validación, página de noticias,
      `no_edition`, fechas parciales, normalización, persistencia de propuestas y aprobación)
      y `npm run test:radar` actualizado para la sección de datos.
- **Expansión futura:** usar un buscador externo (Brave/Serper/DuckDuckGo) como descubrimiento
  para festivales que no están en hiatus. Se decidió no sumar otra API/secret todavía: la web
  oficial ya alcanza para los 4 hiatus y el buscador solo debería proponer URLs, nunca ser fuente.
- [x] Tests `npm run test:radar`: CLI, semana sin novedades, propuesta nueva, pendiente sin
      anuncio explícito, fallo del extractor, fallo por propuesta, aprobaciones recientes y
      fuentes con error.
- [x] **Decisión de contenido resuelta (19/11/2026):** Sónar se aprobó el 09/11/2026 con
      20 artistas y quedó `partial`. `lineup_proposals` no tiene pendientes: 9 aprobadas y
      2 rechazadas (NOS Alive por respuesta vacía del modelo y Lollapalooza Brasil por edición
      equivocada).

**Invariantes del extractor (no re-litigar):** solo crea propuestas; publicar requiere
aprobación admin (paso 15); nunca modificar `festivals` desde el extractor; idempotencia por
festival + hash de la observación; `processed_at` al consumirla.

- [ ] Decisión humana pendiente: publicar desde el admin los lineups 2027 ya visibles de **Sónar (30 artistas), AMF, Ilosaarirock (parcial) y Time Warp**. No hay que esperar a la IA para eso, pero tampoco se hace automáticamente.
- Nota operativa: el scanner semanal con línea base completa solo genera observaciones cuando cambia el contenido relevante. El issue semanal se abre solo si la corrida produjo propuestas nuevas o fallos de extracción; si no, el reporte queda en el step summary.

### Mejora en curso (21/10/2026): región inicial por ubicación

- [x] En la primera visita, elegir región con el país que Vercel infiere por IP: países
  latinoamericanos → Latinoamérica; europeos → Europa; Estados Unidos → USA.
- [x] Recordar la selección manual en `localStorage` para que prevalezca en visitas futuras.
- [x] En la primera visita, preseleccionar también el país detectado por IP si hay festivales
  de ese país en la región; recordar los cambios manuales de país junto con la región.
- [x] Si no hay país reconocible (por ejemplo, localhost), inferir países latinoamericanos
  comunes por zona horaria; si no, usar USA. No se consulta un servicio externo de geolocalización.
- [x] **Región `global` (09/11/2026):** se agregó la opción "Global" al filtro de región para
  buscar en todo el catálogo sin cambiar de región. En backend, `REGIONS.global` es la unión de
  códigos/nombres de las tres regiones, así que `/api/festivals`, `/api/user/festivals`,
  `/api/demo/festivals` y `/api/artist-events` ya la aceptan sin casos especiales. El loop de
  "otras regiones" saltea `global` para no duplicar. En frontend, `global` se recuerda en
  `localStorage`, no preselecciona el país detectado por IP y el filtro de país queda vacío.
  Verificado con el server local: `region=global` devuelve los 63 festivales; `region=europe`, 43.
- [ ] Revisar en localhost y producción, incluyendo cambiar de región y recargar. Localhost no
  expone la IP pública al backend; ahí la detección usa la zona horaria del navegador.

### Catálogo argentino ampliado (21/10/2026)

- [x] Se agregaron Cosquín Rock, Quilmes Rock, Primavera Sound Buenos Aires, Creamfields
  Argentina y Festival Bandera a `server/festivals.json`: 63 festivales y 412 entradas de
  artistas anunciados en lineups 2026/2027. Se regeneró `migrations/002_festivals.sql`.
- [x] Aplicado en Supabase el 21/10/2026 con `migrations/007_argentine_festivals.sql`; consulta
  de verificación confirmó los cinco registros y sus lineups. No re-aplicar
  `002_festivals.sql`: su `ON CONFLICT` reemplaza los datos de los 58 festivales existentes y
  puede borrar cambios hechos desde el panel admin. La migración incremental solo inserta los
  cinco nuevos y acomoda el orden, preservando el contenido actual del resto.
- Fuentes de fechas y grillas: [Cosquín Rock](https://cosquinrock.net/),
  [Quilmes Rock](https://www.quilmesrock.com.ar/),
  [Primavera Sound](https://www.primaverasound.com/en/news/gorillaz-y-the-strokes-encabezan-los-inconfundibles-carteles-del-esperado-regreso-de-primavera-sound-a-buenos-aires),
  [Creamfields Argentina](https://www.creamfields.ar/) / [grilla 2026](https://tn.com.ar/musica/noticias/2026/08/19/creamfields-argentina-anuncio-su-line-up-completo-con-lo-mejor-de-la-musica-electronica-nacional-e-internacional/) y
  [Festival Bandera](https://www.cadena3.com/noticia/sociedad/el-festival-bandera-confirmo-el-line-up-para-su-edicion-2026-en-rosario_570060).

### Lineups argentinos revisados (22/10/2026)

- [x] `confirmed`: Cosquín Rock (115 artistas), Primavera Sound Buenos Aires (40), Creamfields
  Argentina (30), Festival Bandera (32) y Lollapalooza Argentina (75).
- [x] Quilmes Rock, Ultra Buenos Aires y Festival Buena Vibra siguen `unannounced`: no se encontró
  una grilla publicada para las ediciones del catálogo.
- [x] `migrations/008_refresh_argentine_lineups.sql` aplicada en Supabase el 22/10/2026; lectura
  posterior confirmó los conteos. Solo cambió `lineup` y `lineup_status` de estos cinco; no
  reemplazó otros campos ni tocó los otros 58 festivales.
- Fuentes: [Primavera Sound Buenos Aires](https://www.primaverasound.com/en/buenos-aires/lineup-buenos-aires),
  [Lollapalooza Argentina](https://www.lollapaloozaar.com/),
  [grilla completa de Lolla 2027](https://tn.com.ar/musica/noticias/2026/10/08/la-grilla-de-lollapalooza-2027-travis-scott-charli-xcx-the-killers-tini-david-guetta-y-queens-of-the-stone-age-entre-otros/),
  [Cosquín Rock](https://cosquinrock.net/),
  [Festival Bandera](https://www.redboing.com/festival-bandera-2026-confirmo-los-horarios-y-ya-se-sabe-cuando-toca-cada-artista/) y
  [Creamfields Argentina](https://tn.com.ar/musica/noticias/2026/08/19/creamfields-argentina-anuncio-su-line-up-completo-con-lo-mejor-de-la-musica-electronica-nacional-e-internacional/).

### Revisión de lineups de Latinoamérica (22/10/2026)

- [x] `confirmed`: Lollapalooza Chile 2027 (84 artistas), Lollapalooza Brasil 2027 (74) y
  Corona Capital 2026 (71). `Festival Estéreo Picnic` 2027 tiene 33 artistas publicados y queda
  `partial` hasta que se confirme que el cartel está cerrado.
- [x] `Vive Latino` 2027 tiene fechas oficiales (13-14 marzo), pero todavía no publicó artistas.
  `Rock in Rio` no tiene edición en 2027; el sitio oficial ya anuncia septiembre de 2028, sin lineup.
  Ultra Buenos Aires 2027 y los otros festivales argentinos pendientes siguen sin anuncio de lineup.
- [x] `migrations/009_refresh_latam_lineups.sql` aplicada en Supabase el 22/10/2026. La lectura
  posterior confirmó los seis registros y sus conteos. Actualizó lineups/estados y fechas de Lolla
  Brasil, Vive Latino y Rock in Rio; no re-aplicar `002_festivals.sql` para desplegar estos cambios.
- [x] Catálogo actualizado: 63 festivales y 603 entradas de artistas en lineups de 2026/2027.
- Fuentes: [Lollapalooza Chile oficial](https://lollapaloozacl.com/), [cartel completo de Chile](https://codigopreventa.com/festival-lollapalooza-chile-2027/),
  [Lollapalooza Brasil oficial](https://www.lollapaloozabr.com/), [grilla completa de Brasil](https://www.cnnbrasil.com.br/pop/musica/lollapalooza-brasil-2027-confira-o-line-up-completo-da-proxima-edicao/),
  [Festival Estéreo Picnic oficial](https://www.festivalestereopicnic.com/artistas),
  [Corona Capital oficial](https://www.coronacapital.com.mx/), [Vive Latino 2027](https://www.infobae.com/mexico/2026/09/10/vive-latino-confirma-fechas-y-sede-para-la-edicion-2027/) y
  [Rock in Rio oficial](https://rockinrio.com/rio/pt-br/informacoes/).

### Revisión de lineups de USA (22/10/2026)

- [x] `confirmed`: Austin City Limits 2026 (130 artistas únicos, cartel completo). `Ultra Miami`
  2027 tiene anunciada la primera fase (25 artistas) y queda `partial`.
- [x] `Bonnaroo` no tendrá edición en 2027; queda `hiatus`. Coachella 2027, Lollapalooza Chicago
  2027 y EDC Las Vegas 2027 siguen `unannounced`; no se encontraron anuncios oficiales de lineup.
- [x] `migrations/010_refresh_usa_lineups.sql` aplicada en Supabase el 22/10/2026; la lectura
  posterior confirmó los tres registros y sus conteos. Solo actualizó Bonnaroo, ACL y Ultra Miami.
- Fuentes: [Bonnaroo oficial](https://support.bonnaroo.com/hc/en-us/articles/52741158558740-Bonnaroo-2027),
  [ACL oficial](https://www.aclfestival.com/lineup) / [cartel por día](https://www.jambase.com/festival/austin-city-limits-2026),
  [Ultra Miami oficial](https://ultramusicfestival.com/lineup), [Coachella oficial](https://coachella.com/2027-advance-sale),
  [Lollapalooza oficial](https://www.lollapalooza.com/lineup) y [EDC Las Vegas oficial](https://lasvegas.edc.com/lineup/).
- Catálogo actual: 63 festivales y 751 entradas de artistas en lineups de 2026/2027.

### Revisión de lineups de Europa (22/10/2026)

- [x] `Primavera Sound Barcelona` tiene el cartel anunciado: se cargaron los 88 nombres de la
  lista publicada por LOS40 y el estado pasa a `confirmed`. La fuente informa 151 propuestas
  incluyendo el programa ampliado; esta lista corresponde al cartel musical anunciado.
- [x] `Rock am Ring` y `Rock im Park`: 50 nombres confirmados al sumar la primera ola y los
  anuncios del 21/10; siguen `partial` porque anunciaron que habrá más artistas. Fechas de RiP
  corregidas a 4-6 junio 2027.
- [x] `Roskilde` (18), `NOS Alive` (3), `Rock Werchter` (5), `Tuska` (15), `Hurricane` y
  `Southside` (17 cada uno), y `Provinssi` (Children Of Bodom) actualizados con artistas
  publicados. Todos permanecen `partial` mientras los festivales anuncian más nombres. Provinssi
  se corrigió además: los otros nueve artistas de su lineup local eran del 2026, no 2027.
- [x] `Open'er` tiene 10 artistas anunciados y queda `partial`; `Steelfest` tiene sus primeros
  40 nombres publicados y queda `partial`. También se corrigieron fechas oficiales de Open'er,
  Lowlands, Pukkelpop, Reading, Leeds, Nummirock, Helsinki City Festival, Pori Jazz y Steelfest.
- [x] `AMF 2026` pasa a `confirmed` con sus 8 artistas oficiales. Los demás festivales europeos
  revisados permanecen `unannounced` o `hiatus` cuando no hay lineup de la edición del catálogo.
- [x] `migrations/011_refresh_europe_lineups.sql` aplicada en Supabase el 22/10/2026. La lectura
  confirmó los 20 registros europeos y el total global: 63 festivales, 1.031 entradas de lineup.
  No re-aplicar `002_festivals.sql`.
- Fuentes: [Primavera Sound A-Z](https://www.primaverasound.com/pt/es/lineup) / [lista del cartel](https://los40.com/2026/10/05/primavera-sound-2027-desvela-su-cartel-con-doechii-bad-gyal-o-lola-young-todos-los-artistas-que-actuaran-en-el-festival/),
  [Rock am Ring](https://www.rock-am-ring.com/en/line-up) / [ola del 21/10](https://www.rock-am-ring.com/news/21-oct-26-zweite-line-up-welle-fuer-2027),
  [Roskilde](https://new-prod-test.roskilde-festival.dk/en/news/rf27-first-18-acts-are-ready),
  [NOS Alive](https://nosalive.com/en/festival/myles-smith/), [Rock Werchter](https://www.rockwerchter.be/en/news/sam-fender-closes-main-stage-on-saturday-3-july),
  [Tuska](https://tuska.fi/en/tuska-2027-heavy-metal-icons-judas-priest-confirmed-as-headliner),
  [Hurricane](https://hurricane.de/line-up/) / [Southside](https://southside.de/en/line-up/?view=all),
  [Provinssi](https://www.provinssi.fi/en/program/), [Open'er](https://opener.pl/en/2026-line-up),
  [Steelfest](https://steelfest.fi/pages/steelfest-2027), [AMF](https://amf-festival.com/),
  [Reading](https://www.readingfestival.com/info), [Leeds](https://www.leedsfestival.com/info),
  [Lowlands](https://lowlands.nl/updates/), [Pukkelpop](https://www.pukkelpop.be/en/),
  [Nummirock](https://www.nummirock.fi/), [Helsinki City Festival](https://www.helsinkicityfestival.fi/info/) y
  [Pori Jazz](https://porijazz.fi/).
- Catálogo local: 63 festivales y 1.031 entradas de artistas en lineups de 2026/2027.

### Mejora "Mis Artistas" (24/10/2026, sesión 9)

- [x] Tab **Mis Artistas** rediseñado (item #4 de `dev_local/Cosas para mejorar.txt`). Solo
  tocaron `public/app.js` y `public/theme.css`; `styles.css` intacto (capa base). Commiteado
  en `dev` (`7724717 Mis Artistas: seccion mejorada...`). **Pendiente confirmar: merge
  `dev` → `main`** (Nelson recibió los comandos; producción se actualiza al pushear main).
- Qué cambió:
  - El 🎸 hardcodeado de cada card (`artist-tour-icon`) se eliminó del template; no era un
    fallback de imagen fallida, iba siempre a 32px.
  - Dos grupos con orden alfabético, y el agrupado decide según si el lookup encontró algo:
    **On tour** (fechas en la región, festivales del catálogo, o gira en otras regiones) y
    **Sin fechas encontradas** (lista densa de solo nombres).
  - En "Sin fechas" el nombre es un `<a>` a Google con tooltip "Buscar tour", y la query es
    `"{artista} tour"`, **sin año** — lo mismo para el link interno de las cards y para el
    título `🎪 En festivales` (ya no lleva `${currentYear}`).
  - **La × de eliminar ya no existe en este tab**: la única vía es Editar Preferencias.
  - Triángulo de expandir/contraer en las cards On tour (`▶`/`▼`), a la **izquierda** del
    nombre (patrón disclosure, botón fijo 20×20). Default expandido; el estado vive en
    `artistTourCollapsed` y sobrevive a re-renders por idioma.
- **Filtro de país ahora aplica a las giras** (bug real): el backend de `/api/artist-events`
  solo filtraba por región completa (todo Latam), ignorando el país activo. Ahora
  `applyCountryFilter()` filtra antes de agrupar: `festivalAppearances` por código ISO y
  `events` contra nombre localizado (`Intl.DisplayNames`) + `COUNTRY_INFO` + código. Si a un
  artista no le queda nada tras el filtro, baja a "Sin fechas". El link "Ver los N conciertos"
  usa el conteo filtrado, no `totalRegionEvents` crudo.
- **Carga progresiva en paralelo** (reemplaza el `for...await` secuencial, que sumaba
  latencias): `Promise.all` pero cada respuesta llegada dispara `renderArtistsTours()`.
  `artistsToursPending` muestra un pie "Cargando N artistas más...". `toursLoadEpoch`
  invalida respuestas tardías tras cambiar de región (evita datos de Europa en la lista de
  Latam). El coste real: cada request de `/api/artist-events` relee el catálogo con
  `db.getFestivals()` y el pool es `max: 1`, así que ~2-3N queries se encolan. **Optimización candidata a futuro, NO hecha**: cachear el catálogo en memoria en el endpoint.
- Bug latente arreglado de paso: `handleLanguageChange` llamaba `renderArtistsTours()` que
  **no existía** → cambiar de idioma con tours cargados tiraba `ReferenceError` y cortaba el
  re-render a mitad (artistas y géneros nunca se re-renderizaban). Ahora la función existe
  y ese path funciona.
- Estilo: los overrides van en `theme.css` (bloques "Mis Artistas: tarjetas de gira
  compactas" y "grupos On tour / Sin fechas"). Nombre a 15px/600 fijo — gana también sobre
  el `@media` móvil de `styles.css` porque `theme.css` carga después por diseño. La regla
  `.artist-tour-icon` quedó huérfana en `styles.css` a propósito (capa base no se toca).
- Verificado con `node --check public/app.js` y balance de llaves de `theme.css`. Prueba a
  mano en localhost pendiente al momento de mergear.

---

## 🔴 RETOMAR ACÁ — 09/10/2026, sesión 8 (fin del día)

**Merge `diseno` → `main` HECHO** (confirmado por Nelson). La rama `diseno-azul`
se probó y se descartó: ganó el lima "mil veces". `Mejorar diseño.txt` todo en
DONE (login con foto, buscador ancho, región desplegable, header sutil, sin Top
Artistas, solo-favoritos, colores).

**Sin confirmar al cerrar:** commit/push del detalle admin (3 archivos en `main`
sin commitear), verificación de producción, borrado de `diseno` + dominio preview.
Ver `agent-plan/plan.md` (sección Estado y Paso 8) con el protocolo y los comandos listos.

**Migración 006 APLICADA el 09/10** (confirmado por Nelson + verificado: `picture`
no aparece en `information_schema`, `/health`, `/api/demo/artists` y `/auth/me`
en 200 a ~0.5s — sin el timeout de 40s del incidente).

**El paso 4 está CERRADO.** Seed aplicado, commiteado, pusheado, deployado, y el panel admin
funcionando en producción (edit de lineup, borrado y aprobación de sugerencia probados a mano).

**Estado del working tree:** hay cambios locales sin commit. No asumir que el árbol está limpio.

### Desarrollo local y OAuth (07/10/2026)

- Nelson decidió que localhost comparta la base de Supabase de producción. No mantener una DB
  local: PostgreSQL 16 se detuvo, desinstaló y se borró el clúster creado durante la sesión.
- `npm run dev` es el comando local; el watcher usa `--watch-path` para evitar `EMFILE` en
  macOS. `app.js` carga `.env.local` antes de `.env`. El `.env.local` ignorado por Git tiene
  `ALLOW_LOCAL_PRODUCTION_DB=true` y el redirect URI local; `DATABASE_URL` y credenciales
  OAuth se heredan de `.env`. **No leer ni imprimir secretos.**
- `server/db.js` exige el opt-in para que un proceso fuera de Vercel pueda usar hosts Supabase.
  Con el opt-in, `initServices()` hace `SELECT 1` y omite `initDatabase()` para no ejecutar DDL
  en producción. El resto de endpoints que escriben sí afecta la DB compartida.
- El inicio y las rutas GET del demo se comprobaron contra Supabase; no se hicieron escrituras.
- Google OAuth local usaba el redirect de Vercel porque `.env.local` no definía
  `GOOGLE_REDIRECT_URI` y `.env` sí. Ya se agregó `http://localhost:8080/auth/google/callback`
  a `.env.local` y `.env.local.example`; `server/auth.js` ahora usa ese puerto como fallback.
  Se verificó que la URL generada hacia Google lleva el callback de localhost. **Pendiente:**
  Nelson debe reiniciar si hace falta y probar el flujo completo en el navegador.
- El tema visual quedó en `public/theme.css`, no en `styles.css`: es una capa de override
  cargada después, y volver al diseño anterior es borrar el `<link>` de `index.html` y el
  archivo. Ver "Tema visual" más abajo. Nelson ya confirmó que la web se ve igual que antes.
- Se reemplazó la carpa del logo por un ecualizador SVG.

### Tema visual: `public/theme.css` es una capa aparte

`public/styles.css` (3706 líneas) tiene el diseño base. `public/theme.css` (431) lleva el
**refresh visual** como capa de override, cargada **después** en `index.html`. El orden de los
`<link>` es lo que le da precedencia; CSS no necesita build step para eso.

Por qué están separados, y no integrado:

1. **Volver atrás es barato:** borrar el `<link>` y el archivo. No hay que reescribir 3700
   líneas que funcionan, ni generar un diff gigante.
2. **El diff del commit se lee:** se ve el tema nuevo entero, en vez de un parche de 414
   líneas pegado al final de otro archivo.

Reglas para tocarlo:

- **`theme.css` va SIEMPRE después de `styles.css` en `index.html`.** Invertirlo lo deja de
  pisar y vuelve el diseño viejo, sin ningún error visible.
- El bloque `@media (prefers-reduced-motion: reduce)` quedó en `styles.css` a propósito: es una
  red de accesibilidad y le sirve también al diseño anterior. Sigue aplicando igual porque sus
  declaraciones son `!important`, que ganan sobre cualquier declaración normal sin importar el
  orden de carga.

### Estado de la rama `diseno` (07/10/2026, sesión 7)

Trabajo **sin commitear**, en la rama `main`. No pushear nada a `main`: primero va a una rama
`diseno`, que Vercel despliega como preview sin tocar producción.

Los cambios de diseño de Codex se aislaron en `public/theme.css` (407 líneas movidas tal cual,
verificado con balance de llaves: las mismas 664 llaves antes y después del reparto). Nelson
confirmó en localhost que la web se ve idéntica.

**La foto de perfil del usuario se eliminó** (decisión de Nelson): no se muestra ni se guarda.
Google manda la foto en el scope `userinfo.profile`, que se **mantiene** porque es el único que
trae `name` y no hay scope de "solo nombre"; de la foto no se almacena ni el link, porque es de
Google y se invalida solo (ya había roto dos veces). Migración `006_drop_user_picture.sql`.

⚠️ **La 006 NO se puede correr hasta después del merge.** Ya se aplicó una vez y hubo que
revertirla: el código viejo de producción leía `users.picture`, y sin la columna el login se
caía (`/auth/me` con cookie pasó de 0.4s a 40s de timeout). Para revertir, en Supabase:
`ALTER TABLE public.users ADD COLUMN IF NOT EXISTS picture TEXT;`. Lo único que rompe es
**código viejo + columna dropeada**; código nuevo + columna vieja es inofensivo.

### Orden de despliegue (importante)

1. Merge de la rama a `main` → producción se actualiza sola.
2. Recién ahí, correr `006_drop_user_picture.sql` en Supabase.

Al revés, el login queda caído. La lección: **cualquier migración que dropee una columna la lee
el código que está en producción hoy.** Verificar siempre contra el código desplegado, no
contra el del working tree.

Al retomar: el diseño sigue sin mergear. Nelson tiene que revisar el resto de pantallas
(`/login`, `/festivals`, calendario, modo demo) y decidir; después va el merge.

### Estado de producción (07/10/2026, tras el incidente de la 006)

Verificado: `/auth/me` con cookie en 0.41s, `/health` OK, demo en 200. La columna `picture`
existe de nuevo (con los valores NULL: los dos links de Google no se pudieron recuperar, no
estaban en ningún otro lado).

**El paso 4 hizo esto:** `festivals.json` → tabla `festivals`. Los 4 endpoints del panel admin
dejaron de hacer `fs.writeFileSync` (que en Vercel daba `EROFS` → 500). Se generó
`002_festivals.sql` con un script, se escribieron 5 queries en `db.js`, y se migraron los 4
callers del catálogo en `server.js`. **El matching no necesitó refactor**: `rowToFestival()`
devuelve un objeto deep-equal al del JSON, verificado.

### Estado de producción (29/09/2026)

Un solo usuario (vos, `role = admin,dev`, cuenta de Google con `password_hash` NULL), 1
artista, 1 sesión viva hasta el 03/10. Las 8 rutas de la suite de deploy en 200.

### El keepalive (paso 8) YA ESTÁ CONFIGURADO

El secret `DATABASE_URL` ya existe en GitHub (Settings → Secrets and variables → Actions) y
el workflow corre bien: *"Base de datos activa y con escritura habilitada"*, verificado el
29/09/2026. **No hay nada pendiente acá.** La base no se va a pausar.

El refresh del catálogo a 2027 está aplicado en Supabase: no se borró ningún festival; los
lineups 2026 se limpiaron para no mostrarlos como actuales, y los carteles/fechas 2027 se
cargaron solo con anuncios oficiales confirmados. Ver paso 11.

El demo user (4b) está terminado. El paso **6** (Spotify) está **terminado y funcionando**
(07/10/2026): Nelson creó la app en el Dashboard y tanto producción como local conectan la
cuenta y traen top artists. El error genérico del Dashboard del 29/09 se resolvió solo; ver el
paso 6. Lo único pendiente ahí es no duplicar `SPOTIFY_TOKEN_ENCRYPTION_KEY` en Preview.

El paso **9** (GCP/Docker) queda pospuesto: Docker forma parte del caso
práctico de Terraform en `Festival-Match-infra`. **No borrar Dockerfiles ni
`.github/workflows/docker-publish.yml`.** Antes de tocar cualquier otro resto de GCP, mostrar
el inventario y acordar el alcance.

### Estado de tareas siguientes

El 30/09/2026 se preparó el refresh del catálogo para las temporadas 2026 y 2027 (paso 11). El
JSON conserva los 58 festivales; ediciones ya pasadas quedaron para 2027 o por anunciar, y se
preservaron AMF, Austin City Limits y Corona Capital con sus fechas/carteles de fin de 2026.
Se cargaron seis carteles parciales 2027. El seed inicial con 34 entradas se aplicó a Supabase
el 30/09/2026; luego se regeneró y reaplicó con 120 entradas al restaurar los festivales de fin
de año. También se quitó el año del título visible y del nombre de la pestaña. El calendario ahora abre
en el mes siguiente al mes local del navegador, y admite fechas de un solo día como `24 Octubre 2026`. Fuentes oficiales consultadas: [Primavera Sound](https://www.primaverasound.com/en/barcelona/tickets-barcelona), [Rock am Ring](https://www.rock-am-ring.com/en/info), [Rock im Park](https://www.rock-im-park.com/en/info), [Sziget](https://szigetfestival.com/en/festival-info), [Roskilde](https://www.roskilde-festival.dk/nyheder/tak-for-i-aar-vi-ses-i-2027), [Flow](https://www.flowfestival.com/en/program/music/), [Rock Werchter](https://www.rockwerchter.be/en/about-rock-werchter), [Tuska](https://tuska.fi/info/info/), [Provinssi](https://www.provinssi.fi/en/), [Ilosaarirock](https://ilosaarirock.fi/), [Lollapalooza Argentina](https://www.lollapaloozaar.com/informacion), [Lollapalooza Chile](https://sitiospublicos.bancochile.cl/bch-stage/cartelera/detalle/lollapalooza-chile-2027), [NOS Alive](https://nosalive.com/en/festival/tame-impala-2/), [EDC Las Vegas](https://www.edc.com/), [Ultra Worldwide](https://umfworldwide.com/ww/).

`Cosquín Rock` se identificó como posible incorporación regional (6–7 febrero 2027, [FAQ oficial](https://cosquinrock.net/preguntas-frecuentes/)), pero no se agregó al catálogo porque esta actualización solo cubre festivales existentes.

El demo user (4b) ya está en Supabase y probado por Nelson. La migración **004** para RLS y
revocar permisos Data API se ejecutó correctamente en Supabase (29/09/2026); Security
Advisor quedó en 0 errores y muestra 8 sugerencias informativas de “RLS enabled, no policy”,
esperadas porque ninguna tabla de la app se expone por la Data API. Last.fm ya está integrada y
probada. La migración **005** de conexiones Spotify también fue aplicada manualmente en
Supabase, y la conexión funciona: Nelson la probó con su cuenta. Docker se conserva.

En esta sesión se agregó un buscador de festivales a `/festivals`, con filtros por nombre,
ciudad, ubicación y país, compatible con grilla/lista/calendario e idiomas es/en/fi. Nelson
lo probó en producción y confirmó que funciona; quiere pulir el diseño más adelante.

**Buscador sin acentos (09/11/2026):** `filterFestivals()` comparaba con
`toLocaleLowerCase()` y no encontraba "sonar" en "Sónar Barcelona". Ahora normaliza los dos
lados con `normalizeString()` (NFD sin diacríticos), la misma que ya usaba el buscador de
favoritos. Vale para el catálogo y para la tabla del admin, que comparten la función. El
término se guarda crudo en `currentFestivalSearch` y se normaliza al comparar.

También se quitó `prompt: 'consent'` del OAuth de Google: Nelson confirmó que ahora el login
va más directo. Si se necesita probar localmente Google OAuth, agregar
`http://localhost:8080/auth/google/callback` a las URI autorizadas de Google y usarlo en
`GOOGLE_REDIRECT_URI` del `.env`.

El perfil demo tiene **20 artistas en DB**. `public/app.js` también mantiene una lista de
nombres para la sección de fechas de gira. Localhost comparte la Supabase de **producción**;
las escrituras desde local afectan esos datos. Consultar el bloque de reanudación para el
opt-in y la precaución de no tocar el esquema al iniciar.

---

## Qué es el proyecto

App web que matchea el gusto musical de un usuario con flexibles europeos /riberyanos / latinoamericanos.
Cada usuario carga sus artistas (a mano, MusicBrainz o Last.fm) y la app calcula un `% match` contra el lineup de cada festival.

- **Autor:** Nelson Cabrera — objetivo actual: revivir el proyecto como pieza de portfolio.
- **Historia:** estuvo hosteado en Google Cloud Run + Cloud SQL (~2024-2026) y se dio de baja por costos.
  Ahora se migra a **Vercel + Supabase** con el objetivo de costo **$0/mes**.
- **Estado:** frontend y lógica completos. Abandonado desde mayo 2026. Última URL: `festival-match-580030276004.europe-north1.run.app` (caída).

---

## Stack (no cambiar)

- **Backend:** Node.js + Express 4 (CommonJS, sin transpilar), `pg`, `bcryptjs`, `google-auth-library`, `axios`
- **Frontend:** vanilla JS + CSS. **Cero build step, cero framework, cero bundler.**
- **i18n:** español / inglés / finlandés, archivos JSON en `public/i18n/`
- **DB:** PostgreSQL (hoy `pg` crudo + SQL en strings, sin ORM)

### Decisiones de arquitectura que ya están tomadas — NO re-litigar

- **El frontend usa rutas relativas** (`fetch('/api/...')`). Está bien y hay que mantenerlo:
  si el front y la API viven en el mismo dominio de Vercel, no hay CORS y las cookies funcionan sin tocar nada.
  **Nunca hardcodear un dominio en `public/`.**
- **La forma de los objetos festival no cambia** al mover los datos a la DB. `{ id, name, city, location, country, dates, website, image, lineupStatus, lineup[], description, note }`
  Es la clave de que el matching no requiera refactor.
- **Supabase se usa como Postgres plano** vía `pg`, no el SDK de Supabase. El SQL actual sigue válido.
- **Vercel sirve `public/` como estático por CDN.** `express.static()` está ignorado por Vercel y se puede borrar.

---

## Estructura

```
app.js                # Entry point de Express para Vercel: crea la app y llama registerServer()
vercel.json           # Rewrite SPA: todo lo que no sea /api, /auth o /health -> /index.html
server/server.js      # Rutas API + auth + admin, dentro de registerServer(app)
server/db.js          # Pool pg serverless + schema init + todas las queries
server/auth.js        # Google OAuth + middlewares requireAuth/optionalAuth
server/festivals.json # 63 festivales. YA NO SE LEE EN RUNTIME: es la
                      # fuente editable del seed que genera scripts/ (step 4)
public/               # app.js (3240 líneas), index.html, styles.css, theme.css, i18n/
agent-plan/           # Plan de trabajo de Nelson (plan.md + el HTML generado). NO va al
                      # repo: está en .gitignore. No confundir con la fuente de verdad
                      # del estado del proyecto, que es este archivo
scripts/              # generate-festivals-migration.js (genera 002_festivals.sql)
migrations/           # Schema versionado. 001_init.sql a 022 aplicados en Supabase.
                      # 002 no se re-aplica; las demás posteriores son incrementales.
                      # 002 NO se re-aplica (su ON CONFLICT pisa el catálogo). 007+ son incrementales.
.github/workflows/    # keepalive.yml (cron Supabase), lineup-rollover.yml (rollover semanal),
                      # lineup-scan.yml (barrido + facts + extractor + reporte semanal) + docker-publish.yml
migrations/festival_match_backup_20260505.dump  # Backup de Cloud SQL (20260505). Ignorado por
                      # git vía `*.dump`. Datos viejos de 2026, opcional. NO confundir con
                      # los .sql de al lado: esos SÍ están versionados (ver Trampa 6)
README.md             # Inglés (default en GitHub) — es el que se ve primero
README_es.md          # Español, espejo de README.md
```

**Los dos README van en paralelo:** si tocás uno, tocá el otro. Están en inglés y español
a propósito (portfolio: el que llega a un recruiter es el inglés). Son cortos a propósito —
~75 líneas, escaneables de un pantallazo. No convertirlos en documentación técnica.

Números que aparecen en los README y hay que mantener al día si cambian: **63**
festivales, **900+ artistas anunciados** en lineups 2026/2027 (la cifra exacta en la DB al
19/11/2026 era 907; se publica aproximada para que no envejezca con cada propuesta aprobada),
**3 regiones** (europe / usa / latam), **3 idiomas** (es/en/fi), `npm start` en el **:8080**.

---

## ⚠️ Migración a Vercel + Supabase

**Estado: la app está VIVA con base de datos en producción.** Login con Google, registro,
sesiones, artistas, géneros, favoritos y el panel de admin funcionan contra Supabase.
Verificado el 26/09/2026 con la suite de "Cómo verificar un deploy" (12 rutas en 200) y
con el flujo de auth probado localmente contra la base real.

Hechos: pasos 1, 2, 3, 4, 5, 6, 7, 8 y 10, y 4b (demo read-only). El paso 6 (Spotify) quedó
completo el 07/10/2026. El paso 9 queda pospuesto. El 4 está **completo y con el seed aplicado
en Supabase**.

### Por qué hay que hacerlo (contexto para sesiones futuras)

En Vercel el filesystem es **read-only e inmutable** y las instancias son **efímeras**.
Eso rompe 3 cosas del código actual. Nada más necesita cambiar.

### Pasos

- [x] **1. Supabase: proyecto + infra** — **HECHO 26/09/2026** (`c32d202`)
  Proyecto `festival-match`, ref `ujtkurimrtonnqeizucr`, región **us-east-2** (Ohio).
  `migrations/001_init.sql` aplicado: las 7 tablas, verificadas **columna por columna contra
  el dump de Cloud SQL** para que el restore de datos viejos no necesite transformaciones.
  El seed de los 58 festivales quedó fuera de esta migración: va en `002_festivals.sql` junto con
  el paso 4, para que el historial de migraciones cuente la historia.

  **Lo que hay que saber para tocar la conexión (las dos trampas, ver "Trampas"):**
  - Pooler **transaccional, puerto 6543**, host `aws-0-us-east-2.pooler.supabase.com`.
    El "Direct connection" (`db.<ref>.supabase.co`) es **IPv6-only en free tier**: no sirve.
  - La string **NO lleva `?sslmode=require`**, contra lo que dice la doc de Supabase.

- [x] **2. Vercel: entry point** — **HECHO Y VERIFICADO EN PROD el 25/09/2026** (`c0d2699`)
  Después del push, `/api/demo/artists` pasó de 404 a 200 y las 10 rutas de la suite dan 200
  con JSON real. El frontend lo sigue sirviendo el CDN (`x-vercel-cache: HIT`), o sea que
  el rewrite de `vercel.json` sigue ganándole al catch-all de la función, como se esperaba.

  **Causa del deploy sin backend:** `app.js` no cumplía el contrato de entry de Express
  que exige Vercel. La doc ([Express on Vercel](https://vercel.com/docs/frameworks/backend/express))
  pide dos cosas: que el archivo **importe `express`** y que **exporte la app** (en CommonJS,
  `module.exports = app`) o use un port listener. El `app.js` viejo solo hacía
  `module.exports = require('./server/server')`: técnicamente exportaba una app de Express,
  pero no importaba `express` ni creaba ninguna app, así que la detección —que es estática—
  no lo reconocía y no armaba la función. Por eso `Framework Preset = Express` en el dashboard
  no alcanzó: el preset estaba bien, el entry no.

  **Lo que quedó (no revertir):**
  - `app.js` (raíz, 62 líneas) es el entry: `require('express')`, `const app = express()`,
    los middlewares globales (`cors`, `express.json`, `cookieParser`, `express.static`),
    `registerServer(app)` y `module.exports = app`. Ese es el patrón que la doc marca
    como "default export". Importado sin abrir puerto: verificado que `require('./app.js')`
    registra 42 rutas + 7 middlewares y **no** llama `listen`.
  - `server/server.js` exporta `{ registerServer, initServices, PORT }`. Las ~40 rutas
    viven dentro de `registerServer(app)`; ya no crea su propia app ni importa
    `express`/`cors`/`cookie-parser` (todo eso se mudó a `app.js`).
  - `initServices()` (ex `startServer()`) hace `initDatabase` + `fetchCurrentYear` + logs,
    ya **sin** el `listen`: el puerto lo abre `app.js` detrás de
    `if (require.main === module)`, y se llama después de escuchar para que un fallo de DB
    no tumbe el arranque.
  - `npm start` / `npm run dev` → `node app.js` (antes `node server/server.js`).
  - El catch-all `app.get('*')` ahora pasa callback a `res.sendFile`: en Vercel
    `express.static()` se ignora y `public/` no viaja en el bundle, así que si una ruta de
    la SPA llegara a la función devuelve 404 con un log claro en vez de un 500 opaco.
  - `vercel.json` (sin cambios, verificado en prod): rewritea todo lo que no sea `/api`,
    `/auth` o `/health` a `/index.html` para los deep links de la SPA (History API, no hash).
  - ~~`festivals.json` vía `require` y no `fs.readFileSync`, para que el bundler lo rastree.~~
    **Reemplazado el 29/09/2026 por el paso 4**: el catálogo vive en la tabla `festivals`.
    Este require ya no está; el seed lo genera `scripts/generate-festivals-migration.js`.
  - Error handler final al cierre de `registerServer` (Express 4 no captura rechazos async).
  - Cache de tour dates tolerante a fallos de DB, para que el modo demo funcione sin base.

  **Verificado localmente** (suite completa en "Cómo verificar un deploy"): las 11 rutas
  dan 200, los deep links devuelven el HTML de la SPA, los 404 de `/api/*` son JSON, y sin
  `DATABASE_URL` el server levanta igual (demo + MusicBrainz funcionan).

  **Lo único que no se puede verificar sin deployar:** que la detección de Vercel acepte
  el entry. ~~Si `/api/demo/artists` sigue dando 404 con `x-vercel-error: NOT_FOUND`:~~
  ~~ya no aplica: el 25/09/2026 aceptó el entry y la función está andando.~~ Si algún día
  vuelve a pasar, el orden de abajo es el que funcionó:
  - Dashboard → Project → Settings → General → **Framework Preset = Express**
    (ya se hizo una vez y no alcanzó *porque el entry no cumplía el contrato*; ahora sí).
  - Build logs: Vercel reporta el framework que detectó.
  - Alternativa si sigue sin detectarse: `"framework": "express"` explícito en `vercel.json`.

- [x] **3. Pool de Postgres serverless** — **HECHO 26/09/2026** (`c32d202`)
  En `server/db.js`: `max: 1` (el pooler multiplexa), `connectionTimeoutMillis: 10000`,
  `idleTimeoutMillis: 10000`, `ssl: { rejectUnauthorized: false }` explícito, y
  `pool.on('error')`. **El handler de error no es opcional:** sin listener, un `'error'`
  del pool es un `throw` no capturado que **mata la instancia** de Vercel. Pasa de verdad
  con Supabase (corta conexiones ociosas, y el free tier pausa el proyecto).
  Los `setInterval` de cleanup (sesiones y tour cache) quedaron detrás de
  `if (require.main === module)`: en serverless no corren y son redundantes.
  Además `generateSessionId()` pasó de `Math.random()` a `crypto.randomBytes()`: los ids
  de sesión son credenciales bearer con 7 días de vida, no un string cualquiera.

- [x] **4. `festivals.json` → tabla `festivals`** — **CERRADO 29/09/2026** (commiteado, pusheado, seed aplicado, admin probado a mano en producción)
  Arregla el bug: los 4 endpoints que tocaban el filesystem dejaron de hacerlo. En Vercel
  `fs.writeFileSync` daba `EROFS` → 500 "Error al guardar".

  **Lo que quedó:**
  - `migrations/002_festivals.sql` — tabla `festivals` + seed de las 58 filas.
    **GENERADO** por `scripts/generate-festivals-migration.js` desde `server/festivals.json`.
    Editar el `.sql` a mano se pierde en la próxima regeneración; para cambiar un lineup se
    edita el JSON, se regenera y se aplica con psql. Tiene `--check` para verificar que esté
    al día (usable en CI o antes de un deploy).
  - `db.js`: `getFestivals` / `getFestivalById` / `createFestival` / `updateFestival` /
    `deleteFestival`, más `rowToFestival()` que mapea la fila a **exactamente** el objeto que
    tenía en el JSON. `initDatabase()` también crea la tabla, así que el dev local levanta
    con el schema listo (el seed no: eso va con psql, como `001_init.sql`).
  - `server.js`: los 4 callers de `getFestivals()` ahora usan `await db.getFestivals()`.
    **Ojo, son 4 y no 3**: el cuarto es `findArtistInFestivals()`, que usa
    `/api/artist-events/:artistName` y era fácil no ver. Le cambié la firma para que reciba
    el catálogo ya cargado en vez de hacer una segunda query con un pool de `max: 1`.
    **Ese cuarto endpoint no tenía try/catch**, y como el catálogo ahora es una query, un
    fallo de base le daba un 500. Se degrada a `festivalAppearances: []` con un `console.warn`,
    igual que el NIVEL 2 ya hacía con su cache. Recordar esto al tocar cualquier endpoint que
    ahora lea de la DB: las queries nuevas pueden fallar y el try/catch tiene que existir.

  **Lo que se gana:** una sola fuente de verdad. Antes `getFestivals()` devolvía el array del
  `require()` mientras `GET /api/admin/festivals` releía el archivo, así que una edición se
  veía en el panel y no en el matching hasta reiniciar. Eso desapareció por construcción.

  **Lo que se pierde:** editar el catálogo editando un archivo ya no cambia la app. Hace
  falta regenerar el seed y aplicarlo. Es el costo de que el admin pueda escribir.

  **Decisiones de schema, y por qué:**
  - `id TEXT PRIMARY KEY`, no `SERIAL`: el id es un slug legible que ya se usaba, sale en
    las URLs del frontend y es la referencia de `user_festivals.festival_id`.
  - `lineup` como `TEXT[]`, no `jsonb`: son listas de strings planos, y el
    matching lo recibe como array de JS sin parsear nada.
  - **Sin columna `region`**: se deriva de `country` con `REGIONS[region].countryCodes`.
    Con columna habría dos definiciones de región peleándose.
  - `sort_order INTEGER NOT NULL`: preserva el orden curado del JSON (los festivals gemelos
    están juntos, y el orden es del autor). `ORDER BY sort_order` devuelve el mismo orden.
  - `CHECK (lineup_status IN ('confirmed','partial','unannounced','hiatus'))`: lo escribe el
    admin desde un select. Sin el CHECK entraría garbage y el frontend caería en silencio al
    default `unannounced`.
  - `updateFestival` usa un **whitelist** (`UPDATABLE_FESTIVAL_FIELDS`) armado en el
    mismo archivo que la query, no `SELECT *` ni "lo que venga en el body". `id` y
    `sort_order` quedan fuera a propósito.

  **Cómo verificar (29/09/2026):** los tests quedaron en el repo y **no necesitan base de
  datos**: interceptan el módulo `pg` y simulan lo que Postgres respondería.
  ```bash
  npm run test:festivals          # los dos tests
  npm run seed:festivals:check    # el .sql está al día con el JSON
  ```
  - `scripts/verify-festivals-roundtrip.js` — **deep-equal de los 58 objetos** DB contra el
    JSON. Es lo que garantiza que el matching no cambia: mismas claves, mismos valores. Las
    claves opcionales se **omiten** en vez de volver `undefined`, así que ni siquiera
    aparecen en `Object.keys()`. También checkea invariantes: `lineup` siempre array,
    `lineupStatus` siempre uno de los 4, orden preservado.
  - `scripts/verify-festivals-queries.js` — que ningún valor de usuario quede interpolado en
    el SQL (usa valores marcador que no pueden aparecer por casualidad), que la cantidad de
    `$N` coincida con los parámetros, que las columnas del `SET` salgan del whitelist, y que
    `id`/`sort_order` no sean escribibles.
  - El seed en sí se verificó parseando el `.sql`: 58 filas × 15 valores, 648 artistas,
    3 `image` NULL, 2 `hiatus`, `sort_order` 1..58, apostrophes escapados
    (`Open''er`, `Parque O''Higgins`).
  - **Y después contra la base real**: seed aplicado con `psql` (ver "Seed APLICADO" arriba),
    los 6 números verificados con `SELECT` directo contra Supabase.

  ### ⚠️ `psql` en esta máquina: existe, pero NO está en el PATH

  Costó media sesión de la sesión 1. **`libpq` 18.6 ya estaba instalada** (del 11/08), pero
  Homebrew la instala como *keg-only* (no la linkea en `/opt/homebrew`) porque conflictúa
  con `postgresql`. Por eso `which psql` no da nada y `brew info libpq` dice "Installed":
  **es el chequeo que hay que hacer antes de concluir que falta.**

  ```bash
  ls /opt/homebrew/opt/libpq/bin/psql        # el binario, aunque which no lo encuentre
  brew info libpq                            # "Installed (on request)"?
  ```

  El 29/09/2026 se agregó al final de `~/.zshrc` (con backup en `~/.zshrc.bak`):
  ```bash
  export PATH="/opt/homebrew/opt/libpq/bin:$PATH"
  ```
  Si en algún momento `psql` vuelve a faltar del PATH, es que esa línea se perdió: repetir
  esto. **No hace falta `brew install` ni Docker.** Docker no se usa para nada en este
  proyecto, y en una máquina de 8 GB es una carga que no vale la pena.

  ### ⚠️ Historial: el `.env` local apuntaba a PRODUCCIÓN

  Hasta el 06/10/2026 `dotenv.config()` cargaba el `.env` local, que tenía la URL de Supabase;
  por eso `npm start` podía crear tablas y escribir en producción. La protección actual carga
  `.env.local` primero y `server/db.js` requiere `ALLOW_LOCAL_PRODUCTION_DB=true` para permitir
  un host Supabase desde localhost. Nelson eligió compartir producción el 06/10/2026; su
  `.env.local` ya contiene la confirmación. Toda escritura local afecta producción.

  El incidente original ocurrió cuando `initServices()` → `initDatabase()` creó la tabla
  `festivals` vacía en Supabase. El seed se aplicó antes del deploy; `/api/demo/festivals`
  devuelve 200 aunque el catálogo esté vacío, así que no confiar solo en el status HTTP.
  `initDatabase()` no debe tratarse como inocuo ante una URL de producción.

  El orden del deploy fue obligatorio y por un motivo concreto: con la tabla vacía,
  `/api/demo/festivals` devuelve **200 con lista vacía**, no un error. Si se hubiera
  deployado el código sin sembrar primero, la app habría mostrado 0 festivales en
  producción sin decir nada — el peor tipo de falla para un portfolio: silenciosa.
  **Resuelto: el seed ya está aplicado, el orden se respetó.** La lección, para que no se
  repita: **`initDatabase()` no es inocuo contra la base real.**

- [x] **4b. Usuario demo read-only en la DB** — **HECHO** (29/09/2026)
  Goal: que `/api/demo/*` deje de servir un array hardcodeado y lea de un usuario real de la
  DB, para que el demo no se desincronice del matching ni de los artistas reales.

  **Decisiones de Nelson (29/09/2026):** el demo entra al hacer click, sin iniciar sesión;
  el usuario de DB es una cuenta técnica sin contraseña ni acceso OAuth. El perfil es
  compartido y de solo lectura para visitantes. Nelson cargará a mano algunos artistas
  favoritos y festivales favoritos en DB una vez creada la cuenta.

  **Implementado, migración aplicada por Nelson y demo probado:**
  - `migrations/003_demo_user.sql` crea `demo@festival-match.invalid` sin credenciales y
    siembra los 20 artistas actuales. `user_artists.image` queda disponible para cargar
    imágenes. La migración no agrega favoritos; se cargarán manualmente después.
  - `db.getDemoProfile()` busca esa cuenta y devuelve artistas y favoritos.
  - `/api/demo/artists` y `/api/demo/festivals` leen el perfil de DB. Los festivales marcan
    `isFavorite` desde `user_festivals`.
  - Las rutas de escritura existentes requieren sesión; las rutas demo son solo GET.
  - `public/app.js` registra los listeners antes de esperar `/auth/me` y ahora muestra el
    error que devuelve la API si la configuración DB del demo todavía falta.
  - El menú superior también aparece en modo demo como “Demo user”; el logout del demo
    vuelve a inicio sin llamar a `/auth/logout` ni afectar sesiones reales.
  - El badge “Modo Demo - Artistas de ejemplo” ya tiene traducciones es/en/fi y se actualiza
    al cambiar el idioma mientras el demo está abierto.
  - Las imágenes y los festivales favoritos se pueden ajustar manualmente en DB cuando
    Nelson quiera curar el perfil; esto no bloquea el funcionamiento del demo.

  **Investigación previa del 29/09/2026:**

  **Cómo funciona hoy el demo (verificado en el código):**
  - `server/server.js:1043` — `demoArtists`, un array de **20** artistas (no 22, como decía
    antes este doc) con `{ name, image, genres }`. Las `image` son URLs de CDN de Spotify.
  - `server/server.js:1066` — `/api/demo/artists` devuelve el array tal cual, sin tocar la DB.
  - `server/server.js:1070` — `/api/demo/festivals` lee los festivales de la región desde
    `db.getFestivals()`, calcula el match con `normalizeString()` sobre los nombres del array,
    y devuelve `isFavorite: false` hardcodeado.
  - `public/app.js:1316` — `startDemo()` setea `isDemo = true` y hace `fetch` de los dos
    endpoints en paralelo. `renderUserArtists()` (línea 1811) muestra un badge "Modo Demo".
    **Los endpoints devuelven `isDemo: true` y el frontend se apoya en eso para pintar el
    badge y para decidir si manda `credentials: 'include'` (línea 1801).**
  - O sea: el frontend ya está preparado para el modo demo. **No hace falta tocar `public/`**
    salvo que se quiera cambiar el texto del badge.

  **El bloqueo de diseño, ya resuelto por decisión:**
  - **Read-only, con reset por sesión DESCARTADO**: con N visitantes compartiendo un `user_id`,
    el que entra borra los artistas del que está mirando. En un portfolio dos personas a la
    vez es el caso normal. O sea que el usuario demo **se comparte y nunca se escribe**.

  **Schema:**
  - `user_artists` **no tiene columna `image`** (`migrations/001_init.sql:46`), y el demo
    actual muestra fotos de Spotify. Hay que agregar `image TEXT` nullable → migración
    `003_demo_user.sql`.
  - `user_artists` tampoco tiene géneros: viven en `user_genres (user_id, genre)`. Si el demo
    tiene que seguir mostrando los `genres` del array, hay que sembrarlos también.
  - Los 20 artistas del array se siembran con un `INSERT` del `user_id` del demo, con
    `image` y con sus géneros. **Comparar contra `server/festivals.json`**: ese archivo
    ya es la fuente del seed y `scripts/generate-festivals-migration.js` es el patrón a
    seguir para generar la migración en vez de escribir el SQL a mano.

  **Verificación:** `npm run test:festivals` y la suite de deploy (abajo) tienen que seguir
  dando lo mismo. Y probar el demo a mano, que es el único path que no usa sesión.

- [x] **5. `initDatabase()` fuera del arranque** — **HECHO, pero por accidente y mejor así**
  No hubo que tocar nada: `initServices()` (y por lo tanto `initDatabase()`) solo corre
  dentro de `if (require.main === module)` en `app.js`, y en Vercel eso nunca es cierto.
  O sea que el schema en producción existe **únicamente** por `migrations/001_init.sql`.
  `initDatabase()` sigue existiendo y se usa en dev local.

  **Consecuencia que hay que tener presente:** como el seed de admin vivía adentro de
  `initDatabase()`, en producción nunca se iba a aplicar. La migración corrió con la base
  vacía (`UPDATE 0`) y el primer admin que se registró con Google quedó con `role = 'user'`,
  sin poder entrar al panel. **Arreglado en `findOrCreateUser()`** (`a13c62f`): el rol se
  resuelve en el INSERT contra `ADMIN_EMAILS`, así no depende de acordarse de un UPDATE.
  `ADMIN_EMAILS` también pasó a ser env var, con el valor original como fallback.

- [x] **6. APIs externas** — **Spotify FUNCIONA; Last.fm funciona** (actualizado 07/10/2026)
  - **worldtimeapi.org: HECHO** (`c32d202`). `fetchCurrentYear()` borrado; `currentYear`
    quedó como `new Date().getFullYear()` a nivel de módulo.
  - **Bandsintown está muerta:** `rest.bandsintown.com` devuelve **403** (partner-only desde 2025).
    `/api/artist-events` siempre cae al fallback de búsqueda. La UI ya lo maneja, no rompe.
  - **Spotify: FUNCIONA en producción y también en local.** Nelson creó la app en el Dashboard
    (el error genérico del 29/09 se resolvió solo) y el flujo de conectar la cuenta y elegir
    top artists anda. La tabla de tokens es `spotify_connections` (migración 005); los refresh
    tokens se cifran con AES-256-GCM. Rutas bajo `/auth/spotify/*` y `/api/spotify/*`,
    protegidas por la sesión de Festival Match.
  - **Redirect URIs registrados en el Dashboard de Spotify** (ambos, el match es exacto):
    `https://festivalmatch.vercel.app/auth/spotify/callback` (producción) y
    `http://127.0.0.1:8080/auth/spotify/callback` (local).
  - ⚠️ **`SPOTIFY_TOKEN_ENCRYPTION_KEY` no se duplica nunca.** La tabla `spotify_connections`
    es compartida entre producción y preview, así que una clave distinta en Preview deja la
    conexión de producción sin poder descifrar su refresh token. Si alguna vez se prueba
    Spotify en preview, se **copia** la misma clave.
  - Local funciona porque `.env` tiene las cuatro variables y `.env.local` no pisa
    `SPOTIFY_REDIRECT_URI`. Ojo: quedó en `127.0.0.1` mientras el de Google usa `localhost`;
    es feo pero funciona, y cambiarlo rompe el login de Spotify local salvo que también se
    registre el otro URI en el Dashboard.

- [x] **7. Google OAuth** — **HECHO 26/09/2026**
  El proyecto de GCP viejo estaba **borrado** (lo eliminó para cortar costos), así que hubo
  que crear credenciales nuevas: proyecto `festival-match`, consent screen **External /
  In production**, redirect URI `https://festivalmatch.vercel.app/auth/google/callback`.
  Se eligió In production a propósito: en *Testing* un recruiter no puede ni entrar
  (le da "access blocked"). Se acepta el cartel de "app no verificada" y se documentó en
  el README el click *Advanced → Go to Festival Match*.
  Ojo: al crear el client, Google descarga un `client_secret_*.json` a la raíz del repo.
  Ya está en `.gitignore` (este repo es público).
  Verificado en producción: login con Google funcionando contra la base real.

- [x] **8. Pausa de Supabase a los 7 días** — **HECHO 26/09/2026** (`.github/workflows/keepalive.yml`)
  Es el fallo más silencioso del proyecto: no es que la app quede lenta, es que el primer
  visitante la ve **rota**. Para un portfolio es lo peor, porque el link que mandás en una
  postulación deja de abrir justo cuando alguien lo mira.
  Cron diario `SELECT 1` a las **11:17 UTC** (no a las 11:00: en la punta de la hora se
  acumulan todos los cron de GitHub y se retrasan). Falla con código ≠ 0 si la base no
  responde, y chequea `transaction_read_only` para distinguir "pausado" de "caído", así
  GitHub avisa por mail. Se probó a mano con *Run workflow* desde la pestaña Actions.
  **Secret `DATABASE_URL` en GitHub: YA CREADO y verificado** (29/09/2026). Corriendo el
  workflow a mano responde *"Base de datos activa y con escritura habilitada"*. Ojo si se
  regenera alguna vez: tiene que ser la misma string que en Vercel, **terminada en `/postgres`
  y sin `?sslmode=require`**.
  La alternativa con Vercel Cron quedó descartada: requiere el plan Pro ($25/mes).

- [ ] **9. Restos de GCP / Docker** — **NO BORRAR Docker (decisión de Nelson, 29/09/2026)**
  Docker es parte del proyecto relacionado `Festival-Match-infra`, usado para aprender
  Terraform y desplegar esta app. Conservar los 3 Dockerfiles y
  `.github/workflows/docker-publish.yml` (publica las imágenes a GHCR que puede consumir
  esa infraestructura). Inventario actual de referencias GCP en este repo:
  En `server/server.js` ya se quitaron los dos comentarios obsoletos: el que atribuía el
  puerto 8080 a Google Cloud y la etiqueta de Cloud Run en `/health` (29/09/2026). La ruta
  sigue siendo útil para verificar la app. `migrations/001_init.sql` y este archivo mencionan
  GCP/Cloud SQL como contexto histórico; `package-lock.json` trae `gcp-metadata` como
  dependencia transitiva de `google-auth-library`. No hay configuración `gcloud` ni archivos
  de despliegue de Cloud Run/Cloud SQL. Las referencias históricas se conservan.
  **Google OAuth sigue activo y no es basura.**

- [x] **10. Seguridad Supabase: RLS en tablas de `public`** — **HECHO** (29/09/2026)
  El Security Advisor muestra las 8 tablas de la app (`festival_suggestions`, `festivals`,
  `sessions`, `tour_cache`, `user_artists`, `user_festivals`, `user_genres`, `users`) con RLS
  desactivado; la consulta de Nelson confirmó permisos SELECT/INSERT/UPDATE/DELETE para
  `anon` en todas. `migrations/004_secure_public_tables.sql` activa RLS sin políticas y
  revoca privilegios a `anon`/`authenticated` en tablas y secuencias. Nelson la ejecutó en
  Supabase y SQL Editor respondió `Success. No rows returned`. La app no usa la Data
  API desde el navegador; Express conecta por `DATABASE_URL` con el usuario pooler
  `postgres.<project-ref>`, por lo que las consultas backend siguen como owner. Verificado
  en Advisor: 0 errores y 8 sugerencias informativas por no tener políticas. Son esperadas:
  con RLS activado y sin políticas, `anon`/`authenticated` no acceden; el backend usa la
  conexión PostgreSQL propia. No agregar políticas salvo que en el futuro se exponga una
  tabla deliberadamente por la Data API.

- [x] **11. Refresh de temporadas y lineups 2026/2027** — **HECHO** (30/09/2026)
  Se conservaron las 58 entradas. Las fechas ya pasadas se movieron al ciclo 2027 (fecha exacta
  por anunciar si no está confirmada). Los festivales que todavía faltan en 2026 permanecen con
  sus fechas y lineups: AMF (24 octubre), Austin City Limits (2–4 y 9–11 octubre) y Corona
  Capital (20–22 noviembre). Lineups parciales oficiales disponibles para Rock am Ring, Rock im
  Park, Tuska, Provinssi, Rock Werchter, NOS Alive, AMF, Austin City Limits y Corona Capital.
  `migrations/002_festivals.sql` se regeneró con 120 entradas y se aplicó a Supabase con éxito
  (`INSERT 0 58`, `COMMIT`). `Cosquín Rock` quedó como posible agregado futuro.

- [x] **12. Desarrollo local conectado a Supabase** — **CONFIGURADO** (07/10/2026)
  Nelson eligió compartir la base de producción para no mantener una DB local. `.env.local`
  carga `ALLOW_LOCAL_PRODUCTION_DB=true`; `DATABASE_URL` viene de `.env`, sin copiar ni
  imprimir el secreto. Cualquier escritura desde localhost afecta Supabase. El servidor y el
  directorio del clúster PostgreSQL 16 instalados durante la sesión se detuvieron, eliminaron
  y desinstalaron para no consumir recursos. Con el opt-in, localhost omite `initDatabase()`
  para no alterar el esquema de producción, y valida la conexión con `SELECT 1`. Verificado
  en localhost contra Supabase: `/`, `/api/demo/artists` y `/api/demo/festivals?region=latam`
  respondieron 200. El watcher `npm run dev` usa watch-path para macOS. El callback de Google
  se fija en `.env.local` como `http://localhost:8080/auth/google/callback`, por encima del URI
  de producción que sigue en `.env`.

### Lo que NO hay que tocar

`public/` completo (app.js, index.html, styles.css, i18n), `auth.js`, toda la lógica de matching,
el panel admin (solo cambia la fuente de datos de los festivales), el sistema de sesiones en cookie.

---

## ⚠️ Trampas (costaron tiempo el 26/09/2026, no repetir)

### 1. `?sslmode=require` ROMPE la conexión con node-postgres 8.16

La doc de Supabase dice ponerlo. **Con `pg` 8.16.3 ese parámetro resuelve a
`ssl.rejectUnauthorized = true`**, y como la connection string se parsea **después** del
objeto de config, pisa el `ssl` del pool. Toda query falla con:

```
Error: self-signed certificate in certificate chain
```

Verificado con las 4 combinaciones: con `?sslmode=require` falla siempre (con o sin `ssl`
explícito en el código); sin el parámetro funciona. **La string no lleva el parámetro y el
TLS se configura en `server/db.js`.** Esto está documentado en el README también, porque es
el tipo de cosa que cualquiera va a intentar y se va a romper.

### 2. La cuál de las 3 connection strings de Supabase

| | Host | Sirve |
|---|---|---|
| **Pooler transaccional** | `aws-0-us-east-2.pooler.supabase.com:6543` | ✅ **esta** |
| Session pooler | mismo host, puerto 5432 | ✅ también sirve |
| Direct connection | `db.ujtkurimrtonnqeizucr.supabase.co:5432` | ❌ **IPv6-only en free tier** |

Regla para no equivocarse: **mirá el host**. Si dice `pooler.supabase.com` sirve; si dice
`db.`, no.

### 3. `pool.on('error')` no es opcional

Sin listener, un `'error'` del pool es un `throw` no capturado que **mata la instancia** de
Vercel. Con Supabase ocurre de verdad: el pooler corta conexiones ociosas y el free tier pausa
el proyecto.

### 4. Los secretos en el `.env` local y las copias duplicadas

El `.env` de la raíz tiene **varias líneas `DB_PASSWORD` comentadas** y solo una es la válida
(la de la sección `# Supabase`, con el project ref `ujtkurimrtonnqeizucr`).
Además, la `DATABASE_URL` de **Vercel es una copia independiente**: cambiarla en `.env` no la
cambia allá. Si divergen, el error es `password authentication failed` en prod con un `.env`
que parece correcto.

Al tocar la conexión, **probá siempre con `psql` antes de deployar.** La diferencia entre un
error de DNS/TLS y uno de auth es lo que dice si el problema es la string o la password.

### 5. `db.js` no carga `dotenv` por su cuenta

`require('dotenv').config()` está en `app.js` y en `server/server.js`, **no** en `db.js`.
Si probás `db.js` desde un script suelto, `DATABASE_URL` queda `undefined` y el pool cae al
fallback `postgresql://localhost/festival_match`. Cargá dotenv vos en el script de test.

### 6. `.gitignore` tenía dos problemas

- `*.sql` (de la época de los backups de base) **se comía `migrations/`**, dejando el schema
  sin versionar. Resuelto con `!migrations/*.sql`.
- El `client_secret_*.json` que descarga el Google Cloud Console **no estaba ignorado** y el
  repo es público. Resuelto.

### 7. El proyecto de GCP viejo estaba borrado

Lo eliminó para cortar costos, así que las credenciales de Google hubo que rehacerse desde
cero. Si algún día se borra un proyecto de GCP, asumí que **todas** sus credenciales
(client IDs, secrets, service accounts) mueren con él.

### 8. `which psql` no prueba que `psql` falte (29/09/2026)

Homebrew instala `libpq` como **keg-only**, sin linkearla en `/opt/homebrew`, porque
conflictúa con `postgresql`. En esta máquina `libpq` 18.6 estaba instalada desde el 11/08 y
`which psql` no encontraba nada. La sesión anterior concluyó de ahí que faltaba y
planteó un bloqueo de entorno que no existía (y propuso instalar Docker, que no hacía falta).

Antes de instalar nada: `brew info libpq` (dice "Installed (on request)") y
`ls /opt/homebrew/opt/libpq/bin/psql`. El chequeo cuesta un segundo y evita instalar
35 MB que ya estaban ahí. Ya está agregado al PATH en `~/.zshrc`; si desaparece, es que se
perdió esa línea, no que falte el paquete.

---

## Datos de la base vieja (opcional)

Hay un backup en `migrations/`: **`festival_match_backup_20260505.dump`** (22k, `pg_dump`
custom de Cloud SQL, 10/05/2026). Está en `.gitignore` (`*.dump`), **y sigue ignorado aunque
esté dentro de `migrations/`**: la excepción `!migrations/*.sql` solo levanta los `.sql`, y el
`*.dump` global gana igual. Verificado con `git check-ignore` después de moverlo (29/09/2026).

Vive junto a los `.sql` a propósito: todo lo que habla de la base en un solo lugar. La
diferencia es que los `.sql` están versionados y el `.dump` no.

Contenido (contado desde los `setval` del propio dump):

| Tabla | Filas |
|---|---|
| `users` | 6 |
| `user_artists` | ~30 |
| `user_genres` | ~22 |
| `user_festivals` | ~16 |
| `festival_suggestions` | 6 |
| `sessions` | 0 |
| `tour_cache` | 0 |

**El schema del dump es idéntico al de `migrations/001_init.sql`** (verificado columna por
columna), así que el restore entra sin transformaciones.

Si algún día se importa:

- **Usar `pg_restore --data-only`**, nunca un restore completo. El DDL del dump tiene
  `CREATE DATABASE ... LOCALE_PROVIDER = libc` y `GRANT ... TO cloudsqlsuperuser`, que no
  existen en Supabase y hacen fallar el restore a mitad.
- **No importar `sessions` ni `tour_cache`** (vacías y/o basura).
- **El orden de restore puede chocar con los FKs**: en el dump las tablas salen
  alfabéticamente, o sea `users` al final, pero `user_artists` referencia a `users`. Si
  `pg_restore --data-only` se queja, hacer dos pasadas: `users` primero, después el resto.
- **Las secuencias ya vienen en el dump** (`SEQUENCE SET` con `setval`), así que no hay que
  arreglarlas a mano. Esto no es un problema con este backup, pero sí lo es con un
  `pg_dump --data-only` común.
- **Decisión tomada: importar `users` con `password_hash` en NULL.** No existe flujo de UI
  para que un usuario logueado se cree su propia contraseña: `/auth/register` rechaza emails
  existentes, `/auth/login` dice "Esta cuenta usa Google", y el único que puede poner una
  contraseña es el panel admin. Así que NULL es lo único limpio, y de paso no se arrastran
  hashes bcrypt de 2024 a un dominio público. **Conservar `google_id`**, que es lo que hace
  que esas personas recuperen sus artistas al entrar con Google.

---

## Flujo de trabajo con git (regla del usuario)

**`git add`, `git commit` y `git push` los hace Nelson, no el agente.** Preparar los cambios
y darle el comando exacto sí es parte del trabajo.

Está aplicado con `permissions` en `~/.config/opencode/opencode.jsonc` (`deny` en add, commit,
push, pull, reset, checkout, switch, rebase, merge, stash, restore; `allow` en status, diff,
log, show, blame; y `git *` cae en `ask`). Ojo: **la config se carga al arrancar la sesión**,
así que recién en la sesión siguiente empieza a aplicar.

AGENTS.md no sirve para esto: es instrucción que el agente lee pero nada la impone. La
`permissions` del harness sí bloquean la operación.

---

## Variables de entorno

`.env.example` ya está completo (07/10/2026): están `DATABASE_URL`, `LASTFM_API_KEY` y
`ADMIN_EMAILS`. La nota anterior de que faltaban, ya no aplica.

**Solo hacen falta dos archivos, no tres.** `.env.example` documenta todo, y `.env.local` es
el único extra: se carga antes que `.env` y solo necesita lo que difiere en tu máquina. No hace
falta un `.env.local.example` — y el error de `db.js` al arrancar ya le dice a quien clone
exactamente qué variable crear y en qué archivo.

| Var | Notas |
|---|---|
| `DATABASE_URL` | Del **pooler transaccional, puerto 6543**, **sin `?sslmode=require`** (ver Trampa 1) |
| `GOOGLE_CLIENT_ID` / `_SECRET` / `GOOGLE_REDIRECT_URI` | Redirect URI apunta al dominio de Vercel. El `_SECRET` es el mismo en `.env` local y en Vercel |
| `LASTFM_API_KEY` | Sin ella no funciona la importación desde Last.fm |
| `ADMIN_EMAILS` | Opcional, lista separada por comas. Sin la var, el fallback hardcodeado es `nelsoncabrera06@gmail.com` |
| `ALLOW_LOCAL_PRODUCTION_DB` | **Solo en `.env.local`**, y solo si querés que localhost use la Supabase de producción. Sin ella, `db.js` cancela el arranque si detecta un host de Supabase fuera de Vercel |
| `SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET` | Credenciales de la app Spotify; secretos solo en `.env`/Vercel |
| `SPOTIFY_REDIRECT_URI` | Debe coincidir **exactamente** con el URI permitido en Spotify Dashboard. Ojo: en local quedó en `127.0.0.1` |
| `SPOTIFY_TOKEN_ENCRYPTION_KEY` | 32 bytes en base64; `openssl rand -base64 32`. **No la cambies ni la dupliques en Preview** (ver paso 6) |
| `OPENROUTER_API_KEY` | Necesaria en `.env` local, en el secret de GitHub Actions (workflow semanal) **y en Vercel** (botón "Extraer flyer"). Sin ella, la extracción por visión falla con "Falta OPENROUTER_API_KEY en el entorno" |

Nunca commitear `.env`. Ya está en `.gitignore`. El repo es **público**: auditar el historial
con `git log --all -p -S '<secreto>'` antes dedadeclarar que está limpio.

---

## Comandos

```bash
npm run dev     # node --watch app.js, en :8080
npm start       # node app.js
vercel dev      # para replicar el entorno de Vercel antes de deployar
```

**Ojo:** `.env.local` se carga antes que `.env`. La configuración actual autoriza localhost a
usar el `DATABASE_URL` de Supabase con `ALLOW_LOCAL_PRODUCTION_DB=true`; toda escritura local
afecta producción. El servidor PostgreSQL local se eliminó.

Para las migraciones, `psql` (ya está en el PATH, ver la nota del paso 4):

```bash
# aplicar una migración
set -a; source ./.env; set +a
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/002_festivals.sql

# verificar que la URL es la del pooler transaccional, SIN imprimir la password
echo "$DATABASE_URL" | sed -E 's#://[^@]*@#://***:***@#'
```

`-v ON_ERROR_STOP=1` es lo que hace que `psql` aborte en el primer error en vez de seguir y
commitear la transacción a medias. Con el `BEGIN`/`COMMIT` del `.sql` es seguro igual, pero
con `ON_ERROR_STOP` el fallo es ruidoso en vez de silencioso.

`app.js` es el entry de Express **y** el script de arranque. `server/server.js` ya no se
ejecuta directo: exporta `registerServer` / `initServices` / `PORT` y no abre ningún puerto.

## Deploy

- **URL en producción:** https://festivalmatch.vercel.app/
- Deploy desde el **dashboard de Vercel** importando el repo de GitHub. El usuario **no puede
  usar el CLI de Vercel** (escribe a ciegas), así que no intentar eso como sugerencia.
- **Estado al 29/09/2026:** la app **está viva con base de datos**. `DATABASE_URL` está en
  Vercel (pooler transaccional, sin `?sslmode=require`), Supabase tiene el schema aplicado
  (001 + 002, 58 festivales verificados con `SELECT`), el login con Google funciona contra
  la base real y **el panel admin anda**
  (el `EROFS` → 500 está resuelto). Verificado con la suite de abajo y probando el flujo
  completo: registro, login, cookie de sesión, CRUD de artistas con el UNIQUE (409 en
  duplicado), géneros, favoritos, sugerencia con FK a `users`, matching contra lineups
  reales, búsqueda en MusicBrainz y edición/borrado/aprobación desde el panel admin.
- **Env vars en Vercel:** `DATABASE_URL`, `LASTFM_API_KEY`, `GOOGLE_CLIENT_ID`,
  `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (las 3, en Production/Preview/Development).
- **🔜 Pendiente de configurar:** nada. El secret `DATABASE_URL` del keepalive ya está en
  GitHub y verificado; las env vars de Vercel están completas.
- Commits: `a13c62f` (keepalive + rol admin + READMEs) ← `c32d202` (migración Supabase,
  pool serverless, fixes de arranque) ← `e558f40` (READMEs) ← `c0d2699` (entrypoint).

### Cómo verificar un deploy (corré esto, no asumas)

```bash
B=https://festivalmatch.vercel.app
# 1. ¿Hay función de backend? Tiene que dar 200. Si da 404, no hay backend.
curl -s -o /dev/null -w '%{http_code}\n' "$B/api/demo/artists"
# 2. Si lo anterior da 200, chequeá el resto:
for p in "/" "/festivals" "/i18n/es.json" "/health" "/api/current-year" "/api/genres" \
         "/api/demo/festivals?region=europe" "/api/artist-events/Coldplay" "/auth/me"; do
  printf "%-38s -> %s\n" "$p" "$(curl -s -o /dev/null -w '%{http_code}' "$B$p" --max-time 20)"
done
```

Distinguir el 404 de Vercel del 404 de la app (importante, se confunden fácil):

```bash
curl -s -D - -o /dev/null "$B/api/demo/artists" | grep -i "x-vercel-error\|content-type"
```

- `x-vercel-error: NOT_FOUND` + `content-type: text/plain` → **no hay función**, el routing
  de Vercel no encontró handler. Es el síntoma del problema de detección de Express.
- `content-type: application/json` → la función **sí** está corriendo y es la app la que 404.

Ojo con un detalle del sitio estático viejo: el rewrite de `vercel.json` hace que
`/cualquier/cosa` (incluso `/server/db.js` o `/package.json`) devuelva **200 con el HTML de
`index.html`**. Por eso un 200 en una ruta rara no prueba nada: mirá el `content-type`.

**Si el frontend se rompe después del deploy** (la función existe pero `/` da error), lo más
probable es que una ruta de la SPA esté llegando a la función en vez de al CDN. En los logs
aparece `Catch-all: no se pudo servir public/index.html`. Es el orden de routing de Vercel
(filesystem → rewrite → función): si el rewrite de `vercel.json` no está, se arregla
poniéndolo de vuelta, no tocando Express.

**Sin `DATABASE_URL` la app levanta igual.** `initDatabase()` falla y se captura, el
server sigue andando, y solo se cae lo que necesita DB: login, registro, favoritos y
preferencias. Todo lo demás responde normal, incluido el modo demo
(`/api/demo/artists`, `/api/demo/festivals`) y la búsqueda de artistas en MusicBrainz.
El cache de tour dates quedó tolerante a fallos de DB (un cache miss no rompe el request).
Los endpoints `/api/admin/*` requieren sesión, así que sin DB devuelven 401 y no llegan a tocar la base.

---

## Convenciones

- Español en comentarios, nombres de variables y mensajes de error hacia el usuario (es un producto en español).
- Las queries van en `db.js` como SQL en strings con parámetros `$1, $2`. **Siempre parametrizadas**, nunca interpoladas.
- Rutas de API en `/api/*`, auth en `/auth/*`. Si agregás una ruta, va **dentro de
  `registerServer(app)`** en `server/server.js` (el catch-all `app.get('*')` está al final
  de esa función, ~línea 1307). Ninguna ruta se registra a nivel de módulo.
- `public/i18n/{es,en,fi}.json`: toda string nueva de UI va en los 3 idiomas.
- Comentá los cambios de arquitectura acá arriba y en el código, con el **por qué** — el objetivo es que el proyecto se lea bien en un portfolio.
