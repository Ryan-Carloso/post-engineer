import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { GetPromptResponseSchema, ListPromptsResponseSchema } from './contracts/prompts.js';
import { PROMPT_REF_SLUG_PATTERN } from './contracts/prompt-ref.js';
import { resolveBaseUrl } from './client-base-url.js';
import { officialSkills, type OfficialSkill } from './official-skills.js';
import { readLocalSkillFile } from './skill-files.js';

const MANIFEST_NAME = '.post-engineer-official.json';
const CLIENT_DIRS: Record<string, readonly string[]> = {
  claude: ['.claude', 'skills'],
  opencode: ['.config', 'opencode', 'skills'],
  codex: ['.agents', 'skills'],
  copilot: ['.copilot', 'skills'],
  cursor: ['.cursor', 'skills'],
};

interface InstalledManifest {
  version: 1;
  skills: Record<string, { hash: string; version: number }>;
}

const SKILL_SLUG_MAX_LENGTH = 64;

const InstalledManifestSchema = z.object({
  version: z.literal(1),
  skills: z.record(
    z.string().max(SKILL_SLUG_MAX_LENGTH).regex(PROMPT_REF_SLUG_PATTERN),
    z.object({ hash: z.string(), version: z.number().int().positive() }),
  ),
});

export interface SkillsInstallReport {
  dir: string;
  installed: string[];
  updated: string[];
  unchanged: string[];
  conflicts: string[];
  removed: string[];
}

export interface SkillsExportReport {
  dir: string;
  exported: string[];
  updated: string[];
  unchanged: string[];
  conflicts: string[];
  skipped: string[];
}

interface InstallContext {
  dir: string;
  manifest: InstalledManifest;
  report: SkillsInstallReport;
  force: boolean;
}

function readInstalledManifest(dir: string): InstalledManifest {
  const path = join(dir, MANIFEST_NAME);
  if (!existsSync(path)) return { version: 1, skills: {} };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new Error(`${path} is not a valid Post Engineer skills manifest.`);
  }
  const parsed = InstalledManifestSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`${path} is not a valid Post Engineer skills manifest.`);
  return parsed.data;
}

function writeFileAtomic(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}`;
  writeFileSync(temporary, content, 'utf8');
  renameSync(temporary, path);
}

function skillHashOf(path: string): string | null {
  try {
    return readLocalSkillFile(path).hash;
  } catch {
    return null;
  }
}

function skillTarget(dir: string, slug: string): string {
  return join(dir, slug, 'SKILL.md');
}

function track(ctx: InstallContext, slug: string, skill: OfficialSkill): void {
  ctx.manifest.skills[slug] = { hash: skill.hash, version: skill.version };
}

function writeSkillFiles(dir: string, skill: OfficialSkill): void {
  rmSync(join(dir, skill.slug), { recursive: true, force: true });
  for (const file of skill.files) {
    writeFileAtomic(join(dir, skill.slug, file.path), file.content);
  }
}

function installOneSkill(ctx: InstallContext, skill: OfficialSkill): void {
  const target = skillTarget(ctx.dir, skill.slug);
  if (!existsSync(target)) {
    writeSkillFiles(ctx.dir, skill);
    track(ctx, skill.slug, skill);
    ctx.report.installed.push(skill.slug);
    return;
  }
  const currentHash = skillHashOf(target);
  if (currentHash === skill.hash) {
    track(ctx, skill.slug, skill);
    ctx.report.unchanged.push(skill.slug);
    return;
  }
  const tracked = ctx.manifest.skills[skill.slug];
  if ((tracked === undefined || currentHash !== tracked.hash) && !ctx.force) {
    ctx.report.conflicts.push(skill.slug);
    return;
  }
  writeSkillFiles(ctx.dir, skill);
  track(ctx, skill.slug, skill);
  ctx.report.updated.push(skill.slug);
}

function pruneRemoved(ctx: InstallContext, slugs: ReadonlySet<string>): void {
  const skillsDir = resolve(ctx.dir);
  for (const [slug, tracked] of Object.entries(ctx.manifest.skills)) {
    if (slugs.has(slug)) continue;
    const target = skillTarget(ctx.dir, slug);
    const folder = dirname(resolve(target));
    if (dirname(folder) !== skillsDir) {
      throw new Error(`manifest skill "${slug}" does not resolve to a direct child of the skills dir; refusing to remove it.`);
    }
    if (existsSync(target) && skillHashOf(target) === tracked.hash) {
      rmSync(folder, { recursive: true, force: true });
      ctx.report.removed.push(slug);
    }
    delete ctx.manifest.skills[slug];
  }
}

export function installOfficialSkills(dir: string, force = false): SkillsInstallReport {
  const targetDir = resolve(dir);
  const ctx: InstallContext = {
    dir: targetDir,
    manifest: readInstalledManifest(targetDir),
    report: { dir: targetDir, installed: [], updated: [], unchanged: [], conflicts: [], removed: [] },
    force,
  };
  const current = officialSkills();
  for (const skill of current) installOneSkill(ctx, skill);
  pruneRemoved(ctx, new Set(current.map((skill) => skill.slug)));
  writeFileAtomic(join(targetDir, MANIFEST_NAME), `${JSON.stringify(ctx.manifest, null, 2)}\n`);
  return ctx.report;
}

function listLine(skill: OfficialSkill, dir: string | null): string {
  const head = `${skill.slug} v${skill.version} ${skill.promptRef}`;
  if (dir === null) return head;
  const target = skillTarget(dir, skill.slug);
  const installed = existsSync(target) && skillHashOf(target) === skill.hash;
  const status = installed ? 'installed' : 'not installed';
  return `${head} · ${status} (${target})`;
}

export function listOfficialSkills(dir: string | null): string {
  const targetDir = dir === null ? null : resolve(dir);
  const lines = officialSkills().map((skill) => listLine(skill, targetDir));
  if (targetDir !== null) lines.push(`skills dir: ${targetDir}`);
  return `${lines.join('\n')}\n`;
}

function legacySkillMarkdown(slug: string, title: string, prompt: string): string {
  const description = JSON.stringify(`${title} — imported from a legacy Post Engineer prompt.`);
  return `---\nname: ${slug}\ndescription: ${description}\n---\n\n${prompt.trimEnd()}\n`;
}

async function fetchApiJson(url: string, apiKey: string): Promise<unknown> {
  const response = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' } });
  if (!response.ok) throw new Error(`GET ${new URL(url).pathname} failed: HTTP ${response.status}`);
  return response.json();
}

export interface ExportOptions {
  dir: string;
  force: boolean;
  apiKey: string;
  baseUrl?: string;
}

export async function exportLegacySkills(options: ExportOptions): Promise<SkillsExportReport> {
  const baseUrl = resolveBaseUrl(options.baseUrl);
  const targetDir = resolve(options.dir);
  const report: SkillsExportReport = { dir: targetDir, exported: [], updated: [], unchanged: [], conflicts: [], skipped: [] };
  const listRaw = await fetchApiJson(`${baseUrl}/api/prompts?source=own`, options.apiKey);
  const listed = ListPromptsResponseSchema.safeParse(listRaw);
  if (!listed.success) throw new Error('GET /api/prompts returned an unexpected shape.');
  for (const summary of listed.data.prompts.filter((prompt) => prompt.source === 'own')) {
    const detailRaw = await fetchApiJson(`${baseUrl}/api/prompts/${encodeURIComponent(summary.slug)}`, options.apiKey);
    const detail = GetPromptResponseSchema.safeParse(detailRaw);
    if (!detail.success) throw new Error(`GET /api/prompts/${summary.slug} returned an unexpected shape.`);
    if (detail.data.prompt.source !== 'own' || detail.data.prompt.slug !== summary.slug) {
      report.skipped.push(summary.slug);
      continue;
    }
    const slug = detail.data.prompt.slug;
    if (slug.length > SKILL_SLUG_MAX_LENGTH || !PROMPT_REF_SLUG_PATTERN.test(slug)) {
      throw new Error(`prompt ${slug} has a slug that cannot be exported as a skill directory.`);
    }
    const markdown = legacySkillMarkdown(slug, detail.data.prompt.title, detail.data.prompt.prompt || detail.data.prompt.body);
    const target = skillTarget(targetDir, slug);
    if (!existsSync(target)) {
      writeFileAtomic(target, markdown);
      report.exported.push(slug);
      continue;
    }
    if (readFileSync(target, 'utf8') === markdown) {
      report.unchanged.push(slug);
      continue;
    }
    if (!options.force) {
      report.conflicts.push(slug);
      continue;
    }
    writeFileAtomic(target, markdown);
    report.updated.push(slug);
  }
  return report;
}

function clientDir(client: string, env: NodeJS.ProcessEnv): string {
  if (client === 'dir') {
    const dir = env.POST_ENGINEER_SKILLS_DIR;
    if (dir === undefined || dir.trim() === '') throw new Error('--client dir needs --dir <path> or POST_ENGINEER_SKILLS_DIR.');
    return dir;
  }
  const parts = CLIENT_DIRS[client];
  if (parts === undefined) throw new Error(`unknown client "${client}": use claude, opencode, codex, copilot, cursor or dir with --dir.`);
  return join(env.HOME ?? homedir(), ...parts);
}

export type SkillsCommand =
  | { action: 'install'; dir: string; force: boolean }
  | { action: 'list'; dir: string | null }
  | { action: 'export'; dir: string; force: boolean; apiKey: string; baseUrl: string | undefined };

interface InstallFlags {
  client: string | null;
  dir: string | null;
  force: boolean;
}

function parseSkillFlags(argv: readonly string[]): InstallFlags {
  const flags: InstallFlags = { client: null, dir: null, force: false };
  for (let index = 2; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--force') {
      flags.force = true;
      continue;
    }
    if (arg !== '--client' && arg !== '--dir') throw new Error(`unknown argument ${arg}`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`missing value for ${arg}`);
    index += 1;
    if (arg === '--client') flags.client = value;
    else flags.dir = value;
  }
  return flags;
}

function requiredDir(flags: InstallFlags, env: NodeJS.ProcessEnv, action: string): string {
  const dir = flags.dir ?? (flags.client === null ? null : clientDir(flags.client, env));
  if (dir === null) throw new Error(`skills ${action} needs --client or --dir.`);
  return dir;
}

const SKILLS_USAGE = 'usage: post-engineer-mcp skills install|list|export --client claude|opencode|codex|copilot|cursor|dir [--dir <path>] [--force]';

export function parseSkillsCommand(argv: readonly string[], env: NodeJS.ProcessEnv): SkillsCommand | null {
  if (argv[0] !== 'skills') return null;
  const action = argv[1];
  if (action !== 'install' && action !== 'list' && action !== 'export') throw new Error(SKILLS_USAGE);
  const flags = parseSkillFlags(argv);
  if (action === 'list') {
    const dir = flags.dir ?? (flags.client === null ? null : clientDir(flags.client, env));
    return { action, dir };
  }
  const dir = requiredDir(flags, env, action);
  if (action === 'install') return { action, dir, force: flags.force };
  const apiKey = env.POST_ENGINEER_API_KEY;
  if (apiKey === undefined || apiKey.trim() === '') throw new Error('skills export needs POST_ENGINEER_API_KEY in the environment.');
  return { action, dir, force: flags.force, apiKey, baseUrl: env.POST_ENGINEER_API_URL };
}

export function formatSkillsReport(report: SkillsInstallReport): string {
  const lines = [`skills dir: ${report.dir}`];
  if (report.installed.length > 0) lines.push(`installed: ${report.installed.join(', ')}`);
  if (report.updated.length > 0) lines.push(`updated: ${report.updated.join(', ')}`);
  if (report.unchanged.length > 0) lines.push(`unchanged: ${report.unchanged.join(', ')}`);
  if (report.removed.length > 0) lines.push(`removed: ${report.removed.join(', ')}`);
  if (report.conflicts.length > 0) lines.push(`conflicts (left untouched, rerun with --force to replace): ${report.conflicts.join(', ')}`);
  return `${lines.join('\n')}\n`;
}

function formatSkillsExportReport(report: SkillsExportReport): string {
  const lines = [`skills dir: ${report.dir}`];
  if (report.exported.length > 0) lines.push(`exported: ${report.exported.join(', ')}`);
  if (report.updated.length > 0) lines.push(`updated: ${report.updated.join(', ')}`);
  if (report.unchanged.length > 0) lines.push(`unchanged: ${report.unchanged.join(', ')}`);
  if (report.conflicts.length > 0) lines.push(`conflicts (left untouched, rerun with --force to replace): ${report.conflicts.join(', ')}`);
  if (report.skipped.length > 0) lines.push(`skipped (no longer your own prompt, left unsaved): ${report.skipped.join(', ')}`);
  return `${lines.join('\n')}\n`;
}

export async function executeSkillsCommand(command: SkillsCommand): Promise<string> {
  if (command.action === 'install') return formatSkillsReport(installOfficialSkills(command.dir, command.force));
  if (command.action === 'list') return listOfficialSkills(command.dir);
  return formatSkillsExportReport(await exportLegacySkills(command));
}
