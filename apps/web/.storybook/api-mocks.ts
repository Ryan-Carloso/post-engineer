const STORY_PERSONAS = [
  { id: 'persona-ana', name: 'Ana Criadora', createdAt: '2026-01-01T00:00:00.000Z', aiLabel: true },
  { id: 'persona-bea', name: 'Bea Nova', createdAt: '2026-01-02T00:00:00.000Z', aiLabel: false },
];

const STORY_API_KEYS = [
  {
    id: 'key-1',
    name: 'Deploy',
    keyPrefix: 'pe_live_ab12',
    personaIds: ['persona-ana'],
    createdAt: '2026-12-01T12:00:00.000Z',
    lastUsedAt: '2026-12-10T12:00:00.000Z',
    revokedAt: null,
  },
  {
    id: 'key-2',
    name: 'Todas as personas',
    keyPrefix: 'pe_live_cd34',
    personaIds: null,
    createdAt: '2026-12-02T12:00:00.000Z',
    lastUsedAt: null,
    revokedAt: null,
  },
  {
    id: 'key-3',
    name: 'Revogada',
    keyPrefix: 'pe_live_ef56',
    personaIds: [],
    createdAt: '2026-11-01T12:00:00.000Z',
    lastUsedAt: null,
    revokedAt: '2026-12-05T12:00:00.000Z',
  },
];

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function route(url: string, method: string): Response | null {
  const path = new URL(url, 'http://localhost').pathname;
  if (path === '/api/api-keys' && method === 'GET') return jsonResponse({ keys: STORY_API_KEYS });
  if (path === '/api/api-keys' && method === 'POST') {
    return jsonResponse({
      id: 'key-nova',
      name: 'Chave do Storybook',
      key: 'pe_live_storybook',
      keyPrefix: 'pe_live_st',
      personaIds: null,
      createdAt: new Date().toISOString(),
    });
  }
  if (path.startsWith('/api/api-keys/') && method === 'PATCH') {
    const id = path.slice('/api/api-keys/'.length);
    const existing = STORY_API_KEYS.find((key) => key.id === id) ?? STORY_API_KEYS[0];
    return jsonResponse({ success: true, key: existing });
  }
  if (path.startsWith('/api/api-keys/') && method === 'DELETE') {
    return jsonResponse({ success: true });
  }
  if (path === '/api/persona/list' && method === 'GET') {
    return jsonResponse({ authenticated: true, personas: STORY_PERSONAS });
  }
  if (path === '/api/pipeline/items' && method === 'GET') {
    return jsonResponse({ success: true, items: [{ id: 'gate-1' }, { id: 'gate-2' }] });
  }
  return null;
}

let installed = false;
let originalFetch: typeof fetch | null = null;

export function installStorybookApiMocks(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  originalFetch = window.fetch.bind(window);
  const fallback = originalFetch;
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const mocked = route(url, method);
    if (mocked !== null) return mocked;
    return fallback(input, init);
  };
}

export function uninstallStorybookApiMocks(): void {
  if (!installed || typeof window === 'undefined' || originalFetch === null) return;
  installed = false;
  window.fetch = originalFetch;
  originalFetch = null;
}
