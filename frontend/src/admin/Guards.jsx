import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDB, updateUnits, updateProduct, importGuardBatch, quickSell, REMOTE } from '../data/db.js';
import { uploadImage } from '../data/remote.js';
import { ProductImage, Modal, useToast, useConfirm, Field, Empty, Seg } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import UnitEditor from './UnitEditor.jsx';
import { aud, num } from '../lib/util.js';

export default function Guards() {
  const s = useDB();
  const toast = useToast();
  const confirm = useConfirm();
  const [edit, setEdit] = useState(null);
  const [linking, setLinking] = useState(null);
  const [stock, setStock] = useState({});
  const [view, setView] = useState('all');
  const [q, setQ] = useState('');
  const fileRef = useRef(null);
  const imgRef = useRef(null);
  const [uploading, setUploading] = useState(null);
  // Watermarked images from the import tools: name.webp (product page) and name.thumb.webp (grid).
  const onImages = async (files) => {
    const list = [...files].filter((f) => /\.webp$/i.test(f.name));
    if (!list.length) return toast('Choose the .webp files from the upload folder', 'err');
    let done = 0;
    try {
      for (const f of list) {
        const thumb = /\.thumb\.webp$/i.test(f.name);
        const name = f.name.replace(/\.thumb\.webp$/i, '.webp').toLowerCase();
        await uploadImage(`guards/${thumb ? 'thumb' : 'full'}/${name}`, f);
        setUploading(`${++done} of ${list.length}`);
      }
      toast(`Uploaded ${done} images`);
    } catch (e) { toast(`Stopped after ${done}: ${e.message}`, 'err'); }
    setUploading(null);
  };
  const guards = useMemo(() => s.products.filter((p) => p.type === 'guard' && !p.archived)
    .map((p) => ({ p, units: s.units.filter((u) => u.productId === p.id && u.status !== 'archived').sort((a, b) => String(a.variant).localeCompare(String(b.variant))) }))
    .filter(({ units }) => units.length), [s]);
  const isDraft = (g) => g.units.some((u) => !u.published);
  const counts = { all: guards.length, drafts: guards.filter(isDraft).length, live: guards.filter((g) => !isDraft(g)).length, flagged: guards.filter((g) => g.units.some((u) => u.notes)).length, soldout: guards.filter((g) => g.units.every((u) => u.qty <= 0)).length };
  const shown = guards.filter((g) => (view === 'all' || (view === 'drafts' && isDraft(g)) || (view === 'live' && !isDraft(g)) || (view === 'flagged' && g.units.some((u) => u.notes)) || (view === 'soldout' && g.units.every((u) => u.qty <= 0)))
    && (!q || [g.p.name, ...g.units.map((u) => u.variant + ' ' + u.sku)].join(' ').toLowerCase().includes(q.toLowerCase())));
  const totals = guards.reduce((a, g) => { g.units.forEach((u) => { a.qty += u.qty; a.value += u.qty * u.ask; a.cost += u.qty * u.cost; }); return a; }, { qty: 0, value: 0, cost: 0 });
  const draftIds = shown.flatMap((g) => g.units.filter((u) => !u.published).map((u) => u.id));

  const onImport = async (file) => {
    try {
      const batch = JSON.parse(await file.text());
      const r = importGuardBatch(batch);
      toast(`Imported ${r.addedUnits} guards: ${r.newDesigns} new designs, ${r.newFinishes} new finishes${r.skippedLines ? `, ${r.skippedLines} order lines already imported` : ''}. Saved as drafts.`);
      setView('drafts');
    } catch (e) { toast(e.message, 'err'); }
  };

  return (
    <>
      <div className="page-head"><div><h1>Extended Art Guards</h1><p>{guards.length} designs · {totals.qty} in stock · {aud(totals.value)} at asking · {aud(totals.cost)} cost</p></div>
        <div className="row wrap">
          {Object.keys(stock).length > 0 && <button className="btn" onClick={() => { Object.entries(stock).forEach(([id, v]) => updateUnits([id], { qty: num(v), status: num(v) > 0 ? 'available' : 'sold' }, 'guards.stock')); setStock({}); toast('Stock levels saved'); }}>Save stock levels</button>}
          {REMOTE && <button className="btn secondary" disabled={!!uploading} onClick={() => imgRef.current?.click()}><Icon name="upload" size={16} />{uploading ? `Uploading ${uploading}` : 'Upload images'}</button>}
          <input ref={imgRef} type="file" accept="image/webp" multiple hidden onChange={(e) => { const f = e.target.files; onImages(f).finally(() => { e.target.value = ''; }); }} />
          <button className="btn" onClick={() => fileRef.current?.click()}><Icon name="upload" size={16} />Import Taobao batch</button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) onImport(f); }} />
          <Link to="/admin/inventory/new?type=guard" className="btn secondary"><Icon name="plus" size={16} />New design</Link>
        </div>
      </div>
      <div className="filters-bar">
        <Seg value={view} onChange={setView} options={[{ value: 'all', label: `All ${counts.all}` }, { value: 'drafts', label: `Drafts ${counts.drafts}` }, { value: 'live', label: `Live ${counts.live}` }, { value: 'flagged', label: `Flagged ${counts.flagged}` }, { value: 'soldout', label: `Sold out ${counts.soldout}` }]} />
        <input className="input search" placeholder="Search design, border or SKU" value={q} onChange={(e) => setQ(e.target.value)} />
        {draftIds.length > 0 && <button className="btn secondary" onClick={async () => { if (await confirm({ title: `Publish ${draftIds.length} finishes?`, body: 'They will appear on the storefront straight away. Check names, photos and prices first.', ok: 'Publish' })) { updateUnits(draftIds, { published: true }, 'guards.publish'); toast('Published to the storefront'); } }}>Publish {draftIds.length} shown drafts</button>}
      </div>
      {shown.length === 0 ? <Empty title={guards.length ? 'Nothing in this view' : 'No guard designs yet'} action={!guards.length && <button className="btn" onClick={() => fileRef.current?.click()}>Import a Taobao batch</button>}>{guards.length ? 'Try another filter.' : 'Run the Taobao import skill, then import the batch file it creates.'}</Empty> : (
        <div className="pos-results" style={{ maxHeight: 'none', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
          {shown.map(({ p, units }) => (
            <div key={p.id} className="pos-item" style={{ cursor: 'default', gap: 10 }}>
              <div className="row" style={{ alignItems: 'flex-start', gap: 12 }}>
                <div style={{ width: 92, flex: 'none' }}><ProductImage product={{ ...p, images: units[0]?.images?.length ? units[0].images : p.images }} compact /></div>
                <div style={{ minWidth: 0 }}>
                  <div className="cell-title">{p.design || p.name}</div>
                  <div className="cell-sub">{p.artwork || p.set}</div>
                  <div className="row wrap" style={{ gap: 4, marginTop: 6 }}>
                    {isDraft({ units }) ? <span className="badge amber">Draft</span> : <span className="badge green">Live</span>}
                    {p.notes && <span className="badge red" title={p.notes}>{p.notes}</span>}
                  </div>
                </div>
              </div>
              {units.map((u) => (
                <div key={u.id} style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                  <div className="row between small"><b style={{ fontWeight: 500 }}>{u.variant || 'Standard'}{u.style ? <span className="muted"> · {u.style}</span> : null}</b><span>{aud(u.ask)}</span></div>
                  <div className="row between small" style={{ marginTop: 4 }}>
                    <span className="muted">{u.sku} · cost {aud(u.cost)}</span>
                    <input className="input" style={{ width: 58, height: 30 }} inputMode="numeric" value={stock[u.id] ?? u.qty} onChange={(e) => setStock({ ...stock, [u.id]: e.target.value.replace(/\D/g, '') })} aria-label={`Quantity for ${u.variant}`} />
                  </div>
                  {u.notes && <div className="tiny" style={{ color: 'var(--amber)', marginTop: 4 }}>{u.notes}</div>}
                  {u.images?.[0]?.original && <a className="tiny muted" href={u.images[0].original} target="_blank" rel="noreferrer">Original Taobao photo</a>}
                  <div className="row wrap" style={{ gap: 4, marginTop: 6 }}>
                    {!u.published ? <button className="btn sm" onClick={() => { updateUnits([u.id], { published: true }, 'guards.publish'); toast(`${u.variant} published`); }}>Publish</button>
                      : <button className="btn ghost sm" onClick={() => updateUnits([u.id], { published: false }, 'guards.unpublish')}>Hide</button>}
                    <button className="btn secondary sm" disabled={u.qty <= 0} onClick={() => { try { quickSell(u.id, 'cash'); toast(`Sold 1 × ${u.variant} (cash ${aud(u.ask)})`); } catch (e) { toast(e.message, 'err'); } }}>Sell 1</button>
                    <button className="btn ghost sm" onClick={() => setEdit(u.id)}>Edit</button>
                  </div>
                </div>
              ))}
              <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setLinking(p)}>Recommend on slabs…</button>
            </div>
          ))}
        </div>
      )}
      {edit && <UnitEditor unitId={edit} onClose={() => setEdit(null)} />}
      {linking && <LinkProducts guard={linking} onClose={() => setLinking(null)} />}
    </>
  );
}

function LinkProducts({ guard, onClose }) {
  const s = useDB();
  const toast = useToast();
  const [q, setQ] = useState('');
  const cands = s.products.filter((p) => (p.type === 'slab' || p.type === 'single') && (!q || [p.name, p.pokemon, p.set].join(' ').toLowerCase().includes(q.toLowerCase()))).slice(0, 60);
  const toggle = (p) => {
    const has = (p.compatibleGuardIds || []).includes(guard.id);
    updateProduct(p.id, { compatibleGuardIds: has ? p.compatibleGuardIds.filter((x) => x !== guard.id) : [...(p.compatibleGuardIds || []), guard.id] });
  };
  return (
    <Modal title={`Recommend "${guard.name}" on`} onClose={onClose} width={620}>
      <div className="stack">
        <Field label="Search slabs and cards"><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Umbreon" autoFocus /></Field>
        <div className="stack tight" style={{ maxHeight: 380, overflowY: 'auto' }}>
          {cands.map((p) => <label key={p.id} className="check" style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}><input type="checkbox" checked={(p.compatibleGuardIds || []).includes(guard.id)} onChange={() => toggle(p)} />{p.name} <span className="muted small">{p.set}</span></label>)}
        </div>
        <div className="row end"><button className="btn" onClick={() => { toast('Recommendations saved'); onClose(); }}>Done</button></div>
      </div>
    </Modal>
  );
}
