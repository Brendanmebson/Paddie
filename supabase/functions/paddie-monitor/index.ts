// Called by the database's scheduler. Deploy without JWT verification: the database checks the secret it sends.
import { call, resolve, rpc } from "../_shared/runtime.ts";
import { createHandler, type Monitor, type Service } from "./handler.ts";

declare const Deno: { serve(handler: (request: Request) => Promise<Response>): void };

const handle = createHandler({
  claim: async (secret) => {
    const response = await rpc("claim_checks", { p_secret: secret });
    if (response.status === 401 || response.status === 403) return "denied";
    if (!response.ok) throw new Error(`claim failed: ${response.status} ${await response.text()}`);
    return (await response.json()) as { monitors: Monitor[]; services: Service[] };
  },
  recordCheck: async (monitor, c) =>
    void (await call("record_check", { p_monitor: monitor, p_up: c.up, p_status: c.status, p_ms: c.ms, p_error: c.error })),
  recordMetrics: async (connection, readings, error) =>
    void (await call("record_metrics", { p_connection: connection, p_readings: readings, p_error: error })),
  fetch,
  resolve,
  now: () => performance.now(),
});

Deno.serve(async (request) => {
  try {
    return await handle(request);
  } catch (error) {
    console.error(error);
    return new Response(null, { status: 500 });
  }
});
