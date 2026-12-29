import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LabelPreview } from './LabelPreview';
import { labelSizes } from './labelImage';
import { nextShow } from './showStock';
import { today } from './saleMath';
import './tools.css';

const dollars = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });

const priceChoices = { market: 'Market', price: 'Price', percent: '% of market', none: 'No price' };

const emptyLabel = { name: '', sku: '', price: '' };

export function Labels({ items, shows, currentId, saveItem, packForShow, selectedIds = [] }) {
  const [query, setQuery] = useState('');
  const [counts, setCounts] = useState(() => Object.fromEntries(selectedIds.map(id => [id, 1])));
  const [printing, setPrinting] = useState(false);
  const [dpi, setDpi] = useState(203);
  const [size, setSize] = useState('2x1');
  const [paper, setPaper] = useState('individual');
  const [prices, setPrices] = useState({});
  const [custom, setCustom] = useState(emptyLabel);
  const [message, setMessage] = useState('');
  const [showId, setShowId] = useState(() => nextShow(shows, currentId, today()));
  const previewRef = useRef(null);

  useEffect(() => {
    if (!selectedIds?.length) return;
    setCounts(Object.fromEntries(selectedIds.map((id) => [id, 1])));
    previewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [selectedIds]);

  // A label means the card is going to the show, so it comes off the online store.
  async function labelled(list) {
    if (!showId) return;
    const name = shows.find((show) => show.id === showId)?.name;
    try {
      const packed = await packForShow(showId, list.map((item) => ({ itemId: item.id, qty: counts[item.id] })));
      const short = packed.filter((row) => row.packed < row.requested);
      const names = short.map((row) => items.find((item) => item.id === row.itemId)?.name).join(', ');
      setMessage(short.length
        ? `Someone is buying ${names} online right now, so leave it out until that finishes.`
        : `Set aside for ${name} and taken off the online store.`);
    } catch (err) {
      setMessage(`The labels are ready, but the cards are still on the online store. ${err.message}`);
    }
  }

  const visible = items.filter((item) =>
    [item.name, item.sku, item.category].some((value) =>
      String(value ?? '').toLowerCase().includes(query.trim().toLowerCase()),
    ),
  );
  const selected = items.filter((item) => counts[item.id] > 0);
  const total = selected.reduce((sum, item) => sum + counts[item.id], 0);

  useEffect(() => {
    if (!printing) return;
    let active = true;
    const images=Array.from(document.querySelectorAll('.ims-print-root img'));
    Promise.all(images.map(img=>img.decode())).then(()=>{
      if(active)window.print();
    }).catch(()=>{if(active)setMessage('A label could not be printed. Check the preview and label size.');})
      .finally(()=>{if(active)setPrinting(false);});
    return ()=>{active=false;};
  }, [printing]);

  function setCount(id, value) {
    setCounts((previous) => ({
      ...previous,
      [id]: Math.max(0, Math.min(999, Math.trunc(Number(value)) || 0)),
    }));
  }

  async function addCustom(event) {
    event.preventDefault();
    const name = custom.name.trim();
    if (!name) return;
    const sku = custom.sku.trim() || `DBC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    if (items.some((item) => item.sku.trim().toLowerCase() === sku.toLowerCase())) {
      setMessage('An item already uses this code.');
      return;
    }
    const id = crypto.randomUUID();
    try {
      await saveItem({
        id,
        sku,
        name,
        category: 'Uncategorized',
        qty: 1,
        cost: 0,
        market: 0,
        price: Number(custom.price),
      });
      setCount(id, 1);
      setPrices(previous => ({ ...previous, [id]: { mode: 'price' } }));
      setQuery('');
      setCustom(emptyLabel);
      setMessage('Item added and selected for printing.');
    } catch (err) {
      setMessage(err.message);
    }
  }

  function changePrice(id, patch) {
    setPrices(previous => ({ ...previous, [id]: { ...previous[id], ...patch } }));
  }

  function defaultPrice(item){return item.market ? 'market' : 'price';}
  function labelPrice(item) {
    const { mode = defaultPrice(item), percent = 80 } = prices[item.id] ?? {};
    if (mode === 'none') return null;
    return mode === 'percent' ? item.market * Number(percent) / 100 : item[mode];
  }

  const previewProps = {selected,counts,size,format:'qr',dpi,priceText:item=>labelPrice(item)>0?dollars.format(labelPrice(item)):''};
  const [width, height] = labelSizes[size];
  const labelStyle = { '--ims-label-width': width, '--ims-label-height': height };
  const pageStyle = paper === 'individual'
    ? `@page { size: ${width} ${height}; margin: 0; }`
    : `@page { size: ${paper === 'a4' ? 'A4' : 'letter'}; margin: 6mm; }`;
  return (
    <div className="ims-tools">
      <section className="panel">
        <div className="ims-tool-heading">
          <h2>Label settings</h2>
          <button
            type="button"
            className="primary"
            disabled={!total || printing}
            onClick={() => { setPrinting(true); labelled(selected); }}
          >
            Print Labels{total ? ` (${total})` : ''}
          </button>
        </div>
        {message && <p role="status">{message}</p>}
        <div className="ims-tool-fields">
          <label>
            Going to
            <select value={showId} onChange={(event) => setShowId(event.target.value)}>
              {shows.map((show) => <option key={show.id} value={show.id}>{show.name} · {show.date}</option>)}
              <option value="">Not a show (stays online)</option>
            </select>
          </label>
          <label>
            Search inventory
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search by name, SKU or category"
            />
          </label>
          <label>
            Label size
            <select value={size} onChange={(event) => setSize(event.target.value)}>
              <option value="2x1">2 × 1 in</option>
              <option value="4x2">4 × 2 in</option>
              <option value="3x2">3 × 2 in</option>
              <option value="4x3">4 × 3 in</option>
              {['30x20','40x30','50x25','50x30'].map(v=><option key={v} value={v}>{v.replace('x',' × ')} mm</option>)}
            </select>
          </label>
          <label>
            Resolution
            <select value={dpi} onChange={e=>setDpi(Number(e.target.value))}><option value="203">203 dpi</option><option value="300">300 dpi</option></select>
          </label>
          <label>
            Paper
            <select value={paper} onChange={(event) => setPaper(event.target.value)}>
              <option value="a4">A4</option>
              <option value="letter">Letter</option>
              <option value="individual">Individual labels</option>
            </select>
          </label>
          <button
            type="button"
            disabled={!visible.length}
            onClick={() =>
              setCounts((previous) => ({
                ...previous,
                ...Object.fromEntries(visible.map((item) => [item.id, previous[item.id] || 1])),
              }))
            }
          >
            Select All
          </button>
          <button type="button" disabled={!total} onClick={() => setCounts({})}>
            Select None
          </button>
        </div>
        {visible.length ? (
          <ul className="ims-tool-list ims-label-list">
            {visible.map((item) => (
              <li key={item.id}>
                <div className="ims-tool-actions">
                  <input
                    type="checkbox"
                    checked={counts[item.id] > 0}
                    onChange={(event) => setCount(item.id, event.target.checked ? 1 : 0)}
                    aria-label={`Select ${item.name}`}
                  />
                  <div>
                    <strong>{item.name}</strong>
                    <small>
                      {item.sku || 'No SKU'} · {dollars.format(item.price ?? 0)}
                    </small>
                  </div>
                </div>
                {counts[item.id] > 0 && (
                  <div className="ims-tool-actions">
                    <label>
                      Price
                      <select
                        aria-label={`Price for ${item.name}`}
                        value={prices[item.id]?.mode ?? defaultPrice(item)}
                        onChange={(event) => changePrice(item.id, { mode: event.target.value })}
                      >
                        {Object.entries(priceChoices).map(([value, label]) => (
                          <option key={value} value={value}>{label}</option>
                        ))}
                      </select>
                    </label>
                    {prices[item.id]?.mode === 'percent' && (
                      <label className="ims-tool-qty">
                        %
                        <input
                          aria-label={`Market percentage for ${item.name}`}
                          type="number"
                          min="1"
                          max="200"
                          value={prices[item.id]?.percent ?? 80}
                          onChange={(event) => changePrice(item.id, { percent: Math.max(1, Math.min(200, Number(event.target.value))) })}
                        />
                      </label>
                    )}
                    <label className="ims-tool-qty">
                      Labels
                      <input
                        type="number"
                        min="1"
                        max="999"
                        value={counts[item.id]}
                        onChange={(event) => setCount(item.id, event.target.value)}
                        aria-label={`Label quantity for ${item.name}`}
                      />
                    </label>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p>No matching inventory items.</p>
        )}
      </section>
      <section className="panel" ref={previewRef}>
        <LabelPreview {...previewProps} onLabelled={labelled}/>
      </section>
      <section className="panel">
        <h2>Custom Label</h2>
        <form className="ims-tool-fields" onSubmit={addCustom}>
          <label>
            Name
            <input
              required
              value={custom.name}
              onChange={(event) => setCustom({ ...custom, name: event.target.value })}
            />
          </label>
          <label>
            Code
            <input
              placeholder="Auto-generated if blank"
              value={custom.sku}
              onChange={(event) => setCustom({ ...custom, sku: event.target.value })}
            />
          </label>
          <label>
            Price (AUD)
            <input
              type="number"
              min="0"
              step="0.01"
              value={custom.price}
              onChange={(event) => setCustom({ ...custom, price: event.target.value })}
            />
          </label>
          <button className="primary">Add to Inventory</button>
        </form>
      </section>
      {printing &&
        createPortal(
          <div className="ims ims-print-root">
            <style>{pageStyle}</style>
            <div className={paper === 'individual' ? 'ims-print-single' : 'ims-print-grid'} style={labelStyle}>
              <LabelPreview {...previewProps} printing/>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
