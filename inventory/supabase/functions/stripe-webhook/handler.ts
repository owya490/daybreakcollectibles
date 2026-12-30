import type Stripe from "npm:stripe@23.4.0";
import { fulfilSession } from "../_shared/fulfilment.ts";
import { json } from "../_shared/http.ts";
import type { Store } from "../_shared/store.ts";

interface Deps {
  stripe: Stripe;
  store: Store;
  webhookSecret: string;
  cryptoProvider: Stripe.CryptoProvider;
}

/** The events to enable on the endpoint in Stripe. Anything else is acknowledged and ignored. */
async function handleEvent(event: Stripe.Event, { stripe, store }: Deps) {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.expired":
      await fulfilSession(stripe, store, event.data.object.id);
      break;

    case "checkout.session.async_payment_failed": {
      const orderId = event.data.object.metadata?.order_id;
      if (orderId) await store.settle(orderId, "failed");
      break;
    }

    // Refunds made in the Stripe Dashboard. The sale and stock are left for staff to decide.
    case "charge.refunded": {
      const { payment_intent, amount_refunded } = event.data.object;
      const id = typeof payment_intent === "string" ? payment_intent : payment_intent?.id;
      const order = id ? await store.findOrder("stripe_payment_intent_id", id) : null;
      if (order) await store.settle(order.id, "refunded", { refundedAmount: amount_refunded });
      break;
    }
  }
}

export async function handleWebhook(req: Request, deps: Deps) {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const signature = req.headers.get("stripe-signature") ?? "";
  const body = await req.text(); // the signature covers the exact bytes sent

  let event: Stripe.Event;
  try {
    event = await deps.stripe.webhooks.constructEventAsync(
      body, signature, deps.webhookSecret, undefined, deps.cryptoProvider,
    );
  } catch {
    return json({ error: "Invalid signature" }, 400);
  }

  // Errors escape to serve(), which answers 500 so that Stripe delivers the event again.
  await handleEvent(event, deps);
  return json({ received: true });
}
