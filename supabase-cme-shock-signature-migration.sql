-- supabase-cme-shock-signature-migration.sql — written 2026-12-12, APPLIED 2026-12-12
-- (author's go; migration name cme_shock_signature). Additive and idempotent: one nullable column.
--
-- Each detected "shock" is a dynamic-pressure step (validation-scoring.js
-- detectShockArrivals); nothing checked that the plasma behind it is a
-- fast-forward shock. shockSignature MEASURES the speed jump and the
-- density / field compression across the step and classifies it
-- (shock · weak · none · unknown). The daily job
-- (api/cron/validation-rerun.js enrichArrivalTruth) writes it onto every
-- arrival credited to the step; /api/cme/skill serves it and
-- cme-forecast.html shows it beside the arrival. It is a DESCRIPTION — it
-- does not enter any score. Measured on production 2026-12-12: the three
-- steps credited to several CMEs are 09-09 04:30 (+25 km/s, n ×1.4),
-- 09-16 11:00 (−4 km/s, n ×0.27) and 12-04 09:15 (+50 km/s, n ×1.23,
-- |B| ×0.91).
--
-- Without this column the job still writes speed and min Bz and says
-- signature_column_missing in its run line.

ALTER TABLE public.cme_l1_observations
    ADD COLUMN IF NOT EXISTS shock_signature jsonb;

COMMENT ON COLUMN public.cme_l1_observations.shock_signature IS
    'Measured plasma signature of the detected step (validation-scoring.js shockSignature): {kind, vUpKms, vDownKms, dvKms, densityRatio, fieldRatio, truth}. truth = resolved | pending | insufficient (an old shock with too little data is never re-read). Description only, never scored.';
