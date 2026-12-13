import { createBrowserClient } from "@supabase/ssr";
import { SUPABASE_KEY, SUPABASE_URL } from "./env";

export const supabase = () => createBrowserClient(SUPABASE_URL, SUPABASE_KEY, { db: { schema: "paddie" } });
