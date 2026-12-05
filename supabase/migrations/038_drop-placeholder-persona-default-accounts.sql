delete from public.persona_default_accounts
where lower(btrim(provider_account_id)) in ('unknown', '');
