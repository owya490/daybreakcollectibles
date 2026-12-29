# Selling the inventory online

Cards in the inventory sell on the shop through Stripe Checkout. The inventory database is the only place that decides price and stock.

## What is for sale

A card is listed when all of these are true:

- it is in stock
- its sale price is higher than its cost
- it is not set aside for a card show

Making a label for a show sets that many copies aside. They go back online when someone chooses "Put back online" on the show. The store also has an open/closed switch and an announcement under Settings.

The online price is the sale price plus Stripe's domestic card fee, rounded up to the cent (`online_price`). Everyone sees that one price from the start. It is not added at checkout, because card surcharges have been banned in Australia since 1 October 2026. The rate is in `online_store.fee_rate` and `fee_fixed`. International cards and Afterpay cost more than this covers.

## How a purchase works

1. The shop reads listings from the `storefront` function, through a 15 second cache in `frontend/api/storefront.js`.
2. `checkout` calls `begin_online_order`, which locks the items, checks price and stock, and holds the copies. It then opens a Stripe Checkout page. The browser never sends a price.
3. Stripe calls `stripe-webhook`. `settle_online_order` records the sale and takes the stock in one transaction. Repeated events change nothing.
4. If the shopper leaves or the page expires, the hold ends. If a card sold elsewhere before the payment arrived, the order is refunded in full.

## Setting it up

Do these in order, in Stripe test mode first. `/inventory` on this branch needs the migrations, so apply them before running it.

1. Apply the `daybreak-inventory` migrations that the project does not have yet, in order. As of 30 December 2026 those are `20261229055000_simplify_inventory_schema` and the four `20261230…` files. `…090000` limits the data to the accounts in `staff`.
2. Turn off public sign-ups in that project's Auth settings.
3. Create a Stripe restricted key with write access to Checkout Sessions and Refunds, and nothing else.
4. In Stripe, add a webhook to `https://mnoofbxcmnzddnuyvrtr.supabase.co/functions/v1/stripe-webhook` with these events:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
   - `charge.refunded`
5. Set these Supabase function secrets: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `SITE_URL` (the shop's address, without a trailing slash).
6. From `inventory/`, deploy the functions: `supabase functions deploy storefront checkout stripe-webhook`.
7. Check the rates in `online_shipping_rates`, deploy the shop, then open the store under Settings.

`VITE_ONLINE_STORE_URL` points the shop at another project, or `off` turns online cards off.

Before going live, buy something in test mode with Stripe's test card, leave a checkout halfway, and refund an order.

## Refunds

Refund in the Stripe dashboard. The order then shows as refunded under Sales. Void its sale there to put the card back in stock.

## Where to start reviewing

- `supabase/migrations/20261230100000_online_store.sql`: pricing, holds and orders
- `supabase/functions/`: the three functions
- `online-store.test.mjs` and `stripe.test.mjs`: overselling, expiry, refunds, show holds and access
- `frontend/src/data/onlineStore.js` and `frontend/src/store/StripeCheckout.jsx`: the shop's side
