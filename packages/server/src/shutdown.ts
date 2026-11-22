import type { Server } from "node:http";

/** Owner: account 1. Graceful shutdown: stop taking requests, let running ones finish, close stores. */

export interface Closer {
  name: string;
  close: () => Promise<void>;
}

export interface ShutdownOptions {
  /** How long running requests may keep going before their connections are cut (default 5 s). */
  graceMs?: number;
  /** Hard limit for the whole shutdown before `exit(1)` is called (default 10 s). */
  timeoutMs?: number;
  log?: (message: string) => void;
  exit?: (code: number) => void;
}

/**
 * Returns a function that shuts everything down once, no matter how many times it is called (for
 * example SIGINT followed by SIGTERM). It resolves to true when every closer succeeded.
 */
export function createShutdown(server: Server, closers: Closer[], options: ShutdownOptions = {}) {
  let running: Promise<boolean> | undefined;
  const { graceMs = 5000, timeoutMs = 10_000, log = console.log, exit = (code: number) => process.exit(code) } = options;

  return (reason: string): Promise<boolean> => {
    running ??= (async () => {
      log(`Shutting down (${reason})`);
      const force = setTimeout(() => {
        log("Shutdown timed out, forcing exit");
        exit(1);
      }, timeoutMs);
      force.unref();

      // 1. Stop accepting new connections and drop idle keep-alive ones.
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeIdleConnections();
      // 2. Give running requests a moment, then cut whatever is left.
      const grace = setTimeout(() => server.closeAllConnections(), graceMs);
      grace.unref();
      await closed;
      clearTimeout(grace);

      // 3. Close the stores one by one. A failure is logged but does not stop the others.
      let ok = true;
      for (const closer of closers) {
        try {
          await closer.close();
        } catch (err) {
          ok = false;
          log(`Could not close ${closer.name}: ${(err as Error).name}`);
        }
      }
      clearTimeout(force);
      log(ok ? "Shutdown complete" : "Shutdown finished with errors");
      return ok;
    })();
    return running;
  };
}
