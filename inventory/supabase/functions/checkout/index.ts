import { connectStore, connectStripe, requireEnv } from "../_shared/clients.ts";
import { serve } from "../_shared/http.ts";
import { handleCheckout } from "./handler.ts";

const deps = {
  stripe: connectStripe(),
  store: connectStore(),
  siteUrl: requireEnv("SITE_URL").replace(/\/$/, ""),
};
Deno.serve(serve((req) => handleCheckout(req, deps)));
