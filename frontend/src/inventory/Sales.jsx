import { useEffect, useRef, useState } from 'react';
import { useQrCamera, CameraPhotoScanButton, findSku } from './scanner';
import { today, totals, tradeSummary, salesCSV, sellingFee, reportRange } from './saleMath';
import { fetchTradePhoto } from './workspace';
import { qrImage, pngFile } from './labelImage';
import { money } from './pricing';
import { download } from '../lib/util';
import Icon from '../components/Icon';
import PhotoInput from './PhotoInput';
import './sales.css';

const paymentModes = [
  ['cash', 'Cash sale'],
  ['trade', 'Trade'],
  ['mixed', 'Part trade + cash'],
];

const paymentLabel = (payment) =>
  ({ trade: 'Trade', mixed: 'Trade + Cash', card: 'Card' })[payment] || 'Cash';

function blankIncoming() {
  return {
    id: crypto.randomUUID(),
    name: '',
    sku: '',
    category: 'Singles',
    qty: 1,
    cost: '',
    pendingCost: true,
    market: '',
    price: '',
  };
}

function incomingFromSale(sale) {
  return (sale?.incoming || []).map((row) => ({
    id: row.id,
    name: row.name || '',
    sku: row.sku || '',
    category: row.category || 'Singles',
    qty: row.qty ?? 1,
    cost: row.cost == null ? '' : row.cost,
    pendingCost: row.cost == null,
    market: row.market || '',
    price: row.price || '',
  }));
}

export function SaleForm({ items, shows = [], saveSale, fees, initial = {}, close, printLabels }) {
  const { sale, item, showId, payment: initialPayment } = initial;
  const [payment, setPayment] = useState(sale?.payment || initialPayment || 'cash');
  const [event, setEvent] = useState(sale?.showId ?? showId ?? '');
  const [sku, setSku] = useState(sale?.sku ?? item?.sku ?? '');
  const [custom, setCustom] = useState(sale ? sale.itemId == null : !items.length);
  const [selected, setSelected] = useState(sale?.itemId ?? item?.id);
  const [qty, setQty] = useState(sale?.qty ?? 1);
  const [price, setPrice] = useState(
    sale?.price ?? ((initialPayment === 'trade') ? 0 : (item?.price || item?.market || '')),
  );
  const [error, setError] = useState('');
  const [date, setDate] = useState(sale?.date || shows.find((s) => s.id === event)?.date || today());
  const [name, setName] = useState(sale?.name || '');
  const [cost, setCost] = useState(sale?.cost ?? item?.cost ?? 0);
  const [fee, setFee] = useState(sale?.fee ?? null);
  const [incoming, setIncoming] = useState(() =>
    sale?.incoming?.length
      ? incomingFromSale(sale)
      : (initialPayment === 'trade' || initialPayment === 'mixed') ? [blankIncoming()] : [],
  );
  const [photo, setPhoto] = useState('');
  const [photoChanged, setPhotoChanged] = useState(false);
  const [photoLoading, setPhotoLoading] = useState(Boolean(sale?.photoPath));
  const [saving, setSaving] = useState(false);
  const [completedTrade, setCompletedTrade] = useState(null);

  const isTrade = payment === 'trade' || payment === 'mixed';
  const product = items.find((i) => i.id === selected);
  const effectivePrice = payment === 'trade' ? 0 : Number(price || 0);
  const feePerUnit = fee === null ? (payment === 'trade' ? 0 : sellingFee(effectivePrice, fees)) : Number(fee);
  const input = useRef(null);
  const categories = [...new Set(['Singles', 'Pokémon', 'Booster Box', 'Elite Trainer Box', 'Collection Box', 'Other', ...items.map((i) => i.category)])].filter(Boolean);

  useEffect(() => {
    if (!sale?.photoPath) return;
    let active = true;
    fetchTradePhoto(sale.photoPath)
      .then((res) => {
        if (active && res?.jpeg) setPhoto(res.jpeg);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setPhotoLoading(false);
      });
    return () => { active = false; };
  }, [sale?.photoPath]);

  function selectPayment(nextMode) {
    setError('');
    setPayment(nextMode);
    if (nextMode === 'trade') {
      setPrice(0);
    } else if (nextMode === 'cash' && (price === 0 || price === '0' || price === '')) {
      setPrice(product?.price || product?.market || '');
    }
    if ((nextMode === 'trade' || nextMode === 'mixed') && incoming.length === 0) {
      setIncoming([blankIncoming()]);
    }
  }

  function choose(row, code = '') {
    setError('');
    setSku(row?.sku ?? code);
    setSelected(row?.id);
    setCost(row?.cost ?? 0);
    if (payment !== 'trade') {
      setPrice(row?.price || row?.market || '');
    }
    setFee(null);
  }

  function lookup(code) {
    const row = findSku(items, code);
    choose(row, code);
    if (row) setCustom(false);
  }

  const { camera, video, toggleCamera, scanPhotoFile, decodingPhoto } = useQrCamera(lookup, setError, input);

  function updateIncoming(index, patch) {
    setIncoming((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function addIncomingRow() {
    setIncoming((rows) => [...rows, blankIncoming()]);
  }

  function removeIncomingRow(index) {
    setIncoming((rows) => (rows.length > 1 ? rows.filter((_, i) => i !== index) : rows));
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (!custom && !product && !sale) return setError('Choose an inventory item or use Custom item.');
    if (custom && !name.trim()) return setError('Enter the product name.');

    const saleId = sale?.id ?? crypto.randomUUID();
    let incomingItems;

    if (isTrade) {
      if (!incoming.length) return setError('Add at least one traded-in card.');
      const existingIncomingIds = new Set((sale?.incoming || []).map((r) => r.id));
      const usedSkus = new Set(
        items.filter((i) => !existingIncomingIds.has(i.id)).map((i) => i.sku.trim().toLowerCase()),
      );
      incomingItems = [];
      for (const row of incoming) {
        if (!row.name.trim()) return setError('Enter a name for every traded-in card.');
        const rowQty = Number(row.qty);
        if (!Number.isSafeInteger(rowQty) || rowQty < 1) return setError('Traded-in quantity must be a whole number of at least 1.');
        const rowCost = row.pendingCost ? null : Number(row.cost || 0);
        if (rowCost != null && (!Number.isFinite(rowCost) || rowCost < 0)) return setError('Enter a valid non-negative allocated cost.');
        const generatedSku = row.sku.trim() || 'TRD-' + crypto.randomUUID().slice(0, 8).toUpperCase();
        if (usedSkus.has(generatedSku.toLowerCase())) {
          return setError(`SKU ${generatedSku} is already in use. Leave blank to auto-generate a unique QR code.`);
        }
        usedSkus.add(generatedSku.toLowerCase());
        incomingItems.push({
          id: row.id || crypto.randomUUID(),
          sku: generatedSku,
          name: row.name.trim(),
          category: row.category.trim() || 'Singles',
          qty: rowQty,
          cost: rowCost,
          market: Number(row.market || 0),
          price: Number(row.price || 0),
          tradeSaleId: saleId,
        });
      }
    }

    let photoPath = sale?.photoPath ?? null;
    let photoOption;
    if (isTrade && photoChanged) {
      if (photo) {
        photoOption = photo;
      } else {
        photoPath = null;
      }
    } else if (!isTrade) {
      photoPath = null;
    }

    const next = {
      id: saleId,
      date,
      showId: event || null,
      itemId: custom ? null : selected,
      sku: sku.trim(),
      name: custom ? name.trim() : product?.name || sale.name,
      cost: Number(cost || 0),
      qty: Number(qty),
      price: effectivePrice,
      fee: feePerUnit,
      payment,
      ...(isTrade ? { incoming: incomingItems } : {}),
      photoPath,
    };

    setSaving(true);
    try {
      await saveSale(next, photoOption ? { photo: photoOption } : undefined);
      if (!sale && isTrade && incomingItems?.length) {
        setCompletedTrade({ sale: next, incoming: incomingItems });
      } else {
        close();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (completedTrade) {
    const newIds = completedTrade.incoming.map((row) => row.id);
    const saveQrPng = (row, url) => {
      const file = pngFile(row, url, 'qr');
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      link.click();
    };
    return (
      <div className="stack trade-done">
        <h2>{completedTrade.sale.payment === 'mixed' ? 'Part trade + cash recorded' : 'Trade recorded'}</h2>
        <p>
          Outgoing: <strong>{completedTrade.sale.qty} × {completedTrade.sale.name}</strong>
          {completedTrade.sale.price > 0 && ` (+ ${money(completedTrade.sale.qty * completedTrade.sale.price)} cash)`}
        </p>
        <div className="trade-done-list">
          <h3>New traded-in inventory &amp; QR code{completedTrade.incoming.length > 1 ? 's' : ''} ({completedTrade.incoming.length})</h3>
          <ul>
            {completedTrade.incoming.map((row) => {
              let qrUrl = '';
              try { qrUrl = qrImage(row); } catch { qrUrl = ''; }
              return (
                <li key={row.id} className="trade-done-item">
                  {qrUrl && (
                    <img
                      src={qrUrl}
                      alt={`QR code for ${row.name}`}
                      className="trade-done-qr"
                      width={76}
                      height={76}
                    />
                  )}
                  <div className="trade-done-meta">
                    <strong>{row.name}</strong>
                    <small>QR SKU: {row.sku} · Qty {row.qty}</small>
                    <div>
                      {row.cost == null ? (
                        <span className="pending-pill">Cost pending</span>
                      ) : (
                        <span>{money(row.cost)} ea</span>
                      )}
                    </div>
                  </div>
                  {qrUrl && (
                    <button type="button" onClick={() => saveQrPng(row, qrUrl)}>
                      <Icon name="download" size={14} />
                      QR PNG
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
        <p className="trade-hint">
          Download the QR PNG right away, or open Labels to share/print thermal labels on your phone.
          {completedTrade.incoming.some((r) => r.cost == null) && ' Allocate pending buy costs anytime in Inventory or Sales.'}
        </p>
        <div className="line">
          {printLabels && (
            <button
              type="button"
              className="primary"
              onClick={() => {
                printLabels(newIds);
                close();
              }}
            >
              <Icon name="qr" size={16} />
              Open in Labels (Print / Share)
            </button>
          )}
          <button type="button" onClick={close}>Done</button>
        </div>
      </div>
    );
  }

  const cashTotal = Number(qty || 0) * effectivePrice;
  const allocatedTradeTotal = isTrade
    ? incoming.reduce((sum, row) => sum + (row.pendingCost ? 0 : Number(row.qty || 0) * Number(row.cost || 0)), 0)
    : 0;
  const anyPendingCost = isTrade && incoming.some((row) => row.pendingCost);

  return (
    <form className="stack" onSubmit={submit}>
      <h2>{sale ? 'Edit transaction' : 'Record card-show sale or trade'}</h2>

      <div className="payment-modes" role="group" aria-label="Transaction type">
        {paymentModes.map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            disabled={Boolean(sale && (sale.payment === 'trade' || sale.payment === 'mixed') !== (mode === 'trade' || mode === 'mixed'))}
            aria-pressed={payment === mode}
            onClick={() => selectPayment(mode)}
          >
            {label}
          </button>
        ))}
      </div>

      {!sale && (
        <div className="line">
          <button type="button" aria-pressed={!custom} onClick={() => { setCustom(false); choose(item); }}>
            Inventory
          </button>
          <button type="button" aria-pressed={custom} onClick={() => { setCustom(true); choose(null, sku); }}>
            Custom item
          </button>
        </div>
      )}

      {!sale && (
        <div className="line">
          <input
            ref={input}
            placeholder="Type a SKU or scan a QR code"
            aria-label="Sale QR code"
            value={sku}
            onChange={(e) => (custom ? setSku(e.target.value) : lookup(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                lookup(sku);
              }
            }}
          />
          <button type="button" onClick={toggleCamera}>
            <Icon name="scan" size={17} />
            {camera ? 'Stop' : 'Scan'}
          </button>
          <CameraPhotoScanButton onChange={scanPhotoFile} disabled={decodingPhoto} label="Camera photo" />
        </div>
      )}

      {camera && <video ref={video} className="scan-camera" autoPlay muted playsInline />}

      {custom ? (
        <label>
          Outgoing item name
          <input required value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      ) : sale ? (
        <strong>{sale.name} · {sale.sku}</strong>
      ) : (
        <label>
          Outgoing inventory item
          <select
            value={selected ?? ''}
            required
            onChange={(e) => choose(items.find((i) => String(i.id) === e.target.value))}
          >
            <option value="">Choose a card or product</option>
            {items.map((i) => (
              <option value={i.id} key={i.id}>
                {i.name} · {i.sku} ({i.qty} in stock)
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="fields">
        <label>
          Sold at
          <select
            value={event}
            onChange={(e) => {
              const id = e.target.value;
              setEvent(id);
              setDate(shows.find((s) => s.id === id)?.date || today());
            }}
          >
            <option value="">Direct sale</option>
            {shows.map((s) => (
              <option value={s.id} key={s.id}>{s.name} · {s.date}</option>
            ))}
          </select>
        </label>
        <label>
          Date
          <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          Quantity out
          <input type="number" min="1" required value={qty} onChange={(e) => setQty(e.target.value)} />
        </label>
        {payment !== 'trade' && (
          <label>
            {payment === 'mixed' ? 'Cash received per item ($)' : 'Sale price per item ($)'}
            <input
              type="number"
              min="0"
              step=".01"
              required
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </label>
        )}
        <label>
          Buy cost per item ($)
          <input type="number" min="0" step="any" required value={cost} onChange={(e) => setCost(e.target.value)} />
        </label>
        <label>
          Selling fee per item ($)
          <input
            type="number"
            min="0"
            step="any"
            placeholder={feePerUnit.toFixed(2)}
            value={fee ?? ''}
            onChange={(e) => setFee(e.target.value === '' ? null : e.target.value)}
          />
        </label>
      </div>

      {product && product.cost == null && (
        <p className="trade-hint">Note: this outgoing item still has a pending buy cost.</p>
      )}

      {isTrade && (
        <div className="trade-section stack">
          <PhotoInput
            value={photo}
            loading={photoLoading}
            onChange={(nextPhoto) => {
              setPhoto(nextPhoto);
              setPhotoChanged(true);
            }}
          />

          <div className="line trade-section-head">
            <h3>Traded-in card{incoming.length > 1 ? 's' : ''}</h3>
            {!sale && (
              <button type="button" onClick={addIncomingRow}>
                <Icon name="plus" size={15} />
                Add card
              </button>
            )}
          </div>
          <p className="trade-hint">
            Each traded-in card is added to Inventory with a new QR code. Leave cost pending to allocate it later.
          </p>

          {incoming.map((row, index) => (
            <div className="trade-card-row" key={row.id || index}>
              <div className="line trade-card-head">
                <strong>Incoming card #{index + 1}</strong>
                {!sale && incoming.length > 1 && (
                  <button
                    type="button"
                    className="danger"
                    onClick={() => removeIncomingRow(index)}
                  >
                    Remove
                  </button>
                )}
              </div>
              <div className="fields">
                <label>
                  Card / product name
                  <input
                    required
                    placeholder="e.g. Umbreon VMAX Alt Art"
                    value={row.name}
                    onChange={(e) => updateIncoming(index, { name: e.target.value })}
                  />
                </label>
                <label>
                  Category
                  <input
                    list="trade-categories"
                    value={row.category}
                    onChange={(e) => updateIncoming(index, { category: e.target.value })}
                  />
                </label>
                <label>
                  Quantity in
                  <input
                    type="number"
                    min="1"
                    step="1"
                    required
                    readOnly={Boolean(sale)}
                    value={row.qty}
                    onChange={(e) => updateIncoming(index, { qty: e.target.value })}
                  />
                </label>
                <label>
                  New QR / SKU
                  <input
                    placeholder="Auto-generated QR SKU"
                    value={row.sku}
                    onChange={(e) => updateIncoming(index, { sku: e.target.value })}
                  />
                </label>
              </div>
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={row.pendingCost}
                  onChange={(e) => updateIncoming(index, { pendingCost: e.target.checked, ...(e.target.checked ? { cost: '' } : {}) })}
                />
                Allocate buy cost later (Cost pending)
              </label>
              {!row.pendingCost && (
                <div className="fields">
                  <label>
                    Allocated cost per item ($)
                    <input
                      type="number"
                      min="0"
                      step="any"
                      required
                      placeholder="0.00"
                      value={row.cost}
                      onChange={(e) => updateIncoming(index, { cost: e.target.value })}
                    />
                  </label>
                  <label>
                    Sell price ($)
                    <input
                      type="number"
                      min="0"
                      step=".01"
                      placeholder="Optional"
                      value={row.price}
                      onChange={(e) => updateIncoming(index, { price: e.target.value })}
                    />
                  </label>
                </div>
              )}
              {row.pendingCost && (
                <label>
                  Sell price ($)
                  <input
                    type="number"
                    min="0"
                    step=".01"
                    placeholder="Optional — for QR label"
                    value={row.price}
                    onChange={(e) => updateIncoming(index, { price: e.target.value })}
                  />
                </label>
              )}
            </div>
          ))}

          <datalist id="trade-categories">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>
      )}

      <div className="line trade-totals-preview">
        <strong>Cash {money(cashTotal)}</strong>
        {isTrade ? (
          <span>
            {anyPendingCost
              ? 'Trade profit pending cost allocation'
              : `Net with trade value ${money(cashTotal + allocatedTradeTotal - Number(qty || 0) * (Number(cost || 0) + feePerUnit))}`}
          </span>
        ) : (
          <span>Net before event costs {money(Number(qty || 0) * (effectivePrice - Number(cost || 0) - feePerUnit))}</span>
        )}
      </div>

      {error && <p role="alert">{error}</p>}

      <button className="primary" disabled={saving}>
        {sale
          ? 'Save changes'
          : payment === 'trade'
            ? 'Record trade'
            : payment === 'mixed'
              ? 'Record part trade + cash'
              : 'Record cash sale'}
      </button>
    </form>
  );
}

export function SalesSummary({ sales, shows }) {
  const { cashSales, tradeSales, tradeCount, allocatedValue, pendingCount } = tradeSummary(sales);
  const cashTotals = totals(cashSales, shows);
  const tradeCashTotals = totals(tradeSales, []);
  const allTotals = totals(sales, shows);

  return (
    <div className="sales-summaries">
      <dl className="ims-tool-summary">
        {Object.entries({
          'Units sold': cashTotals.units,
          Revenue: money(cashTotals.revenue),
          'Cost of goods': money(cashTotals.cost),
          'Selling fees': money(cashTotals.fees),
          'Event costs': money(cashTotals.overhead),
          'Net profit': money(cashTotals.profit),
        }).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>

      {tradeCount > 0 && (
        <dl className="ims-tool-summary trade-summary-bar" aria-label="Trade summary">
          <div>
            <dt>Trades</dt>
            <dd>{tradeCount}</dd>
          </div>
          <div>
            <dt>Trade cash boot</dt>
            <dd>{money(tradeCashTotals.revenue)}</dd>
          </div>
          <div>
            <dt>Allocated trade value</dt>
            <dd>{money(allocatedValue)}</dd>
          </div>
          <div>
            <dt>Pending cost items</dt>
            <dd>{pendingCount}</dd>
          </div>
          <div>
            <dt>Combined net</dt>
            <dd>{allTotals.profit == null ? 'Pending cost' : money(allTotals.profit)}</dd>
          </div>
        </dl>
      )}
    </div>
  );
}

function TradePhotoViewer({ photoPath, title, close }) {
  const [photo, setPhoto] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetchTradePhoto(photoPath)
      .then((res) => {
        if (active) setPhoto(res?.jpeg || '');
      })
      .catch((err) => {
        if (active) setError(err.message || 'Could not load trade photo.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [photoPath]);

  return (
    <div className="trade-photo-viewer" role="dialog" aria-label="Trade reference photo">
      <div className="trade-photo-card">
        <div className="line">
          <h3>{title || 'Trade reference photo'}</h3>
          <button type="button" onClick={close} aria-label="Close photo">
            <Icon name="x" size={16} />
          </button>
        </div>
        {loading && <p>Loading photo…</p>}
        {error && <p role="alert">{error}</p>}
        {photo && <img src={photo} alt="Trade reference" />}
      </div>
    </div>
  );
}

function SalesReport({ sales, shows }) {
  const [period, setPeriod] = useState('month');
  const [custom, setCustom] = useState({ from: today(), to: today() });
  const { from, to } = period === 'custom' ? custom : reportRange(period, today());
  const inside = (row) => (!from || row.date >= from) && (!to || row.date <= to);
  const rows = sales.filter(inside);
  const events = shows.filter(inside);
  return (
    <div className="sales-report stack">
      <div className="fields">
        <label>
          Report period
          <select value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="month">This month</option>
            <option value="last-month">Last month</option>
            <option value="fy">This financial year</option>
            <option value="all">All time</option>
            <option value="custom">Choose dates</option>
          </select>
        </label>
        {period === 'custom' && ['from', 'to'].map((key) => (
          <label key={key}>
            {key === 'from' ? 'From' : 'To'}
            <input type="date" value={custom[key]} onChange={(e) => setCustom({ ...custom, [key]: e.target.value })} />
          </label>
        ))}
      </div>
      <SalesSummary sales={rows} shows={events} />
      <div className="line">
        <button
          type="button"
          className="primary"
          disabled={!rows.length && !events.length}
          onClick={() => download(`daybreak-report-${from || 'start'}-to-${to || today()}.csv`, salesCSV(rows, events), 'text/csv')}
        >
          Download report
        </button>
        <span>{rows.length} {rows.length === 1 ? 'transaction' : 'transactions'}</span>
      </div>
    </div>
  );
}

const channelOf = (sale) => (sale.onlineOrderId ? 'online' : sale.showId || 'direct');

export function Sales({ items = [], sales = [], shows = [], voidSale, sell, show, printLabels, editItem }) {
  const [filter, setFilter] = useState(show?.id || 'all');
  const [kind, setKind] = useState('all');
  const [error, setError] = useState('');
  const [viewingPhoto, setViewingPhoto] = useState(null);
  const [reporting, setReporting] = useState(false);

  const channelSubset = filter === 'all' ? sales : sales.filter((s) => channelOf(s) === filter);
  const { cashSales, tradeSales } = tradeSummary(channelSubset);
  const subset = kind === 'cash' ? cashSales : kind === 'trades' ? tradeSales : channelSubset;
  const events = filter === 'all' ? shows : shows.filter((s) => s.id === filter);

  async function remove(sale) {
    const isTrade = sale.payment === 'trade' || sale.payment === 'mixed';
    const note = isTrade
      ? ' Outgoing units will be returned and unconsumed traded-in items will be removed.'
      : sale.itemId != null
        ? ' Its units will be returned to stock.'
        : '';
    const refund = sale.onlineOrderId ? ' This does not refund the buyer: do that in Stripe first.' : '';
    if (!confirm('Void this transaction?' + note + refund)) return;
    try {
      await voidSale(sale.id);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="panel ims-tools">
      <div className="line">
        <h2>{show ? 'Sales & trades at ' + show.name : 'Sales & trade history'}</h2>
        {!show && (
          <select aria-label="Sales channel" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All channels</option>
            <option value="direct">Direct sales</option>
            <option value="online">Online store</option>
            {shows.map((e) => (
              <option key={e.id} value={e.id}>{e.name} · {e.date}</option>
            ))}
          </select>
        )}
        <button
          className="primary"
          onClick={() => sell({ showId: events.length === 1 && filter !== 'all' ? events[0].id : null })}
        >
          Record sale / trade
        </button>
        <button aria-expanded={reporting} onClick={() => (show
          ? download('daybreak-show-' + show.date + '.csv', salesCSV(channelSubset, events), 'text/csv')
          : setReporting(!reporting))}
        >
          {show ? 'Download show report' : 'Generate report'}
        </button>
      </div>

      {reporting && <SalesReport sales={channelSubset} shows={events} />}

      <SalesSummary sales={channelSubset} shows={events} />

      <div className="line sales-kind-tabs" role="group" aria-label="Filter by transaction type">
        <button type="button" aria-pressed={kind === 'all'} onClick={() => setKind('all')}>
          All ({channelSubset.length})
        </button>
        <button type="button" aria-pressed={kind === 'cash'} onClick={() => setKind('cash')}>
          Sales ({cashSales.length})
        </button>
        <button type="button" aria-pressed={kind === 'trades'} onClick={() => setKind('trades')}>
          Trades ({tradeSales.length})
        </button>
      </div>

      {error && <p role="alert">{error}</p>}

      {subset.length ? (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {['Product', 'Type', 'Date', 'Qty', 'Paid', 'Traded in', 'Stock', ''].map((k) => (
                  <th key={k}>{k}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...subset]
                .sort((a, b) => b.date.localeCompare(a.date))
                .map((s) => {
                  const isTrade = s.payment === 'trade' || s.payment === 'mixed';
                  const incomingList = s.incoming || [];
                  return (
                    <tr key={s.id}>
                      <td>
                        {s.name}
                        <small>{shows.find((e) => e.id === s.showId)?.name || (s.onlineOrderId ? 'Online store' : 'Direct sale')} · {s.sku}</small>
                      </td>
                      <td>
                        <span className={`pay-badge pay-${s.payment || 'cash'}`}>
                          {paymentLabel(s.payment)}
                        </span>
                      </td>
                      <td>{s.date}</td>
                      <td>{s.qty}</td>
                      <td>
                        {s.payment === 'trade' ? '—' : money(s.price * s.qty)}
                        {s.payment !== 'trade' && s.qty > 1 && <small>{money(s.price)} ea</small>}
                      </td>
                      <td>
                        {incomingList.length ? (
                          <div className="trade-in-cell">
                            {incomingList.map((inc) => (
                              <div key={inc.id} className="trade-in-item">
                                <span>{inc.qty}× {inc.name}</span>
                                <small>
                                  {inc.sku} ·{' '}
                                  {inc.cost == null ? (
                                    <>
                                      <span className="pending-pill">Cost pending</span>
                                      {editItem && items.find((i) => i.id === inc.id) && (
                                        <>
                                          {' '}
                                          <button
                                            type="button"
                                            className="allocate-btn"
                                            onClick={() => editItem(items.find((i) => i.id === inc.id))}
                                          >
                                            Allocate
                                          </button>
                                        </>
                                      )}
                                    </>
                                  ) : (
                                    `${money(inc.cost)} cost`
                                  )}
                                </small>
                              </div>
                            ))}
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>{s.itemId == null ? 'Custom' : 'Inventory'}</td>
                      <td>
                        <div className="row-actions">
                          {s.photoPath && (
                            <button
                              type="button"
                              onClick={() => setViewingPhoto({ photoPath: s.photoPath, title: `${s.name} (${s.date})` })}
                            >
                              Photo
                            </button>
                          )}
                          {isTrade && incomingList.length > 0 && printLabels && (
                            <button
                              type="button"
                              onClick={() => printLabels(incomingList.map((i) => i.id))}
                            >
                              QR
                            </button>
                          )}
                          {!s.onlineOrderId && <button type="button" onClick={() => sell({ sale: s })}>Edit</button>}
                          <button type="button" className="danger" onClick={() => remove(s)}>Void</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{kind === 'trades' ? 'No trades recorded yet.' : kind === 'cash' ? 'No sales recorded yet.' : 'No sales or trades recorded yet.'}</p>
      )}

      {viewingPhoto && (
        <TradePhotoViewer
          photoPath={viewingPhoto.photoPath}
          title={viewingPhoto.title}
          close={() => setViewingPhoto(null)}
        />
      )}
    </section>
  );
}
