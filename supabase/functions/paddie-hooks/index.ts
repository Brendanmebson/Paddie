// Public: each delivery proves itself with its signature. Deploy without JWT verification.
import { call } from "../_shared/runtime.ts";
import { createHandler, type Provider } from "./handler.ts";

declare const Deno: { serve(handler: (request: Request) => Promise<Response>): void };

const handle = createHandler({
  secretFor: async (connection) => ((await call("hook_secret", { p_connection: connection })) as { provider: Provider; secret: string }[])[0] ?? null,
  record: async (connection, deployment) => void (await call("record_deployment", { p_connection: connection, p_deployment: deployment })),
});

Deno.serve(async (request) => {
  try {
    return await handle(request);
  } catch (error) {
    console.error(error);
    return new Response(null, { status: 500 });
  }
});
