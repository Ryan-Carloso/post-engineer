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

create function pg_temp.redeem(p_code text, p_refresh text)
returns boolean
language sql
as $$
  select public.redeem_mcp_authorization_code(
    p_code, 'f0000000-0000-4000-8000-0000000000aa', 'client-1', 'res', 'mcp:tools', p_refresh, now() + interval '30 days'
  );
$$;

create function pg_temp.rotate(p_old text, p_new text)
returns boolean
language sql
as $$
  select public.rotate_mcp_refresh_token(
    p_old, p_new, 'f0000000-0000-4000-8000-0000000000aa', 'client-1', 'res', 'mcp:tools', now() + interval '30 days'
  );
$$;

create function pg_temp.tokens()
returns text
language sql
as $$
  select coalesce(string_agg(jti, ',' order by jti), '') from public.mcp_oauth_refresh_tokens;
$$;

select pg_temp.expect_value($$select pg_temp.redeem('code-a', 'a1')$$, 'true', 'a code is accepted once');
select pg_temp.expect_value($$select family_id from public.mcp_oauth_refresh_tokens where jti = 'a1'$$, 'code-a', 'the first token belongs to the approval');
select pg_temp.expect_value($$select pg_temp.redeem('code-a', 'a-again')$$, 'false', 'the same code is refused afterwards');
select pg_temp.expect_value($$select pg_temp.tokens()$$, 'a1', 'an immediate repeat keeps the first answer working');
select pg_temp.expect_value($$select pg_temp.redeem('code-short', null)$$, 'true', 'a code without offline access is accepted once');
select pg_temp.expect_value($$select pg_temp.redeem('code-short', null)$$, 'false', 'a code without offline access is refused afterwards');

select pg_temp.expect_value($$select pg_temp.redeem('code-b', 'b1')$$, 'true', 'a second approval is separate');
select pg_temp.expect_value($$select pg_temp.rotate('a1', 'a2')$$, 'true', 'a live token rotates');
select pg_temp.expect_value($$select family_id from public.mcp_oauth_refresh_tokens where jti = 'a2'$$, 'code-a', 'the new token stays in the approval');
select pg_temp.expect_value($$select pg_temp.rotate('a1', 'a3')$$, 'false', 'a used token is refused');
select pg_temp.expect_value($$select pg_temp.tokens()$$, 'a1,a2,b1', 'an immediate retry does not end the connection');

update public.mcp_oauth_refresh_tokens set consumed_at = now() - interval '2 minutes', expires_at = now() - interval '1 minute' where jti = 'a1';
select pg_temp.expect_value($$select pg_temp.rotate('a1', 'a3')$$, 'false', 'a token used earlier is refused');
select pg_temp.expect_value($$select pg_temp.tokens()$$, 'b1', 'later reuse ends that approval and no other');
select pg_temp.expect_value($$select pg_temp.rotate('a2', 'a4')$$, 'false', 'the rest of the ended approval stops working');

update public.mcp_oauth_used_codes set used_at = now() - interval '2 minutes' where jti = 'code-b';
select pg_temp.expect_value($$select pg_temp.redeem('code-b', 'b-again')$$, 'false', 'a code used earlier is refused');
select pg_temp.expect_value($$select pg_temp.tokens()$$, '', 'later reuse of a code ends its approval');

insert into public.mcp_oauth_refresh_tokens (jti, user_id, client_id, resource, scope, expires_at, consumed_at)
values
  ('old-live', 'f0000000-0000-4000-8000-0000000000aa', 'client-1', 'res', 'mcp:tools', now() + interval '1 day', null),
  ('old-used', 'f0000000-0000-4000-8000-0000000000aa', 'client-1', 'res', 'mcp:tools', now() + interval '1 day', now() - interval '1 day'),
  ('expired', 'f0000000-0000-4000-8000-0000000000aa', 'client-1', 'res', 'mcp:tools', now() - interval '1 day', null),
  ('other-user', 'f0000000-0000-4000-8000-0000000000bb', 'client-1', 'res', 'mcp:tools', now() + interval '1 day', null),
  ('other-app', 'f0000000-0000-4000-8000-0000000000aa', 'client-2', 'res', 'mcp:tools', now() + interval '1 day', null);
select pg_temp.expect_value($$select pg_temp.rotate('old-live', 'old-2')$$, 'true', 'a token from before the column rotates');
select pg_temp.expect_value($$select string_agg(family_id, ',' order by jti) from public.mcp_oauth_refresh_tokens where jti in ('old-live', 'old-2')$$, 'old-live,old-live', 'an older token starts its own family');
select pg_temp.expect_value($$select pg_temp.rotate('expired', 'x')$$, 'false', 'an expired token is refused');
select pg_temp.expect_value($$select pg_temp.rotate('other-user', 'x')$$, 'false', 'a token of another user is refused');

select pg_temp.expect_value($$select pg_temp.rotate('old-used', 'x')$$, 'false', 'a token used before the column is refused');
select pg_temp.expect_value($$select pg_temp.tokens()$$, 'other-app,other-user', 'its approval is unknown, so its reuse ends that app for that user');

select pg_temp.expect_value($$select pg_temp.redeem('code-d', 'd1')$$, 'true', 'the app can be connected again');
select pg_temp.expect_value($$select public.disconnect_mcp_client('f0000000-0000-4000-8000-0000000000aa', 'client-1')$$, 'true', 'disconnect reports that it ended access');
select pg_temp.expect_value($$select pg_temp.tokens()$$, 'other-app,other-user', 'disconnect ends every token of that app for that user only');
select pg_temp.expect_value($$select public.disconnect_mcp_client('f0000000-0000-4000-8000-0000000000aa', 'client-1')$$, 'false', 'disconnecting again reports nothing to end');

update public.mcp_oauth_used_codes set used_at = now() - interval '2 days';
select pg_temp.expect_value($$select pg_temp.redeem('code-c', null)$$, 'true', 'a later code is accepted');
select pg_temp.expect_value($$select string_agg(jti, ',') from public.mcp_oauth_used_codes$$, 'code-c', 'old used codes are cleaned up');

rollback;
