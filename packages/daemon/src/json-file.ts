import { rename, writeFile } from 'node:fs/promises';

/**
 * Writes JSON to a temp file, then renames it over the target, so a crash never leaves half a
 * file. Writes through one writer run in order, so a slow write cannot land after a newer one.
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
      await rename(tmp, file);
    };
    this.#queue = this.#queue.then(run, run);
    return this.#queue;
  }

  /** Resolves once every write started so far has finished. */
  settled(): Promise<void> {
    return this.#queue.catch(() => {});
  }
}
