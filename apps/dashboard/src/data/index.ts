// The single switch point between seed data and Supabase.
import { LIVE } from "@/lib/supabase/env";
import { seedSource } from "./seed/source";
import type { DataSource } from "./source";
import { supabaseSource } from "./supabase/source";

export const dataSource: DataSource = LIVE ? supabaseSource : seedSource;
