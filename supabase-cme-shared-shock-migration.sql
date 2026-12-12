-- supabase-cme-shared-shock-migration.sql — written 2026-12-12, APPLIED
-- 2026-12-12 on the author's go (migration `cme_shared_shock_ambiguity`;
-- after it flux-rope-v1 reads MAE 6.7 h on 3 timed, 3 ambiguous). Idempotent: CREATE OR REPLACE VIEW, new columns APPENDED
-- (Postgres requires the existing columns keep their names, types, order).
--
-- One detected shock credited to SEVERAL CMEs is AMBIGUOUS and leaves the
-- TIMING score until a person checks it (owner decision 2026-12-12). The
-- cron's truth resolver (js/validation-scoring.js resolveEventTruth)
-- resolves each CME on its own, so nothing stops one Pdyn step being
-- charged to several CMEs: on the 2026-09 ledger 8 arrivals claimed 5
-- steps, and the three claims on the 09-09 04:30 step carried the whole
-- early bias (tests/flux-rope-ledger-real.mjs §7–§8).
--
-- MIRRORS js/validation-scoring.js shockAssociation EXACTLY: an arrival is
-- ambiguous when ANOTHER arrived row's shock lies within 1 h of its own
-- (SHARED_SHOCK_TOL_H, pairwise) and it is not confirmed_by_human. The
-- cron and /api/cme/skill use the JS; this view is the public leaderboard.
-- Change both together.
--
-- What moves: hits_12h, mae_hours, bias_hours skip ambiguous arrivals.
-- What does not: n_scored, false_alarms, misses (an ambiguous arrival is
-- still an arrival). New: n_timed (rows with a timing error in the score),
-- n_ambiguous (arrived rows left out of it). Ambiguous rows are never
-- deleted — confirming one (confirmed_by_human = true) brings it back.

CREATE OR REPLACE VIEW public.cme_model_skill
WITH (security_invoker = false) AS
WITH honest AS (
    SELECT DISTINCT ON (f.event_id, f.model_id) f.*
    FROM public.cme_arrival_forecasts f
    JOIN public.cme_l1_observations o USING (event_id)
    WHERE f.predicted_arrival_utc > f.issued_at
      AND (NOT o.arrived OR o.shock_arrival_utc IS NULL OR f.issued_at < o.shock_arrival_utc)
    ORDER BY f.event_id, f.model_id, f.issued_at DESC
),
truth AS (
    SELECT o.*,
        (o.arrived AND o.shock_arrival_utc IS NOT NULL AND NOT o.confirmed_by_human
         AND EXISTS (
            SELECT 1 FROM public.cme_l1_observations o2
            WHERE o2.event_id <> o.event_id
              AND o2.arrived AND o2.shock_arrival_utc IS NOT NULL
              AND abs(extract(epoch FROM (o2.shock_arrival_utc - o.shock_arrival_utc))) <= 3600
         )) AS ambiguous
    FROM public.cme_l1_observations o
)
SELECT
    f.model_id,
    e.is_hindcast,
    count(*)                                   AS n_scored,
    count(*) FILTER (WHERE o.arrived AND NOT o.ambiguous AND f.predicted_hit
        AND abs(extract(epoch FROM (f.predicted_arrival_utc - o.shock_arrival_utc))) <= 43200)
                                               AS hits_12h,
    avg(abs(extract(epoch FROM (f.predicted_arrival_utc - o.shock_arrival_utc))) / 3600.0)
        FILTER (WHERE o.arrived AND o.shock_arrival_utc IS NOT NULL AND NOT o.ambiguous)
                                               AS mae_hours,
    avg(extract(epoch FROM (f.predicted_arrival_utc - o.shock_arrival_utc)) / 3600.0)
        FILTER (WHERE o.arrived AND o.shock_arrival_utc IS NOT NULL AND NOT o.ambiguous)
                                               AS bias_hours,   -- + = predicted late
    count(*) FILTER (WHERE f.predicted_hit AND NOT o.arrived)   AS false_alarms,
    count(*) FILTER (WHERE NOT f.predicted_hit AND o.arrived)   AS misses,
    count(*) FILTER (WHERE o.arrived AND o.shock_arrival_utc IS NOT NULL AND NOT o.ambiguous)
                                               AS n_timed,
    count(*) FILTER (WHERE o.ambiguous)        AS n_ambiguous
FROM honest f
JOIN public.cme_events e USING (event_id)
JOIN truth o USING (event_id)
GROUP BY f.model_id, e.is_hindcast;

REVOKE ALL ON public.cme_model_skill FROM anon;
REVOKE ALL ON public.cme_model_skill FROM authenticated;
