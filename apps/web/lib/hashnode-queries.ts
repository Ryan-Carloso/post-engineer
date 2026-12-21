export const HASHNODE_GRAPHQL_ENDPOINT = 'https://gql-beta.hashnode.com/';
const HASHNODE_PUBLICATIONS_PAGE_SIZE = 20;
export const HASHNODE_MAX_PUBLICATION_PAGES = 50;
export const HASHNODE_MAX_MEMBER_PAGES = 50;
const HASHNODE_GRAPHQL_TIMEOUT_MS = 30_000;
const HASHNODE_DETAIL_MAX_CHARS = 500;

const PUBLICATION_FIELDS = `
  id
  title
  displayTitle
  url
  canonicalURL
  favicon
  isTeam
  author { id username name profilePicture }
  domainInfo {
    hashnodeSubdomain
    domain { host ready }
    wwwPrefixedDomain { host ready }
  }
`;

const USER_FIELDS = 'id username name profilePicture';

export const HASHNODE_ME_QUERY = `query HashnodeMe { me { ${USER_FIELDS} } }`;

export const HASHNODE_PUBLICATIONS_QUERY = `
  query HashnodePublications($after: String) {
    me {
      ${USER_FIELDS}
      publications(first: ${HASHNODE_PUBLICATIONS_PAGE_SIZE}, after: $after) {
        edges {
          node { ${PUBLICATION_FIELDS} }
          cursor
        }
        pageInfo { endCursor hasNextPage }
      }
    }
  }
`;

export const HASHNODE_PUBLICATION_QUERY = `
  query HashnodePublication($id: ObjectId, $host: String) {
    me { ${USER_FIELDS} }
    publication(id: $id, host: $host) { ${PUBLICATION_FIELDS} }
  }
`;

export const HASHNODE_PUBLICATION_MEMBERS_QUERY = `
  query HashnodePublicationMembers($id: ObjectId!, $after: String) {
    publication(id: $id) {
      members(first: 20, after: $after) {
        edges { node { id role user { id } } cursor }
        pageInfo { endCursor hasNextPage }
      }
    }
  }
`;

export const HASHNODE_PUBLISH_POST_MUTATION = `
  mutation HashnodePublishPost($input: PublishPostInput!) {
    publishPost(input: $input) {
      post { id slug url }
    }
  }
`;

export const HASHNODE_CREATE_IMAGE_UPLOAD_URL_MUTATION = `
  mutation HashnodeCreateImageUploadURL($input: CreateImageUploadInput!) {
    createImageUploadURL(input: $input) {
      presignedPut { url cdnUrl key }
    }
  }
`;

export const HASHNODE_CONFIRM_IMAGE_UPLOAD_MUTATION = `
  mutation HashnodeConfirmImageUpload($input: ConfirmImageUploadInput!) {
    confirmImageUpload(input: $input) {
      ok
      cdnUrl
    }
  }
`;

export interface HashnodeUser {
  id: string;
  username: string | null;
  name: string | null;
  profilePicture: string | null;
}

export interface HashnodeDomain {
  host: string | null;
  ready: boolean | null;
}

export interface HashnodeDomainInfo {
  hashnodeSubdomain: string | null;
  domain: HashnodeDomain | null;
  wwwPrefixedDomain: HashnodeDomain | null;
}

export interface HashnodePublication {
  id: string;
  title: string;
  displayTitle: string;
  url: string;
  host: string;
  canonicalURL: string | null;
  favicon: string | null;
  isTeam: boolean;
  author: HashnodeUser | null;
  domainInfo: HashnodeDomainInfo;
}

export interface HashnodePublicationList {
  user: HashnodeUser;
  publications: HashnodePublication[];
}

export interface HashnodePublishedPost {
  id: string;
  slug: string;
  url: string;
}

export interface HashnodeUploadedImage {
  key: string;
  cdnUrl: string;
}

export interface HashnodeRequestOptions {
  pat?: string;
  operation: 'read' | 'media' | 'publish';
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface GraphqlIssue {
  code: string | null;
  message: string;
}

export type UnknownRecord = Record<string, unknown>;
