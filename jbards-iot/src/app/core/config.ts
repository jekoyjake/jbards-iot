/**
 * Build-time server connection: the Supabase project behind JBards IoT.
 * url      the project URL
 * anonKey  the publishable key. It is public by design: Row Level Security,
 *          App Keys and board tokens protect the data.
 * Leave both empty to start in Demo mode.
 */
export const SUPABASE_DEFAULTS = {
  url: 'https://zugvkbauoxvyqzbecmlt.supabase.co',
  anonKey: 'sb_publishable_D4sRyK7EwBfFhiV5xfsTaQ_YrRESLCH',
};
