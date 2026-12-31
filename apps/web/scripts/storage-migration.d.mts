export declare const USAGE: string;
export declare const MAX_UPLOAD_BYTES: number;

export interface MigrationReport {
  copied: Array<{ bucket: string; path: string; size: number; action: string }>;
  failed: Array<{ bucket: string; path: string; error: string }>;
  engineArchives: Array<{ path: string; size: number; action: string }>;
  unknown: string[];
  orphans: string[];
  finishedOnly: string[];
}

export declare function parseArgs(argv: string[]): { apply: boolean; deleteSource: boolean };
export declare function r2KeyFor(bucket: string, path: string): string;
export declare function classifyVideosObject(path: string): 'direct-upload' | 'engine-archive' | 'other';
export declare function findOrphanedUploads(
  paths: string[],
  slots: Array<{ media_ref: unknown; status?: unknown; media_expires_at?: unknown }>,
  now: Date,
): { orphans: string[]; finishedOnly: string[] };
export declare function listAllObjects(
  storage: unknown,
  bucket: string,
): Promise<Array<{ path: string; size: number; contentType: string }>>;
export declare function runMigration(input: {
  supabase: unknown;
  r2: unknown;
  apply: boolean;
  deleteSource: boolean;
  now: Date;
  log: (line: string) => void;
}): Promise<MigrationReport>;
export declare function formatReport(report: MigrationReport, apply: boolean): string;
