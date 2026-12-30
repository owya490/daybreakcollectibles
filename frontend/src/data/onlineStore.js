// Cards sold online from the inventory database, through its public Edge Functions
// (see inventory/supabase/functions). Prices and stock shown here are for display only: the
// database decides both again at checkout.
import { itemPhotoUrl } from './itemPhotos.js';
import { describeGuard, guardsFor } from './guards.js';

const env = import.meta.env || {};
const FUNCTIONS = env.VITE_ONLINE_STORE_URL || 'https://mnoofbxcmnzddnuyvrtr.supabase.co/functions/v1';
const enabled = env.MODE !== 'single' && FUNCTIONS !== 'off';
const LIVE_LIST = `${FUNCTIONS}/storefront`;
const CACHED_LIST = env.PROD ? '/api/storefront' : LIVE_LIST;
const BAG_KEY = 'daybreak-stripe-checkout';

async function request(url, options) {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error || 'The online store is unavailable. Please try again.');
  return body;
}

const languages = { JP: 'Japanese', CN: 'Chinese (Simplified)', TW: 'Chinese (Traditional)', KR: 'Korean' };

function typeOf(row) {
  if (row.grade) return 'slab';
  if (/guard/i.test(row.category)) return 'guard';
  return /sealed/i.test(row.category) ? 'sealed' : 'single';
}

/** A set has no card details of its own, so use whatever all of its pieces share. */
function describeSet(row, pieces) {
  const shared = (key) => (pieces.every((piece) => piece[key] === pieces[0][key]) ? pieces[0][key] : '');
  return {
    ...row,
    set_name: shared('set_name'),
    grader: shared('grader'),
    grade: shared('grade'),
    photos: row.photos?.length ? row.photos : [...new Set(pieces.map((piece) => piece.photo).filter(Boolean))],
  };
}

/** Shape an inventory row like the catalogue records the shop already knows how to show. */
export function toListing(row) {
  const pieces = row.pieces ?? [];
  const ownPhotos = Boolean(row.photos?.length);
  if (pieces.length) row = describeSet(row, pieces);
  const type = pieces.length ? typeOf(pieces[0]) : typeOf(row);
  const graded = row.grade ? ` ${row.grader} ${row.grade}` : '';
  // The inventory name ends with the number and grade, which the shop shows separately.
  let name = row.name;
  for (const ending of [graded, row.card_number && ` ${row.card_number}`]) {
    if (ending && name.endsWith(ending)) name = name.slice(0, -ending.length);
  }
  const product = {
    id: `inventory-${row.id}`,
    type,
    name,
    set: row.set_name,
    number: row.card_number,
    rarity: row.rarity,
    variant: row.variant === 'Normal' ? '' : row.variant,
    language: languages[/\((JP|CN|TW|KR)\)/.exec(row.name)?.[1]] || '',
    images: (row.photos ?? []).map((path) => ({ url: itemPhotoUrl(path) })),
    compatibleGuardIds: guardsFor(row),
    ...(type === 'guard' && describeGuard(row)),
  };
  const unit = {
    id: row.id,
    productId: product.id,
    online: true,
    sku: row.sku,
    pieces,
    // Borders of a guard share a product, so each keeps its own name, border and photo.
    ...(type === 'guard' && { label: row.name, variant: row.variant, colour: row.variant, images: product.images }),
    // Sealed products, guards and whole sets are photographed on white; cards and slabs are cropped to their edge.
    photo: product.images.length && (type === 'sealed' || type === 'guard' || (pieces.length && ownPhotos) ? 'on-white' : 'cropped'),
    ask: row.unit_amount == null ? null : row.unit_amount / 100, // null: price on request, not for sale online
    qty: row.available,
    status: 'available',
    published: true,
    grader: row.grader,
    grade: row.grade,
    cert: row.cert,
    condition: type !== 'single' ? '' : row.condition,
    createdAt: row.created_at,
  };
  return { product, unit };
}

/** How many ways a guard can catch the light (.light-0 and up in store.css). */
export const LIGHTS = 3;

/** Take turns, newest first as the shop lists them, so guards side by side are lit differently. */
export function shareLight(listings) {
  const designs = new Map();
  const guards = listings.filter((l) => l.product.type === 'guard').sort((a, b) => new Date(b.unit.createdAt) - new Date(a.unit.createdAt));
  for (const { product, unit } of guards) {
    if (!designs.has(product.id)) designs.set(product.id, designs.size % LIGHTS);
    unit.light = designs.get(product.id);
  }
}

/** Everything for sale. `fresh` skips the shared cache, for just after a shopper's own stock changes. */
export async function fetchOnlineStore({ fresh = false } = {}) {
  if (!enabled) return null;
  const listings = [];
  for (let page = 0; ; page++) {
    const body = await request(`${fresh ? LIVE_LIST : CACHED_LIST}?page=${page}&unpriced=1`, fresh ? { cache: 'no-store' } : undefined);
    listings.push(...body.listings.map(toListing));
    if (!body.hasMore) {
      shareLight(listings);
      return {
        isOpen: body.store.is_open,
        notice: body.store.notice,
        shippingRates: body.shippingRates,
        products: listings.map((l) => l.product),
        units: listings.map((l) => l.unit),
      };
    }
  }
}

const checkout = (method, body) =>
  request(`${FUNCTIONS}/checkout`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// The checkout in progress is remembered so it can be released if the shopper comes back.
export function pendingCheckout() {
  try { return JSON.parse(localStorage.getItem(BAG_KEY)); } catch { return null; }
}
const remember = (value) => {
  try {
    if (value) localStorage.setItem(BAG_KEY, JSON.stringify(value));
    else localStorage.removeItem(BAG_KEY);
  } catch { /* storage unavailable: the hold still expires by itself */ }
};
export const forgetCheckout = () => remember(null);

/** Reserve the items and get the address of Stripe's payment page. */
export async function startCheckout(items, shippingRate) {
  const checkoutKey = crypto.randomUUID();
  remember({ checkoutKey, itemIds: items.map((i) => i.itemId) });
  const { url } = await checkout('POST', { checkoutKey, items, shippingRate });
  return url;
}

/** Give back stock held by an unfinished checkout. Returns its status, or null if there was none. */
export async function releaseCheckout() {
  const pending = pendingCheckout();
  if (!pending) return null;
  const { status } = await checkout('DELETE', { checkoutKey: pending.checkoutKey });
  forgetCheckout();
  return { status, itemIds: pending.itemIds };
}

export const fetchReceipt = (sessionId) =>
  request(`${FUNCTIONS}/checkout?session_id=${encodeURIComponent(sessionId)}`, { cache: 'no-store' });
