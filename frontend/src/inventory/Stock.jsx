import { useEffect, useState } from 'react';
import Icon from '../components/Icon';
import { needsCert } from './collectr';
import { money, pricing, targetPrice, priceScenarios } from './pricing';
import { fetchTradePhoto, uploadNewPhotos } from './workspace';
import ItemPhotos, { photoSrc } from './ItemPhotos';
import { needsDetails } from './saleMath';

const detailLabels = {
  set: 'Set', number: 'Card number', condition: 'Condition', grader: 'Graded by', grade: 'Grade', cert: 'Cert number', notes: 'Private notes',
};
const prices = { cost: 'Buy cost', market: 'Market', price: 'Price' };
const categories = (items) => [...new Set(items.map((i) => i.category))].sort();
const profit = (i, fees) => (i.cost == null ? null : pricing(i, fees).net(i.price || i.market));
const orders = {
  latest: 'Recently added',
  name: 'Name A–Z',
  reverse: 'Name Z–A',
  high: 'Qty high to low',
  low: 'Qty low to high',
  cost: 'Highest cost',
  cheap: 'Lowest cost',
  market: 'Highest market',
  price: 'Highest price',
  profit: 'Highest profit',
  least: 'Lowest profit',
};

export function Stock({ online, items, pieces, makeSet, edit, deleteItems, fees, sell, bulk }) {
  const [q, query] = useState('');
  const [cat, filter] = useState('');
  const [order, sort] = useState('latest');
  const [page, flip] = useState(0);
  const [selected, select] = useState([]);
  const [pendingOnly, setPendingOnly] = useState(false);
  const [certOnly, setCertOnly] = useState(false);
  const certCount = items.filter(needsCert).length;
  const pendingCount = items.filter((i) => i.cost == null && !pieces[i.id]).length;
  const compare = {
    name: (a, b) => a.name.localeCompare(b.name),
    reverse: (a, b) => b.name.localeCompare(a.name),
    high: (a, b) => b.qty - a.qty,
    low: (a, b) => a.qty - b.qty,
    cost: (a, b) => (b.cost ?? -Infinity) - (a.cost ?? -Infinity),
    cheap: (a, b) => (a.cost ?? Infinity) - (b.cost ?? Infinity),
    profit: (a, b) => (profit(b, fees) ?? -Infinity) * b.qty - (profit(a, fees) ?? -Infinity) * a.qty,
    least: (a, b) => (profit(a, fees) ?? Infinity) * a.qty - (profit(b, fees) ?? Infinity) * b.qty,
  };
  const filtered = items.filter(
    (i) =>
      (!pendingOnly || (i.cost == null && !pieces[i.id])) &&
      (!certOnly || needsCert(i)) &&
      (!cat || i.category === cat) &&
      [i.name, i.sku, i.details?.set, i.details?.cert].join(' ').toLowerCase().includes(q.toLowerCase().trim()),
  );
  if (order === 'latest') filtered.reverse();
  else filtered.sort(compare[order] || ((a, b) => b[order] - a[order]));
  const index = Math.min(page, Math.max(0, Math.ceil(filtered.length / 40) - 1));
  const rows = filtered.slice(index * 40, index * 40 + 40);
  function change(set, value) {
    set(value);
    flip(0);
    select([]);
  }
  function remove() {
    if (
      !confirm(
        selected.length === 1
          ? 'Remove this item from inventory?'
          : 'Remove ' + selected.length + ' selected items from inventory?',
      )
    )
      return;
    deleteItems(selected).catch(() => {});
    select([]);
  }
  const headers = [
    'Product',
    'Category',
    'Qty',
    'Cost/item',
    'Total cost',
    ...priceScenarios().map(s=>s.label),
    'Net profit',
  ];
  return (
    <section className="panel stock">
      <div className="filters">
        <label className="searchbox">
          <Icon name="search" size={17} />
          <input
            type="search"
            placeholder="Search name, set, SKU or cert…"
            value={q}
            onChange={(e) => change(query, e.target.value)}
          />
        </label>
        <select aria-label="Category" value={cat} onChange={(e) => change(filter, e.target.value)}>
          <option value="">All categories</option>
          {categories(items).map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select aria-label="Sort inventory" value={order} onChange={(e) => change(sort, e.target.value)}>
          {Object.entries(orders).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        {pendingCount > 0 && (
          <button
            type="button"
            className="pending-filter-btn"
            aria-pressed={pendingOnly}
            onClick={() => change(setPendingOnly, !pendingOnly)}
          >
            To finish ({pendingCount})
          </button>
        )}
        {certCount > 0 && (
          <button
            type="button"
            className="pending-filter-btn"
            aria-pressed={certOnly}
            onClick={() => change(setCertOnly, !certOnly)}
          >
            Needs cert ({certCount})
          </button>
        )}
        <small>
          {filtered.length} of {items.length} items
        </small>
        {!!selected.length && (
          <>{!selected.some((id) => pieces[id]) && <button onClick={() => makeSet(selected)}>Make a set</button>}
          <button onClick={()=>bulk(selected)}>Edit prices</button>
          <button className="danger" onClick={remove}>
            Remove ({selected.length})
          </button></>
        )}
      </div>
      {rows.length ? (
        <div className="scroll">
          <table className="stock">
            <thead>
              <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="Select matching items"
                      checked={filtered.every((i) => selected.includes(i.id))}
                      onChange={(e) => select(e.target.checked ? filtered.map((i) => i.id) : [])}
                    />
                  </th>
                {headers.map((h) => (
                  <th key={h}>{h}</th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => {
                const { net } = pricing(item, fees);
                const gain = profit(item, fees);
                return (
                  <tr key={item.id}>
                    <td>
                        <input
                          type="checkbox"
                          aria-label={'Select ' + item.name}
                          checked={selected.includes(item.id)}
                          onChange={(e) =>
                            select(
                              e.target.checked
                                ? [...selected, item.id]
                                : selected.filter((id) => id !== item.id),
                            )
                          }
                        />
                      </td>
                    <td>
                      {item.photos?.[0] && <img className="item-thumb" src={photoSrc(item.photos[0])} alt="" loading="lazy" />}
                      <button className="rowlink" onClick={() => edit(item)}>
                        {item.name}
                      </button>
                      <small>
                        {[item.sku, item.details?.set, item.details?.cert && `Cert ${item.details.cert}`].filter(Boolean).join(' · ')}
                        {item.tradeSaleId && <span className="trade-tag">Trade-in</span>}
                        {pieces[item.id] && <span className="trade-tag">Set of {pieces[item.id].reduce((sum, p) => sum + p.qty, 0)}</span>}
                      </small>
                      {online.listings[item.id] && (
                        <small>
                          {online.listings[item.id].available} online at {money(online.listings[item.id].price)}
                        </small>
                      )}
                    </td>
                    <td>
                      <span className="category">{item.category}</span>
                    </td>
                    <td><div className="line"><span>{item.qty}<i> in stock</i></span><button disabled={item.qty<1} onClick={()=>sell({item})}>Sell</button></div></td>
                    <td>
                      {item.cost == null ? (
                        <div className="line">
                          <span className="pending-pill">Pending</span>
                          <button type="button" className="allocate-btn" onClick={() => edit(item)}>
                              {pieces[item.id] ? 'See pieces' : needsDetails(item) ? 'Finish' : 'Add cost'}
                            </button>
                        </div>
                      ) : (
                        money(item.cost)
                      )}
                    </td>
                    <td>{item.cost == null ? 'Pending' : money(item.qty * item.cost)}</td>
                    {priceScenarios().map(({key:k,price}) => (
                      <td key={k}>
                        {money(price(item) || null)}
                        {!!price(item) && (
                          <small>
                            {item.cost == null
                              ? 'Cost pending'
                              : money(net(price(item))) + ' net'}
                          </small>
                        )}
                      </td>
                    ))}
                    <td className={item.cost == null ? '' : gain < 0 ? 'danger' : 'positive'}>
                      {item.cost == null ? 'Pending' : money(gain == null ? null : gain * item.qty)}
                    </td>
                    <td>
                      <button aria-label={'Edit ' + item.name} onClick={() => edit(item)}>
                        <Icon name="edit" size={15} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="blank">
          <svg width="96" height="82" viewBox="0 0 96 82" aria-hidden="true">
            <circle cx="48" cy="41" r="39" fill="#f1efff" />
            <g stroke="#7365cd" strokeWidth="1.7" strokeLinejoin="round">
              <rect
                x="24"
                y="16"
                width="36"
                height="48"
                rx="5"
                fill="#d2cbfc"
                transform="rotate(-17 42 40)"
              />
              <g transform="rotate(11 54 40)">
                <rect x="35" y="13" width="38" height="53" rx="5" fill="white" />
                <rect x="40" y="18" width="28" height="28" rx="3" fill="#e3defe" />
                <path d="M54 23q1 8 9 9-8 1-9 9-1-8-9-9 8-1 9-9Z" fill="#9585ed" />
                <path d="M41 52h25m-25 6h16" strokeLinecap="round" />
              </g>
              <path d="M79 10v10m-5-5h10M12 51v8m-4-4h8" strokeLinecap="round" />
            </g>
          </svg>
          <h2>{items.length ? 'No matching items' : 'No inventory yet'}</h2>
          <p>
            {items.length
              ? 'Try a different name, SKU or category.'
              : 'Add a single item, or a whole batch at once.'}
          </p>
          {items.length ? (
            <button
              onClick={() => {
                change(query, '');
                filter('');
                setPendingOnly(false);
                setCertOnly(false);
              }}
            >
              Clear filters
            </button>
          ) : (
            <button onClick={() => edit({})}>
              <Icon name="plus" size={16} />
              Add first item
            </button>
          )}
        </div>
      )}
      {filtered.length > 40 && (
        <footer>
          <button disabled={!index} onClick={() => flip(index - 1)}>
            Previous
          </button>
          {index + 1} / {Math.ceil(filtered.length / 40)}
          <button disabled={(index + 1) * 40 >= filtered.length} onClick={() => flip(index + 1)}>
            Next
          </button>
        </footer>
      )}
    </section>
  );
}

export function Editor({ item, items, sales = [], shows = [], saveItem, allocateCost, close, fees, categories:configured }) {
  const isPending = item.id != null && item.cost == null;
  const [error, setError] = useState('');
  const [id] = useState(() => item.id ?? crypto.randomUUID());
  const [photos, setPhotos] = useState(item.photos ?? []);
  const [saving, setSaving] = useState(false);
  const [cost, setCost] = useState(item.cost == null ? '' : item.cost);
  const [keepPending, setKeepPending] = useState(isPending);
  const [price, setPrice] = useState(item.price ?? '');
  const [target, setTarget] = useState(30);
  const [markup, setMarkup] = useState(false);
  const linkedTrade = item.id != null
    ? sales.find((s) => s.id === item.tradeSaleId || s.incoming?.some((inc) => inc.id === item.id))
    : null;
  const [tradePhoto, setTradePhoto] = useState('');
  const [photoLoading, setPhotoLoading] = useState(Boolean(linkedTrade?.photoPath));

  useEffect(() => {
    if (!linkedTrade?.photoPath) return;
    let active = true;
    fetchTradePhoto(linkedTrade.photoPath)
      .then((res) => { if (active && res?.jpeg) setTradePhoto(res.jpeg); })
      .catch(() => {})
      .finally(() => { if (active) setPhotoLoading(false); });
    return () => { active = false; };
  }, [linkedTrade?.photoPath]);
  async function submit(event) {
    event.preventDefault();
    setError('');
    const row = Object.fromEntries(new FormData(event.target));
    for (const k of ['name', 'sku', 'category']) row[k] = row[k].trim();
    if (!row.name || !row.category) return setError('Enter a name and category.');
    if (!row.sku) row.sku = 'DB-' + crypto.randomUUID().slice(0, 8).toUpperCase();
    if (items.some((i) => i.id !== item.id && i.sku.toLowerCase() === row.sku.toLowerCase()))
      return setError('This SKU already exists. Edit that item to change its quantity.');
    if (!keepPending && isPending && cost === '')
      return setError('Enter an allocated buy cost or keep cost pending.');
    for (const k of ['qty', ...Object.keys(prices)]) row[k] = Number(row[k]);
    if (keepPending) row.cost = null;
    const details = { ...item.details };
    for (const key of Object.keys(detailLabels)) {
      details[key] = row[key].trim();
      delete row[key];
    }
    details.grader = details.grader.toUpperCase();
    const next = {
      ...item,
      ...row,
      id,
      details,
    };
    setSaving(true);
    try {
      next.photos = await uploadNewPhotos(id, photos, setPhotos);
      if (item.id != null && (isPending || item.tradeSaleId) && !keepPending) {
        await allocateCost(next.id, next.cost, next);
      } else {
        await saveItem(next);
      }
      close();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }
  const calculated = targetPrice(Number(cost), fees, Number(target), markup);
  return (
    <form onSubmit={submit} className="stack">
      {item.id != null && <h2>{needsDetails(item) ? 'Finish this trade-in' : isPending ? 'Add its cost' : 'Edit item'}</h2>}
      {isPending && (
        <p className="cost-pending-banner">
          {needsDetails(item)
            ? 'Taken at a show with just a photo. Name the card and enter what it was worth to you.'
            : 'This item has no buy cost yet. Enter it below so profit adds up.'}
        </p>
      )}
      {linkedTrade && (
        <div className="trade-ref-card">
          <h3>Linked trade reference</h3>
          <p>
            <strong>{linkedTrade.date}</strong> ·{' '}
            {shows.find((s) => s.id === linkedTrade.showId)?.name || 'Direct trade'} ·{' '}
            Traded away {linkedTrade.qty} × {linkedTrade.name} (cost {money(linkedTrade.cost)} ea)
            {linkedTrade.price > 0 && ` + ${money(linkedTrade.qty * linkedTrade.price)} cash`}
          </p>
          {photoLoading && <p>Loading reference photo…</p>}
          {tradePhoto && <img src={tradePhoto} alt="Linked trade reference" />}
        </div>
      )}
      <label>
        Product name
        <input autoFocus={!isPending || needsDetails(item)} onFocus={(e) => needsDetails(item) && e.target.select()} name="name" defaultValue={item.name} required />
      </label>
      <div className="fields">
        <label>
          SKU
          <input name="sku" placeholder="Auto-generate" defaultValue={item.sku} />
        </label>
        <label>
          Quantity
          <input name="qty" type="number" min="0" required defaultValue={item.qty ?? 1} />
        </label>
        <label>
          Category
          <input name="category" list="ims-categories" defaultValue={item.category || 'Pokémon'} required />
        </label>
        <datalist id="ims-categories">
          {[...new Set([...(configured||['Pokémon','Supplies','Other']), ...categories(items)])].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </datalist>
        {Object.entries(prices).map(([key, label]) => (
          <label key={key}>
            {label} ($)
            <input
              type="number"
              name={key}
              min="0"
              step={key==='cost'?'any':'.01'}
              placeholder={key === 'cost' && keepPending ? 'Pending' : '0.00'}
              autoFocus={key === 'cost' && isPending && !needsDetails(item)}
              {...(key === 'cost'
                ? {
                    value: cost,
                    onChange: (e) => {
                      setCost(e.target.value);
                      if (e.target.value !== '') setKeepPending(false);
                    },
                  }
                : key === 'price'
                  ? { value: price, onChange: (e) => setPrice(e.target.value) }
                  : { defaultValue: item[key] })}
            />
          </label>
        ))}
      </div>
      {(isPending || item.tradeSaleId) && (
        <label className="inline-check">
          <input
            type="checkbox"
            checked={keepPending}
            onChange={(e) => {
              setKeepPending(e.target.checked);
              if (e.target.checked) setCost('');
            }}
          />
          Keep cost pending (allocate later)
        </label>
      )}
      <ItemPhotos photos={photos} onChange={setPhotos} />
      <details open={needsCert(item)}>
        <summary>Card details{needsCert(item) ? ' · cert number needed' : ''}</summary>
        <div className="fields">
          {Object.entries(detailLabels).map(([key, label]) => (
            <label key={key}>
              {label}
              <input name={key} defaultValue={item.details?.[key]} inputMode={key === 'cert' ? 'numeric' : undefined} />
            </label>
          ))}
        </div>
      </details>
      <details>
        <summary>Calculate price</summary>
        <div className="line">
          <select aria-label="Pricing method" value={markup?"Markup":"Margin"} onChange={(e) => setMarkup(e.target.value === 'Markup')}>
            <option>Margin</option>
            <option>Markup</option>
          </select>
          <input
            aria-label="Target percentage"
            type="number"
            min="0"
            step="any"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          />
          %
          <button type="button" disabled={calculated == null} onClick={() => setPrice(calculated)}>
            {calculated == null ? 'Invalid target' : 'Use ' + money(calculated)}
          </button>
        </div>
      </details>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={saving}>{saving ? 'Saving…' : item.id == null ? 'Add to inventory' : 'Save changes'}</button>
    </form>
  );
}

export function Expenses({ fees, saveSettings }) {
  const [rows, setRows] = useState(
    fees.length
      ? fees
      : ['Outbound shipping', 'Packaging', 'Platform fees'].map((name, i) => ({
          name,
          kind: 'sell',
          unit: i === 2 ? '%' : '$',
          value: 0,
        })),
  );
  const update = (i, patch) => setRows(rows.map((r, j) => (i === j ? { ...r, ...patch } : r)));
  return (
    <form
      className="panel stack"
      onSubmit={(e) => {
        e.preventDefault();
        saveSettings({ fees: rows }).catch(() => {});
      }}
    >
      <h2>Selling costs</h2>
      <p>Flat amounts apply per item. Percentage fees use the sale price.</p>
      {rows.map((r, i) => (
        <div className="line" key={i}>
          <input
            aria-label="Expense name"
            value={r.name}
            required
            onChange={(e) => update(i, { name: e.target.value })}
          />
          <input
            aria-label={r.name + ' amount'}
            type="number"
            min="0"
            step=".01"
            required
            value={r.value}
            onChange={(e) => update(i, { value: e.target.value })}
          />
          <select
            aria-label={r.name + ' unit'}
            value={r.unit}
            onChange={(e) => update(i, { unit: e.target.value })}
          >
            <option>$</option>
            <option>%</option>
          </select>
          <button
            type="button"
            aria-label={'Remove ' + r.name}
            onClick={() => setRows(rows.filter((_, j) => i !== j))}
          >
            <Icon name="trash" size={16} />
          </button>
        </div>
      ))}
      <div className="line">
        <button
          type="button"
          onClick={() => setRows([...rows, { name: '', value: 0, kind: 'sell', unit: '$' }])}
        >
          Add selling cost
        </button>
        <button className="primary">Save settings</button>
      </div>
    </form>
  );
}
