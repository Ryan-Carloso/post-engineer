create table if not exists public.engine_heartbeat (
    id int primary key default 1 check (id = 1),
    updated_at timestamptz not null default now(),
    pid int,
    uptime_s double precision,
    rss_mb double precision,
    vram_mb double precision,
    clean_shutdown_at timestamptz
);
