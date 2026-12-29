# Daybreak inventory

Run `npm run dev` from the repository root or this folder and open [/inventory](http://localhost:5173/inventory). On a fresh checkout, use Node 22 and run `npm install` at the root first. The existing React frontend serves the route from `frontend/src/inventory`.

## Private access

The local Vite server authenticates to the separate Sydney project `daybreak-inventory` as `inventory@daybreak.invalid`. The random account password lives in the ignored `frontend/.env.local` as `INVENTORY_WORKSPACE_KEY`. Preserve it privately when moving machines. Anyone with access to this local app can change the inventory. Keep Vite on localhost. Static hosting alone does not provide the API.

The migrations in this folder belong only to the inventory project. Data is stored in four private per-user tables (`items`, `shows`, `sales`, `settings`) protected by row-level security, with atomic Postgres RPCs for sales, trades, and trade-in cost allocation (`cost = null` indicates pending allocation). Trade reference photos are stored in the private `trade-photos` Supabase Storage bucket and referenced by `photo_path` (`photoPath`). The original store database and admin inventory are separate. The inventory import accepts the store admin CSV format.

## Usage

- **Scan** (top of every page) opens the camera full screen and reads QR labels only. Pick Cash (list price, editable), Trade (photo) or Part trade + cash (photo, then the cash amount). Without a live camera, which browsers only allow on HTTPS or localhost, the same buttons open the phone's camera app. Undo is offered after each sale.
- A trade taken this way saves the photo and adds one card named `Trade-in · <time>` with its cost pending. Find it later under Inventory > To finish.
- **Add stock** takes a single item or a batch. Batch rows can be filled from CSV or XLSX with Name, SKU, Category, Qty, Cost/Item, Market and Price. A row matching a SKU in stock adds to its quantity and averages the buy cost.
- **Sets**: choose **Make a set** in Inventory. Slabs in stock with consecutive cert numbers are found for you, or add any pieces by name, such as two of the same ETB for a pair. A set has its own price, photos and label. Its stock and cost come from its pieces: selling the set takes them out of stock, voiding puts them back, and selling a piece by itself takes the set off sale. One slab can be in several sets. Sets are left out of the inventory totals and exports, because their pieces are already counted.
- **Photos**: open an item and choose **Add photos** (up to 6). They show on the shop, and the first is the main one. They are stored in the public `item-photos` bucket, so anyone with a photo's link can open it.
- **Collectr import**: choose a Collectr export in the same place. Each graded card becomes its own item. Importing a newer export updates costs, market prices and card details, and keeps your sale prices and stock counts. To add cert numbers, put them in a `Cert` column and import the file again (separate several with commas). Nothing is ever deleted by an import.
- **Card show mode** swaps the Inventory tab for Shows and Labels. Sales and Settings stay. Scans count towards today's show, or the one picked with "Sell at this show" (for that day only).
- **Online store**: see [STRIPE.md](STRIPE.md). Making a label for a show takes that card off the online store.
- **Sales > Generate report** summarises a period and downloads it as CSV.
- Record cash sales, trades, and part-trade + cash transactions with optional trade reference photos stored in Supabase Storage. Inventory sales deduct stock immediately on save and restore on void. Traded-in items can be added with pending buy cost (`cost: null`) and allocated later from Inventory.
- Prices are AUD. Buy cost is entered directly. Selling costs can be flat per item or a percentage of sale price. Collectr is imported from a file, not synced.
- Run `node --test inventory/*.test.mjs` from the repository root on Node 22.18 or later.

## Reference checks

The TCG IMS guest UI was inspected in the in-app browser. Inventory filtering, scanning, report columns, event expenses, label and lookup controls were visible. Guest export was disabled. The Daybreak version uses a private local route, AUD and kilometres. It starts on Inventory and uses a simpler event form.

REA static evidence for the public page was `ev_ce6ececdc3a4ebbc5b08b0be3aa7e19cbca2dae6118623e2db51107518c22231`. The extracted inline JavaScript analysis was `ev_0d3ddf3dfeefd7307623852e75719bb9452428fc2d651c615e1e07290287a557`. The source and static graph informed selling fees and price calculations. Coverage was partial and did not establish behavior of private backend services.
