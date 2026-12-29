import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import Stripe from "npm:stripe@23.4.0";
import { createStore } from "./store.ts";

export function requireEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** Database access with the service role, which exists only inside Edge Functions. */
export const connectStore = () =>
  createStore(
    createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  );

/** The SDK pins the API version it was built for, so upgrades happen by changing the version above. */
export const connectStripe = () =>
  new Stripe(requireEnv("STRIPE_SECRET_KEY"), {
    httpClient: Stripe.createFetchHttpClient(),
    maxNetworkRetries: 2,
  });

export const cryptoProvider = Stripe.createSubtleCryptoProvider();
