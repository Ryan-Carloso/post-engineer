export function buildMentionIndex(providers, columns) {
  const index = new Map();
  for (const provider of providers) {
    const column = columns[provider];
    index.set(provider, provider);
    if (typeof column !== 'string') continue;
    const stem = column.replace(/_account_ids$/, '');
    index.set(column, provider);
    index.set(`${stem}AccountIds`, provider);
    index.set(`${stem.toUpperCase()}_PROVIDER`, provider);
  }
  return index;
}

export function mentionOf(index, token) {
  return index.get(token) ?? null;
}

export function mentionsInText(index, text) {
  const found = [];
  for (const token of text.match(/[A-Za-z0-9_]+/g) ?? []) {
    const provider = index.get(token);
    if (provider !== undefined) found.push(provider);
  }
  return found;
}
