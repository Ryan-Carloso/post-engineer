create table if not exists public.whop_connections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  persona_id uuid not null unique references public.personas(id) on delete cascade,
  business_id text not null unique,
  business_name text,
  encrypted_tokens text,
  status text not null default 'connected' check (status in ('connected', 'needs_reconnect')),
  picked_variant_id text,
  picked_product_id text,
  reconnect_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.whop_oauth_states (
  state_hash text primary key,
  owner_id uuid not null,
  persona_id uuid not null references public.personas(id) on delete cascade,
  encrypted_code_verifier text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists public.whop_creation_intents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  persona_id uuid not null references public.personas(id) on delete cascade,
  business_id text not null,
  slug text not null,
  idempotency_key text not null unique,
  product_id text,
  variant_ids jsonb not null default '[]'::jsonb,
  status text not null default 'started' check (status in ('started', 'product_created', 'completed')),
  title text not null,
  currency text not null,
  billing_shape jsonb not null,
  created_by_key_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (persona_id, slug)
);

create table if not exists public.whop_checkout_links (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  persona_id uuid not null references public.personas(id) on delete cascade,
  business_id text not null,
  variant_id text not null,
  post_id uuid not null,
  checkout_configuration_id text not null unique,
  url text not null,
  created_at timestamptz not null default now(),
  unique (post_id, variant_id)
);

create table if not exists public.whop_ledger (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid,
  persona_id uuid,
  business_id text,
  post_id uuid,
  payment_id text,
  membership_id text,
  checkout_configuration_id text,
  event_type text not null,
  kind text not null check (kind in ('new_sale', 'renewal', 'adjustment', 'trial_started', 'refund', 'dispute', 'dispute_fee', 'uncredited', 'pending_payment', 'failed_payment')),
  billing_reason text,
  status text,
  refund_id text,
  dispute_id text,
  amount numeric not null default 0,
  currency text not null default 'usd',
  credited boolean not null default false,
  pending_adjustment boolean not null default false,
  created_at timestamptz not null default now()
);

create unique index if not exists whop_ledger_payment_event_unique
  on public.whop_ledger (payment_id, event_type)
  where payment_id is not null and refund_id is null and dispute_id is null;

create unique index if not exists whop_ledger_refund_status_unique
  on public.whop_ledger (refund_id, status)
  where refund_id is not null;

create unique index if not exists whop_ledger_dispute_status_unique
  on public.whop_ledger (dispute_id, status, kind)
  where dispute_id is not null;

create index if not exists whop_ledger_persona_created_idx
  on public.whop_ledger (persona_id, created_at desc);

create index if not exists whop_ledger_post_idx
  on public.whop_ledger (post_id, created_at desc);

create index if not exists whop_ledger_membership_idx
  on public.whop_ledger (membership_id)
  where membership_id is not null;

create table if not exists public.whop_webhook_events (
  webhook_id text primary key,
  event_type text not null,
  business_id text,
  success boolean not null default true,
  received_at timestamptz not null default now()
);

alter table public.whop_connections enable row level security;
alter table public.whop_oauth_states enable row level security;
alter table public.whop_creation_intents enable row level security;
alter table public.whop_checkout_links enable row level security;
alter table public.whop_ledger enable row level security;
alter table public.whop_webhook_events enable row level security;
