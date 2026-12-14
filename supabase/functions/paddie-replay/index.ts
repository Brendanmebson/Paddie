// Public endpoint for the recorder. Deploy without JWT verification: the write key and origin are checked in the database.
import { call } from "../_shared/runtime.ts";
import { createHandler } from "./handler.ts";

declare const Deno: { serve(handler: (request: Request) => Promise<Response>): void };

const handle = createHandler(async (chunk) => (await call("replay_ingest", chunk)) as "ok" | "forbidden" | "limited" | "full");

Deno.serve(async (request) => {
  try {
    return await handle(request);
  } catch (error) {
    console.error(error);
    return new Response(null, { status: 500, headers: { "access-control-allow-origin": "*" } });
  }
});
