import { pathToFileURL } from 'node:url';

export async function waitForArtifact({
  listArtifacts,
  listJobs,
  artifactName,
  buildJob,
  timeoutMs,
  intervalMs,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  clock = () => Date.now(),
  log = () => {},
}) {
  const deadline = clock() + timeoutMs;
  let polls = 0;
  while (clock() < deadline) {
    const artifacts = await listArtifacts();
    if (artifacts.some((artifact) => artifact.name === artifactName && artifact.expired !== true)) {
      return;
    }
    const jobs = await listJobs();
    const build = jobs.find((job) => job.name === buildJob && job.status === 'completed');
    if (build !== undefined && build.conclusion !== 'success') {
      throw new Error(`${buildJob} finished with conclusion ${String(build.conclusion)}; cannot download ${artifactName}`);
    }
    if (polls % 3 === 0) log(`waiting for ${artifactName} (${buildJob} still running)`);
    polls += 1;
    await sleep(intervalMs);
  }
  throw new Error(`timed out waiting for artifact ${artifactName}`);
}

function arg(name, fallback = null) {
  const index = process.argv.indexOf(name);
  if (index === -1) {
    if (fallback !== null) return fallback;
    throw new Error(`missing ${name}`);
  }
  if (index + 1 >= process.argv.length) throw new Error(`missing value for ${name}`);
  return process.argv[index + 1];
}

function positiveInt(name, raw) {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer (got ${raw})`);
  return value;
}

async function main() {
  const repo = arg('--repo');
  const runId = positiveInt('--run-id', arg('--run-id'));
  const artifactName = arg('--artifact');
  const buildJob = arg('--job');
  const timeoutMs = positiveInt('--timeout-seconds', arg('--timeout-seconds', '900')) * 1000;
  const intervalMs = positiveInt('--interval-seconds', arg('--interval-seconds', '5')) * 1000;
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN;
  if (token === undefined || token.length === 0) throw new Error('GH_TOKEN or GITHUB_TOKEN is required');
  const apiUrl = (process.env.GITHUB_API_URL ?? 'https://api.github.com').replace(/\/$/, '');
  const request = async (path) => {
    const response = await fetch(`${apiUrl}${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (!response.ok) throw new Error(`GitHub API ${response.status} for ${path}`);
    return response.json();
  };
  await waitForArtifact({
    listArtifacts: async () => (await request(`/repos/${repo}/actions/runs/${runId}/artifacts?per_page=100`)).artifacts ?? [],
    listJobs: async () => (await request(`/repos/${repo}/actions/runs/${runId}/jobs?per_page=100`)).jobs ?? [],
    artifactName,
    buildJob,
    timeoutMs,
    intervalMs,
    log: (message) => console.log(message),
  });
  console.log(`artifact ${artifactName} is ready`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
