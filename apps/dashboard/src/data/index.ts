// The single switch point between seed data and Supabase.
import { seedSource } from "./seed/source";
import type { DataSource } from "./source";

export const dataSource: DataSource = seedSource;
