import fs from "fs/promises";

let counter = 0;
/** Writes to the same file run one after another: on Windows, concurrent renames over one target fail with EPERM. */
const queues = new Map<string, Promise<void>>();

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 5 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw error;
      await new Promise(resolve => setTimeout(resolve, 20 * (attempt + 1)));
    }
  }
}

async function writeOnce(file: string, data: string): Promise<void> {
  const temp = `${file}.${process.pid}-${++counter}.tmp`;
  try {
    await fs.writeFile(temp, data, "utf8");
    await renameWithRetry(temp, file);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch((): void => undefined);
    throw error;
  }
}

/**
 * Writes a file so readers never see a half-written one: data goes to a temp file next to it (a name that is
 * unique per process and per write), then it is renamed over the target. Writes to one file are queued, a briefly
 * locked target is retried, and a failed write removes its temp file and rethrows.
 */
export function writeFileAtomic(file: string, data: string): Promise<void> {
  const run = (queues.get(file) ?? Promise.resolve()).then(() => writeOnce(file, data));
  const tail = run.catch((): void => undefined);
  queues.set(file, tail);
  void tail.then(() => {
    if (queues.get(file) === tail) queues.delete(file);
  });
  return run;
}
