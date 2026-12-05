alter table public.schedules
  alter column persona_id drop not null;

alter table public.schedules add column if not exists post_voice_id text;
alter table public.schedules add column if not exists post_script_prompt text;
alter table public.schedules add column if not exists post_niche text;
alter table public.schedules add column if not exists post_language text;
alter table public.schedules add column if not exists post_video_aspect text;
alter table public.schedules add column if not exists post_paragraph_number integer;
alter table public.schedules add column if not exists post_face_quality text;

comment on column public.schedules.persona_id is
  'Optional. NULL = a faceless post defined entirely by the post_* snapshot columns.';
comment on column public.schedules.post_voice_id is
  'Voice id snapshotted at creation: the engine needs exactly one of this or a voice audio url.';
comment on column public.schedules.post_script_prompt is
  'Script prompt snapshotted at creation, so editing the persona never rewrites a scheduled video.';
comment on column public.schedules.post_video_aspect is
  '''9:16'' or ''16:9'', snapshotted at creation.';
comment on column public.schedules.post_paragraph_number is
  'Paragraph count (1-10) snapshotted at creation; NULL lets the engine default.';
comment on column public.schedules.post_face_quality is
  'Persona face quality (''ok''/''very_good'') snapshotted at creation; prices a failed slot''s refund.';
