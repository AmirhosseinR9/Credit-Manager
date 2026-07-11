import { createClient } from '@supabase/supabase-js';

// ---------------------------------------------------------------------
// IMPORTANT — REPLACE THESE TWO VALUES WITH YOUR OWN PROJECT'S VALUES
// Find them in: Supabase Dashboard > Project Settings > API
// Use the "Project URL" and the "anon public" key (NEVER the service_role key)
//
// NOTE: In your previous file, SUPABASE_ANON_KEY was accidentally set
// to the same value as SUPABASE_URL. That would have made every
// Supabase request fail. Make sure SUPABASE_ANON_KEY below is the
// long "anon public" API key (starts with "eyJ..."), NOT a URL.
// ---------------------------------------------------------------------
const SUPABASE_URL = 'https://YOUR-PROJECT-REF.supabase.co';
const SUPABASE_ANON_KEY = 'PASTE-YOUR-ANON-PUBLIC-KEY-HERE';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: false,
  },
});
