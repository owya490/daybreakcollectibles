import { useState } from 'react';
import { Sales, SalesSummary } from './Sales';
import { today, totals } from './saleMath';
import { money } from './pricing';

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
      <h2>{initial.id ? 'Edit event' : 'New vendor event'}</h2>
      <div className="fields">
        <label>
          Event name
          <input name="name" defaultValue={initial.name} placeholder="Card show" />
        </label>
        <label>
          Event date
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
        <button className="primary">{initial.id ? 'Save event' : 'Add event'}</button>
        <button type="button" onClick={() => done(initial.id)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function Vendors(props) {
  const { shows = [], sales = [], deleteShow } = props;
  const [editing, edit] = useState(null);
  const [active, open] = useState(null);
  const [period, setPeriod] = useState('');
  const list = shows.filter((e) => e.date.startsWith(period)).sort((a, b) => b.date.localeCompare(a.date));
  const show = list.find((s) => s.id === active);
  const linked = sales.filter((s) => list.some((e) => e.id === s.showId));
  if (editing) return <EventForm {...props} initial={editing} done={(id) => { edit(null); open(id); setPeriod(''); }} />;
  return (
    <div className="ims-tools">
      <section className="panel">
        <div className="ims-tool-heading">
          <h2>Event summary</h2>
          <select aria-label="Event period" value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="">All time</option>
            {[...new Set(shows.flatMap((e) => [e.date.slice(0, 4), e.date.slice(0, 7)]))].sort().reverse().map((date) => (
              <option key={date}>{date}</option>
            ))}
          </select>
          <button className="primary" onClick={() => edit({})}>
            Add event
          </button>
        </div>
        <p>{list.length} {list.length === 1 ? 'event' : 'events'}</p>
        <SalesSummary sales={linked} shows={list} />
        {!list.length && <p>Add a show to track expenses and card sales.</p>}
        <ul className="ims-tool-list">
          {list.map((s) => {
            const rows = sales.filter((r) => r.showId === s.id);
            const t = totals(rows, [s]);
            return (
              <li key={s.id}>
                <div>
                  <strong>{s.name}</strong>
                  <small>
                    {s.date} · {money(t.overhead)} expenses · {money(t.profit)} net
                    {s.notes ? ` · ${s.notes}` : ''}
                  </small>
                </div>
                <div className="line">
                  <button onClick={() => open(active === s.id ? null : s.id)}>
                    {active === s.id ? 'Hide sales' : 'Track sales'}
                  </button>
                  <button onClick={() => edit(s)}>Edit</button>
                  <button
                    className="danger"
                    onClick={() => {
                      if (confirm('Delete this event and its expenses? Existing sales will remain as direct sales.'))
                        deleteShow(s.id).catch(() => {});
                    }}
                  >
                    Delete
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      {show && <Sales key={show.id} {...props} show={show} />}
    </div>
  );
}
