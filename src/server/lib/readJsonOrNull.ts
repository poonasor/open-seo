/**
 * The JSON body of a request or response, or `null` when it is empty or not
 * JSON. For bodies that are validated next (a Zod `safeParse` turns `null`
 * into the usual 400) or only logged; anything that must be JSON should
 * parse with `.json()` and let it throw.
 */
export async function readJsonOrNull(body: Body): Promise<unknown> {
  const text = await body.text();
  return parseJsonOrNull(text);
}

/** `JSON.parse(text)`, or `null` when `text` is not JSON. */
export function parseJsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
