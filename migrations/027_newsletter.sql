-- Newsletter semanal (30/11/2026).
--
-- `newsletter_opt_in` lo prende el admin desde Usuarios → Newsletter. Por
-- defecto nadie recibe nada. El envío corre en el workflow semanal y solo si
-- hay novedades para ese usuario.
--
-- `newsletter_last_sent_at` evita duplicados: la próxima corrida busca novedades
-- desde ese momento (con un tope de 30 días).
--
-- ORDEN DE DESPLIEGUE: aplicar ANTES de deployar el código que hace
-- `SELECT ... newsletter_opt_in`. Aditiva e incremental.
BEGIN;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS newsletter_opt_in BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS newsletter_opted_at TIMESTAMPTZ;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS newsletter_last_sent_at TIMESTAMPTZ;

COMMIT;
