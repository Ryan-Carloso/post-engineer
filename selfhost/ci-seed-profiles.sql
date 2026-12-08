insert into public.user_profiles (id, subscription_status, access_until)
values
  ('11111111-1111-1111-1111-111111111111', 'canceled', now()),
  ('22222222-2222-2222-2222-222222222222', 'active', now() + interval '30 days'),
  ('33333333-3333-3333-3333-333333333333', 'beta', now());
