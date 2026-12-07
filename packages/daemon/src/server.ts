import http from 'node:http';
import os from 'node:os';
import {
  type BranchList,
  ClientMessage,
  CloneRequest,
  type CloneStatus,
  CreateFlightRequest,
  CreateMissionRequest,
  type CreateMissionResponse,
  type Diagnostics,
  DiffSpec,
  errorText,
  type FlightInfo,
  type FlightRecord,
  type FlightWorktree,
  type GitHubRepoList,
  HookPayload,
  LaunchesState,
  type LaunchWorktree,
  LayoutsState,
  MissionApproveRequest,
  MissionChangeRequest,
  PermissionAnswer,
  type Preflight,
  PromptFlightsRequest,
  type PromptFlightsResponse,
  parseMessage,
  RemoveWorktreeRequest,
  SaveFileRequest,
  SEARCH_QUERY,
  type SearchHits,
  type ServerMessage,
  SessionId,
  Settings,
  SIGN_IN_UNKNOWN,
  type WorktreeChanges,
} from '@fd/shared';
import { WebSocketServer } from 'ws';
import { requestToken, tokensMatch } from './auth.js';
import { outputGate } from './backpressure.js';
import { handleMcp, NoteBoard } from './board.js';
import { CloneService, readGitHubRepos } from './clone.js';
import { type DiagnosticsSource, daemonDiagnostics, ErrorLog } from './diagnostics.js';
import {
  abandonMission,
  CrewState,
  callDirectorTool,
  DirectorInbox,
  type DirectorServices,
  MemberOutbox,
  type MemberReports,
  wireDirectorNotes,
  wireMissionCleanup,
} from './director.js';
import type { FileService } from './files.js';
import {
  FlightError,
  type FlightRegistry,
  type Subscriber,
  UnknownFlightError,
} from './flights.js';
import { type GitService, RequestError, type RunGit, runGit } from './git.js';
import { LandingService } from './landing.js';
import type { LaunchStore, LayoutStore, SettingsStore } from './layouts.js';
import { MissionConflict, missionList, startMission } from './mission-start.js';
import {
  MissionService,
  missionEnded,
  missionFlightsKey,
  missionRules,
  repoMissionDefaults,
} from './missions.js';
import { denyAnswer, RefusedEdits, refusedEdit } from './ownership.js';
import { samePath } from './path-list.js';
import { addRule, flightRoot, PermissionDesk, permissionSummary } from './permissions.js';
import { type RecentStore, recentFolder } from './recent.js';
import { type ResumeLog, restartOptions, resumeOptions } from './resume.js';
import { ShellWriteWatch, wireShellWriteWatch } from './shell-writes.js';
import { SignInWatch } from './sign-in.js';
import { ASK_TOOL } from './status.js';
import {
  GIT_CONCURRENCY,
  insidePath,
  mapLimit,
  type WorktreeRepoStore,
  type WorktreeService,
} from './worktrees.js';

// Saved layouts are the largest bodies: up to 50 dockview layouts of a few KB each.
const MAX_BODY = 1024 * 1024;
// Hook posts carry tool input and output (a whole file Claude wrote, a large tool result).
const MAX_HOOK_BODY = 16 * 1024 * 1024;
// How much of a larger hook post is kept, to find its event name in.
const HOOK_HEAD = 64 * 1024;
// An edited file from the Files view: up to 2 MB of text, which JSON escaping can grow.
const MAX_SAVE_BODY = 8 * 1024 * 1024;

// The renderer is a different origin (Vite dev server or file://). The token is the gate, not CORS.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
};

/** What the daemon's API serves, created once in main.ts. */
export interface DaemonServices {
  registry: FlightRegistry;
  layouts: LayoutStore;
  resume: ResumeLog;
  git: GitService;
  settings: SettingsStore;
  files: FileService;
  launches: LaunchStore;
  worktrees: WorktreeService;
  worktreeRepos: WorktreeRepoStore;
  recent: RecentStore;
  /** Constellation notes for the board (MCP); a fresh one when omitted. */
  notes?: NoteBoard;
  /** Conflict checks, run again after a merge so the board shows it as merged. */
  conflictWatch?: { schedule(constellationId: string): void };
  /** Flight Director missions; in memory when omitted. */
  missions?: MissionService;
  /** Permission cards for every flight; a fresh one when omitted. */
  permissions?: PermissionDesk;
  /** Landing missions on their base branch (step 6); a real one when omitted. */
  landing?: LandingService;
  /** Read-only git for the ownership check after a member's turn; the real one when omitted. */
  ownershipGit?: RunGit;
  /** The programs not found when the daemon started; none when omitted. */
  preflight?: Preflight;
  /** Clones into new folders (#102); a real one that adds to Recent when omitted. */
  clones?: CloneService;
  /** The user's GitHub repositories for Clone; gh when omitted. */
  githubRepos?: () => Promise<GitHubRepoList>;
  /** What the diagnostics report needs from main.ts; no version, errors, or queries when omitted. */
  diagnostics?: DiagnosticsSource;
  /** Claude Code's sign-in (docs/SPEC.md, Signing in); one that never knows when omitted. */
  signIn?: SignInWatch;
  /** Where the sign-in flight runs: the app's data folder; the temp folder when omitted. */
  signInFolder?: string;
}

/**
 * A hook's answer for a mission member (docs/SPEC.md, Flight Director, step 3): a PreToolUse edit
 * to a file another member owns is refused, logged, and told to the Director. Anything else, or
 * any failure here, lets the call through: a hook must never break a session.
 */
function missionHookAnswer(
  services: {
    registry: FlightRegistry;
    missions: MissionService;
    inbox: DirectorInbox;
    refusals: RefusedEdits;
  },
  flightId: string,
  payload: HookPayload,
): object {
  if (payload.hook_event_name !== 'PreToolUse') return {};
  try {
    const flights = services.registry.list();
    const me = flights.find((f) => f.id === flightId);
    const mission = me?.constellation ? services.missions.get(me.constellation.id) : undefined;
    // A member edits only in its own worktree: never the mission's repo or another of its flights'.
    const guarded = mission
      ? [
          mission.repo,
          ...flights
            .filter((f) => f.id !== flightId && f.constellation?.id === mission.id)
            .map(flightRoot),
        ]
      : [];
    const refused = me && mission ? refusedEdit(me, payload, mission, guarded) : null;
    if (!me || !mission || !refused) return {};
    const who = me.name ?? flightId;
    const why = refused.owner
      ? `which ${refused.owner} owns`
      : 'outside its own worktree (in the repo or another flight of the mission)';
    // Remembered, so the member is told if set_owner later opens the file to it.
    if (refused.owner) services.refusals.add(mission.id, who, refused.file);
    void services.missions.log(mission.id, {
      kind: 'refused',
      member: who,
      text: `Refused an edit to ${refused.file}, ${why}.`,
    });
    services.inbox.tell(mission.id, `${who} was refused an edit to ${refused.file}, ${why}.`);
    return denyAnswer(refused.reason);
  } catch (err) {
    console.error('daemon: ownership check failed (the edit goes ahead):', err);
    return {};
  }
}

/**
 * A flight's PermissionRequest (docs/SPEC.md, Hook wiring, and Flight Director, step 4): held
 * open while the user answers on its card, then answered with their decision, or with none
 * (Claude Code's own prompt decides) if the request ends another way. A mission flight's card is
 * under its mission, with the mission's rules and log; any other flight's is on its own row.
 */
async function answerPermission(
  services: {
    registry: FlightRegistry;
    missions: MissionService;
    permissions: PermissionDesk;
    inbox: DirectorInbox;
  },
  flightId: string,
  payload: HookPayload,
  res: http.ServerResponse,
): Promise<void> {
  const me = services.registry.list().find((f) => f.id === flightId);
  const mission = me?.constellation ? services.missions.get(me.constellation.id) : undefined;
  // A question to the user is not a permission: it is answered in the tile, so no card. Nor does
  // a flight that has exited get one: a hook that arrives late has no prompt left to answer.
  if (!me || me.exit || payload.tool_name === ASK_TOOL) {
    sendJson(res, 200, {});
    return;
  }
  const asked = services.permissions.ask(
    mission?.id ?? null,
    me,
    payload,
    mission ? missionRules(mission) : [],
  );
  if (mission) {
    const { tool, summary } = permissionSummary(payload);
    const who = me.name ?? flightId;
    void services.missions.log(mission.id, {
      kind: 'permission',
      member: who,
      text: asked.auto
        ? `Allowed by your earlier choice: ${tool} ${summary}`
        : `Asks to use ${tool}: ${summary}`,
    });
    if (!asked.auto && me.role !== 'director') {
      services.inbox.tell(
        mission.id,
        `${who} is waiting for the user to allow ${tool}: ${summary}. They answer on the card in the app; tell them what it is for.`,
      );
    }
  }
  // Claude Code gave up waiting (its tile was answered, or it timed out): the card goes too.
  const id = asked.id;
  res.on('close', () => {
    if (id && !res.writableEnded) services.permissions.drop(id);
  });
  const answer = await asked.answer;
  // Decided in the app (a card's Allow or Deny, or an earlier "Allow like this"): the call no
  // longer waits on the user, though its PostToolUse comes only once the tool has run, and never
  // for a denied call. With no decision the tile's prompt is still open, so it goes on waiting.
  if (Object.keys(answer).length > 0) services.registry.permissionAnswered(flightId, payload);
  sendJson(res, 200, answer);
}

/**
 * A flight's later hooks show a held permission was answered in its tile: its tool ran (that
 * call's card), or its turn ended or a new one began (all its cards).
 */
function settlePermissions(desk: PermissionDesk, flightId: string, payload: HookPayload): void {
  const event = payload.hook_event_name;
  if (event === 'PostToolUse' && payload.tool_name) {
    desk.clear(flightId, {
      tool: payload.tool_name,
      input: payload.tool_input as Record<string, unknown> | undefined,
    });
  } else if (event === 'Stop' || event === 'UserPromptSubmit' || event === 'SessionEnd') {
    desk.clear(flightId);
  }
}

/** What a Director's tools run with: the app's services, and starting a flight as the API does. */
function directorServices(
  services: DaemonServices & {
    missions: MissionService;
    landing: LandingService;
    outbox: MemberOutbox;
    notes: NoteBoard;
    refusals: RefusedEdits;
    reports: MemberReports;
    crew: CrewState;
  },
): DirectorServices {
  const { registry, recent } = services;
  return {
    registry,
    missions: services.missions,
    worktrees: services.worktrees,
    settings: services.settings,
    runGit,
    landing: services.landing,
    outbox: services.outbox,
    notes: services.notes,
    refusals: services.refusals,
    reports: services.reports,
    crew: services.crew,
    resumable: () => services.resume.pending(),
    // A member starts as any flight does (#305).
    create: (cwd, options) => startFlight({ registry, recent }, cwd, options),
  };
}

/**
 * Every window hears of a sign-in change; and the sign-in is read again when the sign-in flight
 * ends, or a turn fails for want of one.
 */
export function wireSignIn(registry: FlightRegistry, watch: SignInWatch): void {
  watch.onChange((state) => registry.announce({ type: 'sign-in', state }));
  const ended = new Set<string>();
  const signedOut = new Set<string>();
  registry.onChange(() => {
    let changed = false;
    const ids = new Set<string>();
    for (const f of registry.list()) {
      ids.add(f.id);
      if (f.signIn && f.exit && !ended.has(f.id)) {
        ended.add(f.id);
        changed = true;
      }
      if (f.signedOut && !signedOut.has(f.id)) {
        signedOut.add(f.id);
        changed = true;
      } else if (!f.signedOut) signedOut.delete(f.id);
    }
    for (const id of ended) if (!ids.has(id)) ended.delete(id);
    for (const id of signedOut) if (!ids.has(id)) signedOut.delete(id);
    if (changed) void watch.check();
  });
}

export function createDaemonServer(token: string, given: DaemonServices): http.Server {
  const services = {
    ...given,
    notes: given.notes ?? new NoteBoard(),
    missions: given.missions ?? new MissionService(null, null),
    permissions: given.permissions ?? new PermissionDesk(),
    landing: given.landing ?? new LandingService(),
    clones: given.clones ?? new CloneService((folder) => given.recent.add(folder)),
    githubRepos: given.githubRepos ?? readGitHubRepos,
    signIn: given.signIn ?? new SignInWatch(async () => SIGN_IN_UNKNOWN),
    signInFolder: given.signInFolder ?? os.tmpdir(),
  };
  wireSignIn(services.registry, services.signIn);
  const inbox = new DirectorInbox(given.registry, services.missions);
  const outbox = new MemberOutbox(given.registry, services.missions, inbox);
  const reports: MemberReports = new Map();
  wireDirectorNotes(given.registry, services.missions, inbox, outbox, reports);
  // A member's shell writes to files another member owns, noted to the Director after its turn.
  wireShellWriteWatch(
    given.registry,
    new ShellWriteWatch({
      flights: () => given.registry.list(),
      missions: services.missions,
      tell: (missionId, text) => inbox.tell(missionId, text),
      run: given.ownershipGit ?? runGit,
    }),
  );
  const refusals = new RefusedEdits();
  const stores = { outbox, refusals, reports, crew: new CrewState() };
  const { cleanup } = wireMissionCleanup(directorServices({ ...services, ...stores }));
  const diagnostics: DiagnosticsSource = given.diagnostics ?? {
    appVersion: null,
    errors: new ErrorLog(),
    startedAt: Date.now(),
    versionOf: async () => null,
  };
  // The report for Copy diagnostics, with this run's token and every hook token taken out.
  const report = () =>
    daemonDiagnostics(diagnostics, {
      tokens: [token, ...given.registry.hookTokens()],
      flights: given.registry.list(),
      missions: missionList(services),
      preflight: given.preflight ?? { missing: [] },
      signIn: services.signIn.state(),
    });
  const full = { ...services, ...stores, inbox, cleanup, report };
  const { registry, resume, notes, missions } = services;
  // Missions reach every window whenever one changes, or one of their flights does.
  let lastMissions = '[]';
  const pushMissions = () => {
    const list = missionList(services);
    const json = JSON.stringify(list);
    if (json === lastMissions) return;
    lastMissions = json;
    registry.announce({ type: 'missions', missions: list });
  };
  missions.onChange(pushMissions);
  missions.onLog((missionId, entry) =>
    registry.announce({ type: 'mission-log', missionId, entry }),
  );
  // Flight pushes come with every tool call of any flight: rebuild the missions only when what
  // they are made of changed.
  let lastFlightsKey = '';
  registry.onChange(() => {
    const key = missionFlightsKey(registry.list());
    if (key === lastFlightsKey) return;
    lastFlightsKey = key;
    pushMissions();
  });
  services.permissions.onChange(pushMissions);
  // So do the cards of flights in no mission (a mission flight's come with its mission).
  let lastCards = '[]';
  services.permissions.onChange(() => {
    const permissions = services.permissions.flightCards();
    const json = JSON.stringify(permissions);
    if (json === lastCards) return;
    lastCards = json;
    registry.announce({ type: 'permissions', permissions });
  });
  // A flight that ends takes its permission cards with it.
  registry.onChange(() => {
    for (const f of registry.list()) if (f.exit) services.permissions.clear(f.id);
  });
  // Board notes reach the user too, not only the members.
  notes.onPost((constellationId, list) =>
    registry.announce({ type: 'board-notes', constellationId, notes: list }),
  );
  resume.onSaved(() => registry.announce({ type: 'resume-unsaved', unsaved: false }));
  const server = http.createServer((req, res) => {
    handleHttp(req, res, token, full).catch((err: unknown) => {
      // A target that is not a URL ("//"), or an id that cannot be decoded ("%zz"), is the
      // request's mistake, not the daemon's.
      const badPath =
        err instanceof URIError || (err as NodeJS.ErrnoException)?.code === 'ERR_INVALID_URL';
      sendJson(res, badPath ? 400 : 500, {
        error: errorText(err),
      });
    });
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    // Node hands the socket over with no error listener, and nothing here is in a request
    // handler's catch: a throw or a socket error would be uncaught and end every flight. Anyone
    // on this PC can send an upgrade without the token, so neither may happen.
    socket.on('error', () => {});
    let allowed = false;
    try {
      const { pathname } = new URL(req.url ?? '/', 'http://127.0.0.1');
      allowed = pathname === '/ws' && tokensMatch(token, requestToken(req.headers, req.url));
    } catch {
      // A request target that is not a URL ("//") is refused like any other.
    }
    if (!allowed) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      // A client that stops reading misses terminal output instead of filling the daemon's
      // memory; attaching again once it has caught up sends the snapshot that replaces it.
      const gate = outputGate(ws, (flightId) => registry.attach(flightId, sub));
      const sub: Subscriber = { send: (msg: ServerMessage) => gate.send(msg) };
      ws.on('message', (raw) => {
        const msg = parseMessage(ClientMessage, raw.toString());
        if (!msg) {
          sub.send({ type: 'error', message: 'invalid message' });
          return;
        }
        try {
          handleClientMessage(registry, missions, sub, msg);
          if (msg.type === 'detach') gate.forget(msg.flightId);
          // The board says so while flights are not being saved for resume.
          if (msg.type === 'subscribe-flights' && resume.unsaved()) {
            sub.send({ type: 'resume-unsaved', unsaved: true });
          }
          if (msg.type === 'subscribe-flights') {
            for (const [constellationId, list] of notes.all()) {
              sub.send({ type: 'board-notes', constellationId, notes: list });
            }
            // Sent even when empty, so a window knows the list has arrived (a restored mission
            // tab waits for it before saying its mission is gone).
            sub.send({ type: 'missions', missions: missionList(services) });
            sub.send({ type: 'permissions', permissions: services.permissions.flightCards() });
            sub.send({ type: 'sign-in', state: services.signIn.state() });
          }
        } catch (err) {
          // One flight's failure must never take down the daemon and every other flight.
          if (!(err instanceof FlightError))
            console.error('daemon: websocket message failed:', err);
          sub.send({ type: 'error', message: errorText(err) });
        }
      });
      // ws closes the socket itself on a bad frame (too large, not UTF-8), then reports it here.
      // Unheard, the error would be thrown and end the daemon.
      ws.on('error', (err) => console.error('daemon: websocket closed on an error:', err.message));
      ws.on('close', () => {
        gate.dispose();
        registry.detachAll(sub);
      });
    });
  });

  return server;
}

function handleClientMessage(
  registry: FlightRegistry,
  missions: MissionService,
  sub: Subscriber,
  msg: ClientMessage,
): void {
  switch (msg.type) {
    case 'subscribe-flights':
      registry.subscribeFlights(sub);
      break;
    case 'attach':
      registry.attach(msg.flightId, sub);
      break;
    case 'seen':
      registry.seen(msg.flightId);
      break;
    case 'set-muted':
      registry.setMuted(msg.flightId, msg.muted);
      break;
    case 'set-name': {
      // A mission knows its Director and members by name (ownership, the Director's tools), so
      // theirs stay as they are.
      const flight = registry.list().find((f) => f.id === msg.flightId);
      if (flight?.constellation && missions.get(flight.constellation.id)) break;
      registry.setName(msg.flightId, msg.name);
      break;
    }
    case 'send-prompt':
      registry.sendPrompt(msg.flightId);
      break;
    case 'detach':
      registry.detach(msg.flightId, sub);
      break;
    case 'input':
      registry.input(msg.flightId, msg.data);
      break;
    case 'resize':
      registry.resize(msg.flightId, msg.cols, msg.rows);
      break;
  }
}

/** The daemon's services with every optional one filled in, as the HTTP handlers get them. */
type Services = DaemonServices & {
  clones: CloneService;
  githubRepos: () => Promise<GitHubRepoList>;
  notes: NoteBoard;
  missions: MissionService;
  permissions: PermissionDesk;
  landing: LandingService;
  inbox: DirectorInbox;
  outbox: MemberOutbox;
  refusals: RefusedEdits;
  reports: MemberReports;
  crew: CrewState;
  signIn: SignInWatch;
  signInFolder: string;
  /** Cleans up a mission that is over (see wireMissionCleanup). */
  cleanup: (missionId: string) => Promise<void>;
  /** The diagnostics report, already redacted. */
  report: () => Promise<string>;
};

/** One HTTP request, as every route handler gets it. */
interface Call {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  services: Services;
  searchParams: URLSearchParams;
}

/** A route with an id in its path, for requests that carry the app's token. */
interface Route {
  pattern: RegExp;
  /** Whether this route takes the request; if not, the routes after it are tried. */
  takes: (method: string | undefined, match: RegExpExecArray) => boolean;
  handle: (call: Call, match: RegExpExecArray) => Promise<void>;
}

const post = (method: string | undefined) => method === 'POST';

/**
 * Tried in order, and the first that takes the request answers it. A path that fits two patterns
 * must have the narrower one first.
 */
const ROUTES: Route[] = [
  {
    pattern: /^\/flights\/([^/]+)\/worktree$/,
    takes: (method) => method === 'DELETE',
    handle: handleWorktree,
  },
  { pattern: /^\/missions\/([^/]+)\/(approve|change)$/, takes: post, handle: handlePlan },
  { pattern: /^\/missions\/([^/]+)\/permissions\/([^/]+)$/, takes: post, handle: handlePermission },
  { pattern: /^\/permissions\/([^/]+)$/, takes: post, handle: handleFlightPermission },
  { pattern: /^\/missions\/([^/]+)\/abandon$/, takes: post, handle: handleAbandon },
  {
    pattern: /^\/clone\/([^/]+)$/,
    takes: (method) => method === 'GET' || method === 'DELETE',
    handle: handleCloneJob,
  },
  {
    pattern: /^\/missions\/([^/]+)\/log$/,
    takes: (method) => method === 'GET',
    handle: handleMissionLog,
  },
  {
    pattern: /^\/flights\/([^/]+)\/git(\/diff|\/pr|\/commits\/([^/]+)\/files)?$/,
    takes: () => true,
    handle: handleGit,
  },
  {
    pattern: /^\/flights\/([^/]+)\/(files|file|filenames)$/,
    takes: (method, match) => method === 'GET' || (method === 'PUT' && match[2] === 'file'),
    handle: handleFiles,
  },
  { pattern: /^\/resumable\/([^/]+)(\/resume)?$/, takes: () => true, handle: handleResumable },
  {
    pattern: /^\/flights\/([^/]+)(?:\/(stop|resume|restart))?$/,
    takes: (method, match) => (method === 'POST' ? !!match[2] : method === 'DELETE' && !match[2]),
    handle: handleFlightAction,
  },
];

async function handleHttp(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  token: string,
  services: Services,
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS).end();
    return;
  }
  const presented = requestToken(req.headers, undefined);
  const { pathname, searchParams } = new URL(req.url ?? '/', 'http://127.0.0.1');
  const call: Call = { req, res, services, searchParams };
  // The two routes a flight's own hook token opens come first; the rest need the app's token.
  const hookMatch = /^\/hooks\/([^/]+)$/.exec(pathname);
  if (hookMatch && req.method === 'POST') {
    await handleHook(call, hookMatch, token, presented);
    return;
  }
  const mcpMatch = /^\/mcp\/([^/]+)$/.exec(pathname);
  if (mcpMatch) {
    await handleBoard(call, mcpMatch, presented);
    return;
  }
  if (!tokensMatch(token, presented)) {
    sendJson(res, 401, { error: 'unauthorized' });
    return;
  }
  for (const route of ROUTES) {
    const match = route.pattern.exec(pathname);
    if (match && route.takes(req.method, match)) {
      await route.handle(call, match);
      return;
    }
  }
  await handleFixedRoute(call, pathname);
}

/**
 * Claude Code hook events for one flight, sent with that flight's own hook token (its FD_TOKEN),
 * which opens nothing else. Always 200 for a valid payload, so a hook never reports an error the
 * user has to read.
 */
async function handleHook(
  { req, res, services }: Call,
  match: RegExpExecArray,
  token: string,
  presented: string | null,
): Promise<void> {
  const { registry } = services;
  const id = decodeURIComponent(match[1] as string);
  if (!registry.hookTokenMatches(id, presented) && !tokensMatch(token, presented)) {
    sendJson(res, 401, { error: 'unauthorized' });
    return;
  }
  const { text: raw, head } = await readBodyOrHead(req, MAX_HOOK_BODY, HOOK_HEAD);
  // Even an oversized post gets 200, so the hook never reports an error in the session. Its
  // event still counts (a Stop still makes the flight done), read from the start of the post;
  // the rest is dropped, so it raises no permission card and refuses no edit.
  if (raw === null) {
    const event = HookPayload.safeParse({ hook_event_name: hookEventInHead(head) });
    if (event.success) {
      registry.hook(id, event.data);
      settlePermissions(services.permissions, id, event.data);
    }
    sendJson(res, 200, {});
    return;
  }
  const body = parseJson(res, raw, HookPayload);
  if (!body) return;
  registry.hook(id, body);
  if (body.hook_event_name === 'PermissionRequest') {
    await answerPermission(services, id, body, res);
    return;
  }
  settlePermissions(services.permissions, id, body);
  sendJson(res, 200, missionHookAnswer(services, id, body));
}

/**
 * The constellation board (MCP, docs/SPEC.md, Constellation): one member's requests, sent with
 * that flight's own hook token only, so every answer is about that member's constellation.
 */
async function handleBoard(
  { req, res, services }: Call,
  match: RegExpExecArray,
  presented: string | null,
): Promise<void> {
  const { registry } = services;
  const id = decodeURIComponent(match[1] as string);
  if (!registry.hookTokenMatches(id, presented)) {
    sendJson(res, 401, { error: 'unauthorized' });
    return;
  }
  const me = registry.list().find((f) => f.id === id);
  if (!me?.constellation) {
    sendJson(res, 404, { error: 'not a constellation member' });
    return;
  }
  // The token is in the environment of everything the flight ran, and a program can outlive
  // it. Once the flight has ended (Stop, a crash, the mission's cleanup) nothing speaks for it:
  // an ended Director must not go on starting or steering members.
  if (me.exit) {
    sendJson(res, 409, { error: 'this flight has ended' });
    return;
  }
  // No server-to-client stream: everything is a plain JSON answer to a POST.
  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'POST' }).end();
    return;
  }
  const raw = await readBody(req, MAX_HOOK_BODY);
  let message: unknown;
  try {
    message = raw === null ? undefined : JSON.parse(raw);
  } catch {
    message = undefined;
  }
  if (message === undefined) {
    sendJson(res, 400, {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error' },
    });
    return;
  }
  // A member's note is typed to its mission's Director, which does not poll the board.
  const mission = services.missions.get(me.constellation.id);
  const missionId = mission && !missionEnded(mission) && me.role !== 'director' ? mission.id : null;
  const answer = await handleMcp(message, {
    me,
    flights: registry.list(),
    notes: services.notes,
    now: Date.now(),
    ...(missionId ? { tellDirector: (text: string) => services.inbox.tell(missionId, text) } : {}),
    // A mission's Director also runs its crew (docs/SPEC.md, Flight Director, step 2).
    ...(me.role === 'director'
      ? {
          // A tool that throws is that call's error, which the Director can read and act on.
          // An HTTP 500 would look to it like the whole board had broken.
          director: async (tool: string, args: Record<string, unknown>) => {
            try {
              return await callDirectorTool(directorServices(services), me, tool, args);
            } catch (err) {
              console.error(`daemon: the Director's ${tool} failed:`, err);
              const why = errorText(err);
              return { text: `${tool} failed: ${why}`, isError: true };
            }
          },
        }
      : {}),
  });
  if (answer === null) res.writeHead(202).end();
  else sendJson(res, 200, answer);
}

/**
 * Start a flight and put its folder at the top of Recent. The folder check is awaited, so two
 * requests for the same resume or restart can both be waiting on it: `claim.still` runs after
 * it and throws if the old flight or offer has gone meanwhile. `claim.take` runs as soon as the
 * flight has started, with nothing awaited between the two, so the second request finds it gone
 * instead of starting a second claude.
 */
async function startFlight(
  { registry, recent }: Pick<Services, 'registry' | 'recent'>,
  cwd: string,
  options: Parameters<FlightRegistry['create']>[1],
  claim?: { still: () => void; take: () => void },
): Promise<FlightInfo> {
  await registry.requireFolder(cwd);
  claim?.still();
  const flight = registry.create(cwd, options);
  claim?.take();
  // The sign-in flight's folder is the app's own, not one of the user's.
  if (flight.signIn) return flight;
  await recent
    .add(recentFolder(flight))
    .catch((e: unknown) => console.error('daemon: could not save recent folders:', e));
  return flight;
}

/**
 * Remove a flight's worktree once it has exited. Without ?force=1, a worktree with uncommitted
 * changes is kept and the answer says how many (docs/SPEC.md, Launches).
 */
async function handleWorktree(
  { res, services, searchParams }: Call,
  match: RegExpExecArray,
): Promise<void> {
  const id = decodeURIComponent(match[1] as string);
  const info = flightOr404(res, services.registry, id);
  if (!info) return;
  if (!info.worktree) {
    sendJson(res, 404, { error: 'this flight has no worktree' });
    return;
  }
  if (!info.exit) {
    sendJson(res, 409, { error: 'the flight is still running' });
    return;
  }
  await removeWorktree(res, services, info.worktree, searchParams.get('force') === '1');
}

/**
 * The plan card: approve the Director's plan, or ask for changes (docs/SPEC.md, Flight Director,
 * step 2). Only the app can approve; no flight token reaches here.
 */
async function handlePlan({ req, res, services }: Call, match: RegExpExecArray): Promise<void> {
  const id = decodeURIComponent(match[1] as string);
  if (!services.missions.get(id)) {
    sendJson(res, 404, { error: `no mission with id ${id}` });
    return;
  }
  if (match[2] === 'approve') {
    const body = await readJson(req, res, MissionApproveRequest);
    if (!body) return;
    // Read only now: the Director may have proposed a new plan while the body was arriving.
    // Nothing is awaited between this read and the update below, which changes the record
    // before its first await, so the plan compared here is the plan that gets approved.
    const mission = services.missions.get(id);
    if (!mission) {
      sendJson(res, 404, { error: `no mission with id ${id}` });
      return;
    }
    if (!mission.plan) {
      sendJson(res, 409, { error: 'the Director has not proposed a plan yet' });
      return;
    }
    // Only the plan the user read is approved, never one proposed since.
    if (JSON.stringify(body.plan) !== JSON.stringify(mission.plan)) {
      sendJson(res, 409, {
        error: 'The Director changed the plan. Read the new one, then approve it.',
      });
      return;
    }
    if (!mission.approved) {
      await services.missions.update(id, (r) => ({ ...r, approved: true }));
      await services.missions.log(id, { kind: 'plan', text: 'You approved the plan.' });
      services.inbox.tell(id, 'The user approved the plan. Start its members with start_member.');
    }
  } else {
    const body = await readJson(req, res, MissionChangeRequest);
    if (!body) return;
    await services.missions.log(id, {
      kind: 'plan',
      text: `You asked for changes: ${body.text}`,
    });
    services.inbox.tell(
      id,
      `The user wants changes to the plan: ${body.text}\nPropose the changed plan with propose_plan.`,
    );
  }
  sendJson(
    res,
    200,
    missionList(services).find((m) => m.id === id),
  );
}

/**
 * A permission card's answer (docs/SPEC.md, Flight Director, step 4). The app's token only: no
 * flight, and so no agent, can answer a permission.
 */
async function handlePermission(
  { req, res, services }: Call,
  match: RegExpExecArray,
): Promise<void> {
  const body = await readJson(req, res, PermissionAnswer);
  if (!body) return;
  const missionId = decodeURIComponent(match[1] as string);
  const cardId = decodeURIComponent(match[2] as string);
  // Only a card of this mission: one of a flight in no mission is answered on its own route.
  const done = services.permissions.cards(missionId).some((c) => c.id === cardId)
    ? services.permissions.answer(cardId, body)
    : null;
  if (!done) {
    sendJson(res, 404, { error: GONE_PERMISSION });
    return;
  }
  // "Allow like this" is kept in the mission's record, so a daemon restart does not ask again.
  // This route (the app's token only) is the one place a rule is added.
  const rule = done.rule;
  if (rule) {
    await services.missions
      .update(missionId, (r) =>
        missionEnded(r) ? r : { ...r, rules: addRule(r.rules ?? [], rule) },
      )
      .catch((err: unknown) => console.error('daemon: could not keep a permission rule:', err));
  }
  const how =
    body.decision === 'deny'
      ? `You denied${body.reason ? ` (${body.reason})` : ''}`
      : rule
        ? 'You allowed this and calls like it for the mission'
        : 'You allowed';
  await services.missions.log(missionId, {
    kind: 'permission',
    member: done.card.member,
    text: `${how}: ${done.card.tool} ${done.card.summary}`,
  });
  sendJson(res, 200, {});
}

const GONE_PERMISSION = 'that permission was already answered, or is no longer asked';

/**
 * The answer on the card of a flight in no mission (docs/SPEC.md, Hook wiring). The app's token
 * only, as for a mission's card. Allow or Deny for this one call: no rule is ever kept for a
 * flight in no mission, so "Allow like this" is refused.
 */
async function handleFlightPermission(
  { req, res, services }: Call,
  match: RegExpExecArray,
): Promise<void> {
  const body = await readJson(req, res, PermissionAnswer);
  if (!body) return;
  if (body.decision === 'allow-mission') {
    sendJson(res, 400, { error: "Allow like this is only for a mission's flights." });
    return;
  }
  const cardId = decodeURIComponent(match[1] as string);
  const mine = services.permissions.flightCards().some((c) => c.id === cardId);
  if (!mine || !services.permissions.answer(cardId, body)) {
    sendJson(res, 404, { error: GONE_PERMISSION });
    return;
  }
  sendJson(res, 200, {});
}

/**
 * Abandon a mission that has not landed (docs/SPEC.md, Flight Director, step 6): the app's token
 * only, so no flight can end a mission. Its flights stop and its clean worktrees and merged
 * branches go; unmerged work stays on its branch.
 */
async function handleAbandon({ res, services }: Call, match: RegExpExecArray): Promise<void> {
  const id = decodeURIComponent(match[1] as string);
  const mission = services.missions.get(id);
  if (!mission) {
    sendJson(res, 404, { error: `no mission with id ${id}` });
    return;
  }
  if (mission.landedAt !== null) {
    sendJson(res, 409, { error: 'This mission has already landed.' });
    return;
  }
  try {
    await abandonMission(directorServices(services), id, services.cleanup);
  } catch (err) {
    // It landed (or was forgotten) between the check above and the abandon.
    if (!(err instanceof MissionConflict)) throw err;
    sendJson(res, 409, { error: err.message });
    return;
  }
  sendJson(
    res,
    200,
    missionList(services).find((m) => m.id === id),
  );
}

/** A clone's progress, or cancelling it (#102). */
async function handleCloneJob({ req, res, services }: Call, match: RegExpExecArray): Promise<void> {
  const id = decodeURIComponent(match[1] as string);
  const status =
    req.method === 'DELETE' ? await services.clones.cancel(id) : services.clones.status(id);
  if (status) sendJson(res, 200, status satisfies CloneStatus);
  else sendJson(res, 404, { error: `no clone with id ${id}` });
}

/** A mission's log, oldest first (docs/SPEC.md, Flight Director, step 5). */
async function handleMissionLog({ res, services }: Call, match: RegExpExecArray): Promise<void> {
  const id = decodeURIComponent(match[1] as string);
  if (!services.missions.get(id)) {
    sendJson(res, 404, { error: `no mission with id ${id}` });
    return;
  }
  sendJson(res, 200, await services.missions.readLog(id));
}

/**
 * Files view: one folder, one file's text, or every file's name, under a flight's root
 * (docs/SPEC.md, Files view).
 */
async function handleFiles(
  { req, res, services, searchParams }: Call,
  match: RegExpExecArray,
): Promise<void> {
  const { registry, files } = services;
  const saving = match[2] === 'file' && req.method === 'PUT';
  const flight = flightOr404(res, registry, decodeURIComponent(match[1] as string));
  if (!flight) return;
  // As for the Git view: its folder is gone, or is a later launch's new worktree at the same path.
  if (flight.worktreeRemoved) {
    sendJson(res, 404, { error: "this flight's worktree was removed" });
    return;
  }
  const { cwd } = flight;
  const rel = searchParams.get('path') ?? '';
  try {
    if (saving) {
      // A saved file can be up to 2 MB of text, more than other requests carry.
      const body = await readJson(req, res, SaveFileRequest, MAX_SAVE_BODY);
      if (!body) return;
      const saved = await files.write(cwd, rel, body.text, body.baseHash);
      sendJson(res, 'conflict' in saved ? 409 : 200, saved);
      return;
    }
    sendJson(
      res,
      200,
      match[2] === 'filenames'
        ? await files.names(cwd)
        : match[2] === 'files'
          ? await files.list(cwd, rel)
          : await files.read(cwd, rel, searchParams.get('known') ?? undefined),
    );
  } catch (err) {
    if (!(err instanceof RequestError)) throw err;
    sendJson(res, 400, { error: err.message });
  }
}

/** The resume offers as the banner gets them: one whose folder no longer exists says so. */
function resumeOffers({ resume, registry }: Services): Promise<FlightRecord[]> {
  return Promise.all(
    resume
      .pending()
      .map(async (r) => ((await registry.isDirectory(r.cwd)) ? r : { ...r, folderGone: true })),
  );
}

/**
 * A dismissed offer may have been a landed mission's Director, whose worktree and branch were
 * kept for it: cleanup of every mission that is over and not yet cleaned up gets another pass.
 */
function cleanupEnded({ missions, cleanup }: Services): void {
  for (const m of missions.list()) {
    if (missionEnded(m) && m.cleanedAt === undefined) void cleanup(m.id);
  }
}

/** Resume: previous flights waiting to be resumed or dismissed (docs/SPEC.md, Lifecycle). */
async function handleResumable(
  { req, res, services }: Call,
  match: RegExpExecArray,
): Promise<void> {
  const { resume } = services;
  const id = decodeURIComponent(match[1] as string);
  if (match[2] && req.method === 'POST') {
    const record = resume.pending().find((r) => r.id === id);
    if (!record) {
      sendJson(res, 404, { error: `nothing to resume with id ${id}` });
      return;
    }
    if (!(await services.registry.isDirectory(record.cwd))) {
      sendJson(res, 409, { error: `this flight's folder is gone: ${record.cwd}` });
      return;
    }
    // Take the record only once the flight has started, so a failed start can be retried.
    try {
      const flight = await startFlight(
        services,
        record.cwd,
        resumeOptions(record, record.sessionId),
        {
          // Resumed or dismissed by another request while the folder was being checked.
          still: () => {
            if (!resume.pending().some((r) => r.id === id)) {
              throw new UnknownFlightError(`nothing to resume with id ${id}`);
            }
          },
          take: () => resume.take(id),
        },
      );
      sendJson(res, 201, flight);
    } catch (err) {
      if (!(err instanceof FlightError)) throw err;
      sendJson(res, err instanceof UnknownFlightError ? 404 : 400, { error: err.message });
    }
    return;
  }
  if (!match[2] && req.method === 'DELETE') {
    await resume.dismiss(id);
    cleanupEnded(services);
    sendJson(res, 200, await resumeOffers(services));
    return;
  }
  sendJson(res, 405, { error: 'method not allowed' });
}

/** One flight: stop it, resume or restart it in place once it has exited, or close (forget) it. */
async function handleFlightAction(
  { req, res, services }: Call,
  match: RegExpExecArray,
): Promise<void> {
  const { registry } = services;
  const id = decodeURIComponent(match[1] as string);
  try {
    if (req.method === 'DELETE') {
      registry.remove(id);
      sendJson(res, 200, {});
    } else if (match[2] === 'stop') {
      registry.stop(id);
      sendJson(res, 200, registry.info(id));
    } else if (match[2] === 'restart') {
      // A new conversation with the same settings, for a flight that has none to resume.
      const old = registry.info(id);
      if (!old.exit) {
        sendJson(res, 409, { error: 'only an exited flight can start again' });
        return;
      }
      if (old.worktreeRemoved) {
        sendJson(res, 409, { error: worktreeGone(old) });
        return;
      }
      const next = await startFlight(services, old.cwd, restartOptions(old), {
        // Throws (a 404) when another request has already started it again, and (a 409) when
        // its worktree was removed while its folder was checked.
        still: () => stillStartable(registry, id),
        take: () => registry.remove(id),
      });
      sendJson(res, 201, next);
    } else {
      const old = registry.info(id);
      const session = SessionId.safeParse(old.sessionId);
      if (!old.exit || !old.hasConversation || !session.success) {
        sendJson(res, 409, { error: 'only an exited flight with a conversation can resume' });
        return;
      }
      if (old.worktreeRemoved) {
        sendJson(res, 409, { error: worktreeGone(old) });
        return;
      }
      const next = await startFlight(services, old.cwd, resumeOptions(old, session.data), {
        still: () => stillStartable(registry, id),
        take: () => registry.remove(id),
      });
      sendJson(res, 201, next);
    }
  } catch (err) {
    if (!(err instanceof FlightError)) throw err;
    sendJson(res, err instanceof UnknownFlightError ? 404 : 409, { error: err.message });
  }
}

/** A route with a fixed path: its handler for each method it takes. */
type FixedRoute = Partial<Record<string, (call: Call) => Promise<void> | void>>;

/**
 * The routes with a fixed path, by path and then method. A path here asked with another method is
 * a 405, worked out from this table, so a new route cannot be left out of it (#327).
 */
const FIXED_ROUTES: Record<string, FixedRoute> = {
  '/flights': {
    GET: ({ res, services }) => sendJson(res, 200, services.registry.list()),
    POST: ({ req, res, services }) => handleCreateFlight(req, res, services),
  },
  '/missions': {
    GET: ({ res, services }) => sendJson(res, 200, missionList(services)),
    POST: ({ req, res, services }) => handleCreateMission(req, res, services),
  },
  '/missions/repo-defaults': {
    // What the last mission in this repo used, to start the next one from (step 7).
    GET: async ({ res, services, searchParams }) => {
      const asked = searchParams.get('repo') ?? '';
      const root = asked ? await services.git.root(asked).catch(() => null) : null;
      sendJson(res, 200, root ? repoMissionDefaults(services.missions.list(), root, samePath) : {});
    },
  },
  '/git/branches': {
    // A launch worktree's Branch and From suggestions (#246): one read-only for-each-ref.
    GET: async ({ res, services, searchParams }) => {
      const asked = searchParams.get('repo') ?? '';
      sendJson(res, 200, {
        branches: asked ? await services.git.branches(asked) : [],
      } satisfies BranchList);
    },
  },
  '/permissions': {
    // The cards of flights in no mission; a mission's come with it in /missions.
    GET: ({ res, services }) => sendJson(res, 200, services.permissions.flightCards()),
  },
  '/prompt': {
    // One follow-up prompt for several flights; only idle and done ones get it.
    POST: async ({ req, res, services }) => {
      const body = await readJson(req, res, PromptFlightsRequest);
      if (!body) return;
      sendJson(
        res,
        200,
        services.registry.promptFlights(
          body.flightIds,
          body.prompt,
        ) satisfies PromptFlightsResponse,
      );
    },
  },
  '/resumable': {
    GET: async ({ res, services }) => sendJson(res, 200, await resumeOffers(services)),
    DELETE: async ({ res, services }) => {
      await services.resume.dismiss();
      cleanupEnded(services);
      sendJson(res, 200, []);
    },
  },
  '/settings': {
    GET: async ({ res, services }) => sendJson(res, 200, await services.settings.get()),
    PUT: async ({ req, res, services }) => {
      const body = await readJson(req, res, Settings);
      if (!body) return;
      await services.settings.put(body);
      services.registry.announce({ type: 'settings', settings: body });
      sendJson(res, 200, body);
    },
  },
  '/launches': {
    GET: async ({ res, services }) => sendJson(res, 200, await services.launches.get()),
    PUT: async ({ req, res, services }) => {
      const body = await readJson(req, res, LaunchesState);
      if (!body) return;
      await services.launches.put(body);
      sendJson(res, 200, body);
    },
  },
  '/preflight': {
    GET: ({ res, services }) =>
      sendJson(res, 200, services.preflight ?? ({ missing: [] } satisfies Preflight)),
  },
  '/sign-in': {
    // Claude Code's sign-in as last read (docs/SPEC.md, Signing in).
    GET: ({ res, services }) => sendJson(res, 200, services.signIn.state()),
    // Open the sign-in flight: the one already running, or a new one running `claude auth login`.
    POST: async ({ res, services }) => {
      const { registry } = services;
      const running = registry.list().find((f) => f.signIn && !f.exit);
      if (running) {
        sendJson(res, 200, running);
        return;
      }
      try {
        await registry.requireFolder(services.signInFolder);
        const again = registry.list().find((f) => f.signIn && !f.exit);
        const flight =
          again ??
          registry.create(services.signInFolder, { signIn: true, name: 'Sign in to Claude Code' });
        sendJson(res, again ? 200 : 201, flight);
      } catch (err) {
        if (!(err instanceof FlightError)) throw err;
        sendJson(res, 409, { error: err.message });
      }
    },
  },
  '/diagnostics': {
    GET: async ({ res, services }) =>
      sendJson(res, 200, { report: await services.report() } satisfies Diagnostics),
  },
  '/clone': {
    // A clone into a new folder (#102): checked again here, whatever the page checked.
    POST: async ({ req, res, services }) => {
      const body = await readJson(req, res, CloneRequest);
      if (body === null) return;
      try {
        sendJson(res, 202, (await services.clones.start(body)) satisfies CloneStatus);
      } catch (err) {
        if (!(err instanceof RequestError)) throw err;
        sendJson(res, 400, { error: err.message });
      }
    },
  },
  '/github/repos': {
    GET: async ({ res, services }) =>
      sendJson(res, 200, (await services.githubRepos()) satisfies GitHubRepoList),
  },
  '/recent': {
    GET: async ({ res, services }) => sendJson(res, 200, await services.recent.list()),
    // Only one folder at a time; the list is otherwise built from flights started.
    DELETE: async ({ res, services, searchParams }) => {
      const folder = searchParams.get('path');
      if (!folder) {
        sendJson(res, 400, { error: 'path is required' });
        return;
      }
      await services.recent.remove(folder);
      sendJson(res, 200, await services.recent.list());
    },
  },
  '/search': {
    // Which flight printed that (#331): read-only, over the daemon's own copy of every terminal.
    GET: ({ res, services, searchParams }) => {
      const q = searchParams.get('q') ?? '';
      if (q.length < SEARCH_QUERY.min || q.length > SEARCH_QUERY.max) {
        sendJson(res, 400, {
          error: `search for ${SEARCH_QUERY.min} to ${SEARCH_QUERY.max} characters`,
        });
        return;
      }
      sendJson(res, 200, services.registry.search(q) satisfies SearchHits);
    },
  },
  '/worktrees': {
    GET: async ({ res, services }) => sendJson(res, 200, await launchWorktrees(services)),
  },
  '/worktrees/remove': {
    POST: async ({ req, res, services }) => {
      const body = await readJson(req, res, RemoveWorktreeRequest);
      if (!body) return;
      await removeLaunchWorktree(res, services, body);
    },
  },
  '/layouts': {
    GET: async ({ res, services }) => sendJson(res, 200, await services.layouts.get()),
    PUT: async ({ req, res, services }) => {
      const body = await readJson(req, res, LayoutsState);
      if (!body) return;
      await services.layouts.put(body);
      sendJson(res, 200, body);
    },
  },
};

/** The fixed paths, each with the methods it takes, for tests. */
export const FIXED_ROUTE_METHODS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  Object.entries(FIXED_ROUTES).map(([p, methods]) => [p, Object.keys(methods)]),
);

/** A request to a fixed path: its handler, a 405 for a method the path does not take, or a 404. */
async function handleFixedRoute(call: Call, pathname: string): Promise<void> {
  const route = Object.hasOwn(FIXED_ROUTES, pathname) ? FIXED_ROUTES[pathname] : undefined;
  if (!route) {
    sendJson(call.res, 404, { error: 'not found' });
    return;
  }
  const handler = Object.hasOwn(route, call.req.method ?? '')
    ? route[call.req.method ?? '']
    : undefined;
  if (!handler) {
    call.res.setHeader('Allow', Object.keys(route).join(', '));
    sendJson(call.res, 405, { error: 'method not allowed' });
    return;
  }
  await handler(call);
}

/** Start a Flight Director mission (docs/SPEC.md, Flight Director, step 1). */
async function handleCreateMission(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  services: Services,
): Promise<void> {
  const body = await readJson(req, res, CreateMissionRequest);
  if (!body) return;
  try {
    const started = await startMission(services, body, (cwd, options) =>
      startFlight(services, cwd, options),
    );
    sendJson(res, 201, started satisfies CreateMissionResponse);
  } catch (err) {
    if (!(err instanceof FlightError || err instanceof RequestError)) throw err;
    sendJson(res, err instanceof MissionConflict ? 409 : 400, { error: err.message });
  }
}

/** Start a flight, in a launch worktree made for it when the request asks for one. */
async function handleCreateFlight(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  services: Services,
): Promise<void> {
  const { settings, worktrees } = services;
  const body = await readJson(req, res, CreateFlightRequest);
  if (!body) return;
  try {
    const { cwd, worktree: spec, ...options } = body;
    if (!spec) {
      sendJson(res, 201, await startFlight(services, cwd, options));
      return;
    }
    const { worktreeRoot } = await settings.get();
    const made = await worktrees.ensure(cwd, options.name ?? spec.branch, spec, worktreeRoot);
    // So Settings still lists it once nothing else points at the repo.
    await services.worktreeRepos
      .add(made.worktree.repo)
      .catch((e: unknown) => console.error('daemon: could not save worktree repos:', e));
    try {
      const flight = await startFlight(services, made.cwd, { ...options, worktree: made.worktree });
      sendJson(res, 201, flight);
    } catch (err) {
      // No flight owns a worktree made for a flight that did not start, so take it back out.
      // The branch stays: the daemon's only git writes are worktree add and remove.
      if (made.created) {
        await worktrees
          .remove(made.worktree, false)
          .catch((e: unknown) => console.error('daemon: could not remove worktree:', e));
      }
      throw err;
    }
  } catch (err) {
    if (!(err instanceof FlightError || err instanceof RequestError)) throw err;
    sendJson(res, 400, { error: err.message });
  }
}

/**
 * Launch worktrees still on disk (docs/SPEC.md, Launches), including ones left by closed flights,
 * found through the repos the daemon knows: live flights, resume offers, saved launches, and the
 * repos it made launch worktrees in.
 */
async function launchWorktrees(services: DaemonServices): Promise<LaunchWorktree[]> {
  // A full git status in each, so a few at a time.
  return mapLimit(await listLaunchWorktrees(services), GIT_CONCURRENCY, async (w) => ({
    ...w,
    changes: await services.worktrees.changes(w).catch(() => null),
  }));
}

/** launchWorktrees without the uncommitted change counts, which cost a git status in each one. */
async function listLaunchWorktrees(
  services: DaemonServices,
): Promise<Omit<LaunchWorktree, 'changes'>[]> {
  const { registry, resume, launches, settings, worktrees, worktreeRepos } = services;
  const live = registry.list();
  const mark = worktreeRepos.mark();
  const remembered = await worktreeRepos.get().catch((e: unknown) => {
    console.error('daemon: could not read worktree repos:', e);
    return null;
  });
  const folders = [
    ...live.flatMap((f) => [f.cwd, ...(f.worktree ? [f.worktree.repo] : [])]),
    ...resume.pending().flatMap((r) => [r.cwd, ...(r.worktree ? [r.worktree.repo] : [])]),
    ...(await launches.get()).launches.flatMap((l) =>
      l.flights.filter((t) => t.worktree).map((t) => t.repoPath),
    ),
    ...(remembered ?? []),
  ];
  const listed = await worktrees.list(folders, (await settings.get()).worktreeRoot);
  // Forget repos that are gone or have no launch worktrees left. Not when the file could not be
  // read, since a later save must not overwrite it.
  if (remembered) {
    await worktreeRepos
      .prune(
        listed.map((w) => w.repo),
        mark,
      )
      .catch((e: unknown) => console.error('daemon: could not save worktree repos:', e));
  }
  return listed.map((w) => ({
    ...w,
    inUse: live.some((f) => f.exit === null && insidePath(f.cwd, w.path)),
  }));
}

/**
 * Remove a worktree from launchWorktrees. Without `force`, one with uncommitted changes is kept
 * and the answer says how many, as for a flight's worktree. The branch is always kept.
 */
async function removeLaunchWorktree(
  res: http.ServerResponse,
  services: DaemonServices,
  body: RemoveWorktreeRequest,
): Promise<void> {
  // Only the target's changes are counted, in removeWorktree.
  const target = (await listLaunchWorktrees(services)).find(
    (w) => w.repo === body.repo && w.path === body.path,
  );
  if (!target) {
    sendJson(res, 404, { error: `not a launch worktree: ${body.path}` });
    return;
  }
  await removeWorktree(res, services, target, body.force ?? false);
}

/**
 * Remove a worktree, for a flight's Remove worktree and for Settings. Refused while a running
 * flight is in it (launching again reuses a worktree, and a plain flight can be started in one).
 * Without `force`, one with uncommitted changes is kept and the answer says how many. Every flight
 * that had it is cleared, since several exited flights can share one. The branch is always kept.
 */
async function removeWorktree(
  res: http.ServerResponse,
  services: DaemonServices,
  target: Pick<FlightWorktree, 'repo' | 'path'>,
  force: boolean,
): Promise<void> {
  const { registry, worktrees } = services;
  const within = (p: string | undefined) => p !== undefined && insidePath(p, target.path);
  const running = registry
    .list()
    .find((f) => f.exit === null && (within(f.cwd) || within(f.worktree?.path)));
  if (running) {
    sendJson(res, 409, {
      error: `${running.name ?? 'a running flight'} is running in this worktree`,
    });
    return;
  }
  try {
    const changes = force ? 0 : await worktrees.changes(target);
    if (changes > 0) {
      sendJson(res, 409, { error: 'uncommitted changes', changes } satisfies WorktreeChanges);
      return;
    }
    await worktrees.remove(target, force);
  } catch (err) {
    if (!(err instanceof RequestError)) throw err;
    sendJson(res, 400, { error: err.message });
    return;
  }
  for (const f of registry.list()) {
    if (within(f.worktree?.path)) registry.clearWorktree(f.id);
  }
  sendJson(res, 200, {});
}

/** Git panel: read-only queries in a flight's repo (docs/SPEC.md, Git panel). */
async function handleGit({ req, res, services }: Call, match: RegExpExecArray): Promise<void> {
  const { registry, git } = services;
  const [, rawId, sub, sha] = match;
  const flight = flightOr404(res, registry, decodeURIComponent(rawId as string));
  if (!flight) return;
  const { cwd } = flight;
  // Its worktree is gone, so any repo found from its folder now (one left behind, inside another
  // repo) is not the flight's.
  if (flight.worktreeRemoved) {
    if (!sub && req.method === 'GET') sendJson(res, 200, null);
    else sendJson(res, 404, { error: "this flight's worktree was removed" });
    return;
  }
  try {
    if (!sub && req.method === 'GET') {
      sendJson(res, 200, await git.summary(cwd, flight.worktree?.base));
      return;
    }
    const root = await git.cachedRoot(cwd);
    if (!root) {
      sendJson(res, 404, { error: 'not a git repository' });
      return;
    }
    if (sub === '/diff' && req.method === 'POST') {
      const spec = await readJson(req, res, DiffSpec);
      if (spec) sendJson(res, 200, await git.diff(root, spec));
      return;
    }
    if (sub === '/pr' && req.method === 'GET') {
      sendJson(res, 200, await git.pr(root));
      return;
    }
    if (sha && req.method === 'GET') {
      sendJson(res, 200, await git.commitFiles(root, decodeURIComponent(sha)));
      return;
    }
    sendJson(res, 405, { error: 'method not allowed' });
  } catch (err) {
    if (!(err instanceof RequestError)) throw err;
    sendJson(res, 400, { error: err.message });
  }
}

interface Schema<T> {
  safeParse(data: unknown): { success: true; data: T } | { success: false; error: Error };
}

/** Read and validate a JSON body, or answer 413 or 400 and return null. */
async function readJson<T>(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  schema: Schema<T>,
  limit = MAX_BODY,
): Promise<T | null> {
  const raw = await readBody(req, limit);
  if (raw === null) {
    sendJson(res, 413, { error: 'request body too large' });
    return null;
  }
  return parseJson(res, raw, schema);
}

/** Parse and validate JSON text, or answer 400 and return null. */
function parseJson<T>(res: http.ServerResponse, raw: string, schema: Schema<T>): T | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    sendJson(res, 400, { error: 'invalid JSON' });
    return null;
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    sendJson(res, 400, { error: parsed.error.message });
    return null;
  }
  return parsed.data;
}

/**
 * The body as text, or null if it is over `limit`. An oversized body is read to the end and
 * dropped, not cut off, so the client still gets an answer instead of a reset connection.
 */
async function readBody(req: http.IncomingMessage, limit: number): Promise<string | null> {
  return (await readBodyOrHead(req, limit, 0)).text;
}

/** readBody, which for a body over `limit` also gives its first `headBytes` bytes as text. */
function readBodyOrHead(
  req: http.IncomingMessage,
  limit: number,
  headBytes: number,
): Promise<{ text: string; head?: undefined } | { text: null; head: string }> {
  return new Promise((resolve, reject) => {
    let size = 0;
    let chunks: Buffer[] = [];
    let head: string | null = null;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (head !== null) return;
      chunks.push(chunk);
      if (size > limit) {
        head = Buffer.concat(chunks).subarray(0, headBytes).toString('utf8');
        chunks = [];
      }
    });
    req.on('end', () =>
      resolve(
        head === null ? { text: Buffer.concat(chunks).toString('utf8') } : { text: null, head },
      ),
    );
    req.on('error', reject);
  });
}

/**
 * The event name from the start of a hook post too large to parse. Claude Code writes it before
 * the tool input and output that make a post large. A quote inside a JSON string is escaped, so
 * the same words in a file Claude wrote do not match.
 */
export function hookEventInHead(head: string): string | null {
  return /(?<!\\)"hook_event_name"\s*:\s*"([^"\\]{1,64})"/.exec(head)?.[1] ?? null;
}

/** Why a flight whose worktree was removed cannot resume or start again. */
function worktreeGone(flight: FlightInfo): string {
  return `this flight's worktree was removed: ${flight.cwd}`;
}

/**
 * Throws unless the exited flight `id` can still be started again after the folder check's wait:
 * not taken by another request (UnknownFlightError) and its worktree not removed meanwhile.
 */
function stillStartable(registry: FlightRegistry, id: string): void {
  const info = registry.info(id);
  if (info.worktreeRemoved) throw new FlightError(worktreeGone(info));
}

/** The flight with this id, or null after answering 404. */
function flightOr404(
  res: http.ServerResponse,
  registry: FlightRegistry,
  id: string,
): ReturnType<FlightRegistry['info']> | null {
  try {
    return registry.info(id);
  } catch (err) {
    if (!(err instanceof UnknownFlightError)) throw err;
    sendJson(res, 404, { error: err.message });
    return null;
  }
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  res.writeHead(status, { ...CORS, 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}
