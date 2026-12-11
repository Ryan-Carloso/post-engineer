import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bonesDir = path.join(appRoot, 'bones');
const configPath = path.join(appRoot, 'boneyard.config.json');
const registryPath = path.join(bonesDir, 'registry.ts');

const CONFIG_KEYS = [
  'color',
  'darkColor',
  'animate',
  'shimmerColor',
  'darkShimmerColor',
  'speed',
  'stagger',
  'shimmerAngle',
  'transition',
  'select',
];

function identifier(file) {
  return `_${file.replace(/\.bones\.json$/, '').replace(/[^a-zA-Z0-9]/g, '_')}`;
}

function registrySource(files, config) {
  const options = Object.fromEntries(
    CONFIG_KEYS.filter((key) => config[key] !== undefined).map((key) => [key, config[key]]),
  );
  const imports = files.map((file) => `import ${identifier(file)} from './${file}';`).join('\n');
  const entries = files
    .map((file) => `  "${file.replace(/\.bones\.json$/, '')}": ${identifier(file)},`)
    .join('\n');
  const names = files.map((file) => `'${file.replace(/\.bones\.json$/, '')}'`).join(', ');
  return [
    "'use client';",
    "import { registerBones } from 'boneyard-js';",
    "import { configureBoneyard } from 'boneyard-js/react';",
    '',
    imports,
    '',
    `export const BONE_NAMES = [${names}] as const;`,
    '',
    `configureBoneyard(${JSON.stringify(options)});`,
    '',
    'registerBones({',
    entries,
    '});',
    '',
  ].join('\n');
}

function compactBones() {
  for (const file of readdirSync(bonesDir).filter((name) => name.endsWith('.bones.json'))) {
    const filePath = path.join(bonesDir, file);
    const data = JSON.parse(readFileSync(filePath, 'utf8'));
    if (data.breakpoints === undefined) continue;
    const lines = Object.entries(data.breakpoints).map(
      ([width, breakpoint]) => `    ${JSON.stringify(String(width))}: ${JSON.stringify(breakpoint)}`,
    );
    const rest = Object.entries(data)
      .filter(([key]) => key !== 'breakpoints')
      .map(([key, value]) => `,\n  ${JSON.stringify(key)}: ${JSON.stringify(value)}`)
      .join('');
    writeFileSync(filePath, `{\n  "breakpoints": {\n${lines.join(',\n')}\n  }${rest}\n}\n`);
  }
}

function writeRegistry(config) {
  const files = readdirSync(bonesDir)
    .filter((file) => file.endsWith('.bones.json'))
    .sort();
  if (files.length === 0) throw new Error('No .bones.json files found; run the boneyard CLI first.');
  writeFileSync(registryPath, registrySource(files, config));
  process.stdout.write(`bones: registered ${files.length} skeleton(s)\n`);
}

function runCli(args) {
  execFileSync('pnpm', ['exec', 'boneyard-js', 'build', ...args], { cwd: appRoot, stdio: 'inherit' });
}

const rawArgs = process.argv.slice(2);
const registryOnly = rawArgs.includes('--registry-only');
const forwarded = rawArgs.filter((arg) => !arg.startsWith('--registry'));
const config = JSON.parse(readFileSync(configPath, 'utf8'));

if (!registryOnly) {
  const explicitUrl = forwarded.find((arg) => arg.startsWith('http'));
  const origin = process.env.BONEYARD_URL ?? config.url;
  if (explicitUrl !== undefined || config.routes === undefined || config.routes.length === 0) {
    runCli(forwarded);
  } else {
    for (const route of config.routes) {
      runCli([`${origin}${route}`, '--force', '--no-scan', ...forwarded]);
    }
    const postId = process.env.BONEYARD_POST_ID;
    if (postId !== undefined && postId !== '') {
      runCli([`${origin}/posts/${encodeURIComponent(postId)}`, '--force', '--no-scan', ...forwarded]);
    } else {
      process.stderr.write(
        'bones: post-detail NOT regenerated (needs a real post); set BONEYARD_POST_ID=<post id> and re-run, or its capture goes stale\n',
      );
    }
  }
}

compactBones();
writeRegistry(config);
