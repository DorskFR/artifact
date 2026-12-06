export type Level = 'info' | 'warn' | 'error';

export type Sink = (line: string) => void;

export function logger(sink: Sink = (line) => process.stdout.write(`${line}\n`)) {
  return (level: Level, msg: string, fields: Record<string, unknown> = {}) =>
    sink(JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields }));
}

export type Log = ReturnType<typeof logger>;

export const log: Log = logger();

export const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
