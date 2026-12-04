-- Public web customer-intent discovery for EMB SPARKLY.
-- Results are candidate signals, not verified customers or permission to contact.

CREATE TABLE IF NOT EXISTS public_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id text NOT NULL REFERENCES owner_profiles(id) ON DELETE CASCADE,
  title text NOT NULL,
  source_url text NOT NULL,
  canonical_url text NOT NULL,
  snippet text NOT NULL DEFAULT '',
  source_domain text NOT NULL,
  source_platform text NOT NULL DEFAULT 'web',
  country_code text NOT NULL DEFAULT 'US',
  market text NOT NULL DEFAULT 'United States',
  intent_phrase text,
  product_category text NOT NULL DEFAULT 'all',
  intent_score integer NOT NULL DEFAULT 0 CHECK (intent_score BETWEEN 0 AND 100),
  intent_reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'unverified'
    CHECK (status IN ('unverified','qualified','contacted','responded','converted','not_relevant','dismissed')),
  notes text,
  contact_method text,
  search_query text,
  search_run_id uuid,
  published_at timestamptz,
  discovered_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, canonical_url)
);

CREATE INDEX IF NOT EXISTS public_leads_owner_status_idx
  ON public_leads (owner_id, status, intent_score DESC, discovered_at DESC);
CREATE INDEX IF NOT EXISTS public_leads_country_category_idx
  ON public_leads (owner_id, country_code, product_category, discovered_at DESC);
CREATE INDEX IF NOT EXISTS public_leads_domain_idx
  ON public_leads (owner_id, source_platform, source_domain);

CREATE TABLE IF NOT EXISTS lead_search_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id text NOT NULL REFERENCES owner_profiles(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'brave',
  run_status text NOT NULL DEFAULT 'running'
    CHECK (run_status IN ('running','completed','failed')),
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  query_count integer NOT NULL DEFAULT 0,
  results_seen integer NOT NULL DEFAULT 0,
  leads_added integer NOT NULL DEFAULT 0,
  error_message text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS lead_search_runs_owner_started_idx
  ON lead_search_runs (owner_id, started_at DESC);

ALTER TABLE public_leads
  ADD CONSTRAINT public_leads_search_run_fk
  FOREIGN KEY (search_run_id) REFERENCES lead_search_runs(id) ON DELETE SET NULL;
