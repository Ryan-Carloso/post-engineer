create table if not exists public.persona_images (
  id uuid primary key default gen_random_uuid(),
  persona_id uuid not null references public.personas(id) on delete cascade,
  user_id uuid not null,
  image_path text not null,
  tag text not null default '',
  description text not null default '',
  is_primary boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_persona_images_persona
  on public.persona_images(persona_id);

create unique index if not exists uq_persona_images_primary
  on public.persona_images(persona_id)
  where is_primary;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'fk_persona_images_persona'
  ) then
    alter table public.persona_images
      add constraint fk_persona_images_persona
      foreign key (persona_id) references public.personas(id) on delete cascade;
  end if;
end
$$;

alter table public.personas
  add column if not exists recent_image_ids uuid[] not null default '{}';

create or replace function public.enforce_persona_image_limit()
returns trigger
language plpgsql
as $$
begin
  perform 1 from public.personas where id = new.persona_id for update;
  if (select count(*) from public.persona_images where persona_id = new.persona_id) > 10 then
    raise exception 'persona image library is limited to 10 images' using errcode = 'PEL01';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_persona_image_limit on public.persona_images;
create trigger trg_persona_image_limit
  after insert on public.persona_images
  for each row execute function public.enforce_persona_image_limit();

alter table public.persona_images enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'persona_images'
      and policyname = 'persona_images_owner_all'
  ) then
    create policy "persona_images_owner_all"
      on public.persona_images
      for all
      using (
        auth.uid() = user_id
        and exists (
          select 1 from public.personas p
          where p.id = persona_images.persona_id
            and p.user_id = auth.uid()
        )
      )
      with check (
        auth.uid() = user_id
        and exists (
          select 1 from public.personas p
          where p.id = persona_images.persona_id
            and p.user_id = auth.uid()
        )
      );
  end if;
end
$$;

drop function if exists public.record_persona_image_use(uuid, uuid);
create or replace function public.record_persona_image_use(p_persona_id uuid, p_image_id uuid, p_user_id uuid default null)
returns void
language plpgsql
as $$
begin
  update public.personas
  set recent_image_ids =
    (array[p_image_id] || array_remove(coalesce(recent_image_ids, '{}'), p_image_id))[1:3]
  where id = p_persona_id
    and user_id = coalesce(p_user_id, auth.uid());
  if not found then
    raise exception 'persona % not found for caller', p_persona_id using errcode = 'P0002';
  end if;
end;
$$;

drop function if exists public.set_primary_persona_image(uuid, uuid);
create or replace function public.set_primary_persona_image(p_persona_id uuid, p_image_id uuid, p_user_id uuid default null)
returns void
language plpgsql
as $$
begin
  perform 1 from public.personas
  where id = p_persona_id
    and user_id = coalesce(p_user_id, auth.uid())
  for update;
  if not found then
    raise exception 'persona % not found for caller', p_persona_id using errcode = 'P0002';
  end if;
  update public.persona_images
  set is_primary = false
  where persona_id = p_persona_id and is_primary;
  update public.persona_images
  set is_primary = true
  where id = p_image_id and persona_id = p_persona_id;
  if not found then
    raise exception 'image % does not belong to persona %', p_image_id, p_persona_id
      using errcode = 'P0002';
  end if;
end;
$$;
