function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseTypedAllowlist(data, config) {
  const errors = [];
  const entries = [];
  if (!Array.isArray(data)) return { entries, errors: [`${config.path} must be a JSON array`] };
  const seen = new Set();
  data.forEach((entry, index) => {
    const at = `${config.path}[${index}]`;
    if (!isPlainObject(entry)) {
      errors.push(`${at} must be an object`);
      return;
    }
    const keys = Object.keys(entry).sort().join(',');
    if (keys !== config.keys) {
      errors.push(`${at} must have exactly the keys ${config.keyLabel} (got ${keys})`);
      return;
    }
    const problem = config.validateEntry(entry, at);
    if (problem !== null) {
      errors.push(problem);
    } else if (seen.has(config.identity(entry))) {
      errors.push(`${at} duplicates ${config.duplicateLabel(entry)}`);
    } else {
      seen.add(config.identity(entry));
      entries.push(entry);
    }
  });
  return { entries, errors };
}

export function exemptionProblem(entry, at, kinds, minReasonLength) {
  if (typeof entry.kind !== 'string' || !Object.hasOwn(kinds, entry.kind)) {
    return `${at}.kind must be one of ${Object.keys(kinds).join(', ')}`;
  }
  if (typeof entry.reason !== 'string' || entry.reason.trim().length < minReasonLength) {
    return `${at}.reason must explain the exemption in at least ${minReasonLength} characters`;
  }
  return null;
}

export function parseSinkAllowlist(data, config) {
  return parseTypedAllowlist(data, {
    path: config.path,
    keys: 'file,kind,reason,sink',
    keyLabel: 'file, sink, kind, reason',
    validateEntry: (entry, at) => {
      if (typeof entry.file !== 'string' || config.selectSources([entry.file]).length !== 1) {
        return `${at}.file must be a production source under ${config.sourceRoots.join(' or ')}`;
      }
      if (typeof entry.sink !== 'string' || !config.sinkKinds.includes(entry.sink)) {
        return `${at}.sink must be one of ${config.sinkKinds.join(', ')}`;
      }
      return exemptionProblem(entry, at, config.exemptionKinds, config.minReasonLength);
    },
    identity: (entry) => `${entry.file} ${entry.sink}`,
    duplicateLabel: (entry) => `${entry.sink} ${entry.file}`,
  });
}
