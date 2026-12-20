import { pathToFileURL } from 'node:url';

export function isMainModule(moduleUrl: string, entry: string | undefined): boolean {
  return entry !== undefined && moduleUrl === pathToFileURL(entry).href;
}

export function runIfMain(moduleUrl: string, usage: string, run: (argv: string[]) => Promise<number>): void {
  if (!isMainModule(moduleUrl, process.argv[1])) return;
  run(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(`${error instanceof Error ? error.message : String(error)}\n\n${usage}`);
      process.exit(2);
    },
  );
}
