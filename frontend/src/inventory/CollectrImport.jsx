import { useMemo, useState } from 'react';
import { planCollectr } from './collectr';
import { money } from './pricing';

const count = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export default function CollectrImport({ rows, items, upsertItems, cancel, done }) {
  const [pricing, setPricing] = useState('later');
  const [useQuantities, setUseQuantities] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const plan = useMemo(() => planCollectr(items, rows, { pricing, useQuantities }), [items, rows, pricing, useQuantities]);

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await upsertItems(plan.changes);
      done();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <h3>Collectr export</h3>
      <dl className="show-figures">
        <div><dt>New</dt><dd>{count(plan.addedUnits, 'unit')} · {money(plan.addedCost)} cost</dd></div>
        <div><dt>Updated</dt><dd>{count(plan.updated, 'item')}</dd></div>
        <div><dt>Slabs without a cert number</dt><dd>{plan.withoutCert}</dd></div>
      </dl>
      {plan.withoutCert > 0 && (
        <p>To add cert numbers, put them in a “Cert” column and import the file again. For a line with several slabs, separate them with commas.</p>
      )}
      <label>
        Items without a sale price
        <select value={pricing} onChange={(e) => setPricing(e.target.value)}>
          <option value="later">Leave blank, I’ll price them later</option>
          <option value="collectr">Use Collectr’s price</option>
        </select>
      </label>
      {plan.differences.length > 0 && (
        <>
          <details>
            <summary>{count(plan.differences.length, 'quantity differs', 'quantities differ')} from Collectr</summary>
            <ul>{plan.differences.map((d) => <li key={d.name}>{d.name}: {d.here} here, {d.collectr} in Collectr</li>)}</ul>
          </details>
          <label className="inline-check">
            <input type="checkbox" checked={useQuantities} onChange={(e) => setUseQuantities(e.target.checked)} />
            Use Collectr’s quantities. Leave this off if you have sold cards here and not in Collectr.
          </label>
        </>
      )}
      {plan.missing.length > 0 && (
        <details>
          <summary>{count(plan.missing.length, 'item is', 'items are')} here but no longer in Collectr</summary>
          <p>These are left as they are.</p>
          <ul>{plan.missing.map((item) => <li key={item.id}>{item.name}</li>)}</ul>
        </details>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="line">
        <button className="primary" disabled={busy || !plan.changes.length}>
          {busy ? 'Importing…' : plan.changes.length ? 'Import' : 'Nothing to change'}
        </button>
        <button type="button" onClick={cancel}>Cancel</button>
      </div>
    </form>
  );
}
