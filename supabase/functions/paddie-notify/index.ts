// Called by the database's scheduler. Deploy without JWT verification: the database checks the secret it sends.
import { call, env, resolve, rpc } from "../_shared/runtime.ts";
import { createHandler, type Notification } from "./handler.ts";

declare const Deno: { serve(handler: (request: Request) => Promise<Response>): void };

const mail = { url: env("PADDIE_MAIL_URL"), secret: env("PADDIE_MAIL_SECRET") };

const handle = createHandler({
  claim: async (secret) => {
    const response = await rpc("claim_notifications", { p_secret: secret });
    if (response.status === 401 || response.status === 403) return "denied";
    if (!response.ok) throw new Error(`claim failed: ${response.status} ${await response.text()}`);
    return (await response.json()) as Notification[];
  },
  finish: async (id, error, final) => void (await call("finish_notification", { p_id: id, p_error: error, p_final: final })),
  fetch,
  resolve,
  email: mail.url && mail.secret ? { url: mail.url, secret: mail.secret } : undefined,
});

Deno.serve(async (request) => {
  try {
    return await handle(request);
  } catch (error) {
    console.error(error);
    return new Response(null, { status: 500 });
  }
});
