begin;

create function pg_temp.expect_value(p_sql text, p_value text, p_label text)
returns void
language plpgsql
as $$
declare
  v_value text;
begin
  execute p_sql into v_value;
  if v_value is distinct from p_value then
    raise exception '% expected % but got %', p_label, p_value, v_value;
  end if;
end;
$$;

create function pg_temp.clients()
returns text
language sql
as $$
  select coalesce(string_agg(client_id, ',' order by client_id), '') from public.mcp_oauth_clients;
$$;

delete from public.mcp_oauth_clients;
insert into public.mcp_oauth_clients (client_id, redirect_uris, created_at)
values
  ('old-approved', array['https://a.example/cb'], now() - interval '8 days'),
  ('old-unused', array['https://b.example/cb'], now() - interval '8 days'),
  ('recent-unused', array['https://c.example/cb'], now() - interval '6 days');

select pg_temp.expect_value($$
  select public.redeem_mcp_authorization_code(
    'code-1', 'f0000000-0000-4000-8000-0000000000aa', 'old-approved', 'res', 'mcp:tools', null, now() + interval '30 days'
  )
$$, 'true', 'an approval without offline access is accepted');
select pg_temp.expect_value($$select (approved_at is not null)::text from public.mcp_oauth_clients where client_id = 'old-approved'$$, 'true', 'the approval is recorded on the client');

update public.mcp_oauth_clients set approved_at = now() - interval '3 days' where client_id = 'old-approved';
select public.redeem_mcp_authorization_code(
  'code-2', 'f0000000-0000-4000-8000-0000000000bb', 'old-approved', 'res', 'mcp:tools', 'token-2', now() + interval '30 days'
);
select pg_temp.expect_value($$select (approved_at < now() - interval '2 days')::text from public.mcp_oauth_clients where client_id = 'old-approved'$$, 'true', 'a later approval keeps the first date');

select public.register_mcp_client('new', 'New app', array['https://d.example/cb', 'https://e.example/cb']);
select pg_temp.expect_value($$select pg_temp.clients()$$, 'new,old-approved,recent-unused', 'only an unused registration past the period is removed');
select pg_temp.expect_value($$select client_name || ' ' || array_length(redirect_uris, 1) from public.mcp_oauth_clients where client_id = 'new'$$, 'New app 2', 'the new client is stored whole');
select pg_temp.expect_value($$select (approved_at is null)::text from public.mcp_oauth_clients where client_id = 'new'$$, 'true', 'a new client starts without an approval');

insert into public.mcp_oauth_clients (client_id, redirect_uris, created_at)
select 'bulk-' || n, array['https://f.example/cb'], now() - interval '9 days' from generate_series(1, 501) n;
select public.register_mcp_client('after-bulk', 'App', array['https://g.example/cb']);
select pg_temp.expect_value($$select count(*)::text from public.mcp_oauth_clients where client_id like 'bulk-%'$$, '1', 'one registration removes at most 500');

rollback;
