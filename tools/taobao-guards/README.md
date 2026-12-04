# Taobao guard import (纸牌屋 Cardhouse Studio)

Turns Extended Art Guard purchases from the Taobao order history into Daybreak draft listings with
clean transparent images. Run on demand after each new order.

## Pipeline

| Step | Tool | Output |
|---|---|---|
| 1. Extract orders | `extract.js` in Claude in Chrome, one page at a time | `Taobao imports/<date> taobao-guards.json` in Documents/Daybreak Collectibles |
| 2. Keep real stock | rules below | `stock.json` (items with `file: raw/NNN.jpg`) |
| 3. Download photos | full-size `img.alicdn.com` URL (strip the `_NNNxNNN` suffix) | `raw/NNN.jpg` |
| 4. Remove watermark | `python3 dewatermark.py --all raw clean` | the repeating white "Cardhouse" script taken out of every photo |
| 4b. Cut out | `python3 cutout.py clean/NNN.jpg cut/NNN.png` | transparent PNG, rounded corners (radius 0.081 × width) |
| 4c. Corner signature | `python3 remove_signature.py cut/*.png` | black "Cardhouse" signature removed where a design has one |
| 5. Label fix | `python3 label_fix.py cut/NNN.png cut/NNN.png` when the PSA label reads "CARDHOUSE STUDIO chs" | neutral "CARD ARTISAN ca" line |
| 6. Identify cards | add new image numbers to `catalog_map.py` (`CARDS`) | design key, card name, set (`?` = confirm) |
| 7. Catalogue | `python3 make_catalog.py stock.json catalog.json` | grouped designs |
| 7b. Shop images | `python3 export_web.py catalog.json --cut cut --out upload` | Daybreak watermark applied; `name.webp` (640 px) and `name.thumb.webp` (360 px) |
| 8. Batch | `python3 build_batch.py catalog.json stock.json batch.json --batch taobao-YYYY-MM-DD` | admin import file |
| 9. Import | Admin → Art Guards → Import Taobao batch | drafts, hidden until published |

Upload the `upload/` folder with Admin → Art Guards → **Upload images** (Supabase Storage, bucket `shop-images`, folder `guards/full` and `guards/thumb`), then **Import Taobao batch**. Images are not stored in the repo. Archive the clean, unwatermarked PNG masters in Google Drive under Daybreak → Daybreak Collectibles Website.

## Which orders are real stock

The shop issues an itemised order per design, then often closes it and takes payment through a bulk
"auction link" order. Rules:

- Keep itemised orders with status **paid / shipped / received**.
- Keep **closed** itemised orders only when a bulk-link payment of matching value settles them
  (for example the 16 Oct 2026 orders settled by 5127810084014023632 plus top-up 5127809940007023632).
- Drop closed orders that were re-ordered later (same designs appear in a newer paid order).
- Drop the bulk-link and top-up orders themselves (no designs).
- Re-importing is safe: the admin dedupes on `orderId:line`, so repeated lines are skipped.

## Naming

`<Card>, <Set>, <Border> Art Guard`, for example "Umbreon VMAX Alternate Art, Evolving Skies, Mystic Green Art Guard".
One product per design; each border is a finish option. Border names live in `borders.py`; add a row
when Taobao uses a new finish. Two-tone finishes are Gradient, single colours are Solid.

## Defaults

Cost $18 AUD, ask $50 AUD (`--cost`, `--ask`). PSA slabs only. Main photo only.

## Known limits

- Photos with a "CARD NOT INCLUDE" stamp across the art are kept and flagged (`STAMPED` in `make_catalog.py`).
- The white script watermark is measured, not guessed: `watermark_cardhouse.npz` holds its opacity tile and repeat lattice, built from 138 photos. If the shop changes its watermark, `dewatermark.py` reports "watermark not found"; re-measure with `python3 dewatermark.py --build raw` on 30 or more new photos.

## Watermark

`daybreak_watermark.py` tiles the Daybreak crest and wordmark at 35 degrees in white at 34% opacity, with a faint dark edge so it shows on light art. Settings are at the top of the file. Only the shop images are watermarked; the masters in Drive stay clean.
