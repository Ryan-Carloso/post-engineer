type LogFields = Record<string, string | number | boolean>;

function emit(write: (line: string) => void, line: string): void {
  try {
    write(line);
  } catch (error) {
    console.warn(JSON.stringify({ level: 'warn', event: 'log.write_failed', error: describeError(error) }));
  }
}

export function logInfo(event: string, fields: LogFields): void {
  emit((line) => console.log(line), JSON.stringify({ level: 'info', event, ...fields }));
}

export function logError(event: string, fields: LogFields): void {
  emit((line) => console.error(line), JSON.stringify({ level: 'error', event, ...fields }));
}

export function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}
