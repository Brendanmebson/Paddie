export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";

/** True when the dashboard signs people in and reads real data. Otherwise it shows the demo. */
export const LIVE = Boolean(SUPABASE_URL && SUPABASE_KEY) && process.env.NEXT_PUBLIC_PADDIE_DEMO !== "1";
