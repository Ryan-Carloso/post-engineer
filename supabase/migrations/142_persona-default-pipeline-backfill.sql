do $$
declare
  v_template_nodes constant jsonb := '[
  {
    "id": "ideas",
    "type": "ideas",
    "position": {
      "x": 0,
      "y": 40
    },
    "config": {
      "botRole": "Ideator",
      "tool": "",
      "claimLeaseMinutes": 15,
      "captions": false
    }
  },
  {
    "id": "approve-idea",
    "type": "human_approval",
    "position": {
      "x": 460,
      "y": 40
    },
    "config": {
      "botRole": "Human",
      "tool": "",
      "claimLeaseMinutes": 15,
      "captions": false
    }
  },
  {
    "id": "generate",
    "type": "generate",
    "position": {
      "x": 920,
      "y": 40
    },
    "config": {
      "botRole": "Generator",
      "tool": "",
      "claimLeaseMinutes": 15,
      "captions": false
    }
  },
  {
    "id": "edit",
    "type": "edit",
    "position": {
      "x": 920,
      "y": 310
    },
    "config": {
      "botRole": "Editor",
      "tool": "",
      "claimLeaseMinutes": 15,
      "captions": true
    }
  },
  {
    "id": "approve-cut",
    "type": "human_approval",
    "position": {
      "x": 460,
      "y": 310
    },
    "config": {
      "botRole": "Human",
      "tool": "",
      "claimLeaseMinutes": 15,
      "captions": false,
      "rejectTargetId": "edit",
      "maxLoops": 3
    }
  },
  {
    "id": "schedule",
    "type": "schedule",
    "position": {
      "x": 0,
      "y": 310
    },
    "config": {
      "botRole": "Publisher",
      "tool": "",
      "claimLeaseMinutes": 15,
      "captions": false
    }
  }
]'::jsonb;
  v_template_edges constant jsonb := '[
  {
    "id": "ideas-approve-idea",
    "source": "ideas",
    "target": "approve-idea",
    "kind": "forward"
  },
  {
    "id": "approve-idea-generate",
    "source": "approve-idea",
    "target": "generate",
    "kind": "forward"
  },
  {
    "id": "generate-edit",
    "source": "generate",
    "target": "edit",
    "kind": "forward"
  },
  {
    "id": "edit-approve-cut",
    "source": "edit",
    "target": "approve-cut",
    "kind": "forward"
  },
  {
    "id": "approve-cut-schedule",
    "source": "approve-cut",
    "target": "schedule",
    "kind": "forward"
  },
  {
    "id": "approve-cut-edit-reject",
    "source": "approve-cut",
    "target": "edit",
    "kind": "reject"
  }
]'::jsonb;
  v_template_edges constant jsonb := '[
  {
    "id": "ideas-approve-idea",
    "source": "ideas",
    "target": "approve-idea",
    "kind": "forward"
  },
  {
    "id": "approve-idea-generate",
    "source": "approve-idea",
    "target": "generate",
    "kind": "forward"
  },
  {
    "id": "generate-edit",
    "source": "generate",
    "target": "edit",
    "kind": "forward"
  },
  {
    "id": "edit-approve-cut",
    "source": "edit",
    "target": "approve-cut",
    "kind": "forward"
  },
  {
    "id": "approve-cut-schedule",
    "source": "approve-cut",
    "target": "schedule",
    "kind": "forward"
  },
  {
    "id": "approve-cut-edit-reject",
    "source": "approve-cut",
    "target": "edit",
    "kind": "reject"
  }
]'::jsonb;
begin
  perform set_config('lock_timeout', '5s', true);
  lock table public.persona_pipelines in share row exclusive mode;
  insert into public.persona_pipelines (user_id, persona_id, slug, name, is_default, version, nodes, edges)
  select
    persona.user_id,
    persona.id,
    'default',
    'Pipeline',
    true,
    coalesce((
      select max(pipeline.version)
      from public.persona_pipelines as pipeline
      where pipeline.persona_id = persona.id
        and pipeline.slug = 'default'
    ), 0) + 1,
    v_template_nodes,
    v_template_edges
  from public.personas as persona
  where not exists (
    select 1
    from public.persona_pipelines as existing
    where existing.persona_id = persona.id
      and existing.is_default
  )
  on conflict (persona_id) where is_default do nothing;
end;
$$;
