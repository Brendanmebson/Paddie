// Deploy webhooks from GitHub, Vercel and Netlify. Nothing is read before the signature is checked.
// Kept free of Deno so it can be tested.

export type Provider = "github" | "vercel" | "netlify";
export type Deployment = {
  id: string;
  status: "building" | "succeeded" | "failed" | "cancelled";
  environment?: string;
  commit?: string;
  branch?: string;
  url?: string;
};

export type Deps = {
  secretFor: (connection: string) => Promise<{ provider: Provider; secret: string } | null>;
  record: (connection: string, deployment: Deployment | null) => Promise<void>;
};

const encoder = new TextEncoder();

async function hmac(secret: string, data: string, hash: "SHA-1" | "SHA-256") {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(data)));
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Compares without stopping at the first difference. */
function same(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return diff === 0;
}

export async function signed(provider: Provider, secret: string, headers: Headers, body: string): Promise<boolean> {
  if (provider === "github") return same(headers.get("x-hub-signature-256") ?? "", `sha256=${hex(await hmac(secret, body, "SHA-256"))}`);
  if (provider === "vercel") return same(headers.get("x-vercel-signature") ?? "", hex(await hmac(secret, body, "SHA-1")));
  // Netlify sends a JWS whose claims carry the hash of the body.
  const [head, claims, signature] = (headers.get("x-webhook-signature") ?? "").split(".");
  if (!head || !claims || !signature) return false;
  if (!same(signature, base64url(await hmac(secret, `${head}.${claims}`, "SHA-256")))) return false;
  try {
    const decode = (part: string) => JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    const { iss, sha256 } = decode(claims);
    const digest = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(body))));
    return decode(head).alg === "HS256" && iss === "netlify" && same(String(sha256), digest);
  } catch {
    return false;
  }
}

type Json = Record<string, any> | undefined;
const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
const web = (value: unknown) => {
  const url = text(value);
  return url && (url.startsWith("http") ? url : `https://${url}`);
};

const GITHUB_STATE: Record<string, Deployment["status"]> = {
  pending: "building", queued: "building", in_progress: "building", success: "succeeded", failure: "failed", error: "failed",
};

function fromGithub(event: string | null, body: Json): Deployment | null {
  if (event === "deployment_status") {
    const status = GITHUB_STATE[body?.deployment_status?.state];
    if (!status || !body?.deployment?.id) return null;
    return {
      id: `deployment-${body.deployment.id}`,
      status,
      environment: text(body.deployment_status.environment) ?? text(body.deployment.environment),
      commit: text(body.deployment.sha),
      branch: text(body.deployment.ref),
      url: web(body.deployment_status.environment_url || body.deployment_status.log_url || body.deployment_status.target_url),
    };
  }
  // A failed Actions run is a failed build. Runs that pass are not deploys, so they are not recorded.
  const run = body?.workflow_run;
  if (event === "workflow_run" && run?.id && body?.action === "completed" && run.conclusion === "failure") {
    return { id: `run-${run.id}-${run.run_attempt ?? 1}`, status: "failed", environment: "CI", commit: text(run.head_sha), branch: text(run.head_branch), url: web(run.html_url) };
  }
  return null;
}

const VERCEL_STATE: Record<string, Deployment["status"]> = {
  "deployment.created": "building", "deployment.succeeded": "succeeded", "deployment.ready": "succeeded",
  "deployment.error": "failed", "deployment.canceled": "cancelled",
};

function fromVercel(body: Json): Deployment | null {
  const status = VERCEL_STATE[body?.type];
  const deployment = body?.payload?.deployment;
  if (!status || !deployment?.id) return null;
  // Vercel does not document the git keys, so whichever host's are there is used.
  const meta = deployment.meta ?? {};
  return {
    id: String(deployment.id),
    status,
    environment: body!.payload.target === "production" ? "Production" : "Preview",
    commit: text(meta.githubCommitSha ?? meta.gitlabCommitSha ?? meta.bitbucketCommitSha),
    branch: text(meta.githubCommitRef ?? meta.gitlabCommitRef ?? meta.bitbucketCommitRef),
    url: web(deployment.url),
  };
}

function fromNetlify(body: Json): Deployment | null {
  if (!body?.id || !body.state) return null;
  const status = body.state === "ready" ? "succeeded" : body.state === "error" ? "failed" : "building";
  return {
    id: String(body.id),
    status,
    environment: body.context === "production" ? "Production" : text(body.context),
    commit: text(body.commit_ref),
    branch: text(body.branch),
    url: web(body.deploy_ssl_url ?? body.ssl_url),
  };
}

const MAX_BYTES = 1_000_000;

export const createHandler = (deps: Deps) => async (request: Request): Promise<Response> => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const connection = new URL(request.url).searchParams.get("c") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(connection)) return new Response(null, { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return new Response(null, { status: 413 });
  const body = await request.text();
  if (body.length > MAX_BYTES) return new Response(null, { status: 413 });

  const found = await deps.secretFor(connection);
  // An unknown connection gets the same answer as a bad signature.
  if (!found || !(await signed(found.provider, found.secret, request.headers, body))) return new Response(null, { status: 401 });

  let json: Json;
  try {
    json = JSON.parse(body);
  } catch {
    // GitHub can also send forms. The signature was good, so say what is wrong.
    return new Response("Set the content type to application/json.", { status: 415 });
  }
  const deployment = found.provider === "github" ? fromGithub(request.headers.get("x-github-event"), json)
    : found.provider === "vercel" ? fromVercel(json) : fromNetlify(json);
  await deps.record(connection, deployment);
  return new Response(null, { status: 204 });
};
