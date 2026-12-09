// The app's own state: settings, launches, layouts, the preflight, sign-in, and diagnostics.
import {
  AssistantAnswer,
  type Diagnostics,
  LaunchesState,
  LayoutsState,
  type Preflight,
  Settings,
} from '@fd/shared';
import { FlightError } from '../flights.js';
import { readJson, sendJson } from '../http-body.js';
import { type Call, type FixedRoute, post, type Route } from './types.js';

/**
 * The user's answer to an "Assistant asks" card (docs/SPEC.md, Assistant). Behind the app's own
 * token like every route here: no flight's token, the Assistant's included, reaches it.
 */
async function handleAssistantAsk(
  { req, res, services }: Call,
  match: RegExpExecArray,
): Promise<void> {
  const body = await readJson(req, res, AssistantAnswer);
  if (!body) return;
  const id = decodeURIComponent(match[1] as string);
  if (!services.asks.answer(id, body.allow)) {
    sendJson(res, 404, { error: 'that card is no longer waiting' });
    return;
  }
  sendJson(res, 200, {});
}

/** Routes with an id in their path, for the app's own state. */
export const APP_ROUTES: Route[] = [
  { pattern: /^\/assistant\/asks\/([^/]+)$/, takes: post, handle: handleAssistantAsk },
];

/** Fixed paths for the app's own state. */
export const APP_PATHS: Record<string, FixedRoute> = {
  '/settings': {
    GET: async ({ res, services }) => sendJson(res, 200, await services.settings.get()),
    PUT: async ({ req, res, services }) => {
      const body = await readJson(req, res, Settings);
      if (!body) return;
      await services.settings.put(body);
      services.registry.announce({ type: 'settings', settings: body });
      // The Assistant follows its switch: off stops it, on starts it.
      void services.assistant
        .settingsChanged(body)
        .catch((err: unknown) => console.error('daemon: the Assistant did not follow:', err));
      sendJson(res, 200, body);
    },
  },
  '/assistant/asks': {
    GET: ({ res, services }) => sendJson(res, 200, services.asks.cards()),
  },
  '/assistant/log': {
    // What the Assistant did, newest last (docs/SPEC.md, Assistant). The app's token only.
    GET: async ({ res, services }) => sendJson(res, 200, await services.assistantLog.read()),
  },
  '/assistant/start': {
    // Start Assistant (docs/SPEC.md, Assistant): the one running, or a new one in its place.
    POST: async ({ res, services }) => {
      const running = services.assistant.flight();
      try {
        const flight = await services.assistant.start();
        sendJson(res, running && !running.exit ? 200 : 201, flight);
      } catch (err) {
        if (!(err instanceof FlightError)) throw err;
        sendJson(res, 409, { error: err.message });
      }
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
