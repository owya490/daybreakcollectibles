import { useState } from 'react';
import { Sales } from './Sales';
import { today, totals, tradeSummary } from './saleMath';
import { money } from './pricing';
import { heldForShow } from './showStock';

function CostList({ rows, update }) {
  const change = (i, field, value) => update(rows.map((row, index) => (i === index ? { ...row, [field]: value } : row)));
  return (
    <>
      {rows.map((row, i) => (
        <div key={i} className="line">
          <input
            required
            aria-label="Expense description"
            placeholder="Table fee, fuel, parking, food…"
            value={row.label}
            onChange={(e) => change(i, 'label', e.target.value)}
          />
          <input
            required
            aria-label="Expense amount"
            type="number"
            step=".01"
            min="0"
            placeholder="Amount ($)"
            value={row.amount}
            onChange={(e) => change(i, 'amount', e.target.value)}
          />
          <button type="button" onClick={() => update(rows.filter((_, j) => i !== j))}>
            Remove
          </button>
        </div>
      ))}
      <div>
        <button type="button" onClick={() => update([...rows, { label: '', amount: '' }])}>
          Add expense
        </button>
      </div>
    </>
  );
}

function GoingToShow({ show, items, sales, online, releaseFromShow }) {
  const held = heldForShow(online.showStock, sales, show.id);
  if (!held.length) return <p>Print or save labels for this show and those cards come off the online store.</p>;
  const units = held.reduce((sum, row) => sum + row.qty, 0);
  const release = (itemId) => releaseFromShow(show.id, itemId).catch(() => {});
  return (
    <details>
      <summary>{units} {units === 1 ? 'card' : 'cards'} set aside for this show</summary>
      <ul className="ims-tool-list">
        {held.map(({ itemId, qty }) => {
          const name = items.find((item) => item.id === itemId)?.name;
          return (
            <li key={itemId}>
              <span>{qty} × {name}</span>
              <button type="button" aria-label={`Put ${name} back online`} onClick={() => release(itemId)}>Put back online</button>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        onClick={() => {
          if (confirm(`Put all ${units} unsold ${units === 1 ? 'card' : 'cards'} back on the online store?`)) release();
        }}
      >
        Put all unsold cards back online
      </button>
    </details>
  );
}

function EventForm({ initial, saveShow, done }) {
  const [expenses, setExpenses] = useState(initial.expenses || []);
  function submit(e) {
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(e.target));
    const show = {
      id: initial.id || crypto.randomUUID(),
      name: fields.name.trim() || 'Show ' + fields.date,
      date: fields.date,
      notes: (fields.notes || '').trim(),
      expenses: expenses.map((r) => ({ label: r.label.trim(), amount: Number(r.amount) })),
    };
    saveShow(show).catch(() => {});
    done(show.id);
  }
  return (
    <form className="panel stack" onSubmit={submit}>
      <h2>{initial.id ? 'Edit show' : 'New show'}</h2>
      <div className="fields">
        <label>
          Show name
          <input name="name" defaultValue={initial.name} placeholder="Card show" />
        </label>
        <label>
          Date
          <input required name="date" type="date" defaultValue={initial.date || today()} />
        </label>
      </div>
      <label>
        Notes
        <input name="notes" defaultValue={initial.notes || ''} placeholder="Venue, table number, reminders…" />
      </label>
      <h3>Expenses</h3>
      <CostList rows={expenses} update={setExpenses} />
      <div className="line">
        <button className="primary">{initial.id ? 'Save show' : 'Add show'}</button>
        <button type="button" onClick={() => done(initial.id)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function Shows(props) {
  const { shows = [], sales = [], deleteShow, currentId, chooseShow } = props;
  const [editing, edit] = useState(null);
  const [openId, open] = useState(null);
  const [listing, setListing] = useState(false);
  const list = [...shows].sort((a, b) => b.date.localeCompare(a.date));
  const show = list.find((s) => s.id === (openId || currentId)) || list[0];
  const rows = show ? sales.filter((s) => s.showId === show.id) : [];
  const { cashSales, tradeSales } = tradeSummary(rows);
  const taken = (subset) => totals(subset, []).revenue;
  const summary = totals(rows, show ? [show] : []);

  if (editing) {
    return (
      <EventForm
        {...props}
        initial={editing}
        done={(id) => {
          if (id && !editing.id) chooseShow(id);
          open(id);
          edit(null);
        }}
      />
    );
  }
  if (!show) {
    return (
      <section className="blank">
        <h2>No shows yet</h2>
        <p>Add today’s show and everything you scan will count towards it.</p>
        <button className="primary" onClick={() => edit({})}>Add a show</button>
      </section>
    );
  }
  return (
    <div className="ims-tools">
      <section className="show-summary stack">
        <div className="line show-head">
          <div>
            <h2>{show.name}</h2>
            <p>{show.date}{show.notes ? ` · ${show.notes}` : ''}</p>
          </div>
          <button onClick={() => edit(show)}>Edit show and costs</button>
        </div>
        {show.id === currentId ? (
          <p className="show-current">Scans are being added to this show.</p>
        ) : (
          <div><button className="primary" onClick={() => chooseShow(show.id)}>Sell at this show</button></div>
        )}
        <div className="show-cash">
          <span>Cash revenue</span>
          <strong>{money(summary.revenue)}</strong>
        </div>
        <dl className="show-figures">
          {[
            ['Cash sales', `${cashSales.length} · ${money(taken(cashSales))}`],
            ['Trades', tradeSales.length],
            ['Cash from part trades', money(taken(tradeSales))],
            ['Show costs', money(summary.overhead)],
            ['Net profit', summary.profit == null ? 'After trade-ins are finished' : money(summary.profit)],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <GoingToShow {...props} show={show} />
        {rows.length > 0 && (
          <div>
            <button aria-expanded={listing} onClick={() => setListing(!listing)}>
              {listing ? 'Hide transactions' : `See ${rows.length} ${rows.length === 1 ? 'transaction' : 'transactions'}`}
            </button>
          </div>
        )}
      </section>
      {listing && rows.length > 0 && <Sales key={show.id} {...props} show={show} />}
      <section className="show-list">
        <div className="ims-tool-heading">
          <h2>All shows</h2>
          <button onClick={() => edit({})}>Add a show</button>
        </div>
        <ul className="ims-tool-list">
          {list.map((s) => (
            <li key={s.id}>
              <button className="rowlink" aria-current={s.id === show.id || undefined} onClick={() => { open(s.id); setListing(false); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                <span>{s.name}</span>
                <small>{s.date} · {money(taken(sales.filter((r) => r.showId === s.id)))} cash</small>
              </button>
              <button
                className="danger"
                aria-label={`Delete ${s.name}`}
                onClick={() => {
                  if (confirm(`Delete ${s.name} and its costs? Its sales stay as direct sales.`)) {
                    open(null);
                    deleteShow(s.id).catch(() => {});
                  }
                }}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
