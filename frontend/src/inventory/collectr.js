// Turns a Collectr portfolio export into inventory items.
//
// Slabs become one item per physical slab, because each has its own certification number.
// Everything else becomes one item with a quantity. Importing a newer export updates what is
// already here: it refreshes market price, cost and details, fills in certification numbers, and
// adds what is new. Sale prices and stock counts set in the inventory are kept.

const fields = {
  set: ['Set'],
  product: ['Product Name'],
  number: ['Card Number'],
  rarity: ['Rarity'],
  variant: ['Variance'],
  grade: ['Grade'],
  condition: ['Card Condition'],
  cost: ['Average Cost Paid'],
  qty: ['Quantity'],
  market: ['Market Price'],
  override: ['Price Override'],
  watchlist: ['Watchlist'],
  acquired: ['Date Added'],
  notes: ['Notes'],
  cert: ['Cert', 'Certs', 'Cert Number', 'Cert Numbers', 'Cert No', 'Certification Number', 'PSA Cert', 'PSA Cert Number'],
};
const plain = (value) => String(value ?? '').toLowerCase().replace(/\s*\([^)]*\)\s*$/, '').replace(/[^a-z0-9]+/g, '');
const cents = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

export function isCollectr(headers) {
  const names = headers.map(plain);
  return ['productname', 'averagecostpaid', 'quantity', 'grade'].every((name) => names.includes(name));
}

function amount(text, what, line) {
  const value = Number(String(text || '0').replace(/[$,\s]/g, ''));
  if (!Number.isFinite(value) || value < 0) throw new Error(`Line ${line}: check the ${what} "${text}".`);
  return value;
}

// Spreadsheet apps rewrite dates when they save, so accept the common Australian forms too.
function isoDate(value) {
  const text = String(value ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const [, d, m, y] = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(text) || [];
  if (d && m <= 12 && d <= 31) return `${y.length === 2 ? '20' + y : y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  if (/^\d{5}$/.test(text)) return new Date(Date.UTC(1899, 11, 30 + Number(text))).toISOString().slice(0, 10);
  return null;
}

function certsFrom(text, line) {
  const certs = String(text ?? '').split(/[\s,;|/&]+/).filter(Boolean);
  for (const cert of certs) {
    if (!/^[A-Za-z]{0,3}\d{5,12}$/.test(cert)) {
      throw new Error(`Line ${line}: "${cert}" is not a certification number. Format that column as text if a spreadsheet changed it.`);
    }
  }
  return certs;
}

export function parseCollectr({ headers, rows }) {
  const names = headers.map(plain);
  const header = Object.fromEntries(Object.entries(fields).map(([key, aliases]) =>
    [key, headers[aliases.map((alias) => names.indexOf(plain(alias))).find((i) => i >= 0) ?? -1]]));
  const seen = new Map();
  const parsed = [];
  for (const [index, row] of rows.entries()) {
    const line = index + 2;
    const text = (key) => String(row[header[key]] ?? '').trim();
    if (!text('product') || /^(true|yes|1)$/i.test(text('watchlist'))) continue;
    const qty = amount(text('qty'), 'quantity', line);
    if (!Number.isSafeInteger(qty)) throw new Error(`Line ${line}: check the quantity "${text('qty')}".`);
    if (!qty) continue;

    const graded = /^([A-Za-z]+)\s+(\d+(?:\.\d+)?)/.exec(text('grade'));
    const certs = certsFrom(text('cert'), line);
    if (certs.length && !graded) throw new Error(`Line ${line}: ${text('product')} has a certification number but no grade.`);
    if (certs.length > qty) throw new Error(`Line ${line}: ${certs.length} certification numbers for ${qty} of ${text('product')}.`);
    const grader = graded ? graded[1].toUpperCase() : '';
    const grade = graded ? String(Number(graded[2])) : '';
    for (const cert of certs) {
      if (seen.has(`${grader} ${cert}`)) throw new Error(`Line ${line}: certification number ${cert} is also on line ${seen.get(`${grader} ${cert}`)}.`);
      seen.set(`${grader} ${cert}`, line);
    }
    const override = amount(text('override'), 'price override', line);
    const market = amount(text('market'), 'market price', line);
    parsed.push({
      product: text('product'),
      qty,
      certs,
      cost: cents(amount(text('cost'), 'cost', line)),
      market: cents(market || override),
      asking: cents(override || market),
      details: {
        set: text('set'),
        number: text('number'),
        rarity: text('rarity') === 'None' ? '' : text('rarity'),
        variant: text('variant'),
        grader,
        grade,
        condition: text('condition'),
        acquired: isoDate(text('acquired')),
        notes: text('notes').replace(/^[;\s]+|[;\s]+$/g, ''),
      },
    });
  }
  if (!parsed.length) throw new Error('That file has no cards in it.');
  return parsed;
}

// Leading zeros go because spreadsheet apps drop them.
const cardNumber = (value) => value.replace(/\b0+(?=\d)/g, '');
const keyOf = ({ product, details: d }) =>
  ['collectr', d.set, product, cardNumber(d.number), d.variant, `${d.grader} ${d.grade}`.trim(), d.condition]
    .map((part) => part.toLowerCase()).join('|');
const withoutNumber = (key) => key.split('|').toSpliced(3, 1).join('|');

const title = ({ product, details: d }) =>
  [product, d.number, d.grade && `${d.grader} ${d.grade}`].filter(Boolean).join(' ');

const groupBy = (list, key) => {
  const groups = new Map();
  for (const entry of list) groups.set(key(entry), [...(groups.get(key(entry)) || []), entry]);
  return groups;
};

/**
 * Work out what an import would change, without changing anything.
 * pricing: 'later' leaves missing sale prices blank, 'collectr' fills them from the export.
 * useQuantities: replace stock counts with the ones in the export.
 */
export function planCollectr(items, rows, { pricing = 'later', useQuantities = false, newId = () => crypto.randomUUID() } = {}) {
  const imported = items.filter((item) => item.details?.sourceKey?.startsWith('collectr|'));
  const existing = groupBy(imported, (item) => item.details.sourceKey);
  const byCert = new Map(items.filter((i) => i.details?.cert).map((i) => [`${i.details.grader} ${i.details.cert}`, i]));
  const incoming = groupBy(rows, keyOf);

  // A spreadsheet app can turn a card number like 8/82 into a date. If exactly one row and one item
  // are left that agree on everything else, they are the same card, and the number here is kept.
  const looseItems = groupBy([...existing.keys()].filter((key) => !incoming.has(key)), withoutNumber);
  const looseRows = groupBy([...incoming.keys()].filter((key) => !existing.has(key)), withoutNumber);
  const resolve = (key) => {
    if (existing.has(key)) return key;
    const loose = withoutNumber(key);
    return looseRows.get(loose)?.length === 1 && looseItems.get(loose)?.length === 1 ? looseItems.get(loose)[0] : key;
  };

  const changes = [];
  const differences = [];
  const used = new Set();
  let added = 0;
  let addedUnits = 0;
  let addedCost = 0;
  let updated = 0;

  function create(row, key, qty, cert = '') {
    const id = newId();
    changes.push({
      id,
      sku: 'DB-' + id.slice(0, 8).toUpperCase(),
      name: title(row),
      category: row.details.grade ? 'Slabs' : row.details.number ? 'Singles' : 'Sealed',
      qty,
      cost: row.cost,
      market: row.market,
      price: pricing === 'collectr' ? row.asking : 0,
      details: { ...row.details, cert, sourceKey: key },
    });
    added++;
    addedUnits += qty;
    addedCost += qty * row.cost;
  }

  function update(item, row, { cert, qty = item.qty } = {}) {
    used.add(item.id);
    const next = {
      ...item,
      cost: row.cost,
      market: row.market || item.market,
      price: item.price || (pricing === 'collectr' ? row.asking : 0),
      qty: useQuantities ? qty : item.qty,
      details: {
        ...item.details,
        rarity: row.details.rarity,
        acquired: item.details.acquired || row.details.acquired || '',
        notes: row.details.notes || item.details.notes,
        cert: cert || item.details.cert,
      },
    };
    if (JSON.stringify(next) === JSON.stringify(item)) return;
    changes.push(next);
    updated++;
  }

  for (const [rowKey, group] of incoming) {
    const key = resolve(rowKey);
    const here = existing.get(key) || [];
    const wanted = group.reduce((sum, row) => sum + row.qty, 0);
    const inStock = here.reduce((sum, item) => sum + item.qty, 0);

    if (!group[0].details.grade) {
      const row = { ...group[0], cost: cents(group.reduce((sum, r) => sum + r.qty * r.cost, 0) / wanted) };
      if (here.length) update(here[0], row, { qty: wanted });
      else create(row, key, wanted);
      if (here.length && wanted !== inStock) differences.push({ name: here[0].name, here: inStock, collectr: wanted });
      continue;
    }

    // Pair each slab in the file with one here: first by certification number, then with slabs
    // still missing one (in stock first), then with whatever is left. The rest are new.
    let slabs = group.flatMap((row) => Array.from({ length: row.qty }, (_, i) => ({ row, cert: row.certs[i] || '' })));
    const pair = (find) => {
      slabs = slabs.filter((slab) => {
        const match = find(slab);
        if (!match) return true;
        update(match, slab.row, { cert: slab.cert, qty: 1 });
        return false;
      });
    };
    const free = (test) => here.filter((item) => !used.has(item.id) && test(item)).sort((a, b) => b.qty - a.qty)[0];
    pair(({ row, cert }) => cert && byCert.get(`${row.details.grader} ${cert}`));
    pair(({ cert }) => cert && free((item) => !item.details.cert));
    pair(({ cert }) => !cert && free(() => true));
    const fresh = slabs.length;
    for (const { row, cert } of slabs) create(row, key, 1, cert);
    if (here.length && wanted - fresh !== inStock) {
      differences.push({ name: here[0].name, here: inStock, collectr: wanted - fresh });
      if (useQuantities) {
        for (const item of here.filter((i) => !used.has(i.id) && i.qty)) {
          changes.push({ ...item, qty: 0 });
          updated++;
        }
      }
    }
  }

  const kept = new Set([...incoming.keys()].map(resolve));
  const final = new Map(items.map((item) => [item.id, item]));
  for (const item of changes) final.set(item.id, item);
  return {
    changes,
    added,
    addedUnits,
    addedCost: cents(addedCost),
    updated,
    differences,
    missing: imported.filter((item) => item.qty > 0 && !kept.has(item.details.sourceKey)),
    withoutCert: [...final.values()].filter(needsCert).length,
  };
}

export const needsCert = (item) => Boolean(item.details?.grade) && !item.details.cert && item.qty > 0;
