import type { NewProject } from "@/data/types";

export type ProjectForm = { name: string; domain: string; timezone: string; currency: string; origins: string };
export type ProjectErrors = Partial<Record<keyof ProjectForm, string>>;

const DOMAIN = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function normalizeDomain(input: string): string {
  return input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
}

export function isValidOrigin(input: string): boolean {
  try {
    const url = new URL(input);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return false;
    return url.origin === input && (local || DOMAIN.test(url.hostname));
  } catch {
    return false;
  }
}

export function splitOrigins(input: string): string[] {
  return [...new Set(input.split(/[\s,]+/).map((o) => o.trim().replace(/\/$/, "").toLowerCase()).filter(Boolean))];
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone.length > 0;
  } catch {
    return false;
  }
}

export function validateProject(
  form: ProjectForm,
  existingDomains: readonly string[],
): { ok: true; value: NewProject } | { ok: false; errors: ProjectErrors } {
  const errors: ProjectErrors = {};
  const name = form.name.trim();
  const domain = normalizeDomain(form.domain);
  const currency = form.currency.trim().toUpperCase();
  const allowedOrigins = splitOrigins(form.origins);
  const invalid = allowedOrigins.filter((o) => !isValidOrigin(o));

  if (!name) errors.name = "Enter a project name.";
  else if (name.length > 60) errors.name = "Keep the name to 60 characters or fewer.";
  if (!domain) errors.domain = "Enter the site's domain.";
  else if (!DOMAIN.test(domain)) errors.domain = "Enter a domain such as example.com, without a path.";
  else if (existingDomains.includes(domain)) errors.domain = "A project already uses this domain.";
  if (!isValidTimeZone(form.timezone)) errors.timezone = "Choose a time zone.";
  if (!/^[A-Z]{3}$/.test(currency)) errors.currency = "Use a three-letter currency code, such as USD.";
  if (allowedOrigins.length === 0) errors.origins = "Add at least one origin.";
  else if (invalid.length) errors.origins = `Not a valid origin: ${invalid.join(", ")}. Use the form https://example.com.`;

  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { name, domain, timezone: form.timezone, currency, allowedOrigins } };
}
