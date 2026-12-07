import { waitUntil } from "cloudflare:workers";

/**
 * Keep `work` running if the client disconnects (Workers `waitUntil`) while
 * the caller still awaits it and handles its error. The background copy
 * ignores the rejection so it isn't reported twice; that is safe only
 * because the caller awaits the same promise.
 */
export function keepAliveWhileAwaited(work: Promise<unknown>): void {
  waitUntil(work.catch(() => undefined));
}
