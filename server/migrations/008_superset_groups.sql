-- Optional per-workout group number; existing lifting sets remain unchanged.
ALTER TABLE public.lifting_sets ADD COLUMN IF NOT EXISTS superset_group INTEGER
  CHECK (superset_group IS NULL OR superset_group > 0);
