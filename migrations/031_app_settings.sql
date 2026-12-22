-- Configuración global editable desde el admin (22/12/2026).
--
-- Primera clave: 'ai_model' con el JSON { model, label, pricing } del modelo
-- de OpenRouter que usan los extractores del radar (lineups, flyer y datos de
-- festivales). La tabla es clave/valor para no sumar una columna por cada
-- ajuste futuro. RLS sin policies y sin permisos para anon/authenticated: solo
-- la usa el backend con DATABASE_URL.
--
-- Aditiva: el código tolera que la tabla no exista (fallback al default) al
-- leer; para guardar desde Admin -> IA la migración debe estar aplicada.
BEGIN;

CREATE TABLE IF NOT EXISTS public.app_settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_settings FROM anon, authenticated;

COMMIT;
