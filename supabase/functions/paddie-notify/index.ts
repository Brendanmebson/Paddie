// Called by the database's scheduler. Deploy without JWT verification: the database checks the secret it sends.
import { createHandler, type Notification } from "./handler.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
  resolveDns(host: string, type: "A" | "AAAA"): Promise<string[]>;
};

const url = Deno.env.get("SUPABASE_URL")!;
const secrets = Deno.env.get("SUPABASE_SECRET_KEYS");
const key: string = (secrets && JSON.parse(secrets).default) || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const mail = { url: Deno.env.get("PADDIE_MAIL_URL"), secret: Deno.env.get("PADDIE_MAIL_SECRET") };

function rpc(name: string, body: unknown) {
  const headers: Record<string, string> = { apikey: key, "content-type": "application/json", "content-profile": "paddie" };
  // Older service_role keys are JWTs and must also be sent as a bearer token.
  if (key.startsWith("eyJ")) headers.authorization = `Bearer ${key}`;
  return fetch(`${url}/rest/v1/rpc/${name}`, { method: "POST", headers, body: JSON.stringify(body) });
}

const handle = createHandler({
  claim: async (secret) => {
    const response = await rpc("claim_notifications", { p_secret: secret });
    if (response.status === 401 || response.status === 403) return "denied";
    if (!response.ok) throw new Error(`claim failed: ${response.status} ${await response.text()}`);
    return (await response.json()) as Notification[];
  },
  finish: async (id, error, final) => {
    const response = await rpc("finish_notification", { p_id: id, p_error: error, p_final: final });
    if (!response.ok) throw new Error(`finish failed: ${response.status}`);
  },
  fetch,
  resolve: async (host) => {
    // A runtime without DNS lookups leaves the name checks as the guard.
    const found = await Promise.allSettled([Deno.resolveDns(host, "A"), Deno.resolveDns(host, "AAAA")]);
    const addresses = found.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    return addresses.length ? addresses : null;
  },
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
