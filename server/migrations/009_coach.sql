-- Additive only: existing users, workouts, goals and templates are untouched.
CREATE TABLE IF NOT EXISTS public.coach_memberships (
  user_id TEXT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  tier TEXT NOT NULL CHECK (tier IN ('free','complimentary','premium','beta','suspended')),
  monthly_limit INTEGER CHECK (monthly_limit BETWEEN 0 AND 5000),
  monthly_budget_cents INTEGER CHECK (monthly_budget_cents BETWEEN 0 AND 1000000),
  expires_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS public.coach_usage (
  id UUID PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  feature TEXT NOT NULL CHECK (feature IN ('chat','weekly')),
  outcome TEXT NOT NULL DEFAULT 'reserved' CHECK (outcome IN ('reserved','allowed','off_topic','blocked_output','error')),
  reserved_tokens INTEGER NOT NULL CHECK (reserved_tokens > 0),
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0)
);
CREATE INDEX IF NOT EXISTS coach_usage_user_time_idx ON public.coach_usage(user_id,created_at);
CREATE INDEX IF NOT EXISTS coach_usage_time_idx ON public.coach_usage(created_at);

-- Support development databases initialized from the earlier, unpublished draft.
ALTER TABLE public.coach_memberships ADD COLUMN IF NOT EXISTS monthly_budget_cents INTEGER CHECK (monthly_budget_cents BETWEEN 0 AND 1000000);
DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.coach_memberships'::regclass AND conname='coach_memberships_monthly_limit_check' AND pg_get_constraintdef(oid) LIKE '%1000%') THEN
    ALTER TABLE public.coach_memberships DROP CONSTRAINT coach_memberships_monthly_limit_check;
    ALTER TABLE public.coach_memberships ADD CONSTRAINT coach_memberships_monthly_limit_check CHECK (monthly_limit BETWEEN 0 AND 5000);
  END IF;
END $migration$;
