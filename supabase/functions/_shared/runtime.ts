// What the functions share when running on Supabase. Not imported by the handlers, so they stay testable.
import type { Resolve } from "./net.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  resolveDns(host: string, type: "A" | "AAAA"): Promise<string[]>;
};

export const env = (name: string) => Deno.env.get(name);

const url = env("SUPABASE_URL")!;
const secrets = env("SUPABASE_SECRET_KEYS");
const key: string = (secrets && JSON.parse(secrets).default) || env("SUPABASE_SERVICE_ROLE_KEY")!;

/** Calls a database function in PADDIE's schema with the service key. */
export function rpc(name: string, body: unknown) {
  const headers: Record<string, string> = { apikey: key, "content-type": "application/json", "content-profile": "paddie", "accept-profile": "paddie" };
  // Older service_role keys are JWTs and must also be sent as a bearer token.
  if (key.startsWith("eyJ")) headers.authorization = `Bearer ${key}`;
  return fetch(`${url}/rest/v1/rpc/${name}`, { method: "POST", headers, body: JSON.stringify(body) });
}

export async function call(name: string, body: unknown): Promise<unknown> {
  const response = await rpc(name, body);
  if (!response.ok) throw new Error(`${name} failed: ${response.status} ${await response.text()}`);
  return response.status === 204 ? null : response.json();
}

export const resolve: Resolve = async (host) => {
  // A runtime without DNS lookups leaves the name checks as the guard.
  const found = await Promise.allSettled([Deno.resolveDns(host, "A"), Deno.resolveDns(host, "AAAA")]);
  const addresses = found.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  return addresses.length ? addresses : null;
};
