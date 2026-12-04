// Supabase connection. The URL and publishable key are public by design (they only
// allow what the row-level security in supabase/schema.sql permits), so they can
// ship in the browser. Override per environment with VITE_SUPABASE_URL and
// VITE_SUPABASE_PUBLISHABLE_KEY; set VITE_SUPABASE_URL=off to run on this device only.
import { createClient } from '@supabase/supabase-js';

const DEFAULT_URL = 'https://kuqqjucpswxhmwqmrdjl.supabase.co';
const DEFAULT_KEY = 'sb_publishable_soKZgDNcYBo8FuEEDFx0Pg_K1Lj-wEi';

const env = import.meta.env || {};
const url = env.VITE_SUPABASE_URL || DEFAULT_URL;
const key = env.VITE_SUPABASE_PUBLISHABLE_KEY || DEFAULT_KEY;
// The single-file preview build always runs on sample data in the browser.
const enabled = env.MODE !== 'single' && url !== 'off' && !!key;

export const supabase = enabled
  ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'daybreak-auth' } })
  : null;

// App collection -> table name
export const TABLES = {
  products: 'products', units: 'units', locations: 'locations', customers: 'customers', ledger: 'ledger',
  transactions: 'transactions', orders: 'orders', audit: 'audit', priceHistory: 'price_history',
  snapshots: 'snapshots', outbox: 'outbox',
};
export const rowId = (x) => String(x.id ?? x.day);

export async function fetchAll(table) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select('data').range(from, from + 999);
    if (error) throw error;
    out.push(...data.map((r) => r.data));
    if (data.length < 1000) return out;
  }
}

export async function rpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message || 'Something went wrong. Please try again.');
  return data;
}
