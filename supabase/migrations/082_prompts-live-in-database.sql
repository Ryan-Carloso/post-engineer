alter table public.user_prompts
  add column if not exists verified boolean not null default false;

drop function if exists public.ensure_official_prompt_version(text, text, text);
