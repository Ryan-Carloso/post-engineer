import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MAX_QUARANTINE_DAYS = 14;

function parseDate(value, field, errors, entryId) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    errors.push(`${entryId}: ${field} must use YYYY-MM-DD`);
    return null;
  }
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value) {
    errors.push(`${entryId}: ${field} is not a valid calendar date`);
    return null;
  }
  return parsed;
}

export function validateQuarantineRegistry(registry, options) {
  const errors = [];
  if (registry === null || typeof registry !== 'object' || !Array.isArray(registry.entries)) {
    return ['registry must contain an entries array'];
  }
  const seen = new Set();
  const today = Date.UTC(options.today.getUTCFullYear(), options.today.getUTCMonth(), options.today.getUTCDate());

  for (const [index, entry] of registry.entries.entries()) {
    const entryId = typeof entry?.id === 'string' && entry.id.length > 0 ? entry.id : `entry ${index + 1}`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`${entryId}: entry must be an object`);
      continue;
    }
    if (typeof entry.id !== 'string' || entry.id.trim().length === 0) {
      errors.push(`${entryId}: id is required`);
    } else if (seen.has(entry.id)) {
      errors.push(`${entryId}: id is duplicated`);
    } else {
      seen.add(entry.id);
    }
    if (typeof entry.test !== 'string' || entry.test.trim().length === 0) {
      errors.push(`${entryId}: test name is required`);
    }
    if (typeof entry.file !== 'string' || entry.file.length === 0 || path.isAbsolute(entry.file) || entry.file.includes('..')) {
      errors.push(`${entryId}: file must be a repository-relative path without parent traversal`);
    } else if (!existsSync(path.resolve(options.repositoryRoot, entry.file))) {
      errors.push(`${entryId}: file does not exist: ${entry.file}`);
    }
    if (typeof entry.owner !== 'string' || !entry.owner.startsWith('@') || entry.owner.length < 2) {
      errors.push(`${entryId}: owner must be a GitHub handle such as @username`);
    }
    if (typeof entry.issue !== 'string') {
      errors.push(`${entryId}: issue must link to a GitHub issue`);
    } else {
      let issueUrl;
      try {
        issueUrl = new URL(entry.issue);
      } catch {
        errors.push(`${entryId}: issue must link to a GitHub issue`);
      }
      if (issueUrl !== undefined && (
        issueUrl.protocol !== 'https:' ||
        issueUrl.hostname !== 'github.com' ||
        !issueUrl.pathname.split('/').some((part, index, parts) =>
          part === 'issues' && Number.isSafeInteger(Number(parts[index + 1])) && Number(parts[index + 1]) > 0,
        )
      )) {
        errors.push(`${entryId}: issue must link to a GitHub issue`);
      }
    }

    const quarantinedOn = parseDate(entry.quarantined_on, 'quarantined_on', errors, entryId);
    const expiresOn = parseDate(entry.expires_on, 'expires_on', errors, entryId);
    if (quarantinedOn !== null && expiresOn !== null) {
      if (quarantinedOn > today) {
        errors.push(`${entryId}: quarantined_on cannot be in the future`);
      }
      if (expiresOn <= quarantinedOn) {
        errors.push(`${entryId}: expires_on must be after quarantined_on`);
      }
      if (expiresOn - quarantinedOn > MAX_QUARANTINE_DAYS * 24 * 60 * 60 * 1000) {
        errors.push(`${entryId}: quarantine may last no more than ${MAX_QUARANTINE_DAYS} days`);
      }
      if (today > expiresOn) {
        errors.push(`${entryId}: quarantine expired on ${entry.expires_on}; fix the test or remove its quarantine`);
      }
    }
  }

  return errors;
}

export function loadRegistry(registryPath) {
  let raw;
  try {
    raw = readFileSync(registryPath, 'utf8');
  } catch (error) {
    throw new Error(`cannot read ${registryPath}: ${error.message}`, { cause: error });
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`${registryPath} is not valid JSON: ${error.message}`, { cause: error });
  }
}

function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repositoryRoot = path.resolve(scriptDir, '../../..');
  const registryPath = path.join(repositoryRoot, '.github/ci/flake-quarantine.json');
  const registry = loadRegistry(registryPath);
  const errors = validateQuarantineRegistry(registry, { today: new Date(), repositoryRoot });
  if (errors.length > 0) {
    for (const error of errors) process.stderr.write(`::error::${error}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`Flake quarantine registry valid (${registry.entries.length} active entries).\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`::error::${error.message}\n`);
    process.exitCode = 1;
  }
}
