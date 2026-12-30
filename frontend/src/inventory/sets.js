// Sets are items whose stock and cost come from their pieces (see item_sets.sql).
const cents = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

function certOf(item) {
  const [, prefix, digits] = /^([A-Za-z]*)(\d+)$/.exec(item.details?.cert || '') || [];
  return digits && { series: [item.details.grader, prefix.toUpperCase(), digits.length].join('|'), number: Number(digits) };
}

/** Slabs in stock whose certification numbers follow on from each other, longest run first. */
export function findRuns(items) {
  const slabs = items
    .filter((item) => item.qty > 0 && certOf(item))
    .map((item) => ({ item, ...certOf(item) }))
    .sort((a, b) => a.series.localeCompare(b.series) || a.number - b.number);
  const runs = [];
  let last;
  for (const slab of slabs) {
    if (last && last.series === slab.series && last.number + 1 === slab.number) runs.at(-1).push(slab.item);
    else runs.push([slab.item]);
    last = slab;
  }
  return runs.filter((run) => run.length > 1).sort((a, b) => b.length - a.length);
}

const isRun = (rows) => rows.length > 1 && findRuns(rows.map((row) => ({ ...row.item, qty: 1 })))[0]?.length === rows.length;

/** A name for the pieces chosen so far. `rows` is [{ item, qty }]. */
export function suggestName(rows) {
  const count = rows.reduce((sum, row) => sum + row.qty, 0);
  if (count < 2) return '';
  const names = new Set(rows.map((row) => row.item.name));
  const same = names.size === 1 ? `${[...names][0]} ` : '';
  if (isRun(rows)) {
    const certs = rows.map((row) => row.item.details.cert).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    return `${same || `${rows[0].item.details.grader} `}sequential set of ${count} (certs ${certs[0]}–${certs.at(-1)})`;
  }
  if (same) return `${same}${count === 2 ? 'pair' : `set of ${count}`}`;
  return `Set of ${count}`;
}

/** What the pieces add up to. Cost is null while one is still pending. */
export function setTotals(rows) {
  const sum = (value) => cents(rows.reduce((total, row) => total + row.qty * value(row.item), 0));
  return {
    count: rows.reduce((total, row) => total + row.qty, 0),
    cost: rows.some((row) => row.item.cost == null) ? null : sum((item) => item.cost),
    market: sum((item) => item.market),
    separately: sum((item) => item.price || item.market),
    available: rows.length ? Math.min(...rows.map((row) => Math.floor(row.item.qty / row.qty))) : 0,
  };
}
