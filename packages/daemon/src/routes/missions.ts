// Flight Director missions (docs/SPEC.md, Flight Director): start, plan, permissions, abandon, log.
import type http from 'node:http';
import {
  CreateMissionRequest,
  type CreateMissionResponse,
  MissionApproveRequest,
  MissionChangeRequest,
  PermissionAnswer,
} from '@fd/shared';
import { abandonMission } from '../director.js';
import { FlightError } from '../flights.js';
import { RequestError } from '../git.js';
import { readJson, sendJson } from '../http-body.js';
import { MissionConflict, missionList, startMission } from '../mission-start.js';
import { missionEnded, repoMissionDefaults } from '../missions.js';
import { samePath } from '../path-list.js';
import { addRule } from '../permissions.js';
import { startFlight } from './flights.js';
import { type Call, type FixedRoute, post, type Route, type Services } from './types.js';

/** Start a Flight Director mission (docs/SPEC.md, Flight Director, step 1). */
export async function handleCreateMission(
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

/**
 * The plan card: approve the Director's plan, or ask for changes (docs/SPEC.md, Flight Director,
 * step 2). Only the app can approve; no flight token reaches here.
 */
export async function handlePlan(
  { req, res, services }: Call,
  match: RegExpExecArray,
): Promise<void> {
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
export async function handlePermission(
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

export const GONE_PERMISSION = 'that permission was already answered, or is no longer asked';

/**
 * The answer on the card of a flight in no mission (docs/SPEC.md, Hook wiring). The app's token
 * only, as for a mission's card. Allow or Deny for this one call: no rule is ever kept for a
 * flight in no mission, so "Allow like this" is refused.
 */
export async function handleFlightPermission(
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
export async function handleAbandon(
  { res, services }: Call,
  match: RegExpExecArray,
): Promise<void> {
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
    await abandonMission(services.director, id, services.cleanup);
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

/** A mission's log, oldest first (docs/SPEC.md, Flight Director, step 5). */
export async function handleMissionLog(
  { res, services }: Call,
  match: RegExpExecArray,
): Promise<void> {
  const id = decodeURIComponent(match[1] as string);
  if (!services.missions.get(id)) {
    sendJson(res, 404, { error: `no mission with id ${id}` });
    return;
  }
  sendJson(res, 200, await services.missions.readLog(id));
}

/**
 * A dismissed offer may have been a landed mission's Director, whose worktree and branch were
 * kept for it: cleanup of every mission that is over and not yet cleaned up gets another pass.
 */
export function cleanupEnded({ missions, cleanup }: Services): void {
  for (const m of missions.list()) {
    if (missionEnded(m) && m.cleanedAt === undefined) void cleanup(m.id);
  }
}

/** Routes with a mission or card id in their path. */
export const MISSION_ROUTES: Route[] = [
  { pattern: /^\/missions\/([^/]+)\/(approve|change)$/, takes: post, handle: handlePlan },
  { pattern: /^\/missions\/([^/]+)\/permissions\/([^/]+)$/, takes: post, handle: handlePermission },
  { pattern: /^\/permissions\/([^/]+)$/, takes: post, handle: handleFlightPermission },
  { pattern: /^\/missions\/([^/]+)\/abandon$/, takes: post, handle: handleAbandon },
  {
    pattern: /^\/missions\/([^/]+)\/log$/,
    takes: (method) => method === 'GET',
    handle: handleMissionLog,
  },
];

/** Fixed paths for missions and permission cards. */
export const MISSION_PATHS: Record<string, FixedRoute> = {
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
  '/permissions': {
    // The cards of flights in no mission; a mission's come with it in /missions.
    GET: ({ res, services }) => sendJson(res, 200, services.permissions.flightCards()),
  },
};
