import type Stripe from "npm:stripe@23.4.0";
import type { OrderStatus, Store } from "./store.ts";

/**
 * Record the result of a Checkout Session. Stripe asks for this to be safe to run many times,
 * even at once: the webhook calls it, and so does the confirmation page in case it loads first.
 * It reads the session from Stripe rather than trusting the caller.
 * Returns null for sessions that did not come from this store.
 */
export async function fulfilSession(stripe: Stripe, store: Store, sessionId: string): Promise<OrderStatus | null> {
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  const orderId = session.metadata?.order_id;
  if (!orderId) return null;

  if (session.status === "expired") return await store.settle(orderId, "expired");
  if (session.status !== "complete") return "pending";
  if (session.payment_status === "unpaid") return await store.settle(orderId, "processing");

  const paymentIntentId = typeof session.payment_intent === "string"
    ? session.payment_intent
    : session.payment_intent?.id;
  const shipping = session.collected_information?.shipping_details;
  const status = await store.settle(orderId, "paid", {
    paymentIntentId,
    amountTotal: session.amount_total,
    customer: {
      name: shipping?.name ?? session.customer_details?.name ?? null,
      email: session.customer_details?.email ?? null,
      phone: session.customer_details?.phone ?? null,
      address: shipping?.address ?? null,
    },
  });
  if (status !== "refund_due") return status;

  // The last copy was sold in person while the shopper was paying. The idempotency key
  // means a retry after a failure cannot refund twice.
  const refund = await stripe.refunds.create(
    { payment_intent: paymentIntentId, metadata: { order_id: orderId, reason: "sold_out" } },
    { idempotencyKey: `refund-${orderId}` },
  );
  if (refund.status === "failed" || refund.status === "canceled") {
    throw new Error(`Refund for order ${orderId} is ${refund.status}`);
  }
  return await store.settle(orderId, "refunded", { refundedAmount: refund.amount });
}
