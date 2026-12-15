-- Métricas de interés por festival (15/12/2026).
--
-- Primer paso para monetizar con links de entradas: medir qué festivales
-- despiertan interés antes de buscar programas de afiliados. Guardamos tres
-- eventos agregados por día, sin datos personales:
--   - festival_view: alguien abre la ficha /festival/:id
--   - ticket_click: click en el botón de entradas de la ficha
--   - website_click: click en el link "Sitio oficial"
--
-- El día se calcula en UTC. La tabla es chica (63 festivales x 3 eventos x días)
-- y se alimenta con UPSERT desde el endpoint público y desde /go/*.
--
-- ORDEN DE DESPLIEGUE: aplicar ANTES de deployar el código que hace UPSERT o
-- SELECT sobre esta tabla. Aditiva e incremental.
BEGIN;

CREATE TABLE IF NOT EXISTS public.festival_metrics_daily (
  festival_id TEXT NOT NULL REFERENCES public.festivals(id) ON DELETE CASCADE,
  day         DATE NOT NULL,
  event_type  TEXT NOT NULL CHECK (event_type IN ('festival_view', 'ticket_click', 'website_click')),
  count       INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (festival_id, day, event_type)
);

CREATE INDEX IF NOT EXISTS festival_metrics_daily_day_idx
  ON public.festival_metrics_daily (day, event_type);

ALTER TABLE public.festival_metrics_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.festival_metrics_daily FROM anon, authenticated;

COMMIT;
