import { identity } from './spreadsheets.js';

const cents = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

// A batch is stock being bought, so rows that match something in stock add to it
// (averaging the buy cost) and never overwrite the quantity that is already there.
export function planBatch(items, rows, { category = 'Pokémon', newId = () => crypto.randomUUID() } = {}) {
  const stock = new Map();
  for (const item of items) {
    const key = identity(item);
    if (stock.has(key)) stock.get(key).duplicate = true;
    else stock.set(key, { item });
  }
  const changes = new Map();
  let added = 0;
  let updated = 0;
  for (const [index, row] of rows.entries()) {
    const name = String(row.name ?? '').trim();
    if (!name) throw new Error(`Row ${index + 1} needs a name.`);
    const amount = (key) => {
      const text = String(row[key] ?? '').trim();
      if (!text) return null;
      const number = Number(text);
      if (!Number.isFinite(number) || number < 0) throw new Error(`Check the ${key === 'cost' ? 'buy cost' : key} for ${name}.`);
      return cents(number);
    };
    const qty = String(row.qty ?? '').trim() === '' ? 1 : Number(row.qty);
    if (!Number.isSafeInteger(qty) || qty < 1) throw new Error(`Check the quantity for ${name}.`);
    const cost = amount('cost');
    const market = amount('market');
    const price = amount('price');
    const sku = String(row.sku ?? '').trim();
    const match = sku ? stock.get(identity({ sku, name })) : undefined;
    if (match?.duplicate) throw new Error(`More than one item uses the SKU ${sku}.`);
    if (match) {
      const before = changes.get(match.item.id) ?? match.item;
      const total = before.qty + qty;
      changes.set(before.id, {
        ...before,
        qty: total,
        cost: cost == null ? before.cost
          : before.cost == null || before.qty === 0 ? cost
            : cents((before.qty * before.cost + qty * cost) / total),
        ...(market == null ? {} : { market }),
        ...(price == null ? {} : { price }),
      });
      updated++;
      continue;
    }
    const id = newId();
    const item = {
      id,
      sku: sku || 'DB-' + id.slice(0, 8).toUpperCase(),
      name,
      category: String(row.category ?? '').trim() || category,
      qty,
      cost,
      market: market ?? 0,
      price: price ?? 0,
    };
    changes.set(id, item);
    stock.set(identity(item), { item });
    added++;
  }
  return { changes: [...changes.values()], added, updated };
}
