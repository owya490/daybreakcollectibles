import { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon';
import { Editor } from './Stock';
import { planBatch } from './batch';
import { findSku } from './scanner';
import { money } from './pricing';
import { readFile, parseRows } from './spreadsheets';
import { isCollectr, parseCollectr } from './collectr';
import CollectrImport from './CollectrImport';

const blank = () => ({ key: crypto.randomUUID(), name: '', qty: '1', cost: '', price: '' });
const typed = (row) => Boolean(row.name.trim() || row.cost || row.price);

function Batch({ items, upsertItems, categories, close, setGuard }) {
  const [rows, setRows] = useState(() => [blank(), blank(), blank()]);
  const [category, setCategory] = useState(categories[0] || 'Pokémon');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [collectr, setCollectr] = useState(null);
  const file = useRef(null);
  const filled = rows.filter(typed);
  const units = filled.reduce((sum, row) => sum + (Number(row.qty) || 0), 0);
  const spend = filled.reduce((sum, row) => sum + (Number(row.qty) || 0) * (Number(row.cost) || 0), 0);

  useEffect(() => {
    setGuard(filled.length ? 'Discard this batch?' : '');
  }, [filled.length]);

  const change = (key, patch) => setRows((all) => all.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  async function load(event) {
    const [chosen] = event.target.files;
    event.target.value = '';
    if (!chosen) return;
    setError('');
    try {
      const sheet = await readFile(chosen);
      if (isCollectr(sheet.headers)) return setCollectr(parseCollectr(sheet));
      const parsed = parseRows(sheet);
      const text = (value) => (value == null ? '' : String(value));
      setRows((all) => [
        ...all.filter(typed),
        ...parsed.map((row) => ({
          ...row,
          key: crypto.randomUUID(),
          qty: text(row.qty || 1),
          cost: text(row.cost),
          price: text(row.price),
        })),
      ]);
    } catch (err) {
      setError(err.message || 'Could not read that file.');
    }
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { changes } = planBatch(items, filled, { category });
      await upsertItems(changes);
      setGuard('');
      close(true);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  if (collectr) {
    return (
      <CollectrImport
        rows={collectr}
        items={items}
        upsertItems={upsertItems}
        cancel={() => setCollectr(null)}
        done={() => { setGuard(''); close(); }}
      />
    );
  }
  return (
    <form className="stack" onSubmit={submit}>
      <div className="line batch-top">
        <label>
          Category for this batch
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {categories.map((name) => <option key={name}>{name}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => file.current.click()}>
          <Icon name="upload" size={16} /> Fill from a spreadsheet or Collectr export
        </button>
        <input ref={file} type="file" accept=".csv,.xls,.xlsx" hidden onChange={load} />
      </div>
      <div className="batch-rows">
        {rows.map((row, index) => {
          const match = row.sku ? findSku(items, row.sku) : null;
          return (
            <div className="batch-row" key={row.key} role="group" aria-label={`Item ${index + 1}`}>
              <label className="batch-name">
                Name
                <input value={row.name} onChange={(e) => change(row.key, { name: e.target.value })} />
              </label>
              <label>
                Qty
                <input type="number" inputMode="numeric" min="1" step="1" value={row.qty} onChange={(e) => change(row.key, { qty: e.target.value })} />
              </label>
              <label>
                Cost each ($)
                <input type="number" inputMode="decimal" min="0" step="any" value={row.cost} onChange={(e) => change(row.key, { cost: e.target.value })} />
              </label>
              <label>
                List price ($)
                <input type="number" inputMode="decimal" min="0" step="any" value={row.price} onChange={(e) => change(row.key, { price: e.target.value })} />
              </label>
              <button type="button" className="batch-remove" aria-label={`Remove item ${index + 1}`} onClick={() => setRows((all) => all.filter((r) => r.key !== row.key))}>
                <Icon name="x" size={16} />
              </button>
              {match && <small>Adds to the {match.qty} already in stock</small>}
            </div>
          );
        })}
      </div>
      <div>
        <button type="button" onClick={() => setRows((all) => [...all, blank()])}>
          <Icon name="plus" size={16} /> Another row
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={!filled.length || busy}>
        {busy ? 'Adding…' : filled.length ? `Add ${units} ${units === 1 ? 'unit' : 'units'} · ${money(spend)}` : 'Add batch'}
      </button>
    </form>
  );
}

export default function AddStock(props) {
  const { item, categories, items } = props;
  const [batch, setBatch] = useState(false);
  const names = [...new Set([...categories, ...items.map((i) => i.category)])].filter(Boolean);
  function choose(next) {
    props.setGuard('');
    setBatch(next);
  }
  return (
    <div className="stack">
      <h2>Add stock</h2>
      <div className="payment-modes two" role="group" aria-label="What are you adding?">
        <button type="button" aria-pressed={!batch} onClick={() => choose(false)}>Single item</button>
        <button type="button" aria-pressed={batch} onClick={() => choose(true)}>Batch</button>
      </div>
      {batch ? <Batch {...props} categories={names} /> : <Editor {...props} item={item} />}
    </div>
  );
}
