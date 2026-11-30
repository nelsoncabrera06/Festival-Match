-- Flyer confirmado por el admin + candidatas detectadas por el radar (30/11/2026).
--
-- `flyer` es la URL del cartel oficial de la edición, confirmada a mano. NULL =
-- la ficha del festival no muestra nada. Es UNA sola imagen a propósito: la
-- galería vieja (`flyer_images`) era el costo de mantenimiento que se eliminó
-- en la 022.
--
-- `festival_flyer_candidates` guarda las imágenes que el barrido encuentra en el
-- HTML y que podrían ser el cartel. El admin confirma una desde el panel; recién
-- ahí se escribe `festivals.flyer`. Las descartadas no vuelven a sugerirse.
--
-- ORDEN DE DESPLIEGUE OBLIGATORIO: aplicar ANTES de deployar el código que hace
-- `SELECT ... flyer` (mismo criterio que la 023). Al revés, las queries del
-- catálogo dan 500 por columna inexistente. Aplicarla antes es inofensivo para
-- el código viejo, que ignora columnas nuevas.
--
-- Incremental: no toca filas ni otras columnas.
BEGIN;

ALTER TABLE public.festivals ADD COLUMN IF NOT EXISTS flyer TEXT;

CREATE TABLE IF NOT EXISTS public.festival_flyer_candidates (
  id            BIGSERIAL PRIMARY KEY,
  festival_id   TEXT NOT NULL REFERENCES public.festivals(id) ON DELETE CASCADE,
  image_url     TEXT NOT NULL,
  source_url    TEXT,
  score         REAL NOT NULL DEFAULT 0,
  reasons       TEXT[] NOT NULL DEFAULT '{}',
  status        TEXT NOT NULL DEFAULT 'suggested'
                  CHECK (status IN ('suggested', 'confirmed', 'dismissed')),
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (festival_id, image_url)
);

CREATE INDEX IF NOT EXISTS festival_flyer_candidates_status_idx
  ON public.festival_flyer_candidates (status, festival_id);

-- Misma política que el resto de las tablas operativas del radar: RLS sin
-- políticas y sin permisos para los roles de la Data API. El backend entra con
-- la conexión PostgreSQL propia (owner).
ALTER TABLE public.festival_flyer_candidates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.festival_flyer_candidates FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.festival_flyer_candidates_id_seq FROM anon, authenticated;

COMMIT;
