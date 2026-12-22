/**
 * The one TypeScript API process of an `s2s` run.
 *
 * TypeScript 7 runs the compiler in a native process and `typescript/sync` talks to it over a
 * synchronous channel. Starting that process is the fixed cost of a typecheck, so one `s2s`
 * run starts it once: every plugin in a workspace build, and every contract extraction,
 * shares it. It is closed when the Node process exits.
 */
import { API, type Snapshot } from "typescript/sync";

let api: API | undefined;
/** The gate's most recent program, kept alive for the checks that run after the typecheck. */
let current: Snapshot | undefined;

export function tsApi(): API {
  if (api === undefined) {
    api = new API({ cwd: process.cwd() });
    process.once("exit", closeTsApi);
  }
  return api;
}

/** Make `snapshot` the gate's live program and release the one before it. A build reads one
 *  plugin's program at a time, so holding only the latest keeps a workspace build's memory flat. */
export function retainSnapshot(snapshot: Snapshot): void {
  const previous = current;
  current = snapshot;
  if (previous !== undefined && !previous.isDisposed()) previous.dispose();
}

/** Stop the API process. Safe to call twice; the next `tsApi()` call starts a fresh one. */
export function closeTsApi(): void {
  const closing = api;
  api = undefined;
  current = undefined;
  if (closing !== undefined) {
    try {
      closing.close();
    } catch {
      // Already gone: there is nothing left to release.
    }
  }
}

/** Compare file names the way the compiler reports them: forward slashes on every platform. */
export function slashes(path: string): string {
  return path.replace(/\\/g, "/");
}
