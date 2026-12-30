import { connectStore, connectStripe, cryptoProvider, requireEnv } from "../_shared/clients.ts";
import { serve } from "../_shared/http.ts";
import { handleWebhook } from "./handler.ts";

const deps = {
  stripe: connectStripe(),
  store: connectStore(),
  webhookSecret: requireEnv("STRIPE_WEBHOOK_SECRET"),
  cryptoProvider,
};
Deno.serve(serve((req) => handleWebhook(req, deps)));
