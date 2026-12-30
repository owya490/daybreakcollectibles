import { useMemo, useState } from 'react';
import Icon from '../components/Icon';
import ItemPhotos from './ItemPhotos';
import { money } from './pricing';
import { findRuns, setTotals, suggestName } from './sets';
import { uploadNewPhotos } from './workspace';
import './sets.css';

const describe = (item) => [item.details?.cert ? `Cert ${item.details.cert}` : item.sku, `${item.qty} in stock`, money(item.price || item.market || null)].join(' · ');
const keyOf = (ids) => [...ids].sort().join();

/** Make a set from stock, or change one. `item` is the set, or empty; `startWith` lists item ids. */
export default function SetForm({ item = {}, startWith = [], items, pieces, sales, saveSet, deleteItems, close }) {
  const [id] = useState(() => item.id ?? crypto.randomUUID());
  const [chosen, setChosen] = useState(() => pieces[item.id] ?? startWith.map((itemId) => ({ itemId, qty: 1 })));
  const [name, setName] = useState(item.name ?? null);
  const [photos, setPhotos] = useState(item.photos ?? []);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const singles = useMemo(() => items.filter((row) => !pieces[row.id]), [items, pieces]);
  const runs = useMemo(() => {
    const made = new Set(Object.values(pieces).map((rows) => keyOf(rows.map((row) => row.itemId))));
    return findRuns(singles).filter((run) => !made.has(keyOf(run.map((row) => row.id))));
  }, [singles, pieces]);
  const rows = chosen
    .map(({ itemId, qty }) => ({ qty, item: singles.find((row) => row.id === itemId) }))
    .filter((row) => row.item)
    .sort((a, b) => (a.item.details?.cert || '').localeCompare(b.item.details?.cert || '', 'en', { numeric: true }));
  const totals = setTotals(rows);
  const fixed = item.id != null && sales.some((sale) => sale.itemId === item.id);
  const search = query.trim().toLowerCase();
  const matches = search
    ? singles
        .filter((row) => row.qty > 0 && !chosen.some((c) => c.itemId === row.id))
        .filter((row) => [row.name, row.sku, row.details?.set, row.details?.cert].join(' ').toLowerCase().includes(search))
        .slice(0, 8)
    : [];

  const setQty = (itemId, qty) =>
    setChosen(qty < 1 ? chosen.filter((c) => c.itemId !== itemId) : chosen.map((c) => (c.itemId === itemId ? { itemId, qty } : c)));

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (totals.count < 2) return setError('Choose at least two pieces.');
    const form = Object.fromEntries(new FormData(event.target));
    setSaving(true);
    try {
      const paths = await uploadNewPhotos(id, photos, setPhotos);
      await saveSet(
        {
          id,
          sku: item.sku || 'SET-' + id.slice(0, 8).toUpperCase(),
          name: form.name.trim(),
          price: Number(form.price),
          market: totals.market,
          notes: form.notes.trim(),
          photos: paths,
          version: item.version ?? 1,
        },
        rows.map((row) => ({ itemId: row.item.id, qty: row.qty })),
      );
      close();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  async function remove() {
    if (!confirm('Remove this set? Its pieces stay in your inventory.')) return;
    setSaving(true);
    try {
      await deleteItems([item.id]);
      close();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <form className="stack set-form" onSubmit={submit}>
      <h2>{item.id ? 'Edit set' : 'Make a set'}</h2>
      <p>Each piece stays in stock and can still sell by itself. If one sells, the set comes off sale.</p>

      {!item.id && !chosen.length && runs.length > 0 && (
        <section>
          <h3>Sequential certs in your stock</h3>
          <ul className="set-list">
            {runs.map((run) => (
              <li key={run[0].id}>
                <div>
                  <strong>{run.length} {run[0].details.grader} slabs · {run[0].details.cert}–{run.at(-1).details.cert}</strong>
                  <small>{[...new Set(run.map((row) => row.name))].join(', ')}</small>
                </div>
                <button type="button" onClick={() => setChosen(run.map((row) => ({ itemId: row.id, qty: 1 })))}>Use these</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {rows.length > 0 && (
        <section>
          <h3>In this set ({totals.count})</h3>
          <ul className="set-list">
            {rows.map(({ item: piece, qty }) => (
              <li key={piece.id}>
                <div><strong>{piece.name}</strong><small>{describe(piece)}</small></div>
                {!fixed && (
                  <div className="set-qty" role="group" aria-label={`How many of ${piece.name}`}>
                    <button type="button" aria-label={qty > 1 ? 'One fewer' : `Take ${piece.name} out`} onClick={() => setQty(piece.id, qty - 1)}><Icon name={qty > 1 ? 'minus' : 'x'} size={15} /></button>
                    <span>{qty}</span>
                    <button type="button" aria-label="One more" disabled={qty >= piece.qty} onClick={() => setQty(piece.id, qty + 1)}><Icon name="plus" size={15} /></button>
                  </div>
                )}
                {fixed && <span>{qty}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {fixed ? (
        <p>This set has sold, so its pieces can’t change. Make a new set instead.</p>
      ) : (
        <div>
          <label>
            Add a piece
            <input type="search" value={query} placeholder="Name, SKU or cert" onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()} />
          </label>
          {matches.length > 0 && (
            <ul className="set-list">
              {matches.map((row) => (
                <li key={row.id}>
                  <div><strong>{row.name}</strong><small>{describe(row)}</small></div>
                  <button type="button" aria-label={`Add ${row.name} ${row.details?.cert || row.sku}`} onClick={() => setChosen([...chosen, { itemId: row.id, qty: 1 }])}>Add</button>
                </li>
              ))}
            </ul>
          )}
          {search && !matches.length && <p>Nothing else in stock matches “{query.trim()}”.</p>}
        </div>
      )}

      {rows.length > 0 && (
        <dl className="show-figures">
          <div><dt>Cost</dt><dd>{totals.cost == null ? 'Pending' : money(totals.cost)}</dd></div>
          <div><dt>Sold separately</dt><dd>{money(totals.separately)}</dd></div>
          <div><dt>Sets you can make</dt><dd>{totals.available}</dd></div>
        </dl>
      )}
      <label>
        Set name
        <input name="name" required value={name ?? suggestName(rows)} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Set price ($)
        <input name="price" type="number" min="0" step=".01" required defaultValue={item.price ?? ''} />
      </label>
      <label>
        Private notes
        <input name="notes" defaultValue={item.details?.notes} />
      </label>
      <ItemPhotos photos={photos} onChange={setPhotos} />
      {!photos.length && <p>Without a photo of the set, the shop shows its pieces’ photos.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="line">
        <button className="primary" disabled={saving}>{saving ? 'Saving…' : item.id ? 'Save changes' : 'Make set'}</button>
        {item.id && <button type="button" className="danger" disabled={saving} onClick={remove}>Remove set</button>}
      </div>
    </form>
  );
}
