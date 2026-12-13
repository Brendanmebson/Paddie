import { isLogoId, LOGO_SOURCES } from "@/lib/logos";

const DAY = 86_400;
// An empty answer makes the image fall back to its initial, without logging an error.
const none = () => new Response(null, { status: 204 });

/** Serves company icons from this origin: several of them refuse to be embedded by other sites. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isLogoId(id)) return new Response(null, { status: 404 });
  try {
    const upstream = await fetch(LOGO_SOURCES[id], { signal: AbortSignal.timeout(4000), next: { revalidate: DAY } });
    const type = upstream.headers.get("content-type") ?? "";
    // SVG can carry script, so it is never served from this origin.
    if (!upstream.ok || !type.startsWith("image/") || type.includes("svg")) return none();
    return new Response(await upstream.arrayBuffer(), {
      headers: { "Content-Type": type, "Cache-Control": `public, max-age=${DAY}`, "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return none();
  }
}
