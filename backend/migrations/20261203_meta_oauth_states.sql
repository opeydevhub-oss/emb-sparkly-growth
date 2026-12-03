-- One-time state records protect the Meta OAuth callback from CSRF and replay.
CREATE TABLE IF NOT EXISTS public.meta_oauth_states (
  state_hash text PRIMARY KEY,
  owner_id text NOT NULL REFERENCES public.owner_profiles(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS meta_oauth_states_expires_at_idx
  ON public.meta_oauth_states (expires_at);

ALTER TABLE public.meta_oauth_states ENABLE ROW LEVEL SECURITY;
