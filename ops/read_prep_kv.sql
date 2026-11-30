-- Read-only check of the weekly prep extras written by the hourly rule check (30 Nov 2026).
SELECT k, updated_at, substr(v, 1, 600) AS v FROM app_kv WHERE k IN ('prep_extra', 'calendar');
SELECT COUNT(*) AS prep_rows FROM weekly_prep;
