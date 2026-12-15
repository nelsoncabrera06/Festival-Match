-- Métricas segmentadas por rol (15/12/2026).
--
-- Las métricas de la 028 no distinguían quién generaba el evento: las pruebas
-- del admin se mezclaban con las visitas reales. Ahora cada contador diario se
-- separa en tres grupos:
--   - anonymous: visitante sin sesión (la mayoría)
--   - user: usuario logueado común
--   - admin: sesión con rol admin y/o dev
--
-- El panel admin consulta por defecto anonymous + user (Admin/Dev destildado),
-- pero los eventos se siguen registrando todos para poder verlos si se activa
-- el checkbox. Aditiva e incremental: las filas viejas quedan como anonymous.
BEGIN;

ALTER TABLE public.festival_metrics_daily
  ADD COLUMN IF NOT EXISTS role_group TEXT NOT NULL DEFAULT 'anonymous';

ALTER TABLE public.festival_metrics_daily
  DROP CONSTRAINT IF EXISTS festival_metrics_daily_role_group_check;

ALTER TABLE public.festival_metrics_daily
  ADD CONSTRAINT festival_metrics_daily_role_group_check
  CHECK (role_group IN ('anonymous', 'user', 'admin'));

ALTER TABLE public.festival_metrics_daily
  DROP CONSTRAINT IF EXISTS festival_metrics_daily_pkey;

ALTER TABLE public.festival_metrics_daily
  ADD PRIMARY KEY (festival_id, day, event_type, role_group);

COMMIT;
