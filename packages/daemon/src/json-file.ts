import { rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Codes Windows returns while another process (antivirus, indexer, backup) holds the target. */
const BUSY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const RENAME_TRIES = 5;
const RENAME_DELAY_MS = 50;

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? '';
      if (attempt >= RENAME_TRIES || !BUSY_CODES.has(code)) throw err;
      await new Promise((resolve) => setTimeout(resolve, RENAME_DELAY_MS * attempt));
    }
  }
}

/**
 * Writes JSON to a temp file, then renames it over the target, so a crash never leaves half a
 * file. Writes through one writer run in order, so a slow write cannot land after a newer one.
 * A failed write rejects only its own promise; later writes still run.
 */
export class JsonFileWriter {
  readonly #file: string;
  #queue: Promise<void> = Promise.resolve();

  constructor(file: string) {
    this.#file = file;
  }

  write(data: unknown): Promise<void> {
    const file = this.#file;
    const run = async () => {
      const tmp = `${file}.tmp`;
      await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
      await renameWithRetry(tmp, file);
    };
    const result = this.#queue.then(run);
    this.#queue = result.catch(() => {});
    return result;
  }

  /** Resolves once every write started so far has finished. */
  settled(): Promise<void> {
    return this.#queue;
  }
}

/**
 * Renames a file that failed to load to `<name>.corrupt-<time><ext>` next to it, so the next save
 * cannot destroy what the user had, and logs it.
 */
export async function keepAside(file: string, reason: string): Promise<void> {
  const { dir, name, ext, base } = path.parse(file);
  const aside = path.join(dir, `${name}.corrupt-${Date.now()}${ext}`);
  try {
    await rename(file, aside);
    console.error(`daemon: ${base} could not be loaded (${reason}); kept it as ${aside}`);
  } catch (err) {
    console.error(`daemon: ${base} could not be loaded (${reason}) or kept aside:`, err);
  }
}
