import { json } from "../_shared/http.ts";
import type { Store } from "../_shared/store.ts";

const PAGE_SIZE = 500;

/**
 * GET ?page=0 -> what is for sale, at the price the shopper pays. Costs and list prices stay private.
 * &unpriced=1 adds stock without a price (unit_amount null), for shops that can show "Price on request".
 */
export async function handleStorefront(req: Request, { store }: { store: Store }) {
  if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
  const query = new URL(req.url).searchParams;
  const page = Number(query.get("page") ?? 0);
  if (!Number.isInteger(page) || page < 0 || page > 1000) return json({ error: "Invalid page" }, 400);

  const [status, shippingRates, listings] = await Promise.all([
    store.status(),
    store.shippingRates(),
    // One extra row shows whether there is another page.
    store.listings(page * PAGE_SIZE, (page + 1) * PAGE_SIZE, query.get("unpriced") === "1"),
  ]);
  return json(
    { store: status, shippingRates, listings: listings.slice(0, PAGE_SIZE), hasMore: listings.length > PAGE_SIZE },
    200,
    { "Cache-Control": "public, max-age=15" },
  );
}
