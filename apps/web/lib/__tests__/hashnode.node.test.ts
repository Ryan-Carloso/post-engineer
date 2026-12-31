import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:dns/promises', () => ({ lookup: vi.fn() }));
vi.mock('@/lib/ssrf/pinned-request', () => ({ requestPinned: vi.fn() }));

import { lookup } from 'node:dns/promises';
import { requestPinned } from '@/lib/ssrf/pinned-request';
import {
  HASHNODE_CONFIRM_IMAGE_UPLOAD_MUTATION,
  HASHNODE_CREATE_IMAGE_UPLOAD_URL_MUTATION,
  HASHNODE_GRAPHQL_ENDPOINT,
  HASHNODE_ME_QUERY,
  HASHNODE_PUBLICATION_MEMBERS_QUERY,
  HASHNODE_PUBLICATION_QUERY,
  HASHNODE_PUBLICATIONS_QUERY,
  HASHNODE_PUBLISH_POST_MUTATION,
  assertHashnodeCoverImage,
  buildHashnodePublishInput,
  createHashnodePost,
  hashnodePublicationMetadataOf,
  hashnodePublicationNameOf,
  hashNodeQueries,
  listHashnodePublications,
  publishHashnodePost,
  resolveHashnodePublication,
  uploadHashnodeCoverImage,
  validateHashnodePat,
  type HashnodePublication,
  type HashnodeUploadedImage,
} from '@/lib/hashnode';
import { HASHNODE_CONTENT_MAX_CHARS, HASHNODE_IMAGE_MAX_BYTES, HASHNODE_TITLE_MAX_CHARS } from '@/lib/hashnode-limits';
import { assertHashnodeContent, assertHashnodeTitle, buildHashnodeMarkdown } from '@/lib/hashnode-markdown';
import { HashnodeError, TimeoutError } from '@/lib/errors';
import { resolvePublishLinks } from '@/lib/publish-links';

const PUBLIC_ADDRESS = '93.184.216.34';

function resolveUploadHostTo(...addresses: string[]): void {
  vi.mocked(lookup).mockResolvedValue(addresses.map((address) => ({ address, family: 4 })) as never);
}

beforeEach(() => {
  vi.mocked(requestPinned).mockReset();
  vi.mocked(lookup).mockReset();
  resolveUploadHostTo(PUBLIC_ADDRESS);
});

const PAT = 'hn_pat_supersecret_token_123';
const PUBLICATION_ID = '6612a1b2c3d4e5f60718293a';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function fetchMockReturning(...responses: Array<Response | Error>) {
  const mock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const next = responses.shift();
    if (next === undefined) throw new Error('unexpected extra fetch');
    if (next instanceof Error) throw next;
    return next;
  });
  vi.mocked(requestPinned).mockImplementation((url, _addresses, { method, headers, body }) =>
    mock(url, { method, headers: { ...headers }, body: body as BodyInit }),
  );
  return mock;
}

function lastRequest(mock: ReturnType<typeof vi.fn>): { url: string; init: RequestInit | undefined } {
  const [url, init] = mock.mock.calls.at(-1) as unknown as [string, RequestInit | undefined];
  return { url, init };
}

function requestBody(init: RequestInit | undefined): { query: string; variables: Record<string, unknown> } {
  return JSON.parse(String(init?.body)) as { query: string; variables: Record<string, unknown> };
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
  return (init?.headers ?? {}) as Record<string, string>;
}

function mePayload(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      me: {
        id: 'user-1',
        username: 'alice',
        name: 'Alice',
        profilePicture: 'https://cdn.hashnode.com/avatar.png',
        ...overrides,
      },
    },
  };
}

function publicationNode(overrides: Record<string, unknown> = {}) {
  return {
    id: PUBLICATION_ID,
    title: 'Alice Notes',
    displayTitle: 'Alice Notes',
    url: 'https://alice.hashnode.dev',
    canonicalURL: 'https://alice.hashnode.dev',
    favicon: 'https://cdn.hashnode.com/favicon.png',
    isTeam: false,
    author: { id: 'user-1', username: 'alice', name: 'Alice', profilePicture: 'https://cdn.hashnode.com/avatar.png' },
    domainInfo: {
      hashnodeSubdomain: 'alice',
      domain: { host: 'blog.alice.dev', ready: true },
      wwwPrefixedDomain: { host: 'www.blog.alice.dev', ready: true },
    },
    ...overrides,
  };
}

function publicationsPayload(
  nodes: Record<string, unknown>[],
  pageInfo: { endCursor: string | null; hasNextPage: boolean } = { endCursor: null, hasNextPage: false },
) {
  return {
    data: {
      me: {
        id: 'user-1',
        username: 'alice',
        name: 'Alice',
        profilePicture: 'https://cdn.hashnode.com/avatar.png',
        publications: {
          edges: nodes.map((node, index) => ({ node, cursor: `cursor-${index}` })),
          pageInfo,
        },
      },
    },
  };
}

function publishedPayload(post: Record<string, unknown> = { id: 'post-1', slug: 'hello-world', url: 'https://blog.alice.dev/hello-world' }) {
  return { data: { publishPost: { post } } };
}

function uploadFlowPayloads(_contentType = 'image/png') {
  return [
    jsonResponse({ data: { createImageUploadURL: { presignedPut: { url: 'https://s3.example/put?sig=1', cdnUrl: 'https://cdn.hashnode.com/preview.png', key: 'uploads/key.png' } } } }),
    new Response(null, { status: 200 }),
    jsonResponse({ data: { confirmImageUpload: { ok: true, cdnUrl: 'https://cdn.hashnode.com/confirmed.png' } } }),
  ];
}

const PUBLICATION: HashnodePublication = {
  id: PUBLICATION_ID,
  title: 'Alice Notes',
  displayTitle: 'Alice Notes',
  url: 'https://blog.alice.dev/',
  host: 'blog.alice.dev',
  canonicalURL: 'https://blog.alice.dev/',
  favicon: 'https://cdn.hashnode.com/favicon.png',
  isTeam: false,
  author: { id: 'user-1', username: 'alice', name: 'Alice', profilePicture: 'https://cdn.hashnode.com/avatar.png' },
  domainInfo: {
    hashnodeSubdomain: 'alice',
    domain: { host: 'blog.alice.dev', ready: true },
    wwwPrefixedDomain: { host: 'www.blog.alice.dev', ready: true },
  },
};

async function hashnodeFailure(promise: Promise<unknown>): Promise<HashnodeError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(HashnodeError);
    return error as HashnodeError;
  }
  throw new Error('expected a HashnodeError');
}

describe('Hashnode GraphQL schema contract', () => {
  it('pins the fixed beta endpoint and the current mutation and query shapes', () => {
    expect(HASHNODE_GRAPHQL_ENDPOINT).toBe('https://gql-beta.hashnode.com/');
    expect(HASHNODE_GRAPHQL_ENDPOINT).not.toContain('gql.hashnode.com');
    expect(HASHNODE_ME_QUERY).toContain('me { id username name profilePicture }');
    expect(HASHNODE_PUBLICATIONS_QUERY).toContain('publications(first: 20, after: $after)');
    expect(HASHNODE_PUBLICATIONS_QUERY).toContain('edges {');
    expect(HASHNODE_PUBLICATIONS_QUERY).toContain('pageInfo { endCursor hasNextPage }');
    expect(HASHNODE_PUBLICATION_QUERY).toContain('publication(id: $id, host: $host)');
    expect(HASHNODE_PUBLICATION_MEMBERS_QUERY).toContain('members(first: 20, after: $after)');
    expect(HASHNODE_PUBLICATION_MEMBERS_QUERY).toContain('edges { node { id role user { id } } cursor }');
    expect(HASHNODE_PUBLISH_POST_MUTATION).toContain('mutation HashnodePublishPost($input: PublishPostInput!)');
    expect(HASHNODE_PUBLISH_POST_MUTATION).toContain('publishPost(input: $input)');
    expect(HASHNODE_PUBLISH_POST_MUTATION).toContain('post { id slug url }');
    expect(HASHNODE_CREATE_IMAGE_UPLOAD_URL_MUTATION).toContain('createImageUploadURL(input: $input)');
    expect(HASHNODE_CREATE_IMAGE_UPLOAD_URL_MUTATION).toContain('presignedPut { url cdnUrl key }');
    expect(HASHNODE_CONFIRM_IMAGE_UPLOAD_MUTATION).toContain('confirmImageUpload(input: $input)');
    expect(HASHNODE_CONFIRM_IMAGE_UPLOAD_MUTATION).toContain('ok\n      cdnUrl');
    expect(hashNodeQueries.publishPost).toBe(HASHNODE_PUBLISH_POST_MUTATION);
    for (const query of Object.values(hashNodeQueries)) {
      expect(query).not.toContain('coverImageOptions');
      expect(query).not.toContain('metaTags');
      expect(query).not.toContain('gql.hashnode.com');
    }
  });

  it.skipIf(process.env.HASHNODE_LIVE_SCHEMA_TEST !== '1')('validates the pinned fields against the live beta schema when HASHNODE_LIVE_SCHEMA_TEST=1', async () => {
    interface TypeRef {
      kind: string;
      name: string | null;
      ofType?: TypeRef | null;
    }
    interface FieldDef {
      name: string;
      args: Array<{ name: string; type: TypeRef }> | null;
      type: TypeRef;
    }
    interface InputDef {
      name: string;
      type: TypeRef;
    }
    interface TypeDef {
      fields: FieldDef[] | null;
      inputFields: InputDef[] | null;
    }
    interface LiveSchema {
      mutation: TypeDef | null;
      query: TypeDef | null;
      publishInput: TypeDef | null;
      publishPayload: TypeDef | null;
      post: TypeDef | null;
      createImageUploadInput: TypeDef | null;
      createImageUploadPayload: TypeDef | null;
      presignedPut: TypeDef | null;
      confirmImageUploadInput: TypeDef | null;
      confirmImageUploadPayload: TypeDef | null;
      myUser: TypeDef | null;
      publicationConnection: TypeDef | null;
      publication: TypeDef | null;
    }
    const typeArg = 'kind name ofType { kind name ofType { kind name ofType { kind name } } }';
    const query = `query LiveSchemaContract {
      mutation: __type(name: "Mutation") { fields { name args { name type { ${typeArg} } } type { ${typeArg} } } }
      query: __type(name: "Query") { fields { name args { name type { ${typeArg} } } type { ${typeArg} } } }
      publishInput: __type(name: "PublishPostInput") { inputFields { name type { ${typeArg} } } }
      publishPayload: __type(name: "PublishPostPayload") { fields { name args { name type { ${typeArg} } } type { ${typeArg} } } }
      post: __type(name: "Post") { fields { name args { name type { ${typeArg} } } type { ${typeArg} } } }
      createImageUploadInput: __type(name: "CreateImageUploadInput") { inputFields { name type { ${typeArg} } } }
      createImageUploadPayload: __type(name: "CreateImageUploadPayload") { fields { name args { name type { ${typeArg} } } type { ${typeArg} } } }
      presignedPut: __type(name: "PresignedPut") { fields { name args { name type { ${typeArg} } } type { ${typeArg} } } }
      confirmImageUploadInput: __type(name: "ConfirmImageUploadInput") { inputFields { name type { ${typeArg} } } }
      confirmImageUploadPayload: __type(name: "ConfirmImageUploadPayload") { fields { name args { name type { ${typeArg} } } type { ${typeArg} } } }
      myUser: __type(name: "MyUser") { fields { name args { name type { ${typeArg} } } type { ${typeArg} } } }
      publicationConnection: __type(name: "PublicationConnection") { fields { name args { name type { ${typeArg} } } type { ${typeArg} } } }
      publication: __type(name: "Publication") { fields { name args { name type { ${typeArg} } } type { ${typeArg} } } }
    }`;
    const response = await fetch(HASHNODE_GRAPHQL_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    });
    expect(response.ok).toBe(true);
    const payload = (await response.json()) as { data?: LiveSchema; errors?: unknown };
    expect(payload.errors).toBeUndefined();
    const schema = payload.data;
    if (schema === undefined) throw new Error('live schema introspection returned no data');

    const unwrap = (ref: TypeRef | undefined): TypeRef => {
      let current = ref;
      while (current !== undefined && current.kind !== 'LIST' && current.kind !== 'SCALAR' && current.kind !== 'OBJECT' && current.kind !== 'INPUT_OBJECT' && current.kind !== 'ENUM' && current.kind !== 'UNION' && current.kind !== 'INTERFACE') {
        current = current.ofType ?? undefined;
      }
      if (current === undefined) throw new Error('missing type reference');
      return current;
    };
    const isNonNull = (ref: TypeRef | undefined): boolean => ref?.kind === 'NON_NULL';
    const named = (ref: TypeRef | undefined): string => {
      const target = unwrap(ref);
      if (target.name === null) throw new Error('type reference without a name');
      return target.name;
    };
    const fieldMap = (type: TypeDef | null): Map<string, FieldDef> => {
      if (type === null) throw new Error('missing introspection type');
      return new Map((type.fields ?? []).map((field) => [field.name, field]));
    };
    const inputMap = (type: TypeDef | null): Map<string, InputDef> => {
      if (type === null) throw new Error('missing introspection type');
      return new Map((type.inputFields ?? []).map((field) => [field.name, field]));
    };

    const mutation = fieldMap(schema.mutation);
    const publishPost = mutation.get('publishPost');
    expect(publishPost).toBeDefined();
    expect(named(publishPost?.args?.find((arg) => arg.name === 'input')?.type)).toBe('PublishPostInput');
    expect(isNonNull(publishPost?.args?.find((arg) => arg.name === 'input')?.type)).toBe(true);
    expect(named(publishPost?.type)).toBe('PublishPostPayload');

    const publishInput = inputMap(schema.publishInput);
    expect(publishInput.get('publicationId')).toBeDefined();
    expect(isNonNull(publishInput.get('publicationId')?.type)).toBe(true);
    expect(named(publishInput.get('publicationId')?.type)).toBe('ObjectId');
    expect(isNonNull(publishInput.get('title')?.type)).toBe(true);
    expect(named(publishInput.get('title')?.type)).toBe('String');
    expect(isNonNull(publishInput.get('contentMarkdown')?.type)).toBe(true);
    expect(named(publishInput.get('contentMarkdown')?.type)).toBe('String');
    expect(named(publishInput.get('coverImage')?.type)).toBe('String');
    expect(unwrap(publishInput.get('coverImage')?.type).name).toBe('String');
    expect(publishInput.get('tags')).toBeDefined();
    expect(isNonNull(publishInput.get('tags')?.type)).toBe(false);
    expect(publishInput.has('coverImageOptions')).toBe(false);
    expect(publishInput.has('metaTags')).toBe(false);
    expect(publishInput.has('settings')).toBe(false);

    expect(fieldMap(schema.publishPayload).get('post')).toBeDefined();
    expect(named(fieldMap(schema.publishPayload).get('post')?.type)).toBe('Post');
    const postFields = fieldMap(schema.post);
    for (const field of ['id', 'slug', 'url']) {
      expect(postFields.has(field)).toBe(true);
    }

    const createUpload = mutation.get('createImageUploadURL');
    expect(named(createUpload?.args?.find((arg) => arg.name === 'input')?.type)).toBe('CreateImageUploadInput');
    expect(named(createUpload?.type)).toBe('CreateImageUploadPayload');
    expect(named(inputMap(schema.createImageUploadInput).get('contentType')?.type)).toBe('String');
    expect(isNonNull(inputMap(schema.createImageUploadInput).get('contentType')?.type)).toBe(true);
    expect(named(fieldMap(schema.createImageUploadPayload).get('presignedPut')?.type)).toBe('PresignedPut');
    const presigned = fieldMap(schema.presignedPut);
    for (const field of ['url', 'cdnUrl', 'key']) {
      expect(presigned.has(field)).toBe(true);
    }

    const confirmUpload = mutation.get('confirmImageUpload');
    expect(named(confirmUpload?.args?.find((arg) => arg.name === 'input')?.type)).toBe('ConfirmImageUploadInput');
    expect(named(confirmUpload?.type)).toBe('ConfirmImageUploadPayload');
    expect(named(inputMap(schema.confirmImageUploadInput).get('key')?.type)).toBe('String');
    expect(isNonNull(inputMap(schema.confirmImageUploadInput).get('key')?.type)).toBe(true);
    const confirmFields = fieldMap(schema.confirmImageUploadPayload);
    expect(named(confirmFields.get('ok')?.type)).toBe('Boolean');
    expect(named(confirmFields.get('cdnUrl')?.type)).toBe('String');

    const queryFields = fieldMap(schema.query);
    expect(queryFields.has('me')).toBe(true);
    const publicationQuery = queryFields.get('publication');
    expect(publicationQuery?.args?.map((arg) => arg.name).sort()).toEqual(['host', 'id']);
    expect(named(fieldMap(schema.myUser).get('publications')?.type)).toBe('PublicationConnection');
    expect(fieldMap(schema.myUser).get('publications')?.args?.some((arg) => arg.name === 'first')).toBe(true);
    expect(fieldMap(schema.myUser).get('publications')?.args?.some((arg) => arg.name === 'after')).toBe(true);
    expect(fieldMap(schema.publicationConnection).has('edges')).toBe(true);
    expect(fieldMap(schema.publicationConnection).has('pageInfo')).toBe(true);
    const publicationFields = fieldMap(schema.publication);
    for (const field of ['id', 'title', 'url', 'canonicalURL', 'favicon', 'domainInfo', 'author', 'isTeam', 'members']) {
      expect(publicationFields.has(field)).toBe(true);
    }
  });
});

describe('validateHashnodePat', () => {
  it('validates the PAT with the raw Authorization header and no Bearer prefix', async () => {
    const fetchMock = fetchMockReturning(jsonResponse(mePayload()));
    const user = await validateHashnodePat(`  ${PAT}  `, { fetchImpl: fetchMock as never });
    expect(user).toEqual({
      id: 'user-1',
      username: 'alice',
      name: 'Alice',
      profilePicture: 'https://cdn.hashnode.com/avatar.png',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const { url, init } = lastRequest(fetchMock);
    expect(url).toBe('https://gql-beta.hashnode.com/');
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('manual');
    expect(headersOf(init)).toMatchObject({
      'Content-Type': 'application/json',
      Authorization: PAT,
    });
    expect(headersOf(init).Authorization).not.toContain('Bearer');
    expect(requestBody(init)).toEqual({ query: HASHNODE_ME_QUERY, variables: {} });
  });

  it('rejects a blank PAT before any request', async () => {
    const fetchMock = vi.fn();
    const error = await hashnodeFailure(validateHashnodePat('   ', { fetchImpl: fetchMock as never }));
    expect(error.code).toBe('unauthorized');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps a GraphQL UNAUTHENTICATED error on HTTP 200 to unauthorized without echoing the token', async () => {
    const rawMessage = `UNAUTHENTICATED: Invalid token ${PAT}`;
    const fetchMock = fetchMockReturning(
      jsonResponse({ errors: [{ message: rawMessage, extensions: { code: 'UNAUTHENTICATED' } }] }),
    );
    const error = await hashnodeFailure(validateHashnodePat(PAT, { fetchImpl: fetchMock as never }));
    expect(error.code).toBe('unauthorized');
    expect(error.status).toBe(200);
    expect(error.message).not.toContain(PAT);
    expect(error.message).not.toContain('UNAUTHENTICATED');
    expect(error.detail).not.toContain(PAT);
    expect(error.detail).toContain('[redacted]');
  });

  it('treats an empty me object as an invalid PAT', async () => {
    const fetchMock = fetchMockReturning(jsonResponse({ data: { me: null } }));
    const error = await hashnodeFailure(validateHashnodePat(PAT, { fetchImpl: fetchMock as never }));
    expect(error.code).toBe('unauthorized');
  });
});

describe('listHashnodePublications', () => {
  it('paginates me.publications, deduplicates ids and forwards the end cursor', async () => {
    const fetchMock = fetchMockReturning(
      jsonResponse(
        publicationsPayload(
          [publicationNode({ id: 'pub-1', url: 'https://one.hashnode.dev' })],
          { endCursor: 'cursor-page-1', hasNextPage: true },
        ),
      ),
      jsonResponse(
        publicationsPayload(
          [
            publicationNode({ id: 'pub-2', url: 'https://two.hashnode.dev' }),
            publicationNode({ id: 'pub-1', url: 'https://one.hashnode.dev' }),
          ],
          { endCursor: null, hasNextPage: false },
        ),
      ),
    );
    const result = await listHashnodePublications(PAT, { fetchImpl: fetchMock as never });
    expect(result.publications.map((publication) => publication.id)).toEqual(['pub-1', 'pub-2']);
    expect(result.user.id).toBe('user-1');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestBody(fetchMock.mock.calls[0]?.[1] as RequestInit | undefined).variables).toEqual({});
    expect(requestBody(fetchMock.mock.calls[1]?.[1] as RequestInit | undefined).variables).toEqual({ after: 'cursor-page-1' });
  });

  it('derives the host and canonical URL when the publication has a custom domain', async () => {
    const fetchMock = fetchMockReturning(
      jsonResponse(
        publicationsPayload([
          publicationNode({
            url: null,
            canonicalURL: 'http://blog.alice.dev/',
            favicon: null,
            domainInfo: {
              hashnodeSubdomain: 'alice',
              domain: { host: 'Blog.Alice.dev', ready: true },
              wwwPrefixedDomain: { host: 'www.blog.alice.dev', ready: false },
            },
          }),
        ]),
      ),
    );
    const result = await listHashnodePublications(PAT, { fetchImpl: fetchMock as never });
    expect(result.publications).toHaveLength(1);
    expect(result.publications[0]).toMatchObject({
      url: 'https://blog.alice.dev/',
      host: 'blog.alice.dev',
      title: 'Alice Notes',
    });
  });

  it('falls back to the hashnode subdomain when no url or custom domain is present', async () => {
    const fetchMock = fetchMockReturning(
      jsonResponse(
        publicationsPayload([
          publicationNode({
            url: null,
            canonicalURL: null,
            domainInfo: {
              hashnodeSubdomain: 'alice-notes',
              domain: null,
              wwwPrefixedDomain: null,
            },
          }),
        ]),
      ),
    );
    const result = await listHashnodePublications(PAT, { fetchImpl: fetchMock as never });
    expect(result.publications[0]).toMatchObject({
      host: 'alice-notes.hashnode.dev',
      url: 'https://alice-notes.hashnode.dev',
    });
  });

  it('returns an empty list for an account with no publication (including non-Pro accounts)', async () => {
    const fetchMock = fetchMockReturning(jsonResponse(publicationsPayload([])));
    const result = await listHashnodePublications(PAT, { fetchImpl: fetchMock as never });
    expect(result.publications).toEqual([]);
  });

  it('fails loudly on a broken page cursor instead of looping or truncating', async () => {
    const fetchMock = fetchMockReturning(
      jsonResponse(publicationsPayload([publicationNode()], { endCursor: null, hasNextPage: true })),
    );
    const error = await hashnodeFailure(listHashnodePublications(PAT, { fetchImpl: fetchMock as never }));
    expect(error.code).toBe('api_error');
    const looping = fetchMockReturning(
      jsonResponse(publicationsPayload([publicationNode()], { endCursor: 'same', hasNextPage: true })),
      jsonResponse(publicationsPayload([publicationNode()], { endCursor: 'same', hasNextPage: true })),
    );
    const loopError = await hashnodeFailure(listHashnodePublications(PAT, { fetchImpl: looping as never }));
    expect(loopError.code).toBe('api_error');
    expect(looping).toHaveBeenCalledTimes(2);
  });
});

describe('resolveHashnodePublication', () => {
  function publicationPayload(overrides: Record<string, unknown> = {}) {
    return {
      data: {
        me: { id: 'user-1', username: 'alice', name: 'Alice', profilePicture: null },
        publication: publicationNode(overrides),
      },
    };
  }

  it('resolves by publication id and accepts the author-owned publication', async () => {
    const fetchMock = fetchMockReturning(jsonResponse(publicationPayload()));
    const resolved = await resolveHashnodePublication(PAT, PUBLICATION_ID, { fetchImpl: fetchMock as never });
    expect(resolved.publication.id).toBe(PUBLICATION_ID);
    expect(requestBody(fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)).toEqual({
      query: HASHNODE_PUBLICATION_QUERY,
      variables: { id: PUBLICATION_ID },
    });
  });

  it('resolves by host and sends the normalized host variable', async () => {
    const fetchMock = fetchMockReturning(jsonResponse(publicationPayload()));
    await resolveHashnodePublication(PAT, ' https://Blog.Alice.dev/posts ', { fetchImpl: fetchMock as never });
    expect(requestBody(fetchMock.mock.calls[0]?.[1] as RequestInit | undefined).variables).toEqual({ host: 'blog.alice.dev' });
  });

  it('accepts a team publication where the user is a member, paginating members', async () => {
    const teamPublication = publicationNode({
      author: { id: 'owner-9', username: 'owner', name: 'Owner', profilePicture: null },
      isTeam: true,
    });
    const fetchMock = fetchMockReturning(
      jsonResponse({
        data: {
          me: { id: 'user-1', username: 'alice', name: 'Alice', profilePicture: null },
          publication: teamPublication,
        },
      }),
      jsonResponse({
        data: {
          publication: {
            members: {
              edges: [{ node: { id: 'member-1', role: 'ADMIN', user: { id: 'owner-9' } }, cursor: 'm1' }],
              pageInfo: { endCursor: 'member-cursor-1', hasNextPage: true },
            },
          },
        },
      }),
      jsonResponse({
        data: {
          publication: {
            members: {
              edges: [{ node: { id: 'member-2', role: 'CONTRIBUTOR', user: { id: 'user-1' } }, cursor: 'm2' }],
              pageInfo: { endCursor: null, hasNextPage: false },
            },
          },
        },
      }),
    );
    const resolved = await resolveHashnodePublication(PAT, 'blog.alice.dev', { fetchImpl: fetchMock as never });
    expect(resolved.publication.id).toBe(PUBLICATION_ID);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(requestBody(fetchMock.mock.calls[1]?.[1] as RequestInit | undefined)).toEqual({
      query: HASHNODE_PUBLICATION_MEMBERS_QUERY,
      variables: { id: PUBLICATION_ID },
    });
    expect(requestBody(fetchMock.mock.calls[2]?.[1] as RequestInit | undefined)).toEqual({
      query: HASHNODE_PUBLICATION_MEMBERS_QUERY,
      variables: { id: PUBLICATION_ID, after: 'member-cursor-1' },
    });
  });

  it('accepts the publication when the member user id matches even if the member id differs', async () => {
    const fetchMock = fetchMockReturning(
      jsonResponse(publicationPayload({ author: { id: 'owner-9', username: 'owner', name: 'Owner', profilePicture: null }, isTeam: true })),
      jsonResponse({
        data: {
          publication: {
            members: {
              edges: [{ node: { id: 'member-2', role: 'ADMIN', user: { id: 'user-1' } }, cursor: 'm2' }],
              pageInfo: { endCursor: null, hasNextPage: false },
            },
          },
        },
      }),
    );
    const resolved = await resolveHashnodePublication(PAT, PUBLICATION_ID, { fetchImpl: fetchMock as never });
    expect(resolved.publication.id).toBe(PUBLICATION_ID);
  });

  it('maps a non-member publication to publication_permission', async () => {
    const fetchMock = fetchMockReturning(
      jsonResponse(publicationPayload({ author: { id: 'owner-9', username: 'owner', name: 'Owner', profilePicture: null }, isTeam: true })),
      jsonResponse({
        data: {
          publication: {
            members: {
              edges: [{ node: { id: 'member-2', role: 'ADMIN', user: { id: 'owner-9' } }, cursor: 'm2' }],
              pageInfo: { endCursor: null, hasNextPage: false },
            },
          },
        },
      }),
    );
    const error = await hashnodeFailure(resolveHashnodePublication(PAT, PUBLICATION_ID, { fetchImpl: fetchMock as never }));
    expect(error.code).toBe('publication_permission');
    expect(error.status).toBe(403);
  });

  it('maps a missing or malformed members connection to api_error, not publication_permission', async () => {
    const teamPayload = publicationPayload({
      author: { id: 'owner-9', username: 'owner', name: 'Owner', profilePicture: null },
      isTeam: true,
    });
    const missing = fetchMockReturning(
      jsonResponse(teamPayload),
      jsonResponse({ data: { publication: { id: PUBLICATION_ID } } }),
    );
    const missingError = await hashnodeFailure(
      resolveHashnodePublication(PAT, PUBLICATION_ID, { fetchImpl: missing as never }),
    );
    expect(missingError.code).toBe('api_error');
    expect(missingError.status).toBe(502);
    expect(missingError.detail).toBe('Hashnode returned a publication without a members connection.');
    const malformed = fetchMockReturning(
      jsonResponse(teamPayload),
      jsonResponse({ data: { publication: { id: PUBLICATION_ID, members: null } } }),
    );
    const malformedError = await hashnodeFailure(
      resolveHashnodePublication(PAT, PUBLICATION_ID, { fetchImpl: malformed as never }),
    );
    expect(malformedError.code).toBe('api_error');
    expect(malformedError.status).toBe(502);
    expect(malformedError.detail).toBe('Hashnode returned a publication without a members connection.');
  });

  it('fails loudly on broken or endless member pagination instead of denying permission', async () => {
    const teamPayload = publicationPayload({
      author: { id: 'owner-9', username: 'owner', name: 'Owner', profilePicture: null },
      isTeam: true,
    });
    const memberPage = (endCursor: string | null) => jsonResponse({
      data: {
        publication: {
          members: {
            edges: [{ node: { id: 'member-2', role: 'ADMIN', user: { id: 'owner-9' } }, cursor: 'm2' }],
            pageInfo: { endCursor, hasNextPage: true },
          },
        },
      },
    });
    const broken = fetchMockReturning(jsonResponse(teamPayload), memberPage(null));
    const brokenError = await hashnodeFailure(
      resolveHashnodePublication(PAT, PUBLICATION_ID, { fetchImpl: broken as never }),
    );
    expect(brokenError.code).toBe('api_error');
    expect(brokenError.status).toBe(502);
    const looping = fetchMockReturning(jsonResponse(teamPayload), memberPage('same'), memberPage('same'));
    const loopError = await hashnodeFailure(
      resolveHashnodePublication(PAT, PUBLICATION_ID, { fetchImpl: looping as never }),
    );
    expect(loopError.code).toBe('api_error');
    expect(looping).toHaveBeenCalledTimes(3);
    const endless = fetchMockReturning(
      jsonResponse(teamPayload),
      ...Array.from({ length: 50 }, (_, page) => memberPage(`member-cursor-${page}`)),
    );
    const endlessError = await hashnodeFailure(
      resolveHashnodePublication(PAT, PUBLICATION_ID, { fetchImpl: endless as never }),
    );
    expect(endlessError.code).toBe('api_error');
    expect(endless).toHaveBeenCalledTimes(51);
  });

  it('maps a missing publication to publication_not_found and rejects invalid references at entry', async () => {
    const missing = fetchMockReturning(jsonResponse({ data: { me: { id: 'user-1' }, publication: null } }));
    const error = await hashnodeFailure(resolveHashnodePublication(PAT, PUBLICATION_ID, { fetchImpl: missing as never }));
    expect(error.code).toBe('publication_not_found');
    expect(error.status).toBe(404);
    const invalidFetch = vi.fn();
    const invalid = await hashnodeFailure(resolveHashnodePublication(PAT, 'not a host!', { fetchImpl: invalidFetch as never }));
    expect(invalid.code).toBe('publication_not_found');
    expect(invalid.status).toBe(400);
    expect(invalidFetch).not.toHaveBeenCalled();
  });
});

describe('publishHashnodePost', () => {
  it('sends the flat PublishPostInput without tags and returns id, slug and https URL', async () => {
    const fetchMock = fetchMockReturning(jsonResponse(publishedPayload()));
    const post = await publishHashnodePost({
      pat: PAT,
      publicationId: PUBLICATION_ID,
      publicationUrl: 'https://alice.hashnode.dev',
      publicationHost: 'alice.hashnode.dev',
      title: 'Hello world',
      contentMarkdown: 'Body text',
      fetchImpl: fetchMock as never,
    });
    expect(post).toEqual({
      id: 'post-1',
      slug: 'hello-world',
      url: 'https://blog.alice.dev/hello-world',
    });
    const { init } = lastRequest(fetchMock);
    const body = requestBody(init);
    expect(body.query).toBe(HASHNODE_PUBLISH_POST_MUTATION);
    expect(body.variables).toEqual({
      input: {
        publicationId: PUBLICATION_ID,
        title: 'Hello world',
        contentMarkdown: 'Body text',
      },
    });
    expect(Object.keys(body.variables.input ?? {})).not.toContain('tags');
    expect(Object.keys(body.variables.input ?? {})).not.toContain('coverImage');
    expect(headersOf(init).Authorization).toBe(PAT);
  });

  it('builds the public URL from the publication URL and slug when Hashnode omits url', async () => {
    const fetchMock = fetchMockReturning(jsonResponse(publishedPayload({ id: 'post-2', slug: 'slug with spaces', url: null })));
    const post = await publishHashnodePost({
      pat: PAT,
      publicationId: PUBLICATION_ID,
      publicationUrl: 'https://blog.alice.dev/',
      title: 'T',
      contentMarkdown: 'Body',
      fetchImpl: fetchMock as never,
    });
    expect(post.url).toBe('https://blog.alice.dev/slug%20with%20spaces');
  });

  it('builds the public URL from the publication host when url and publicationUrl are missing', async () => {
    const fetchMock = fetchMockReturning(jsonResponse(publishedPayload({ id: 'post-3', slug: 'hello', url: null })));
    const post = await publishHashnodePost({
      pat: PAT,
      publicationId: PUBLICATION_ID,
      publicationHost: 'alice.hashnode.dev',
      title: 'T',
      contentMarkdown: 'Body',
      fetchImpl: fetchMock as never,
    });
    expect(post.url).toBe('https://alice.hashnode.dev/hello');
  });

  it('classifies an ambiguous publish response as publish_unknown', async () => {
    const empty = fetchMockReturning(jsonResponse({ data: { publishPost: null } }));
    const error = await hashnodeFailure(
      publishHashnodePost({
        pat: PAT,
        publicationId: PUBLICATION_ID,
        title: 'T',
        contentMarkdown: 'Body',
        fetchImpl: empty as never,
      }),
    );
    expect(error.code).toBe('publish_unknown');
  });

  it('classifies an AbortError during publishPost as publish_unknown and never retries', async () => {
    const abort = new Error(`request aborted with token ${PAT}`);
    abort.name = 'AbortError';
    const fetchMock = fetchMockReturning(abort);
    const error = await hashnodeFailure(
      publishHashnodePost({
        pat: PAT,
        publicationId: PUBLICATION_ID,
        title: 'T',
        contentMarkdown: 'Body',
        fetchImpl: fetchMock as never,
      }),
    );
    expect(error.code).toBe('publish_unknown');
    expect(error.status).toBe(504);
    expect(error.message).not.toContain(PAT);
    expect(error.detail).not.toContain(PAT);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('classifies a TimeoutError during publishPost as publish_unknown', async () => {
    const fetchMock = fetchMockReturning(new TimeoutError('publish timed out', 30000));
    const error = await hashnodeFailure(
      publishHashnodePost({
        pat: PAT,
        publicationId: PUBLICATION_ID,
        title: 'T',
        contentMarkdown: 'Body',
        fetchImpl: fetchMock as never,
      }),
    );
    expect(error.code).toBe('publish_unknown');
  });

  it('classifies a read timeout as transient, not publish_unknown', async () => {
    const abort = new Error('read aborted');
    abort.name = 'TimeoutError';
    const fetchMock = fetchMockReturning(abort);
    const error = await hashnodeFailure(validateHashnodePat(PAT, { fetchImpl: fetchMock as never }));
    expect(error.code).toBe('transient');
  });

  it('rejects an empty publication id with an actionable error', async () => {
    const fetchMock = vi.fn();
    const error = await hashnodeFailure(
      publishHashnodePost({
        pat: PAT,
        publicationId: '  ',
        title: 'T',
        contentMarkdown: 'Body',
        fetchImpl: fetchMock as never,
      }),
    );
    expect(error.code).toBe('publication_not_found');
    expect(error.message).toContain('publication ID');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Hashnode GraphQL and HTTP error mapping', () => {
  const baseInput = {
    pat: PAT,
    publicationId: PUBLICATION_ID,
    title: 'Title',
    contentMarkdown: 'Body',
  };

  async function publishFailure(response: Response | Error): Promise<HashnodeError> {
    const fetchMock = fetchMockReturning(response);
    return hashnodeFailure(publishHashnodePost({ ...baseInput, fetchImpl: fetchMock as never }));
  }

  it('reads GraphQL errors from an HTTP 200 body and maps Pro FORBIDDEN to plan_required, not reconnect', async () => {
    const error = await publishFailure(
      jsonResponse({
        errors: [{ message: 'FORBIDDEN: Publication does not have an active Pro plan' }],
      }),
    );
    expect(error.code).toBe('plan_required');
    expect(error.message).toMatch(/Hashnode Pro/);
    expect(error.message).not.toMatch(/reconnect/i);
    expect(error.detail).toContain('active Pro plan');
  });

  it('maps UNAUTHENTICATED with a Pro-plan message to plan_required, not unauthorized', async () => {
    const byExtensionCode = await publishFailure(
      jsonResponse({
        errors: [{
          message: 'Publication does not have an active Pro plan',
          extensions: { code: 'UNAUTHENTICATED' },
        }],
      }),
    );
    expect(byExtensionCode.code).toBe('plan_required');
    expect(byExtensionCode.message).toMatch(/Hashnode Pro/);
    expect(byExtensionCode.message).not.toMatch(/reconnect/i);
    const byMessagePrefix = await publishFailure(
      jsonResponse({
        errors: [{ message: 'UNAUTHENTICATED: Publication does not have an active Pro plan' }],
      }),
    );
    expect(byMessagePrefix.code).toBe('plan_required');
    expect(byMessagePrefix.message).toMatch(/Hashnode Pro/);
    expect(byMessagePrefix.message).not.toMatch(/reconnect/i);
  });

  it('maps role FORBIDDEN without a Pro message to publication_permission', async () => {
    const error = await publishFailure(
      jsonResponse({ errors: [{ message: 'FORBIDDEN: Contributor cannot publish posts' }] }),
    );
    expect(error.code).toBe('publication_permission');
    expect(error.detail).toContain('Contributor cannot publish');
  });

  it('maps UNAUTHENTICATED, NOT_FOUND, BAD_USER_INPUT and RATE_LIMITED GraphQL codes on HTTP 200', async () => {
    expect((await publishFailure(jsonResponse({ errors: [{ message: 'UNAUTHENTICATED' }] }))).code).toBe('unauthorized');
    expect((await publishFailure(jsonResponse({ errors: [{ message: 'NOT_FOUND' }] }))).code).toBe('publication_not_found');
    expect((await publishFailure(jsonResponse({ errors: [{ message: 'BAD_USER_INPUT: bad title' }] }))).code).toBe('content_rejected');
    const rate = await publishFailure(
      jsonResponse({ errors: [{ message: 'RATE_LIMITED: slow down' }] }, 200, { 'retry-after': '45' }),
    );
    expect(rate.code).toBe('rate_limited');
    expect(rate.retryAfterSeconds).toBe(45);
  });

  it('uses extensions.code when the message has no code prefix', async () => {
    const error = await publishFailure(
      jsonResponse({ errors: [{ message: 'nope', extensions: { code: 'BAD_USER_INPUT' } }] }),
    );
    expect(error.code).toBe('content_rejected');
  });

  it('maps an unmatched GraphQL error on HTTP 200 publish to publish_unknown with scrubbed detail', async () => {
    const error = await publishFailure(
      jsonResponse({ errors: [{ message: `Weird failure Authorization: ${PAT}` }], data: { publishPost: null } }),
    );
    expect(error.code).toBe('publish_unknown');
    expect(error.status).toBe(200);
    expect(error.detail).not.toContain(PAT);
    expect(error.detail).toContain('[redacted]');
    expect(error.message).not.toContain(PAT);
  });

  it('maps a malformed errors object on publish to publish_unknown', async () => {
    const error = await publishFailure(
      jsonResponse({ errors: { message: 'Weird failure' }, data: { publishPost: null } }),
    );
    expect(error.code).toBe('publish_unknown');
    expect(error.status).toBe(200);
  });

  it.each([
    [401, 'unauthorized'],
    [403, 'publication_permission'],
    [404, 'publication_not_found'],
    [400, 'content_rejected'],
    [408, 'publish_unknown'],
    [500, 'publish_unknown'],
    [502, 'publish_unknown'],
    [503, 'publish_unknown'],
    [409, 'publish_unknown'],
    [422, 'publish_unknown'],
  ] as const)('maps publish HTTP %i with an unmatched GraphQL issue to %s', async (status, code) => {
    const error = await publishFailure(
      jsonResponse({ errors: [{ message: status === 401 ? 'Unauthorized' : 'Something went wrong' }] }, status),
    );
    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
  });

  it('maps a read HTTP 401 with an unmatched GraphQL issue to unauthorized', async () => {
    const fetchMock = fetchMockReturning(jsonResponse({ errors: [{ message: 'Unauthorized' }] }, 401));
    const error = await hashnodeFailure(validateHashnodePat(PAT, { fetchImpl: fetchMock as never }));
    expect(error.code).toBe('unauthorized');
    expect(error.status).toBe(401);
  });

  it.each([408, 500, 502, 503] as const)(
    'keeps read HTTP %i with an unmatched GraphQL issue as transient',
    async (status) => {
      const fetchMock = fetchMockReturning(jsonResponse({ errors: [{ message: 'Something went wrong' }] }, status));
      const error = await hashnodeFailure(validateHashnodePat(PAT, { fetchImpl: fetchMock as never }));
      expect(error.code).toBe('transient');
      expect(error.status).toBe(status);
    },
  );

  it('maps HTTP 429 with an unmatched GraphQL issue to rate_limited and keeps Retry-After', async () => {
    const error = await publishFailure(
      jsonResponse({ errors: [{ message: 'Something went wrong' }] }, 429, { 'retry-after': '60' }),
    );
    expect(error.code).toBe('rate_limited');
    expect(error.retryAfterSeconds).toBe(60);
  });

  it('keeps an unmatched GraphQL issue on HTTP 200 as api_error for reads', async () => {
    const fetchMock = fetchMockReturning(jsonResponse({ errors: [{ message: 'Something went wrong' }] }));
    const error = await hashnodeFailure(validateHashnodePat(PAT, { fetchImpl: fetchMock as never }));
    expect(error.code).toBe('api_error');
    expect(error.status).toBe(200);
    expect(error.detail).toBe('Something went wrong');
  });

  it.each([
    [401, 'unauthorized'],
    [403, 'publication_permission'],
    [404, 'publication_not_found'],
    [400, 'content_rejected'],
    [408, 'publish_unknown'],
    [500, 'publish_unknown'],
    [502, 'publish_unknown'],
    [503, 'publish_unknown'],
    [409, 'publish_unknown'],
    [422, 'publish_unknown'],
  ] as const)('maps publish HTTP %i to %s', async (status, code) => {
    const error = await publishFailure(new Response('upstream error', { status }));
    expect(error.code).toBe(code);
    expect(error.status).toBe(status);
  });

  it.each([408, 500, 502, 503] as const)('keeps read HTTP %i as transient', async (status) => {
    const fetchMock = fetchMockReturning(new Response('upstream error', { status }));
    const error = await hashnodeFailure(validateHashnodePat(PAT, { fetchImpl: fetchMock as never }));
    expect(error.code).toBe('transient');
    expect(error.status).toBe(status);
  });

  it.each([409, 422] as const)('keeps read HTTP %i as api_error', async (status) => {
    const fetchMock = fetchMockReturning(new Response('upstream error', { status }));
    const error = await hashnodeFailure(validateHashnodePat(PAT, { fetchImpl: fetchMock as never }));
    expect(error.code).toBe('api_error');
    expect(error.status).toBe(status);
  });

  it('maps HTTP 403 with a Pro message to plan_required', async () => {
    const error = await publishFailure(new Response('Publication does not have an active Pro plan', { status: 403 }));
    expect(error.code).toBe('plan_required');
  });

  it('maps HTTP 429 with Retry-After seconds and HTTP date', async () => {
    const seconds = await publishFailure(new Response('slow down', { status: 429, headers: { 'Retry-After': '120' } }));
    expect(seconds.code).toBe('rate_limited');
    expect(seconds.retryAfterSeconds).toBe(120);
    const future = new Date(Date.now() + 90_000).toUTCString();
    const date = await publishFailure(new Response('slow down', { status: 429, headers: { 'Retry-After': future } }));
    expect(date.code).toBe('rate_limited');
    expect(date.retryAfterSeconds).toBeGreaterThanOrEqual(88);
    expect(date.retryAfterSeconds).toBeLessThanOrEqual(92);
  });

  it('blocks redirects without forwarding the Authorization header', async () => {
    const fetchMock = fetchMockReturning(
      new Response(null, { status: 302, headers: { location: 'https://attacker.test/steal' } }),
    );
    const error = await hashnodeFailure(publishHashnodePost({ ...baseInput, fetchImpl: fetchMock as never }));
    expect(error.code).toBe('redirect_blocked');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(lastRequest(fetchMock).init?.redirect).toBe('manual');
  });

  it('maps a publish network failure to publish_unknown and scrubs the PAT from the detail', async () => {
    const error = await publishFailure(new Error(`connect ECONNRESET token=${PAT}`));
    expect(error.code).toBe('publish_unknown');
    expect(error.status).toBe(503);
    expect(error.detail).not.toContain(PAT);
    expect(error.message).not.toContain(PAT);
  });

  it('keeps a read network failure as transient', async () => {
    const fetchMock = fetchMockReturning(new Error('connect ECONNRESET'));
    const error = await hashnodeFailure(validateHashnodePat(PAT, { fetchImpl: fetchMock as never }));
    expect(error.code).toBe('transient');
    expect(error.status).toBe(503);
  });

  it('maps a non-JSON success body on publish to publish_unknown', async () => {
    const error = await publishFailure(new Response('<html>ok</html>', { status: 200 }));
    expect(error.code).toBe('publish_unknown');
  });
});

describe('Hashnode content validation and Markdown escaping', () => {
  it('rejects blank and over-limit titles and bodies instead of truncating', () => {
    expect(() => assertHashnodeTitle('   ')).toThrow(HashnodeError);
    expect(() => assertHashnodeTitle('x'.repeat(HASHNODE_TITLE_MAX_CHARS + 1))).toThrow(/250/);
    expect(assertHashnodeTitle(`  ${'x'.repeat(HASHNODE_TITLE_MAX_CHARS)}  `)).toHaveLength(HASHNODE_TITLE_MAX_CHARS);
    expect(() => assertHashnodeContent('   ')).toThrow(HashnodeError);
    expect(() => assertHashnodeContent('x'.repeat(HASHNODE_CONTENT_MAX_CHARS + 1))).toThrow(/100000/);
    expect(() => assertHashnodeContent('*'.repeat(HASHNODE_CONTENT_MAX_CHARS / 2 + 1))).toThrow(/100000/);
    expect(assertHashnodeContent('*'.repeat(HASHNODE_CONTENT_MAX_CHARS / 2))).toHaveLength(
      HASHNODE_CONTENT_MAX_CHARS / 2,
    );
  });

  it('escapes raw HTML and dangerous Markdown links, images, headings, lists and embeds', () => {
    const input = [
      '<script>alert("x")</script>',
      '[click](https://evil.test) ![img](https://evil.test/a.png)',
      '<iframe src="https://evil.test"></iframe>',
      '# heading',
      '- item',
      '`code` **bold** _em_ ~~strike~~',
      '{{embed https://evil.test}}',
    ].join('\n');
    const markdown = buildHashnodeMarkdown(input);
    expect(markdown).not.toContain('<script');
    expect(markdown).not.toContain('<iframe');
    expect(markdown).not.toContain('[click]');
    expect(markdown).not.toContain('![img]');
    expect(markdown).not.toContain('\n# heading');
    expect(markdown).not.toContain('\n- item');
    expect(markdown).not.toContain('{{embed');
    expect(markdown).toContain('&lt;script&gt;alert\\("x"\\)&lt;/script&gt;');
    expect(markdown).toContain('\\[click\\]\\(https://evil.test\\)');
    expect(markdown).toContain('\\!\\[img\\]\\(https://evil.test/a.png\\)');
    expect(markdown).toContain('\\# heading');
    expect(markdown).toContain('\\- item');
    expect(markdown).toContain('\\`code\\` \\*\\*bold\\*\\* \\_em\\_ \\~\\~strike\\~\\~');
    expect(markdown).toContain('\\{\\{embed https://evil.test\\}\\}');
  });

  it('builds deterministic paragraphs, keeping single line breaks', () => {
    const first = buildHashnodeMarkdown('  first line\r\nsecond line\r\n\r\n\r\nsecond paragraph  ');
    expect(first).toBe('first line\nsecond line\n\nsecond paragraph');
    expect(buildHashnodeMarkdown('  first line\nsecond line\n\n\nsecond paragraph  ')).toBe(first);
    expect(buildHashnodeMarkdown('   ')).toBe('');
  });

  it('builds the flat publish input without tags and only includes coverImage when set', () => {
    expect(buildHashnodePublishInput({ publicationId: PUBLICATION_ID, title: 'T', contentMarkdown: 'M' })).toEqual({
      publicationId: PUBLICATION_ID,
      title: 'T',
      contentMarkdown: 'M',
    });
    expect(
      buildHashnodePublishInput({ publicationId: PUBLICATION_ID, title: 'T', contentMarkdown: 'M', coverImageUrl: '' }),
    ).toEqual({ publicationId: PUBLICATION_ID, title: 'T', contentMarkdown: 'M' });
    expect(
      buildHashnodePublishInput({
        publicationId: PUBLICATION_ID,
        title: 'T',
        contentMarkdown: 'M',
        coverImageUrl: 'https://cdn.hashnode.com/cover.png',
      }),
    ).toEqual({
      publicationId: PUBLICATION_ID,
      title: 'T',
      contentMarkdown: 'M',
      coverImage: 'https://cdn.hashnode.com/cover.png',
    });
  });

  it('rejects over-limit title and body in createHashnodePost before any network call', async () => {
    const fetchMock = vi.fn();
    await expect(
      createHashnodePost({
        pat: PAT,
        publicationId: PUBLICATION_ID,
        title: 'x'.repeat(HASHNODE_TITLE_MAX_CHARS + 1),
        content: 'Body',
        fetchImpl: fetchMock as never,
      }),
    ).rejects.toMatchObject({ code: 'content_rejected' });
    await expect(
      createHashnodePost({
        pat: PAT,
        publicationId: PUBLICATION_ID,
        title: 'Title',
        content: 'x'.repeat(HASHNODE_CONTENT_MAX_CHARS + 1),
        fetchImpl: fetchMock as never,
      }),
    ).rejects.toMatchObject({ code: 'content_rejected' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Hashnode cover image upload', () => {
  const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

  it('creates the upload URL, PUTs the bytes without Authorization, confirms the key and publishes with coverImage', async () => {
    const fetchMock = fetchMockReturning(
      ...uploadFlowPayloads(),
      jsonResponse(publishedPayload({ id: 'post-cover', slug: 'with-cover', url: 'https://blog.alice.dev/with-cover' })),
    );
    const uploaded = await uploadHashnodeCoverImage({
      pat: PAT,
      bytes: PNG_BYTES,
      contentType: 'image/png',
      fetchImpl: fetchMock as never,
    });
    expect(uploaded).toEqual({ key: 'uploads/key.png', cdnUrl: 'https://cdn.hashnode.com/confirmed.png' });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const createCall = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(createCall[0]).toBe(HASHNODE_GRAPHQL_ENDPOINT);
    expect(requestBody(createCall[1])).toEqual({
      query: HASHNODE_CREATE_IMAGE_UPLOAD_URL_MUTATION,
      variables: { input: { contentType: 'image/png' } },
    });
    expect(headersOf(createCall[1]).Authorization).toBe(PAT);

    const putCall = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(putCall[0]).toBe('https://s3.example/put?sig=1');
    expect(putCall[1].method).toBe('PUT');
    expect(requestPinned).toHaveBeenCalledWith('https://s3.example/put?sig=1', [PUBLIC_ADDRESS], expect.anything());
    expect(headersOf(putCall[1])).toEqual({ 'Content-Type': 'image/png' });
    expect(headersOf(putCall[1]).Authorization).toBeUndefined();

    const confirmCall = fetchMock.mock.calls[2] as unknown as [string, RequestInit];
    expect(requestBody(confirmCall[1])).toEqual({
      query: HASHNODE_CONFIRM_IMAGE_UPLOAD_MUTATION,
      variables: { input: { key: 'uploads/key.png' } },
    });

    const publishMock = fetchMockReturning(
      ...uploadFlowPayloads(),
      jsonResponse(publishedPayload({ id: 'post-cover', slug: 'with-cover', url: 'https://blog.alice.dev/with-cover' })),
    );
    const post = await createHashnodePost({
      pat: PAT,
      publicationId: PUBLICATION_ID,
      title: 'Title',
      content: '**hello** [x](https://evil.test)',
      coverImage: { bytes: JPEG_BYTES, contentType: 'image/jpeg' },
      fetchImpl: publishMock as never,
    });
    expect(post.id).toBe('post-cover');
    const publishCall = publishMock.mock.calls[3] as unknown as [string, RequestInit];
    expect(requestBody(publishCall[1]).variables).toEqual({
      input: {
        publicationId: PUBLICATION_ID,
        title: 'Title',
        contentMarkdown: '\\*\\*hello\\*\\* \\[x\\]\\(https://evil.test\\)',
        coverImage: 'https://cdn.hashnode.com/confirmed.png',
      },
    });
  });

  it('rejects unsupported content types, empty images and images over 8 MB', () => {
    expect(() => assertHashnodeCoverImage({ bytes: PNG_BYTES, contentType: 'image/svg+xml' })).toThrow(/JPEG or PNG/);
    expect(() => assertHashnodeCoverImage({ bytes: PNG_BYTES, contentType: 'image/gif' })).toThrow(/JPEG or PNG/);
    expect(() => assertHashnodeCoverImage({ bytes: PNG_BYTES, contentType: 'video/mp4' })).toThrow(/JPEG or PNG/);
    expect(() => assertHashnodeCoverImage({ bytes: new Uint8Array(0), contentType: 'image/png' })).toThrow(/empty/);
    const oversized = new Uint8Array(HASHNODE_IMAGE_MAX_BYTES + 1);
    expect(() => assertHashnodeCoverImage({ bytes: oversized, contentType: 'image/jpeg' })).toThrow(/8 MB/);
  });

  it('rejects an over-limit cover in uploadHashnodeCoverImage without calling Hashnode', async () => {
    const fetchMock = vi.fn();
    const error = await hashnodeFailure(
      uploadHashnodeCoverImage({
        pat: PAT,
        bytes: new Uint8Array(HASHNODE_IMAGE_MAX_BYTES + 1),
        contentType: 'image/jpeg',
        fetchImpl: fetchMock as never,
      }),
    );
    expect(error.code).toBe('content_rejected');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('blocks a redirect on the presigned PUT and never sends Authorization there', async () => {
    const fetchMock = fetchMockReturning(
      jsonResponse({ data: { createImageUploadURL: { presignedPut: { url: 'https://s3.example/put?sig=1', cdnUrl: 'https://cdn.hashnode.com/preview.png', key: 'uploads/key.png' } } } }),
      new Response(null, { status: 307, headers: { location: 'https://attacker.test/steal' } }),
    );
    const error = await hashnodeFailure(
      uploadHashnodeCoverImage({ pat: PAT, bytes: PNG_BYTES, contentType: 'image/png', fetchImpl: fetchMock as never }),
    );
    expect(error.code).toBe('redirect_blocked');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const putInit = fetchMock.mock.calls[1]?.[1];
    if (putInit === undefined) throw new Error('missing PUT request init');
    expect(requestPinned).toHaveBeenCalledExactlyOnceWith('https://s3.example/put?sig=1', [PUBLIC_ADDRESS], expect.anything());
    expect(headersOf(putInit).Authorization).toBeUndefined();
  });

  it('rejects a non-https presigned upload URL', async () => {
    const fetchMock = fetchMockReturning(
      jsonResponse({ data: { createImageUploadURL: { presignedPut: { url: 'http://s3.example/put', cdnUrl: 'https://cdn.hashnode.com/preview.png', key: 'uploads/key.png' } } } }),
    );
    const error = await hashnodeFailure(
      uploadHashnodeCoverImage({ pat: PAT, bytes: PNG_BYTES, contentType: 'image/png', fetchImpl: fetchMock as never }),
    );
    expect(error.code).toBe('redirect_blocked');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  function presigned(url: string): Response {
    return jsonResponse({ data: { createImageUploadURL: { presignedPut: { url, cdnUrl: 'https://cdn.hashnode.com/preview.png', key: 'uploads/key.png' } } } });
  }

  it.each([
    ['a private address', '10.0.0.8'],
    ['the loopback address', '127.0.0.1'],
    ['the cloud metadata address', '169.254.169.254'],
  ])('refuses an upload host that resolves to %s', async (_name, address) => {
    resolveUploadHostTo(PUBLIC_ADDRESS, address);
    const fetchMock = fetchMockReturning(presigned('https://s3.example/put?sig=1'));
    const error = await hashnodeFailure(
      uploadHashnodeCoverImage({ pat: PAT, bytes: PNG_BYTES, contentType: 'image/png', fetchImpl: fetchMock as never }),
    );
    expect(error.code).toBe('redirect_blocked');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries later when the upload host does not resolve', async () => {
    vi.mocked(lookup).mockRejectedValue(new Error('ENOTFOUND'));
    const fetchMock = fetchMockReturning(presigned('https://s3.example/put?sig=1'));
    const error = await hashnodeFailure(
      uploadHashnodeCoverImage({ pat: PAT, bytes: PNG_BYTES, contentType: 'image/png', fetchImpl: fetchMock as never }),
    );
    expect(error.code).toBe('transient');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['https://s3.example:8443/put?sig=1', 'https://user:pass@s3.example/put?sig=1'])(
    'refuses the upload address %s',
    async (url) => {
      const fetchMock = fetchMockReturning(presigned(url));
      const error = await hashnodeFailure(
        uploadHashnodeCoverImage({ pat: PAT, bytes: PNG_BYTES, contentType: 'image/png', fetchImpl: fetchMock as never }),
      );
      expect(error.code).toBe('redirect_blocked');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it('sends the image to the address that was checked, without the token', async () => {
    const responses = uploadFlowPayloads();
    const graphql = fetchMockReturning(responses[0]!, responses[2]!);
    vi.stubGlobal('fetch', graphql);
    vi.mocked(requestPinned).mockResolvedValue(new Response(null, { status: 200 }));
    try {
      const uploaded = await uploadHashnodeCoverImage({ pat: PAT, bytes: PNG_BYTES, contentType: 'image/png' });
      expect(uploaded.key).toBe('uploads/key.png');
    } finally {
      vi.unstubAllGlobals();
    }
    expect(requestPinned).toHaveBeenCalledTimes(1);
    const [url, addresses, request] = vi.mocked(requestPinned).mock.calls[0]!;
    expect(url).toBe('https://s3.example/put?sig=1');
    expect(addresses).toEqual([PUBLIC_ADDRESS]);
    expect(request).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'image/png' } });
    expect(JSON.stringify(request.headers)).not.toContain(PAT);
  });

  it('maps PUT 429 with Retry-After and PUT 5xx', async () => {
    const create = () =>
      jsonResponse({ data: { createImageUploadURL: { presignedPut: { url: 'https://s3.example/put?sig=1', cdnUrl: 'https://cdn.hashnode.com/preview.png', key: 'uploads/key.png' } } } });
    const rateMock = fetchMockReturning(create(), new Response('slow', { status: 429, headers: { 'Retry-After': '30' } }));
    const rate = await hashnodeFailure(
      uploadHashnodeCoverImage({ pat: PAT, bytes: PNG_BYTES, contentType: 'image/png', fetchImpl: rateMock as never }),
    );
    expect(rate.code).toBe('rate_limited');
    expect(rate.retryAfterSeconds).toBe(30);
    const transientMock = fetchMockReturning(create(), new Response('down', { status: 503 }));
    const transient = await hashnodeFailure(
      uploadHashnodeCoverImage({ pat: PAT, bytes: PNG_BYTES, contentType: 'image/png', fetchImpl: transientMock as never }),
    );
    expect(transient.code).toBe('transient');
  });

  it('fails when confirmImageUpload does not confirm the key', async () => {
    const fetchMock = fetchMockReturning(
      jsonResponse({ data: { createImageUploadURL: { presignedPut: { url: 'https://s3.example/put?sig=1', cdnUrl: 'https://cdn.hashnode.com/preview.png', key: 'uploads/key.png' } } } }),
      new Response(null, { status: 200 }),
      jsonResponse({ data: { confirmImageUpload: { ok: false, cdnUrl: 'https://cdn.hashnode.com/confirmed.png' } } }),
    );
    const error = await hashnodeFailure(
      uploadHashnodeCoverImage({ pat: PAT, bytes: PNG_BYTES, contentType: 'image/png', fetchImpl: fetchMock as never }),
    );
    expect(error.code).toBe('api_error');
  });
});

describe('Hashnode publication metadata and publish links', () => {
  it('stores title, url, host, domainInfo and avatar/icon metadata', () => {
    const metadata = hashnodePublicationMetadataOf(PUBLICATION, '2026-12-20T12:00:00.000Z');
    expect(metadata).toEqual({
      title: 'Alice Notes',
      displayTitle: 'Alice Notes',
      url: 'https://blog.alice.dev/',
      host: 'blog.alice.dev',
      domainInfo: PUBLICATION.domainInfo,
      avatar: 'https://cdn.hashnode.com/favicon.png',
      icon: 'https://cdn.hashnode.com/favicon.png',
      isTeam: false,
      profileSyncedAt: '2026-12-20T12:00:00.000Z',
    });
    const withoutFavicon: HashnodePublication = {
      ...PUBLICATION,
      favicon: null,
      author: { id: 'user-1', username: 'alice', name: 'Alice', profilePicture: 'https://cdn.hashnode.com/avatar.png' },
    };
    const noIcon = hashnodePublicationMetadataOf(withoutFavicon);
    expect(noIcon.avatar).toBe('https://cdn.hashnode.com/avatar.png');
    expect(noIcon.icon).toBeUndefined();
    expect(noIcon.profileSyncedAt).toBeUndefined();
  });

  it('names the publication by title and falls back to the host', () => {
    expect(hashnodePublicationNameOf(PUBLICATION)).toBe('Alice Notes');
    expect(hashnodePublicationNameOf({ ...PUBLICATION, title: '', displayTitle: '' })).toBe('blog.alice.dev');
  });

  it('surfaces the published post permalink in publish links', () => {
    expect(
      resolvePublishLinks([
        { provider: 'hashnode', accountId: PUBLICATION_ID, permalink: 'https://blog.alice.dev/hello-world' },
        { provider: 'hashnode', accountId: PUBLICATION_ID, permalink: 'http://blog.alice.dev/drop' },
        { provider: 'hashnode', accountId: PUBLICATION_ID, status: 'failed', permalink: 'https://blog.alice.dev/failed' },
      ]),
    ).toEqual([
      { provider: 'hashnode', accountId: PUBLICATION_ID, url: 'https://blog.alice.dev/hello-world' },
    ]);
  });
});

describe('uploadHashnodeCoverImage return type', () => {
  it('returns only the key and confirmed cdnUrl', async () => {
    const fetchMock = fetchMockReturning(...uploadFlowPayloads());
    const result: HashnodeUploadedImage = await uploadHashnodeCoverImage({
      pat: PAT,
      bytes: new Uint8Array([0xff, 0xd8, 0xff]),
      contentType: 'image/jpeg',
      fetchImpl: fetchMock as never,
    });
    expect(result).toEqual({ key: 'uploads/key.png', cdnUrl: 'https://cdn.hashnode.com/confirmed.png' });
  });
});
