# Daybreak inventory

Run `npm run dev` from the repository root or this folder and open [/inventory](http://localhost:5173/inventory). On a fresh checkout, use Node 22 and run `npm install` at the root first. The existing React frontend serves the route from `frontend/src/inventory`.

## Private access

The local Vite server authenticates to the separate Sydney project `daybreak-inventory` as `inventory@daybreak.invalid`. The random account password lives in the ignored `frontend/.env.local` as `INVENTORY_WORKSPACE_KEY`. Preserve it privately when moving machines. Anyone with access to this local app can change the inventory. Keep Vite on localhost. Static hosting alone does not provide the API.

The migrations in this folder belong only to the inventory project. Data is stored in four private per-user tables (`items`, `shows`, `sales`, `settings`) protected by row-level security, with atomic Postgres RPCs for sales, trades, and trade-in cost allocation (`cost = null` indicates pending allocation). Trade reference photos are stored in the private `trade-photos` Supabase Storage bucket and referenced by `photo_path` (`photoPath`). The original store database and admin inventory are separate. The inventory import accepts the store admin CSV format.

## Usage

- Add items manually or scan by SKU. Camera scanning requires browser BarcodeDetector support. A USB scanner works as keyboard input.
- Import CSV or XLSX with Name, Barcode, Category, Qty, Cost/Item, Market and Price. Export produces CSV or XLSX. Quantities on matching rows replace existing quantities after confirmation.
- Record cash sales, trades, and part-trade + cash transactions with optional trade reference photos stored in Supabase Storage. Inventory sales deduct stock immediately on save and restore on void. Traded-in items can be added with pending buy cost (`cost: null`) and allocated later from Inventory.
- Track card shows with an itemized Expenses list and optional notes.
- Prices are AUD. Buy cost is entered directly. Selling costs can be flat per item or a percentage of sale price. No Collectr sync or acquisition adjustments are configured.
- Run `node --test inventory/*.test.mjs` from the repository root on Node 22.

## Reference checks

The TCG IMS guest UI was inspected in the in-app browser. Inventory filtering, scanning, report columns, event expenses, label and lookup controls were visible. Guest export was disabled. The Daybreak version uses a private local route, AUD and kilometres. It starts on Inventory and uses a simpler event form.

REA static evidence for the public page was `ev_ce6ececdc3a4ebbc5b08b0be3aa7e19cbca2dae6118623e2db51107518c22231`. The extracted inline JavaScript analysis was `ev_0d3ddf3dfeefd7307623852e75719bb9452428fc2d651c615e1e07290287a557`. The source and static graph informed selling fees and price calculations. Coverage was partial and did not establish behavior of private backend services.
