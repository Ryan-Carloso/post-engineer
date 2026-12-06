alter table public.schedules add column if not exists post_voice_audio_url text;

comment on column public.schedules.post_voice_audio_url is
  'Custom voice audio URL snapshotted at creation for persona-less posts; the engine passes it to the job as voice_audio_url.';
