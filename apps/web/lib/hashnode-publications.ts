import { HASHNODE_MAX_MEMBER_PAGES, HASHNODE_MAX_PUBLICATION_PAGES, HASHNODE_ME_QUERY, HASHNODE_PUBLICATIONS_QUERY, HASHNODE_PUBLICATION_MEMBERS_QUERY, HASHNODE_PUBLICATION_QUERY, type HashnodeDomain, type HashnodeDomainInfo, type HashnodePublication, type HashnodePublicationList, type HashnodeRequestOptions, type HashnodeUser, type UnknownRecord } from '@/lib/hashnode-queries';
import { arrayOf, booleanOf, hashNodeError, hashnodeGraphql, recordOf, requestOptionsOf, requireHashnodePat, stringOf } from '@/lib/hashnode-graphql';

function stripOuterSlashes(value: string): string {
  let result = value;
  while (result.startsWith('/')) result = result.slice(1);
  while (result.endsWith('/')) result = result.slice(0, -1);
  return result;
}

export function normalizeHost(value: string | null): string | null {
  if (value === null) return null;
  let host = value.trim().toLowerCase();
  if (host === '') return null;
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname;
    } catch {
      return null;
    }
  }
  host = stripOuterSlashes(host);
  const slash = host.indexOf('/');
  if (slash >= 0) host = host.slice(0, slash);
  const colon = host.indexOf(':');
  if (colon >= 0) host = host.slice(0, colon);
  host = host.replace(/\.$/, '');
  if (host === '' || host.includes(' ') || !/^[a-z0-9.-]+$/.test(host)) return null;
  return host;
}

function urlHostnameOf(value: string): string | null {
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}

export function httpsUrlOf(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.hostname === '') return null;
  url.protocol = 'https:';
  return url.toString();
}

function normalizeDomain(value: unknown): HashnodeDomain | null {
  const record = recordOf(value);
  if (record === null) return null;
  return {
    host: normalizeHost(stringOf(record.host)),
    ready: booleanOf(record.ready),
  };
}

function normalizeDomainInfo(value: unknown): HashnodeDomainInfo {
  const record = recordOf(value);
  if (record === null) {
    return { hashnodeSubdomain: null, domain: null, wwwPrefixedDomain: null };
  }
  const subdomain = stringOf(record.hashnodeSubdomain);
  return {
    hashnodeSubdomain: subdomain === null ? null : subdomain.toLowerCase().replace(/\.$/, ''),
    domain: normalizeDomain(record.domain),
    wwwPrefixedDomain: normalizeDomain(record.wwwPrefixedDomain),
  };
}

function normalizeUser(value: unknown): HashnodeUser | null {
  const record = recordOf(value);
  if (record === null) return null;
  const id = stringOf(record.id);
  if (id === null) return null;
  return {
    id,
    username: stringOf(record.username),
    name: stringOf(record.name),
    profilePicture: httpsUrlOf(stringOf(record.profilePicture)),
  };
}

function subdomainHostOf(subdomain: string | null): string | null {
  if (subdomain === null) return null;
  return subdomain.includes('.') ? subdomain : `${subdomain}.hashnode.dev`;
}

function publicationHostOf(input: {
  url: string | null;
  domainInfo: HashnodeDomainInfo;
  fallbackHost: string | null;
}): string | null {
  if (input.url !== null) {
    const rawHost = urlHostnameOf(input.url);
    const host = rawHost === null ? null : normalizeHost(rawHost);
    if (host !== null) return host;
  }
  const domainHost = input.domainInfo.domain === null ? null : input.domainInfo.domain.host;
  const wwwHost = input.domainInfo.wwwPrefixedDomain === null ? null : input.domainInfo.wwwPrefixedDomain.host;
  const fromInfo = domainHost ?? wwwHost ?? subdomainHostOf(input.domainInfo.hashnodeSubdomain);
  const normalized = normalizeHost(fromInfo);
  if (normalized !== null) return normalized;
  return normalizeHost(input.fallbackHost);
}

function publicationUrlOf(input: {
  url: string | null;
  canonicalURL: string | null;
  host: string | null;
}): string | null {
  const direct = httpsUrlOf(input.url) ?? httpsUrlOf(input.canonicalURL);
  if (direct !== null) return direct;
  return input.host === null ? null : `https://${input.host}`;
}

function normalizePublication(value: unknown, fallbackHost: string | null = null): HashnodePublication | null {
  const record = recordOf(value);
  if (record === null) return null;
  const id = stringOf(record.id);
  if (id === null) return null;
  const domainInfo = normalizeDomainInfo(record.domainInfo);
  const rawUrl = stringOf(record.url);
  const canonicalURL = httpsUrlOf(stringOf(record.canonicalURL));
  const startHost = normalizeHost(rawUrl === null ? null : (() => {
    try {
      return new URL(rawUrl).hostname;
    } catch {
      return rawUrl;
    }
  })());
  const host = publicationHostOf({ url: httpsUrlOf(rawUrl), domainInfo, fallbackHost: startHost ?? fallbackHost });
  const url = publicationUrlOf({ url: rawUrl, canonicalURL, host });
  if (url === null || host === null) return null;
  const title = stringOf(record.title) ?? stringOf(record.displayTitle) ?? host;
  const displayTitle = stringOf(record.displayTitle) ?? title;
  return {
    id,
    title,
    displayTitle,
    url,
    host,
    canonicalURL,
    favicon: httpsUrlOf(stringOf(record.favicon)),
    isTeam: booleanOf(record.isTeam) === true,
    author: normalizeUser(record.author),
    domainInfo,
  };
}

async function fetchHashnodeMe(
  pat: string,
  options: Omit<HashnodeRequestOptions, 'pat' | 'operation'> = {},
): Promise<HashnodeUser> {
  const data = await hashnodeGraphql(HASHNODE_ME_QUERY, {}, { ...options, pat, operation: 'read' });
  const user = normalizeUser(data.me);
  if (user === null) throw hashNodeError('unauthorized', 401);
  return user;
}

export async function validateHashnodePat(
  pat: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<HashnodeUser> {
  return fetchHashnodeMe(requireHashnodePat(pat), options);
}

interface PublicationsPage {
  user: HashnodeUser;
  publications: HashnodePublication[];
  hasNextPage: boolean;
  endCursor: string | null;
}

function readPublicationsPage(data: UnknownRecord, currentUser: HashnodeUser | null): PublicationsPage {
  const pageUser = normalizeUser(data.me);
  if (pageUser === null) throw hashNodeError('unauthorized', 401);
  const me = recordOf(data.me);
  const connection = me === null ? null : recordOf(me.publications);
  if (connection === null) {
    throw hashNodeError('api_error', 502, { detail: 'Hashnode returned publications without a connection.' });
  }
  const publications: HashnodePublication[] = [];
  for (const entry of arrayOf(connection.edges)) {
    const edge = recordOf(entry);
    if (edge === null) continue;
    const publication = normalizePublication(edge.node);
    if (publication !== null) publications.push(publication);
  }
  const pageInfo = recordOf(connection.pageInfo);
  return {
    user: currentUser ?? pageUser,
    publications,
    hasNextPage: pageInfo !== null && pageInfo.hasNextPage === true,
    endCursor: pageInfo === null ? null : stringOf(pageInfo.endCursor),
  };
}

export async function listHashnodePublications(
  pat: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<HashnodePublicationList> {
  const cleaned = requireHashnodePat(pat);
  let user: HashnodeUser | null = null;
  let after: string | null = null;
  const seenCursors = new Set<string>();
  const publications = new Map<string, HashnodePublication>();
  for (let page = 0; page < HASHNODE_MAX_PUBLICATION_PAGES; page += 1) {
    const data = await hashnodeGraphql(
      HASHNODE_PUBLICATIONS_QUERY,
      after === null ? {} : { after },
      requestOptionsOf(cleaned, 'read', options),
    );
    const pageResult = readPublicationsPage(data, user);
    user = pageResult.user;
    for (const publication of pageResult.publications) {
      publications.set(publication.id, publication);
    }
    if (!pageResult.hasNextPage) {
      return { user, publications: [...publications.values()] };
    }
    if (pageResult.endCursor === null || seenCursors.has(pageResult.endCursor)) {
      throw hashNodeError('api_error', 502, { detail: 'Hashnode returned an invalid publication page cursor.' });
    }
    seenCursors.add(pageResult.endCursor);
    after = pageResult.endCursor;
  }
  throw hashNodeError('api_error', 502, { detail: 'Hashnode returned too many publication pages.' });
}

function isObjectId(value: string): boolean {
  return /^[0-9a-f]{24}$/i.test(value);
}

function normalizePublicationReference(reference: string): { id: string } | { host: string } | null {
  const trimmed = reference.trim();
  if (trimmed === '') return null;
  if (isObjectId(trimmed)) return { id: trimmed };
  const host = normalizeHost(trimmed);
  return host === null ? null : { host };
}

function collectMemberIds(members: UnknownRecord, memberIds: Set<string>): void {
  for (const entry of arrayOf(members.edges)) {
    const edge = recordOf(entry);
    const node = edge === null ? null : recordOf(edge.node);
    if (node === null) continue;
    const memberId = stringOf(node.id);
    if (memberId !== null) memberIds.add(memberId);
    const memberUser = recordOf(node.user);
    const userId = memberUser === null ? null : stringOf(memberUser.id);
    if (userId !== null) memberIds.add(userId);
  }
}

function connectionCursorOf(connection: UnknownRecord): { hasNextPage: boolean; endCursor: string | null } {
  const pageInfo = recordOf(connection.pageInfo);
  return {
    hasNextPage: pageInfo !== null && pageInfo.hasNextPage === true,
    endCursor: pageInfo === null ? null : stringOf(pageInfo.endCursor),
  };
}

async function publicationMemberIds(
  publicationId: string,
  pat: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; timeoutMs?: number },
): Promise<Set<string>> {
  const memberIds = new Set<string>();
  let after: string | null = null;
  const seenCursors = new Set<string>();
  for (let page = 0; page < HASHNODE_MAX_MEMBER_PAGES; page += 1) {
    const data = await hashnodeGraphql(
      HASHNODE_PUBLICATION_MEMBERS_QUERY,
      after === null ? { id: publicationId } : { id: publicationId, after },
      requestOptionsOf(pat, 'read', options),
    );
    const publication = recordOf(data.publication);
    const members = publication === null ? null : recordOf(publication.members);
    if (members === null) {
      throw hashNodeError('api_error', 502, { detail: 'Hashnode returned a publication without a members connection.' });
    }
    collectMemberIds(members, memberIds);
    const cursor = connectionCursorOf(members);
    if (!cursor.hasNextPage) return memberIds;
    if (cursor.endCursor === null || seenCursors.has(cursor.endCursor)) {
      throw hashNodeError('api_error', 502, { detail: 'Hashnode returned an invalid publication member page cursor.' });
    }
    seenCursors.add(cursor.endCursor);
    after = cursor.endCursor;
  }
  throw hashNodeError('api_error', 502, { detail: 'Hashnode returned too many publication member pages.' });
}

export interface ResolvedHashnodePublication {
  user: HashnodeUser;
  publication: HashnodePublication;
}

export async function resolveHashnodePublication(
  pat: string,
  reference: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<ResolvedHashnodePublication> {
  const cleaned = requireHashnodePat(pat);
  const parsed = normalizePublicationReference(reference);
  if (parsed === null) {
    throw hashNodeError('publication_not_found', 400, { detail: 'Enter a valid Hashnode publication ID or host.' });
  }
  const variables: Record<string, unknown> = 'id' in parsed ? { id: parsed.id } : { host: parsed.host };
  const data = await hashnodeGraphql(
    HASHNODE_PUBLICATION_QUERY,
    variables,
    requestOptionsOf(cleaned, 'read', options),
  );
  const user = normalizeUser(data.me);
  if (user === null) throw hashNodeError('unauthorized', 401);
  const publication = normalizePublication(data.publication, 'host' in parsed ? parsed.host : null);
  if (publication === null) throw hashNodeError('publication_not_found', 404);
  const author = publication.author;
  let owned = author !== null && author.id === user.id;
  if (!owned) {
    const memberIds = await publicationMemberIds(publication.id, cleaned, options);
    owned = memberIds.has(user.id);
  }
  if (!owned) {
    throw hashNodeError('publication_permission', 403);
  }
  return { user, publication };
}

export function hashnodePublicationMetadataOf(
  publication: HashnodePublication,
  profileSyncedAt?: string,
): Record<string, unknown> {
  const avatar = publication.favicon ?? publication.author?.profilePicture ?? null;
  return {
    title: publication.title,
    displayTitle: publication.displayTitle,
    url: publication.url,
    host: publication.host,
    domainInfo: publication.domainInfo,
    ...(avatar === null ? {} : { avatar }),
    ...(publication.favicon === null ? {} : { icon: publication.favicon }),
    isTeam: publication.isTeam,
    ...(profileSyncedAt === undefined ? {} : { profileSyncedAt }),
  };
}

export function hashnodePublicationNameOf(publication: HashnodePublication): string {
  return publication.title !== '' ? publication.title : publication.host;
}
