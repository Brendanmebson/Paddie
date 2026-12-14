// Takes recordings from paddie-replay.js. Anyone holding a write key can post here, so what arrives is
// cleaned of anything that could act when it is played back. Kept free of Deno so it can be tested.

export type Chunk = { p_key: string; p_origin: string; p_session: string; p_events: unknown[] };
export type Store = (chunk: Chunk) => Promise<"ok" | "forbidden" | "limited" | "full">;

export const MAX_BYTES = 2 * 1024 * 1024;
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|monitor|curl|wget|python-requests/i;
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};
const STATUS = { ok: 204, forbidden: 403, limited: 429, full: 413 };

const reply = (status: number) => new Response(null, { status, headers: CORS });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Removes scripts' ways in: event handlers, redirects, embedded documents and script addresses. */
export function defuse(node: unknown, depth = 0): void {
  if (!node || typeof node !== "object") return;
  if (depth > 200) throw new Error("too deep");
  for (const [name, value] of Object.entries(node as Record<string, unknown>)) {
    if (/^(on[a-z]|http-equiv$|srcdoc$)/i.test(name)) delete (node as Record<string, unknown>)[name];
    else if (typeof value === "string" && /^[\s\u0000-\u001f]*(javascript|vbscript):/i.test(value)) (node as Record<string, unknown>)[name] = "#";
    else defuse(value, depth + 1);
  }
}

const isEvent = (v: unknown) => isObject(v) && Number.isInteger(v.type) && typeof v.timestamp === "number" && Number.isFinite(v.timestamp) && isObject(v.data);

export const createHandler = (store: Store) => async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") return reply(204);
  if (request.method !== "POST") return reply(405);
  const origin = request.headers.get("origin");
  if (!origin) return reply(403);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return reply(413);
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return reply(413);

  let body: unknown;
  try {
    body = JSON.parse(raw);
    if (!isObject(body) || !Array.isArray(body.events) || !body.events.length || !body.events.every(isEvent)) return reply(400);
    defuse(body.events);
  } catch {
    return reply(400);
  }
  const { key, session, events } = body as { key: unknown; session: unknown; events: unknown[] };
  if (typeof key !== "string" || key.length > 100 || typeof session !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(session)) return reply(400);
  if (BOT.test(request.headers.get("user-agent") ?? "")) return reply(204);

  return reply(STATUS[await store({ p_key: key, p_origin: origin, p_session: session, p_events: events })]);
};
