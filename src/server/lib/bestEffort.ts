/**
 * Work that must not fail its caller: closing a transport, flushing
 * analytics, a follow-up write after the main operation already answered.
 * A failure is logged under `marker` with the ids involved, so it can be
 * traced, and resolves to `undefined` instead of throwing.
 *
 * Only the error message is logged: provider errors can carry response
 * bodies, so never pass request or response data in `ids`.
 */
export async function bestEffort<T>(
  marker: string,
  work: Promise<T> | (() => Promise<T>),
  ids: Record<string, string | number | null | undefined> = {},
): Promise<T | undefined> {
  try {
    return await (typeof work === "function" ? work() : work);
  } catch (error) {
    console.warn(marker, {
      ...ids,
      error: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
}
