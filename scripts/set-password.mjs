// Gives an existing account a password, for accounts made before sign-in used passwords: pnpm user:password
// The password belongs to the Supabase account, so other apps sharing the project see it too.
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

try {
  process.loadEnvFile(new URL("../.env", import.meta.url));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SECRET_KEY: secret } = process.env;
if (!url || !secret) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY in .env first.");

let hidden = false;
const output = new Writable({
  write(chunk, _, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  },
});
const terminal = createInterface({ input: process.stdin, output, terminal: true });
const email = (await terminal.question("Email: ")).trim().toLowerCase();
process.stdout.write("New password (hidden, at least 8 characters): ");
hidden = true;
const password = await terminal.question("");
terminal.close();
process.stdout.write("\n");
if (password.length < 8) throw new Error("That password is too short.");

const admin = async (path, options) => {
  const response = await fetch(`${url}/auth/v1/admin/${path}`, {
    ...options,
    headers: { apikey: secret, authorization: `Bearer ${secret}`, "content-type": "application/json" },
  });
  if (!response.ok) throw new Error(`Supabase answered ${response.status}.`);
  return response.json();
};

let user;
for (let page = 1; !user; page++) {
  const { users } = await admin(`users?page=${page}&per_page=200`);
  if (!users.length) throw new Error("No account has that email. Create one from the sign-in screen.");
  user = users.find((u) => u.email?.toLowerCase() === email);
}
await admin(`users/${user.id}`, { method: "PUT", body: JSON.stringify({ password }) });
console.log("Password set. Sign in with it on the dashboard.");
