// The daemon's side of window control (docs/SPEC.md, Assistant): requests to Electron main, which
// owns the window. They travel on the daemon process's own stdio, a JSON line each way, so no
// socket listens for them and no token is involved: only the process that started the daemon can
// answer. A daemon with nothing above it (tests, a bare daemon) gets no answer and says so.
import { errorText, type WINDOW_TOOLS, WindowAnswer, type WindowRequest } from '@fd/shared';

/** How long Electron main gets to answer one request. */
export const WINDOW_TIMEOUT_MS = 15_000;

export type WindowTool = (typeof WINDOW_TOOLS)[number];
export interface WindowResult {
  ok: boolean;
  text: string;
  image?: string;
}

const UNAVAILABLE = "FlightDirector's window is not available right now.";

export class WindowBridge {
  readonly #send: (line: string) => void;
  readonly #timeoutMs: number;
  readonly #pending = new Map<
    number,
    { settle: (result: WindowResult) => void; timer: ReturnType<typeof setTimeout> }
  >();
  #nextId = 1;
  #disposed = false;

  /** `send` writes one line to Electron main (the daemon's stdout). */
  constructor(send: (line: string) => void, timeoutMs = WINDOW_TIMEOUT_MS) {
    this.#send = send;
    this.#timeoutMs = timeoutMs;
  }

  /** Ask Electron main; never rejects: no answer in time, or none possible, is a failed result. */
  request(tool: WindowTool, args: Record<string, unknown> = {}): Promise<WindowResult> {
    if (this.#disposed) return Promise.resolve({ ok: false, text: UNAVAILABLE });
    const id = this.#nextId++;
    const message: WindowRequest = { type: 'window-request', id, tool, args };
    return new Promise((settle) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        settle({ ok: false, text: `${UNAVAILABLE} It did not answer in time.` });
      }, this.#timeoutMs);
      this.#pending.set(id, { settle, timer });
      try {
        this.#send(JSON.stringify(message));
      } catch (err) {
        clearTimeout(timer);
        this.#pending.delete(id);
        settle({ ok: false, text: `${UNAVAILABLE} ${errorText(err)}` });
      }
    });
  }

  /** A line from Electron main (the daemon's stdin). Anything that is not an answer is ignored. */
  receive(line: string): void {
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      return;
    }
    const answer = WindowAnswer.safeParse(json);
    if (!answer.success) return;
    const pending = this.#pending.get(answer.data.id);
    if (!pending) return;
    this.#pending.delete(answer.data.id);
    clearTimeout(pending.timer);
    const { ok, text, image } = answer.data;
    pending.settle({ ok, text, ...(image ? { image } : {}) });
  }

  /** Quit: whatever waits is answered as unavailable, and nothing more is asked. */
  dispose(): void {
    this.#disposed = true;
    for (const [id, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.settle({ ok: false, text: UNAVAILABLE });
      this.#pending.delete(id);
    }
  }
}
