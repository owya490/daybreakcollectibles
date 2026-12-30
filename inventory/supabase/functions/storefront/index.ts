import { connectStore } from "../_shared/clients.ts";
import { serve } from "../_shared/http.ts";
import { handleStorefront } from "./handler.ts";

const store = connectStore();
Deno.serve(serve((req) => handleStorefront(req, { store })));
