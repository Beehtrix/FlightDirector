import { describe, expect, it } from 'vitest';
import { HTTP_HOOK_EVENTS, hookSettings } from './hook-settings.js';

describe('hookSettings', () => {
  const url = 'http://127.0.0.1:51234/hooks/0b0e-flight';
  const settings = hookSettings(url);

  it('sends every status event to the flight URL over http, token from the environment', () => {
    for (const event of HTTP_HOOK_EVENTS) {
      expect(settings.hooks[event]).toEqual([
        {
          hooks: [
            {
              type: 'http',
              url,
              headers: { Authorization: 'Bearer $FD_TOKEN' },
              allowedEnvVars: ['FD_TOKEN'],
              timeout: 2,
            },
          ],
        },
      ]);
    }
    expect(HTTP_HOOK_EVENTS).toEqual(
      expect.arrayContaining(['UserPromptSubmit', 'Notification', 'Stop', 'PostToolUse']),
    );
  });

  it('hears every flight ask for a permission, and what ends the wait', () => {
    // needs-you comes from PermissionRequest and goes with that call's PostToolUse (#174).
    expect(HTTP_HOOK_EVENTS).toEqual(
      expect.arrayContaining(['PermissionRequest', 'PostToolUseFailure', 'PostToolBatch']),
    );
    // Not a mission flight: answered at once, so the short timeout.
    expect(settings.hooks.PermissionRequest?.[0]?.hooks[0]).toMatchObject({ timeout: 2 });
  });

  it('posts SessionStart with curl from Git Bash, always exiting 0', () => {
    const [entry] = settings.hooks.SessionStart ?? [];
    const command = entry?.hooks[0];
    expect(command?.type).toBe('command');
    const text = command?.type === 'command' ? command.command : '';
    expect(text).toContain('curl');
    expect(text).toContain('$FD_DAEMON_URL/hooks/$FD_FLIGHT_ID');
    expect(text).toContain('Bearer $FD_TOKEN');
    expect(text).toMatch(/exit 0$/);
  });

  it('gives a mission flight its board and a long PermissionRequest hook, and no one else', () => {
    expect(settings.permissions).toBeUndefined();
    const mission = hookSettings(url, true);
    expect(mission.hooks.PermissionRequest?.[0]?.hooks[0]).toMatchObject({
      type: 'http',
      url,
      timeout: 600,
    });
    expect(mission.permissions).toEqual({ allow: ['mcp__flightdirector'] });
  });

  it('never writes the token into the file', () => {
    expect(JSON.stringify(settings)).not.toMatch(/Bearer [^$]/);
  });
});
