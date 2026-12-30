
// Store sale amounts at the time of sale, so subsequent price and fee changes
// don't rewrite historical profit. Round each line to the nearest cent.
const cents = value => Math.round((value + Number.EPSILON) * 100) / 100;
export const today = () => new Date().toLocaleDateString('sv-SE');
export function sellingFee(price, fees) {
  return fees.reduce((total, f) => total + Number(f.value) * (f.unit === '%' ? price/100 : 1), 0);
}

export function reconcile(items, previous, next) {
  const changes = new Map();
  for (const [list, sign] of [[previous,1],[next,-1]]) {
    for (const sale of list) {
      if (sale.itemId == null) continue;
      changes.set(sale.itemId,(changes.get(sale.itemId)||0)+sign*sale.qty);
    }
  }
  const updated = items.map(item => {
    const delta = changes.get(item.id);
    changes.delete(item.id);
    if (!delta) return item;
    if (item.qty + delta < 0) throw new Error(item.name+' has only '+item.qty+' units available.');
    return {...item, qty:item.qty+delta};
  });
  if ([...changes.values()].some(Boolean)) throw new Error('A linked item is no longer in stock. Restore it or leave stock unchanged.');
  return updated;
}

function validateIncoming(incoming) {
  if (incoming == null) return;
  if (!Array.isArray(incoming)) throw new Error('Invalid trade items.');
  const seen = new Set();
  for (const item of incoming) {
    if (!item || typeof item.id !== 'string' || !item.id || seen.has(item.id)) {
      throw new Error('Check the trade items.');
    }
    seen.add(item.id);
    if (!Number.isSafeInteger(item.qty) || item.qty < 1) {
      throw new Error('Check the trade item quantity.');
    }
    const costValid = item.cost == null || (Number.isFinite(item.cost) && item.cost >= 0);
    if (!costValid) throw new Error('Check the trade item cost.');
  }
}

function reconcileIncoming(items, previous, next) {
  const prevList = previous?.incoming || [];
  const nextList = next?.incoming || [];
  if (!prevList.length && !nextList.length) return items;

  if (!previous) {
    const existingIds = new Set(items.map(i => i.id));
    for (const inc of nextList) {
      if (existingIds.has(inc.id)) throw new Error((inc.name || 'Trade item') + ' already exists in stock.');
    }
    return [...items, ...nextList.map(inc => ({ ...inc }))];
  }

  if (!next) {
    const byId = new Map(items.map(i => [i.id, i]));
    const removals = new Map();
    for (const prev of prevList) {
      const current = byId.get(prev.id);
      if (!current || current.qty < prev.qty) {
        throw new Error((prev.name || 'Trade item') + ' has already been sold or adjusted. Restore its stock before voiding this trade.');
      }
      removals.set(prev.id, prev.qty);
    }
    return items.flatMap(item => {
      const removeQty = removals.get(item.id);
      if (!removeQty) return [item];
      return item.qty === removeQty ? [] : [{ ...item, qty: item.qty - removeQty }];
    });
  }

  const prevById = new Map(prevList.map(i => [i.id, i]));
  if (
    prevList.length !== nextList.length ||
    nextList.some(inc => {
      const prev = prevById.get(inc.id);
      return !prev || prev.qty !== inc.qty;
    })
  ) {
    throw new Error('Incoming trade quantities cannot be changed after recording. Void and re-enter the trade instead.');
  }
  const nextById = new Map(nextList.map(i => [i.id, i]));
  return items.map(item => {
    const updated = nextById.get(item.id);
    return updated ? { ...item, ...updated, qty: item.qty } : item;
  });
}

export function changeSale({sales=[],items}, previous, next) {
  if (next && (!Number.isSafeInteger(next.qty) || next.qty < 1 || ![next.price,next.cost,next.fee].every(n => Number.isFinite(n) && n >= 0))) throw new Error('Check the sale quantity and amounts.');
  if (next) validateIncoming(next.incoming);
  const outgoingReconciled = reconcile(items,previous ? [previous] : [], next ? [next] : []);
  const stock = reconcileIncoming(outgoingReconciled, previous, next);
  const history = sales.filter(s => s.id !== previous?.id);
  return {items:stock, sales:next ? [next,...history] : history};
}

export function allocateItemCost({ items = [], sales = [] }, itemId, cost) {
  if (!Number.isFinite(cost) || cost < 0) throw new Error('Enter a valid non-negative cost.');
  if (!items.some(item => item.id === itemId)) throw new Error('Item not found in stock.');
  const rounded = cents(cost);
  return {
    items: items.map(item => item.id === itemId ? { ...item, cost: rounded } : item),
    sales: sales.map(sale => !sale.incoming?.some(inc => inc.id === itemId) ? sale : {
      ...sale,
      incoming: sale.incoming.map(inc => inc.id === itemId ? { ...inc, cost: rounded } : inc),
    }),
  };
}

export function expenses(show) {
  return show.expenses || [];
}
export function totals(sales,shows=[]) {
  const sum = key => cents(sales.reduce((s,r)=>s+cents(r.qty*r[key]),0));
  const units = sales.reduce((sum,r)=>sum+r.qty,0);
  const revenue = sum('price'), cost = sum('cost'), fees = sum('fee');
  const overhead = cents(shows.flatMap(expenses).reduce((s,r)=>s+Number(r.amount || 0),0));
  const incoming = sales.flatMap(r => r.incoming || []);
  const hasPending = incoming.some(i => i.cost == null);
  const tradeValue = hasPending ? null : cents(incoming.reduce((s, i) => s + cents(i.qty * i.cost), 0));
  const profit = hasPending ? null : cents(revenue + tradeValue - cost - fees - overhead);
  return {units,revenue,cost,fees,overhead,profit};
}

export function tradeSummary(sales = []) {
  const isTrade = s => s.payment === 'trade' || s.payment === 'mixed' || Boolean(s.incoming?.length);
  const tradeSales = sales.filter(isTrade);
  const cashSales = sales.filter(s => !isTrade(s));
  const incoming = tradeSales.flatMap(s => s.incoming || []);
  const pendingItems = incoming.filter(i => i.cost == null);
  const allocatedValue = cents(
    incoming
      .filter(i => i.cost != null)
      .reduce((s, i) => s + cents(i.qty * i.cost), 0),
  );
  return {
    cashSales,
    tradeSales,
    tradeCount: tradeSales.length,
    allocatedValue,
    pendingCount: pendingItems.length,
    pendingItems,
  };
}

export function salesCSV(sales,shows) {
  const t=totals(sales,shows);
  const paymentLabel = s => s.payment === 'trade' ? 'Trade' : s.payment === 'mixed' ? 'Cash + Trade' : s.payment === 'card' ? 'Card' : 'Cash';
  const tradeLabel = s => (s.incoming || []).map(i => `${i.qty}x ${i.name}${i.cost == null ? ' (cost pending)' : ` ($${i.cost})`}`).join('; ');
  const rows=[
    ['Date','Event','Payment','Product','Barcode','Qty','Sale price','Unit cost','Selling fees','Revenue','Trade in','Inventory'],
    ...sales.map(s=>[s.date,shows.find(e=>e.id===s.showId)?.name || (s.onlineOrderId ? 'Online store' : 'Direct'),paymentLabel(s),s.name,s.sku,s.qty,s.price,s.cost,cents(s.qty*s.fee),cents(s.price*s.qty),tradeLabel(s),s.itemId==null?'Custom':'Inventory']),
    [],['Event','Expense','Amount'],
    ...shows.flatMap(e=>expenses(e).map(r=>[e.name,r.label,r.amount])),
    [],['Revenue',t.revenue],['Cost of goods',t.cost],['Selling fees',t.fees],['Event costs',t.overhead],['Net profit',t.profit == null ? 'Pending allocation' : t.profit]
  ];
  return rows.map(line=>line.map(v=>{
    const safe = typeof v==='string' && /^\s*[=+@-]/.test(v) ? "'"+v : String(v??'');
    return '"'+safe.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n');
}

// Report periods as inclusive YYYY-MM-DD dates. The financial year is Australian (July to June).
export function reportRange(period, day) {
  const [year, month] = day.split('-').map(Number);
  const date = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
  if (period === 'month') return { from: date(year, month - 1, 1), to: date(year, month, 0) };
  if (period === 'last-month') return { from: date(year, month - 2, 1), to: date(year, month - 1, 0) };
  if (period === 'fy') {
    const start = month >= 7 ? year : year - 1;
    return { from: `${start}-07-01`, to: `${start + 1}-06-30` };
  }
  return { from: '', to: '' };
}

// Trades taken at a show are saved with only a photo. The card received waits in stock under this
// name, with its cost pending, until someone fills in the details.
const unnamed = 'Trade-in · ';
export const needsDetails = (item) => Boolean(item.tradeSaleId) && item.name.startsWith(unnamed);

export function quickSale({ saleId, incomingId, item, payment, amount = 0, qty = 1, showId = null, fees = [], now = new Date() }) {
  const price = payment === 'trade' ? 0 : Number(amount);
  if (!Number.isFinite(price) || price < 0) throw new Error('Enter the amount received.');
  if (payment !== 'trade' && String(amount).trim() === '') throw new Error('Enter the amount received.');
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > item.qty) throw new Error(`Only ${item.qty} in stock.`);
  const sale = {
    id: saleId,
    date: now.toLocaleDateString('sv-SE'),
    showId: showId || null,
    itemId: item.id,
    sku: item.sku,
    name: item.name,
    cost: item.cost ?? 0,
    qty,
    price: cents(price),
    fee: payment === 'trade' ? 0 : sellingFee(price, fees),
    payment,
    photoPath: null,
  };
  if (payment === 'cash') return sale;
  const when = now.toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  sale.incoming = [{
    id: incomingId,
    sku: 'TRD-' + incomingId.slice(0, 8).toUpperCase(),
    name: unnamed + when,
    category: 'Singles',
    qty: 1,
    cost: null,
    market: 0,
    price: 0,
    tradeSaleId: saleId,
  }];
  return sale;
}
