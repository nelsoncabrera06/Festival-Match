-- Parookaville carga el lineup por JavaScript: el HTML de /en/line-up no tiene
-- los nombres (solo "Line-Up so far. Subject to changes.") y el navegador pide
-- la grilla a esta API oficial del mismo dominio. El sweep ahora entiende
-- respuestas application/json con items de artistas (server/lineupHtml.js).
--
-- El hash guardado en festival_source_checks era del HTML vacío: se resetea la
-- línea base para que la primera corrida con la API no dispare una observación
-- falsa. Aplicar DESPUÉS de deployar el código que entiende JSON: con el código
-- viejo, el JSON se leería como HTML.
BEGIN;

UPDATE public.festivals
   SET lineup_source_url = 'https://www.parookaville.com/search/artist?region=GB&language=en&page=1&limit=120&preFilter%5B%5D=festival-17'
 WHERE id = 'parookaville';

UPDATE public.festival_source_checks
   SET last_seen_hash = NULL,
       last_processed_hash = NULL,
       hash_version = 2,
       etag = NULL,
       last_modified = NULL,
       last_http_status = NULL,
       last_error = NULL,
       consecutive_failures = 0,
       next_check_at = NOW()
 WHERE festival_id = 'parookaville';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.festivals
     WHERE id = 'parookaville'
       AND lineup_source_url = 'https://www.parookaville.com/search/artist?region=GB&language=en&page=1&limit=120&preFilter%5B%5D=festival-17'
  ) THEN
    RAISE EXCEPTION 'No se actualizó la fuente JSON de Parookaville';
  END IF;
END $$;

COMMIT;
