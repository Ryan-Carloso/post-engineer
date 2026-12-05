delete from public.social_accounts
where lower(btrim(provider_account_id)) in ('unknown', '');
