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

// App collection -> table name (orders, transactions, customers, ledger, audit, snapshots & outbox are not stored in Supabase)
export const TABLES = {
  products: 'products', units: 'units', locations: 'locations', priceHistory: 'price_history',
};
export const rowId = (x) => String(x.id ?? x.day);

// Public image bucket (watermarked shop images). Admins upload; anyone can view by URL.
export const IMAGE_BUCKET = 'shop-images';
// Images are public, so the device-only preview (VITE_SUPABASE_URL=off) still loads them from the live project.
export const IMAGE_BASE = `${url === 'off' ? DEFAULT_URL : url}/storage/v1/object/public/${IMAGE_BUCKET}`;

/** Upload one image to the public bucket (admin session required). Returns its public URL. */
export async function uploadImage(path, file) {
  const { error } = await supabase.storage.from(IMAGE_BUCKET).upload(path, file, { upsert: true, cacheControl: '31536000', contentType: file.type || 'image/webp' });
  if (error) throw new Error(`${path}: ${error.message}`);
  return `${IMAGE_BASE}/${path}`;
}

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
