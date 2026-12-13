/** A random public write key. */
export function newWriteKey(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return `pk_live_${Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("")}`;
}
