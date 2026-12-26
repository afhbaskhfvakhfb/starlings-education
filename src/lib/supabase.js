import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

/** True once the Supabase env vars are set (in .env locally, in Vercel for production). */
export const isConfigured = Boolean(url && anonKey);

/** The Supabase client, or null if the site isn't connected to Supabase yet. */
export const supabase = isConfigured
  ? createClient(url, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  : null;
