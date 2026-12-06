update public.token_transactions t
set engine_task_id = v.engine_task_id
from public.video_generations v
where t.type = 'video_generation'
  and t.engine_task_id is null
  and t.generation_id like 'batch:%'
  and t.generation_id not like 'batch:%:slot:%'
  and v.generation_id like t.generation_id || ':slot:%'
  and v.engine_task_id is not null
  and v.user_id = t.user_id
  and 1 = (
    select count(*)
    from public.video_generations v2
    where v2.user_id = t.user_id
      and v2.generation_id like t.generation_id || ':slot:%'
  );

create index if not exists token_transactions_batch_generation_idx
  on public.token_transactions (user_id, generation_id)
  where type = 'video_generation';

create index if not exists scheduled_posts_task_id_idx
  on public.scheduled_posts (user_id, task_id)
  where task_id is not null;