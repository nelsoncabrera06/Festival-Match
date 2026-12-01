-- Ancho del flyer por festival (30/11/2026).
--
-- El admin puede achicar/agrandar el cartel en la ficha pública sin editar CSS.
-- `flyer_width` es un porcentaje 0-100:
--   NULL  = tamaño por defecto (el CSS actual, hasta 800 px)
--   0     = oculto (la ficha no muestra el bloque)
--   1-100 = max-width en % del contenedor del flyer
--
-- ORDEN DE DESPLIEGUE: aplicar ANTES de deployar el código que hace
-- `SELECT ... flyer_width` (mismo criterio que 023/025). Aditiva e incremental.
BEGIN;

ALTER TABLE public.festivals
  ADD COLUMN IF NOT EXISTS flyer_width SMALLINT
  CHECK (flyer_width IS NULL OR (flyer_width >= 0 AND flyer_width <= 100));

COMMIT;
