-- Customer engagement inbox and approval-linked reply drafts.
-- Applied to the production Neon branch on 2026-12-04.

create table if not exists public.customer_conversations (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('instagram','facebook','whatsapp','website','email','other')),
  contact_name text,
  contact_handle text,
  subject text,
  status text not null default 'new' check (status in ('new','drafted','awaiting_reply','waiting_customer','converted','closed')),
  priority text not null default 'normal' check (priority in ('low','normal','high')),
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.customer_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.customer_conversations(id) on delete cascade,
  direction text not null check (direction in ('inbound','outbound')),
  body text not null check (length(body) between 1 and 8000),
  status text not null default 'received' check (status in ('received','draft','pending_approval','approved','rejected','sent','failed')),
  model_name text,
  approval_request_id uuid references public.approval_requests(id) on delete set null,
  created_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists idx_customer_conversations_last_message
  on public.customer_conversations(last_message_at desc);
create index if not exists idx_customer_conversations_status
  on public.customer_conversations(status, last_message_at desc);
create index if not exists idx_customer_messages_conversation_created
  on public.customer_messages(conversation_id, created_at desc);
create unique index if not exists idx_customer_messages_approval_unique
  on public.customer_messages(approval_request_id)
  where approval_request_id is not null;
