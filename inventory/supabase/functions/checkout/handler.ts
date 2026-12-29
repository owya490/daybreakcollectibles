import type Stripe from "npm:stripe@23.4.0";
import { fulfilSession } from "../_shared/fulfilment.ts";
import { json, ShopperError } from "../_shared/http.ts";
import type { Order, Store } from "../_shared/store.ts";

interface Deps {
  stripe: Stripe;
  store: Store;
  siteUrl: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{10,200}$/;

/** Everything here comes from the saved order, so repeating a request sends Stripe identical details. */
export function sessionParams(order: Order, siteUrl: string): Stripe.Checkout.SessionCreateParams {
  const metadata = { order_id: order.id, order_number: String(order.number) };
  return {
    mode: "payment",
    line_items: order.items.map((line) => ({
      quantity: line.qty,
      price_data: {
        currency: "aud",
        unit_amount: line.unit_amount,
        product_data: { name: line.name, metadata: { item_id: line.item_id ?? "", sku: line.sku } },
      },
    })),
    shipping_options: [{
      shipping_rate_data: {
        type: "fixed_amount",
        display_name: order.shipping_name,
        fixed_amount: { amount: order.shipping_amount, currency: "aud" },
      },
    }],
    ...(order.needs_address ? { shipping_address_collection: { allowed_countries: ["AU"] } } : {}),
    phone_number_collection: { enabled: true },
    client_reference_id: order.id,
    metadata,
    payment_intent_data: { description: `Daybreak order ${order.number}`, metadata },
    expires_at: Math.floor(new Date(order.session_expires_at).getTime() / 1000),
    success_url: `${siteUrl}/order-confirmed?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${siteUrl}/checkout`,
  };
}

/** POST { checkoutKey, items: [{ itemId, qty }], shippingRate } -> reserve stock and open a Stripe page. */
async function startCheckout(req: Request, { stripe, store, siteUrl }: Deps) {
  const body = await req.json().catch(() => null);
  const items = body?.items;
  const valid = UUID.test(body?.checkoutKey) && typeof body.shippingRate === "string" &&
    Array.isArray(items) && items.length > 0 && items.length <= 20 &&
    items.every((i) => UUID.test(i?.itemId) && Number.isInteger(i.qty) && i.qty > 0 && i.qty <= 99);
  if (!valid) throw new ShopperError("Check your bag and try again.", 400);

  const orderId = await store.beginOrder(body.checkoutKey, items, body.shippingRate);
  const order = await store.findOrder("id", orderId);
  if (!order) throw new Error(`Order ${orderId} vanished`);

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create(sessionParams(order, siteUrl), {
      idempotencyKey: `checkout-${order.id}`,
    });
  } catch (error) {
    await store.settle(order.id, "expired"); // free the stock straight away
    throw error;
  }
  await store.attachSession(order.id, session.id);
  return json({ url: session.url, expiresAt: order.session_expires_at });
}

/** DELETE { checkoutKey } -> the shopper went back to change their bag, so free the stock. */
async function cancelCheckout(req: Request, { stripe, store }: Deps) {
  const { checkoutKey } = await req.json().catch(() => ({}));
  if (!UUID.test(checkoutKey)) throw new ShopperError("Unknown checkout.", 400);
  const order = await store.findOrder("checkout_key", checkoutKey);
  if (!order) return json({ status: "expired" });
  if (order.status !== "pending" || !order.stripe_session_id) return json({ status: order.status });

  // Close it at Stripe first: stock must never be freed while the page can still take payment.
  // Stripe refuses if it was just paid or has expired, and then the session itself has the answer.
  await stripe.checkout.sessions.expire(order.stripe_session_id).catch(() => null);
  return json({ status: await fulfilSession(stripe, store, order.stripe_session_id) });
}

/** GET ?session_id=cs_... -> the confirmation page. Holds no personal details. */
async function readReceipt(req: Request, { stripe, store }: Deps) {
  const sessionId = new URL(req.url).searchParams.get("session_id") ?? "";
  if (!SESSION_ID.test(sessionId)) throw new ShopperError("Order not found.", 404);
  const order = await store.findOrder("stripe_session_id", sessionId);
  if (!order) throw new ShopperError("Order not found.", 404);
  const waiting = order.status === "pending" || order.status === "processing";
  const status = waiting ? await fulfilSession(stripe, store, sessionId) : order.status;
  return json({
    number: order.number,
    status,
    items: order.items.map(({ name, qty, unit_amount }) => ({ name, qty, unit_amount })),
    shipping_name: order.shipping_name,
    shipping_amount: order.shipping_amount,
    total_amount: order.total_amount,
  });
}

export async function handleCheckout(req: Request, deps: Deps) {
  if (req.method === "POST") return await startCheckout(req, deps);
  if (req.method === "DELETE") return await cancelCheckout(req, deps);
  if (req.method === "GET") return await readReceipt(req, deps);
  return json({ error: "Method not allowed" }, 405);
}
