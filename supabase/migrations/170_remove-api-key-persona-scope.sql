drop function if exists public.grant_created_persona_to_api_key(uuid, uuid, uuid);

alter table public.user_api_keys drop column if exists persona_ids;
