-- Additive only: existing users, workouts, goals and templates are untouched.
CREATE TABLE IF NOT EXISTS public.coach_memberships (
  user_id TEXT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  tier TEXT NOT NULL CHECK (tier IN ('free','complimentary','premium','beta','suspended')),
  monthly_limit INTEGER CHECK (monthly_limit BETWEEN 0 AND 1000),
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
