-- Reversible soft-archive support for public lead opportunities.
-- Archived rows remain in place and can be restored by the owner.
ALTER TABLE public_leads ADD COLUMN IF NOT EXISTS archived_at timestamptz;
CREATE INDEX IF NOT EXISTS public_leads_owner_archived_idx
  ON public_leads (owner_id, archived_at, intent_score DESC, discovered_at DESC);
