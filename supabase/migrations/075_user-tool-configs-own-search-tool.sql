alter table public.user_tool_configs
  drop constraint if exists user_tool_configs_search_tool_check;

alter table public.user_tool_configs
  add constraint user_tool_configs_search_tool_check
  check (search_tool in ('tavily', 'exa', 'own'));
