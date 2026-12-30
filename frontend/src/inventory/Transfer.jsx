import { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { download, toCSV } from '../lib/util.js';
import {exportColumns,workbook,textKeys,formulaPrefix} from './spreadsheets.js';
import './transfer.css';

export default function Export({ items, fees = [] }) {
  const dialog = useRef(null);
  const available = exportColumns();
  const [selected, setSelected] = useState(() => available.map(({ key }) => key));
  const [filename, setFilename] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => setMessage(''), 6000);
    return () => clearTimeout(id);
  }, [message]);

  async function exportInventory(format) {
    const chosen = available.filter(({ key }) => selected.includes(key));
    if (!chosen.length || !items.length) return;
    const date = new Date().toISOString().slice(0, 10);
    const name = filename.trim().replace(/\.(csv|xlsx|xls)$/i, '').trim() || `daybreak-inventory-${date}`;
    setBusy(true);
    setMessage('');
    try {
      if (format === 'csv') {
        const csv = toCSV(items, chosen.map(({ key, label, get }) => ({
          label,
          get: (item) => {
            const raw = get(item, fees);
            if (!textKeys.has(key)) return raw;
            const value = String(raw ?? '').replace(/\r\n?/g, '\n');
            return formulaPrefix.test(value) ? `'${value}` : value;
          },
        })));
        download(`${name}.csv`, csv, 'text/csv;charset=utf-8');
      } else {
        const bytes=await workbook(items,fees,chosen);
        download(name+'.xlsx',bytes,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      }
      dialog.current.close();
      setMessage(`${format.toUpperCase()} exported.`);
    } catch (error) {
      setMessage(error.message || 'Could not export inventory.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={() => {setSelected(available.map(c=>c.key));dialog.current.showModal();}} disabled={busy || !items.length}>
        <Icon name="download" size={16} /> Export
      </button>
      <dialog ref={dialog} className="transfer-dialog" aria-labelledby="inventory-export-heading">
        <h2 id="inventory-export-heading">Export inventory</h2>
        <label className="transfer-filename">
          File name
          <input value={filename} onChange={(event) => setFilename(event.target.value)} placeholder="daybreak-inventory" />
        </label>
        <fieldset>
          <legend>Columns</legend>
          <div className="transfer-actions">
            <button type="button" onClick={() => setSelected(available.map(({ key }) => key))}>All</button>
            <button type="button" onClick={() => setSelected([])}>None</button>
          </div>
          <div className="transfer-columns">
            {available.map(({ key, label }) => (
              <label key={key}>
                <input type="checkbox" checked={selected.includes(key)} onChange={(event) => {
                  setSelected(event.target.checked ? [...selected, key] : selected.filter((id) => id !== key));
                }} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="transfer-actions">
          <button type="button" onClick={() => dialog.current.close()}>Cancel</button>
          <button type="button" onClick={() => exportInventory('csv')} disabled={busy || !selected.length}>Export CSV</button>
          <button type="button" className="primary" onClick={() => exportInventory('xlsx')} disabled={busy || !selected.length}>Export XLSX</button>
        </div>
        {message && <span role="status">{message}</span>}
      </dialog>
      {message && <span role="status">{message}</span>}
    </>
  );
}
