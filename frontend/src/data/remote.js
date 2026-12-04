// Supabase connection + Square backend helpers.
// Products, locations, price_history, and settings live in Supabase;
// units (inventory), holds, checkouts, and transactions are routed to Square (/api/square/*).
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

// App collection -> Supabase table name (units, orders & transactions are managed by Square)
export const TABLES = {
  products: 'products', locations: 'locations', priceHistory: 'price_history',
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

function squareBase(baseUrl) {
  if (baseUrl) return baseUrl.replace(/\/$/, '');
  return supabase ? `${url.replace(/\/$/, '')}/functions/v1/square` : '/api/square';
}

async function squareHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.apikey = key;
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    if (data?.session?.access_token) headers.Authorization = `Bearer ${data.session.access_token}`;
  }
  return headers;
}

export async function fetchSquareInventory({ admin = false, baseUrl } = {}) {
  const res = await fetch(`${squareBase(baseUrl)}/inventory${admin ? '?admin=1' : ''}`, {
    headers: await squareHeaders(),
  });
  if (res.status === 501) return null; // Square secrets not configured yet
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Could not load Square inventory');
  }
  const data = await res.json();
  return data.units || [];
}

export async function pushSquareUnits(units, { baseUrl } = {}) {
  if (!units?.length) return;
  const res = await fetch(`${squareBase(baseUrl)}/inventory`, {
    method: 'POST',
    headers: await squareHeaders(),
    body: JSON.stringify({ action: 'upsert', units }),
  });
  if (res.status === 501) return;
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Could not sync units to Square');
  }
}

export async function createSquareCheckout(payload, { baseUrl } = {}) {
  const res = await fetch(`${squareBase(baseUrl)}/checkout`, {
    method: 'POST',
    headers: await squareHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not start Square checkout');
  return data;
}

export async function recordSquareOrder(payload, { baseUrl } = {}) {
  const res = await fetch(`${squareBase(baseUrl)}/orders`, {
    method: 'POST',
    headers: await squareHeaders(),
    body: JSON.stringify(payload),
  });
  if (res.status === 501) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not record order in Square');
  return data;
}
