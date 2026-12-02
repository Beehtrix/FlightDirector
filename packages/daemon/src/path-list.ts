import path from 'node:path';
import type { z } from 'zod';
import { JsonStore } from './layouts.js';

/** A path compared the way Windows does: resolved, no trailing separator, any case. */
export function pathKey(p: string): string {
  const norm = path.resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? norm.toLowerCase() : norm;
}

export function samePath(a: string, b: string): boolean {
  return pathKey(a) === pathKey(b);
}

/**
 * Whether `child` is `folder` or inside it. A name like "..notes.md" is inside; only a ".."
 * segment leads out. The one containment check: git.ts's inside and worktrees.ts's insidePath
 * call it.
 */
export function isInside(child: string, folder: string): boolean {
  const rel = path.relative(folder, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/**
 * A JSON list of folders the daemon keeps for itself. Changes are serialized, since each one
 * reads the file and writes it back.
 */
export class PathListStore extends JsonStore<string[]> {
  #queue: Promise<unknown> = Promise.resolve();

  constructor(file: string | null, schema: z.ZodType<string[]>, max: number) {
    super(file, schema, [], (json) =>
      Array.isArray(json)
        ? json.filter((p): p is string => typeof p === 'string' && p !== '').slice(0, max)
        : [],
    );
  }

  protected update(change: (list: string[]) => string[]): Promise<void> {
    const next = this.#queue.then(async () => {
      const list = await this.get();
      const changed = change(list);
      if (changed.length !== list.length || changed.some((p, i) => p !== list[i])) {
        await this.put(changed);
      }
    });
    this.#queue = next.catch(() => {});
    return next;
  }
}
