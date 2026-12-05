create table if not exists public.engine_task_state (
  task_id text primary key,
  user_id text,
  state integer not null default 0,
  progress integer not null default 0,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.engine_task_state enable row level security;

create index if not exists engine_task_state_user_id_updated_at_idx
  on public.engine_task_state (user_id, updated_at desc);
