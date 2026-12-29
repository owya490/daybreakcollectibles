// Every database call the online store makes. Rules live in the SQL functions, not here.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { ShopperError } from "./http.ts";

export type OrderStatus =
  | "pending" | "processing" | "paid" | "posted" | "expired" | "failed" | "refund_due" | "refunded";

export interface OrderLine {
  item_id: string | null;
  sku: string;
  name: string;
  qty: number;
  unit_amount: number;
}

export interface Order {
  id: string;
  number: number;
  status: OrderStatus;
  session_expires_at: string;
  stripe_session_id: string | null;
  shipping_name: string;
  shipping_amount: number;
  needs_address: boolean;
  total_amount: number;
  items: OrderLine[];
}

const ORDER_COLUMNS = "id, number, status, session_expires_at, stripe_session_id, shipping_name, shipping_amount, " +
  "needs_address, total_amount, items:online_order_items(item_id, sku, name, qty, unit_amount)";

/** What shoppers may see. Costs, notes and list prices are left out on purpose. */
const LISTING_COLUMNS = "id, sku, name, category, set_name, card_number, rarity, variant, grader, grade, cert, " +
  "condition, created_at, unit_amount, available, photos, pieces";

/** Raised by the SQL functions for problems the shopper can act on. */
const SHOPPER_ERROR_CODE = "DB001";

export function createStore(db: SupabaseClient) {
  // deno-lint-ignore no-explicit-any
  async function run(query: PromiseLike<{ data: any; error: { code?: string; message: string } | null }>) {
    const { data, error } = await query;
    if (error?.code === SHOPPER_ERROR_CODE) throw new ShopperError(error.message);
    if (error) throw new Error(`Database: ${error.message}`);
    return data;
  }

  return {
    status: () => run(db.from("online_store").select("is_open, notice").single()),

    shippingRates: () =>
      run(
        db.from("online_shipping_rates").select("id, name, amount, free_over, needs_address")
          .eq("active", true).order("position"),
      ),

    /** Priced stock, plus unpriced stock when the shop asks for it. Only priced stock can be bought. */
    listings: (from: number, to: number, unpriced = false) =>
      run(
        db.from(unpriced ? "online_catalogue" : "online_listings").select(LISTING_COLUMNS)
          .order("created_at", { ascending: false }).order("id").range(from, to),
      ),

    beginOrder: (checkoutKey: string, items: unknown, shippingRate: string): Promise<string> =>
      run(db.rpc("begin_online_order", {
        p_checkout_key: checkoutKey,
        p_items: items,
        p_shipping_rate: shippingRate,
      })),

    findOrder: (column: "id" | "checkout_key" | "stripe_session_id" | "stripe_payment_intent_id", value: string): Promise<Order | null> =>
      run(db.from("online_orders").select(ORDER_COLUMNS).eq(column, value).maybeSingle()),

    attachSession: (orderId: string, sessionId: string) =>
      run(db.from("online_orders").update({ stripe_session_id: sessionId }).eq("id", orderId)),

    settle: (orderId: string, outcome: string, details: Record<string, unknown> = {}): Promise<OrderStatus> =>
      run(db.rpc("settle_online_order", { p_order_id: orderId, p_outcome: outcome, p_details: details })),
  };
}

export type Store = ReturnType<typeof createStore>;
