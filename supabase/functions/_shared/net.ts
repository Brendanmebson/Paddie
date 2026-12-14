// Guards for requests to addresses that people type in: only public hosts.

/** The IP addresses a host name points to, or null when that cannot be looked up here. */
export type Resolve = (host: string) => Promise<string[] | null>;

const PRIVATE = [
  /^0\./, /^10\./, /^127\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^(::1?$|f[cd]|fe[89ab])/i, /^::ffff:/i,
];

/** Null when the address is safe to request: a public host name with nothing private behind it. */
export async function unsafeAddress(target: string, resolve: Resolve, protocols: readonly string[] = ["https:"]): Promise<string | null> {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return "That is not a web address.";
  }
  const host = url.hostname.toLowerCase();
  if (!protocols.includes(url.protocol) || url.username || url.password) {
    return `Only plain ${protocols.map((p) => p.slice(0, -1)).join(" or ")} addresses are allowed.`;
  }
  if (/^[\d.]+$/.test(host) || host.startsWith("[") || !host.includes(".") || /\.(local|internal|localhost)\.?$/.test(host)) {
    return "A public host name is needed.";
  }
  const addresses = await resolve(host);
  if (addresses?.some((a) => PRIVATE.some((range) => range.test(a)))) return "That host points to a private address.";
  return null;
}
