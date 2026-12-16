import { existsSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WEB_ROOT = new URL('../', import.meta.url);
const SERVER_ONLY = new URL('node_modules/next/dist/compiled/server-only/empty.js', WEB_ROOT).href;

function sourceFile(url) {
  const path = fileURLToPath(url);
  const jsBase = path.endsWith('.js') ? path.slice(0, -'.js'.length) : null;
  const candidates = [
    path,
    ...(jsBase === null ? [] : [`${jsBase}.ts`, `${jsBase}.tsx`]),
    `${path}.ts`,
    `${path}.tsx`,
    `${path}/index.ts`,
    ...(jsBase === null ? [] : [`${jsBase}/index.ts`, `${jsBase}/index.tsx`]),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return pathToFileURL(candidate).href;
  }
  return null;
}

function localTarget(specifier, parentURL) {
  if (specifier.startsWith('@/')) return new URL(specifier.slice(2), WEB_ROOT);
  const relative = specifier.startsWith('./') || specifier.startsWith('../');
  if (relative && parentURL !== undefined && /\.tsx?$/.test(parentURL)) return new URL(specifier, parentURL);
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'server-only') return { url: SERVER_ONLY, shortCircuit: true };
  const target = localTarget(specifier, context.parentURL);
  const url = target === null ? null : sourceFile(target);
  if (url !== null) return { url, shortCircuit: true };
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    const bare = !specifier.startsWith('.') && !specifier.startsWith('/') && !specifier.startsWith('node:');
    if (bare && !specifier.endsWith('.js')) return nextResolve(`${specifier}.js`, context);
    throw error;
  }
}
