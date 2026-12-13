// Public endpoint for the tracker. Deploy without JWT verification: the write key and origin are checked in the database.
import { createHandler, type Record_ } from "./handler.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};

const url = Deno.env.get("SUPABASE_URL")!;
const secrets = Deno.env.get("SUPABASE_SECRET_KEYS");
const key: string = (secrets && JSON.parse(secrets).default) || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const record: Record_ = async (batch) => {
  const headers: Record<string, string> = { apikey: key, "content-type": "application/json", "content-profile": "paddie" };
  // Older service_role keys are JWTs and must also be sent as a bearer token.
  if (key.startsWith("eyJ")) headers.authorization = `Bearer ${key}`;
  const response = await fetch(`${url}/rest/v1/rpc/ingest`, { method: "POST", headers, body: JSON.stringify(batch) });
  if (!response.ok) throw new Error(`ingest failed: ${response.status} ${await response.text()}`);
  return response.json();
};

const handle = createHandler(record);

Deno.serve(async (request) => {
  try {
    return await handle(request);
  } catch (error) {
    console.error(error);
    return new Response(null, { status: 500, headers: { "access-control-allow-origin": "*" } });
  }
});
