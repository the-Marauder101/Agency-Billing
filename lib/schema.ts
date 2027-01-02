/** Postgres schema holding this business's tables. Businesses sharing a Supabase project each have their own. */
export const DB_SCHEMA = process.env.SUPABASE_SCHEMA?.trim() || "public";
