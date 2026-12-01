const SCHEDULE_ID = 'sched-e2e-approval';
const ASAP_SCHEDULE_ID = 'sched-e2e-approval-asap';
const FRESH_SLOT_ID = 'slot-e2e-await-fresh';
const EXPIRED_SLOT_ID = 'slot-e2e-await-expired';
const ASAP_SLOT_ID = 'slot-e2e-await-asap';

function visitPosts(path = '/posts') {
  cy.visit(path, {
    onBeforeLoad(win) {
      win.localStorage.setItem('post-engineer-onboarding-wizard-seen', '1');
      win.localStorage.setItem('social-hub-locale', 'pt');
    },
  });
}

function personasPayload() {
  return {
    authenticated: true,
    personas: [{ id: 'persona-e2e-1', name: 'E2E Persona', niche: 'e2e', avatarUrl: null, photoUrl: null }],
  };
}

function postAccountsPayload() {
  return {
    authenticated: true,
    accounts: [
      {
        provider: 'youtube',
        recordId: 'rec-yt-1',
        channelId: 'ch-e2e-1',
        channelName: 'E2E Channel',
        email: 'e2e@example.com',
        thumbnail: null,
        connectedAt: Date.now(),
        lastUsed: Date.now(),
      },
    ],
  };
}

function schedulesPayload() {
  return {
    success: true,
    schedules: [
      {
        id: SCHEDULE_ID,
        persona_id: 'persona-e2e-1',
        providers: ['youtube'],
        youtube_account_ids: ['ch-e2e-1'],
        instagram_account_ids: [],
        linkedin_account_ids: [],
        bluesky_account_ids: [],
        threads_account_ids: [],
        facebook_account_ids: [],
        pinterest_account_ids: [],
        pinterest_board_id: null,
        threespeak_account_ids: [],
        rumble_account_ids: [],
        fanvue_account_ids: [],
        telegram_account_ids: [],
        days_of_week: [],
        start_hour: null,
        end_hour: null,
        posts_per_day: 1,
        timezone: 'Europe/Lisbon',
        publish_mode: 'scheduled',
        active: true,
      },
      {
        id: ASAP_SCHEDULE_ID,
        persona_id: 'persona-e2e-1',
        providers: ['youtube'],
        youtube_account_ids: ['ch-e2e-1'],
        instagram_account_ids: [],
        linkedin_account_ids: [],
        bluesky_account_ids: [],
        threads_account_ids: [],
        facebook_account_ids: [],
        pinterest_account_ids: [],
        pinterest_board_id: null,
        threespeak_account_ids: [],
        rumble_account_ids: [],
        fanvue_account_ids: [],
        telegram_account_ids: [],
        days_of_week: [],
        start_hour: null,
        end_hour: null,
        posts_per_day: 1,
        timezone: 'Europe/Lisbon',
        publish_mode: 'asap',
        active: true,
      },
    ],
  };
}

function freshSlot() {
  return {
    id: FRESH_SLOT_ID,
    schedule_id: SCHEDULE_ID,
    slot_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    status: 'awaiting_approval',
    title: 'Held video',
    description: 'Edited outside.',
    media: { kind: 'image', url: null, contentType: 'image/jpeg' },
  };
}

function expiredSlot() {
  return {
    id: EXPIRED_SLOT_ID,
    schedule_id: SCHEDULE_ID,
    slot_at: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    status: 'awaiting_approval',
    title: 'Late video',
    description: 'Edited outside.',
    media: { kind: 'image', url: null, contentType: 'image/jpeg' },
  };
}

function asapSlot() {
  return {
    id: ASAP_SLOT_ID,
    schedule_id: ASAP_SCHEDULE_ID,
    slot_at: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    status: 'awaiting_approval',
    title: 'ASAP hold',
    description: 'Edited outside.',
    media: { kind: 'image', url: null, contentType: 'image/jpeg' },
  };
}

type SlotFixture = ReturnType<typeof freshSlot>;

function detailSchedule(publishMode: 'scheduled' | 'asap') {
  return {
    id: publishMode === 'asap' ? ASAP_SCHEDULE_ID : SCHEDULE_ID,
    personaId: 'persona-e2e-1',
    providers: ['youtube'],
    youtubeAccountIds: ['ch-e2e-1'],
    instagramAccountIds: [],
    linkedinAccountIds: [],
    blueskyAccountIds: [],
    threadsAccountIds: [],
    facebookAccountIds: [],
    pinterestAccountIds: [],
    pinterestBoardId: null,
    threespeakAccountIds: [],
    rumbleAccountIds: [],
    fanvueAccountIds: [],
    telegramAccountIds: [],
    timezone: 'Europe/Lisbon',
    publishMode,
  };
}

function detailPayload(slot: SlotFixture, publishMode: 'scheduled' | 'asap', statusOverride?: string) {
  return {
    success: true,
    slot: {
      id: slot.id,
      scheduleId: slot.schedule_id,
      slotAt: slot.slot_at,
      status: statusOverride ?? slot.status,
      title: slot.title,
      description: slot.description,
      error: null,
      publishedAt: null,
      publishLinks: [],
      firstComment: null,
      commentWarnings: [],
      media: slot.media,
      retry: null,
    },
    schedule: detailSchedule(publishMode),
    persona: { id: 'persona-e2e-1', name: 'E2E Persona' },
    prompt: null,
  };
}

function interceptJoins() {
  cy.intercept('GET', '/api/persona/list', personasPayload()).as('personas');
  cy.intercept('GET', '/api/account', postAccountsPayload()).as('accounts');
  cy.intercept('GET', '/api/schedule', schedulesPayload()).as('schedules');
  cy.intercept('GET', '/api/pipeline/posts', { success: true, truncated: false, posts: [] }).as('pipeline');
}

describe('Posts approval calendar', () => {
  const ready = {
    id: 'slot-e2e-ready',
    schedule_id: SCHEDULE_ID,
    // Its own day: the month grid shows two chips per day and a third
    // same-day event hides behind "+N more".
    slot_at: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
    status: 'ready',
    title: 'Ready video',
    description: 'Goes out.',
    media: { kind: 'image', url: null, contentType: 'image/jpeg' },
  };

  beforeEach(() => {
    cy.loginE2EUser();
    interceptJoins();
    cy.intercept('GET', '/api/schedule/status*', (req) => {
      if (req.url.includes('limit=')) {
        req.reply({ success: true, upcoming: [freshSlot(), expiredSlot(), asapSlot()], recent: [], hasAnyPost: true });
      } else {
        req.reply({ success: true, slots: [freshSlot(), expiredSlot(), asapSlot(), ready], truncated: false });
      }
    }).as('status');
  });

  it('paints awaiting-approval posts amber and filters the calendar to them', () => {
    visitPosts('/posts?tab=calendario');

    cy.get('[aria-label="Legenda do calendário"]', { timeout: 20000 }).should('contain', 'Aguardando aprovação');
    cy.contains('[data-awaiting-approval="true"]', 'Held video', { timeout: 20000 })
      .should('have.class', 'bg-event-yellow-bg')
      .find('.bg-event-yellow-border')
      .should('exist');
    cy.contains('[data-awaiting-approval="true"]', 'Held video').find('[data-awaiting-approval-icon]').should('exist');
    cy.contains('[data-event-id]', 'Ready video').should('not.have.attr', 'data-awaiting-approval');

    cy.get('#posts-filter-status').click();
    cy.contains('[role="option"]', 'Aguardando aprovação').click();
    cy.contains('[data-event-id]', 'Held video').should('exist');
    cy.contains('[data-event-id]', 'Ready video').should('not.exist');
  });
});

describe('Posts review deck', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    interceptJoins();
  });

  it('approves a slot from the review deck and empties the stack', () => {
    cy.intercept('GET', '/api/schedule/status*', {
      success: true,
      upcoming: [freshSlot()],
      recent: [],
      hasAnyPost: true,
    }).as('status');
    cy.intercept('POST', `/api/schedule/slots/${FRESH_SLOT_ID}/approve`, { success: true, status: 'ready' }).as(
      'approveFresh',
    );
    visitPosts('/posts/review');

    cy.get('[data-testid=review-progress]').should('contain', '1 de 1');
    cy.get('[data-testid=review-card]').should('contain', 'Held video').and('contain', 'Edited outside.');
    cy.contains('[data-testid=review-card]', 'E2E Persona').should('exist');
    cy.get('[data-testid=review-approve]').should('be.enabled').click();
    cy.get('[data-testid=review-undo-toast]').should('contain', 'Aprovado');
    cy.wait('@approveFresh', { timeout: 10000 });
    cy.contains('Chegaste ao fim desta fila').should('exist');
  });

  it('rejects an expired slot from the review deck and shows the expired badge', () => {
    cy.intercept('GET', '/api/schedule/status*', {
      success: true,
      upcoming: [expiredSlot()],
      recent: [],
      hasAnyPost: true,
    }).as('status');
    cy.intercept('POST', `/api/schedule/slots/${EXPIRED_SLOT_ID}/reject`, { success: true, status: 'cancelled' }).as(
      'rejectExpired',
    );
    visitPosts('/posts/review');

    cy.get('[data-testid=review-card]').should('contain', 'Late video');
    cy.get('[data-testid=review-expired]').should('exist');
    cy.get('[data-testid=review-reschedule]').should('exist');
    cy.get('[data-testid=review-approve]').should('be.disabled');
    cy.get('[data-testid=review-reject]').click();
    cy.get('[data-testid=review-undo-toast]').should('contain', 'Rejeitado');
    cy.wait('@rejectExpired', { timeout: 10000 });
    cy.contains('Chegaste ao fim desta fila').should('exist');
  });

  it('lets the reviewer undo a staged decision before it is sent', () => {
    cy.intercept('GET', '/api/schedule/status*', {
      success: true,
      upcoming: [freshSlot()],
      recent: [],
      hasAnyPost: true,
    }).as('status');
    visitPosts('/posts/review');

    cy.get('[data-testid=review-approve]').click();
    cy.get('[data-testid=review-undo-toast]').should('exist');
    cy.get('[data-testid=review-undo]').click();
    cy.get('[data-testid=review-undo-toast]').should('not.exist');
    cy.get('[data-testid=review-card]').should('contain', 'Held video');
  });
});

describe('Posts approval detail', () => {
  const detailStatus = new Map<string, string>();

  beforeEach(() => {
    detailStatus.clear();
    cy.loginE2EUser();
    interceptJoins();
    cy.intercept('GET', '/api/posts/*', (req) => {
      const id = (req.url.split('/').pop() ?? '').split('?')[0];
      const slot = id === ASAP_SLOT_ID ? asapSlot() : expiredSlot();
      const mode = id === ASAP_SLOT_ID ? 'asap' : 'scheduled';
      req.reply(detailPayload(slot, mode, detailStatus.get(id)));
    }).as('detail');
    cy.intercept('POST', `/api/schedule/slots/${ASAP_SLOT_ID}/approve`, (req) => {
      detailStatus.set(ASAP_SLOT_ID, 'ready');
      req.reply({ success: true, status: 'ready' });
    }).as('approveAsap');
    cy.intercept('PATCH', `/api/schedule/slots/${EXPIRED_SLOT_ID}`, {
      success: true,
      slotAt: '2030-06-01T10:00:00.000Z',
    }).as('rescheduleExpired');
  });

  it('keeps an old ASAP hold approvable without an expired badge and approves it', () => {
    visitPosts(`/posts/${ASAP_SLOT_ID}`);

    cy.get('[data-testid=detail-approval]').should('exist');
    cy.get('[data-testid=detail-approval-expired]').should('not.exist');
    cy.get('[data-testid=detail-approve]').should('be.enabled').click();
    cy.wait('@approveAsap');
    cy.get('[data-testid=detail-approval]').should('not.exist');
  });

  it('marks an expired slot and disables approve', () => {
    visitPosts(`/posts/${EXPIRED_SLOT_ID}`);

    cy.get('[data-testid=detail-approval]').should('exist');
    cy.get('[data-testid=detail-approval-expired]').should('be.visible');
    cy.get('[data-testid=detail-approve]').should('be.disabled');
    cy.contains('button', 'Remarcar').scrollIntoView().should('be.visible');
  });

  it('reschedules an expired slot from the detail page', () => {
    visitPosts(`/posts/${EXPIRED_SLOT_ID}`);

    cy.contains('button', 'Remarcar').scrollIntoView().click();
    cy.get('input[type="datetime-local"]').then(($input) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call($input[0], '2030-06-01T10:00');
      $input[0].dispatchEvent(new Event('input', { bubbles: true }));
    });
    cy.contains('button', 'Salvar').click();
    cy.wait('@rescheduleExpired').its('request.body').should('deep.equal', { slotAt: '2030-06-01T09:00:00.000Z' });
    cy.get('input[type="datetime-local"]').should('not.exist');
  });
});

const PIPELINE_POST_ID = '11111111-1111-4111-8111-111111111111';

function pipelinePost(overrides: Record<string, unknown> = {}) {
  return {
    id: PIPELINE_POST_ID,
    title: 'Roteiro da manhã',
    pipelineStatus: 'script_awaiting_approval',
    pipelineError: null,
    script: 'Acorda e grava.',
    rejectedReason: null,
    slotAt: new Date().toISOString(),
    status: 'pending',
    personaId: 'persona-e2e-1',
    personaName: 'E2E Persona',
    providers: ['youtube'],
    createdByKeyId: 'key-1',
    createdByKeyName: 'Agente',
    mediaKind: null,
    mediaRef: null,
    ...overrides,
  };
}

describe('Posts pipeline', () => {
  beforeEach(() => {
    cy.loginE2EUser();
    cy.intercept('GET', '/api/persona/list', personasPayload());
    cy.intercept('GET', '/api/account', { authenticated: true, accounts: [] });
    cy.intercept('GET', '/api/schedule', { success: true, schedules: [] });
    cy.intercept('GET', '/api/schedule/status*', {
      success: true,
      slots: [],
      truncated: false,
      upcoming: [],
      recent: [],
      hasAnyPost: true,
    });
    cy.intercept('GET', '/api/pipeline/posts', {
      success: true,
      truncated: false,
      posts: [pipelinePost()],
    }).as('pipeline');
  });

  it('opens on the pipeline board and approves a script into video generation', () => {
    let approved = false;
    cy.intercept('PATCH', `/api/pipeline/posts/${PIPELINE_POST_ID}`, (req) => {
      expect(req.body.status).to.eq('video_generating');
      approved = true;
      req.reply({
        success: true,
        post: { id: PIPELINE_POST_ID, pipelineStatus: 'video_generating', title: 'Roteiro da manhã' },
      });
    }).as('approve');
    // One stateful read: the board loads the awaiting script first (so the
    // attention badges count 1) and only shows the generating post after
    // the approve PATCH lands. A second static intercept would shadow the
    // first and the board would load already-generating, attention 0.
    cy.intercept('GET', '/api/pipeline/posts', (req) => {
      req.reply({
        success: true,
        truncated: false,
        posts: [pipelinePost({ pipelineStatus: approved ? 'video_generating' : 'script_awaiting_approval' })],
      });
    }).as('pipelineReload');

    visitPosts();
    cy.get('[data-testid=posts-tab-pipeline]').should('have.attr', 'aria-selected', 'true');
    cy.get('[data-testid=pipeline-tab-badge]').should('contain', '1');
    cy.get('[data-testid=nav-posts-approval-badge]').should('contain', '1');
    cy.get('[data-testid=pipeline-card-' + PIPELINE_POST_ID + ']').should('not.contain', 'Movido por');
    cy.contains('[data-testid=pipeline-card-' + PIPELINE_POST_ID + ']', 'Roteiro da manhã').within(() => {
      cy.contains('E2E Persona').should('be.visible');
      cy.contains('Agente').should('be.visible');
      cy.contains('button', 'Aprovar').click();
    });
    cy.wait('@approve');
  });
});

export {};
