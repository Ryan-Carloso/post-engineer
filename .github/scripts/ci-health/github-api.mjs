const REQUEST_TIMEOUT_MS = 30_000;
const ERROR_BODY_LIMIT = 500;

export async function requestJson(apiUrl, repository, token, endpoint, options = {}) {
  const hasBody = options.body !== undefined;
  const response = await fetch(`${apiUrl}/repos/${repository}/${endpoint}`, {
    method: options.method ?? 'GET',
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
      ...(hasBody ? { 'content-type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`GitHub API request failed (${response.status}): ${body.slice(0, ERROR_BODY_LIMIT)}`);
  }
  if (body.length === 0) {
    return null;
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new Error('GitHub API returned a non-JSON response');
  }
}
