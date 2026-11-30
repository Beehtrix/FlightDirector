import {
  type CreateFlightRequest,
  DaemonConnection,
  DiffResponse,
  type DiffSpec,
  DirListing,
  ErrorResponse,
  FileChangeList,
  FileRead,
  FlightInfo,
  FlightList,
  type FlightRecord,
  FlightRecordList,
  type FlightTemplate,
  GitSummaryResponse,
  LaunchesState,
  LaunchWorktree,
  LayoutsState,
  PrResponse,
  type SaveFileRequest,
  SaveFileResponse,
  Settings,
} from '@fd/shared';
import type { GitApi } from './GitPanel';

export async function getConnection(): Promise<DaemonConnection> {
  return DaemonConnection.parse(await window.fd.getConnection());
}

async function request(
  conn: DaemonConnection,
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  const res = await fetch(`http://127.0.0.1:${conn.port}${path}`, {
    method,
    headers: { Authorization: `Bearer ${conn.token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json: unknown = await res.json();
  if (!res.ok) throw new Error(ErrorResponse.safeParse(json).data?.error ?? `HTTP ${res.status}`);
  return json;
}

/**
 * One live flight per dev folder: reuse the ones the daemon already has (so a reload
 * reattaches), create the rest. Returns them in dev folder order.
 */
export async function ensureDevFlights(conn: DaemonConnection): Promise<FlightInfo[]> {
  const flights = FlightList.parse(await request(conn, 'GET', '/flights'));
  return Promise.all(
    conn.devCwds.map(async (cwd) => {
      const live = flights.find((f) => f.exit === null && f.cwd === cwd);
      return live ?? FlightInfo.parse(await request(conn, 'POST', '/flights', { cwd }));
    }),
  );
}

/** Ending flights: stop a running one, resume an exited one in place, close (forget) one. */
export interface FlightActions {
  stop(flightId: string): Promise<void>;
  /** Resolves to the new flight that replaces the exited one. */
  resume(flightId: string): Promise<FlightInfo>;
  close(flightId: string): Promise<void>;
}

export function flightActions(conn: DaemonConnection): FlightActions {
  const path = (id: string) => `/flights/${encodeURIComponent(id)}`;
  return {
    stop: async (id) => {
      await request(conn, 'POST', `${path(id)}/stop`);
    },
    resume: async (id) => FlightInfo.parse(await request(conn, 'POST', `${path(id)}/resume`)),
    close: async (id) => {
      await request(conn, 'DELETE', path(id));
    },
  };
}

export interface LaunchResult {
  started: FlightInfo[];
  failed: { name: string; error: string }[];
}

/** Saved launches, and starting flights from templates (docs/SPEC.md, Launches). */
export interface LaunchApi {
  get(): Promise<LaunchesState>;
  put(state: LaunchesState): Promise<void>;
  /** Folders from a multi-folder picker; empty if cancelled. */
  pickFolders(): Promise<string[]>;
  /**
   * Start one flight per template, in order. One failure (a worktree folder in the way, a folder
   * gone) does not stop the rest; it is reported by flight name.
   */
  start(templates: readonly FlightTemplate[]): Promise<LaunchResult>;
  /**
   * Remove an exited flight's worktree. Without `force`, resolves to the number of files with
   * uncommitted changes when there are any (and removes nothing); 0 means it was removed.
   */
  removeWorktree(flightId: string, force: boolean): Promise<number>;
  /** Launch worktrees on disk, including ones left by closed flights. */
  worktrees(): Promise<LaunchWorktree[]>;
  /** Remove a listed launch worktree; resolves like removeWorktree. */
  removeLaunchWorktree(worktree: LaunchWorktree, force: boolean): Promise<number>;
}

export function launchApi(conn: DaemonConnection): LaunchApi {
  return {
    get: async () => LaunchesState.parse(await request(conn, 'GET', '/launches')),
    put: async (state) => {
      await request(conn, 'PUT', '/launches', state);
    },
    pickFolders: async () => {
      const picked = await window.fd.pickFolders();
      if (!Array.isArray(picked) || !picked.every((p) => typeof p === 'string')) {
        throw new Error('folder picker returned invalid paths');
      }
      return picked;
    },
    start: async (templates) => {
      const result: LaunchResult = { started: [], failed: [] };
      for (const t of templates) {
        const body: CreateFlightRequest = {
          cwd: t.repoPath,
          name: t.name,
          ...(t.prompt ? { prompt: t.prompt } : {}),
          ...(t.color ? { color: t.color } : {}),
          ...(t.claudeArgs?.length ? { args: t.claudeArgs } : {}),
          ...(t.worktree ? { worktree: t.worktree } : {}),
        };
        try {
          result.started.push(FlightInfo.parse(await request(conn, 'POST', '/flights', body)));
        } catch (err) {
          result.failed.push({
            name: t.name,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      return result;
    },
    removeWorktree: async (flightId, force) =>
      removal(
        await fetch(
          `http://127.0.0.1:${conn.port}/flights/${encodeURIComponent(flightId)}/worktree${force ? '?force=1' : ''}`,
          { method: 'DELETE', headers: { Authorization: `Bearer ${conn.token}` } },
        ),
      ),
    worktrees: async () => LaunchWorktree.array().parse(await request(conn, 'GET', '/worktrees')),
    removeLaunchWorktree: async ({ repo, path }, force) =>
      removal(
        await fetch(`http://127.0.0.1:${conn.port}/worktrees/remove`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${conn.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ repo, path, force }),
        }),
      ),
  };
}

/** 0 when a worktree was removed, or the count of uncommitted files that kept it. */
async function removal(res: Response): Promise<number> {
  if (res.ok) return 0;
  const body: unknown = await res.json().catch(() => ({}));
  const changes = (body as { changes?: unknown }).changes;
  if (res.status === 409 && typeof changes === 'number') return changes;
  throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
}

/** Ask the user for a folder and start a flight there. Resolves to null if they cancel. */
export async function addFlight(conn: DaemonConnection): Promise<FlightInfo | null> {
  const cwd = await window.fd.pickFolder();
  if (cwd === null) return null;
  if (typeof cwd !== 'string') throw new Error('folder picker returned an invalid path');
  return FlightInfo.parse(await request(conn, 'POST', '/flights', { cwd }));
}

/** Flights from the previous run that can be resumed (docs/SPEC.md, Lifecycle). */
export async function getResumable(conn: DaemonConnection): Promise<FlightRecord[]> {
  return FlightRecordList.parse(await request(conn, 'GET', '/resumable'));
}

/** Start a previous flight again with `claude --resume`. */
export async function resumeFlight(conn: DaemonConnection, id: string): Promise<FlightInfo> {
  return FlightInfo.parse(
    await request(conn, 'POST', `/resumable/${encodeURIComponent(id)}/resume`),
  );
}

/** Forget every previous flight. */
export async function dismissResumable(conn: DaemonConnection): Promise<void> {
  await request(conn, 'DELETE', '/resumable');
}

/** Read-only git queries for one flight's repo. */
export function gitApi(conn: DaemonConnection): GitApi {
  const base = (flightId: string) => `/flights/${encodeURIComponent(flightId)}/git`;
  return {
    summary: async (flightId) =>
      GitSummaryResponse.parse(await request(conn, 'GET', base(flightId))),
    diff: async (flightId, spec: DiffSpec) =>
      DiffResponse.parse(await request(conn, 'POST', `${base(flightId)}/diff`, spec)),
    pr: async (flightId) => PrResponse.parse(await request(conn, 'GET', `${base(flightId)}/pr`)),
    commitFiles: async (flightId, sha) =>
      FileChangeList.parse(
        await request(conn, 'GET', `${base(flightId)}/commits/${encodeURIComponent(sha)}/files`),
      ),
    listDir: async (flightId, path) =>
      DirListing.parse(
        await request(
          conn,
          'GET',
          `/flights/${encodeURIComponent(flightId)}/files?path=${encodeURIComponent(path)}`,
        ),
      ),
    readFile: async (flightId, path, known) =>
      FileRead.parse(
        await request(
          conn,
          'GET',
          `/flights/${encodeURIComponent(flightId)}/file?path=${encodeURIComponent(path)}${
            known ? `&known=${encodeURIComponent(known)}` : ''
          }`,
        ),
      ),
    saveFile: async (flightId, path, text, baseHash) => {
      const res = await fetch(
        `http://127.0.0.1:${conn.port}/flights/${encodeURIComponent(flightId)}/file?path=${encodeURIComponent(path)}`,
        {
          method: 'PUT',
          headers: { Authorization: `Bearer ${conn.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, baseHash } satisfies SaveFileRequest),
        },
      );
      const body: unknown = await res.json().catch(() => ({}));
      // 409 is an answer (the file changed on disk), not a failure.
      if (res.ok || res.status === 409) return SaveFileResponse.parse(body);
      throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
    },
  };
}

export async function getSettings(conn: DaemonConnection): Promise<Settings> {
  return Settings.parse(await request(conn, 'GET', '/settings'));
}

export async function putSettings(conn: DaemonConnection, settings: Settings): Promise<void> {
  await request(conn, 'PUT', '/settings', settings);
}

export async function getLayouts(conn: DaemonConnection): Promise<LayoutsState> {
  return LayoutsState.parse(await request(conn, 'GET', '/layouts'));
}

export async function putLayouts(conn: DaemonConnection, state: LayoutsState): Promise<void> {
  await request(conn, 'PUT', '/layouts', state);
}

export function openSocket(conn: DaemonConnection): WebSocket {
  return new WebSocket(`ws://127.0.0.1:${conn.port}/ws?token=${encodeURIComponent(conn.token)}`);
}
