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

1. Stock with no price shows as "Price on request" and cannot be bought; checkout only sells stock priced above cost.
   The shop reads listings from the `storefront` function, through a 15 second cache in `frontend/api/storefront.js`.
2. `checkout` calls `begin_online_order`, which locks the items, checks price and stock, and holds the copies. It then opens a Stripe Checkout page. The browser never sends a price.
3. Stripe calls `stripe-webhook`. `settle_online_order` records the sale and takes the stock in one transaction. Repeated events change nothing.
4. If the shopper leaves or the page expires, the hold ends. If a card sold elsewhere before the payment arrived, the order is refunded in full.

## Setting it up

The database is ready. On 30 December 2026 every migration in `supabase/migrations`, up to `20261230130000_price_on_request`, was applied to the live `daybreak-inventory` project, so do not run them again. Supabase recorded them under different version numbers from the file names. Before anyone uses `supabase db push` on this project, compare the two with `supabase migration list` and fix the history with `supabase migration repair`.

Do the rest in order, in Stripe test mode first.

1. Turn off public sign-ups in the project's Auth settings.
2. Create a Stripe restricted key with write access to Checkout Sessions and Refunds, and nothing else.
3. In Stripe, add a webhook to `https://mnoofbxcmnzddnuyvrtr.supabase.co/functions/v1/stripe-webhook` with these events:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
   - `charge.refunded`
4. Set these Supabase function secrets: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `SITE_URL` (the shop's address, without a trailing slash).
5. `storefront` is already deployed. From `inventory/`, deploy the other two: `supabase functions deploy checkout stripe-webhook`.
6. Check the rates in `online_shipping_rates`, deploy the shop, then open the store under Settings.

`VITE_ONLINE_STORE_URL` points the shop at another project, or `off` turns online cards off.

Before going live, buy something in test mode with Stripe's test card, leave a checkout halfway, and refund an order.

## Refunds

Refund in the Stripe dashboard. The order then shows as refunded under Sales. Void its sale there to put the card back in stock.

## Where to start reviewing

- `supabase/migrations/20261230100000_online_store.sql`: pricing, holds and orders
- `supabase/functions/`: the three functions
- `online-store.test.mjs` and `stripe.test.mjs`: overselling, expiry, refunds, show holds and access
- `frontend/src/data/onlineStore.js` and `frontend/src/store/StripeCheckout.jsx`: the shop's side
