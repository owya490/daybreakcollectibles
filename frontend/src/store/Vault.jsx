import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import Icon from '../components/Icon.jsx';
import ProductTile from './ProductTile.jsx';
import { byPrice, cls } from '../lib/util.js';
import { useReveal } from '../lib/motion.js';

export const VAULT_SIZE = 8;

/** The graded cards, laid out as an auction catalogue: sale header, tabs, tool bar, then lots. */
export default function Vault({ slabs }) {
  const ref = useReveal();
  const [tab, setTab] = useState('All');
  const [up, setUp] = useState(false);
  const tabs = useMemo(() => {
    const grades = [...new Set(slabs.map((l) => String(l.grade)))].sort((a, b) => b - a).slice(0, 3);
    return [['All', slabs], ...grades.map((g) => [`PSA ${g}`, slabs.filter((l) => String(l.grade) === g)])];
  }, [slabs]);
  const lots = (tabs.find(([t]) => t === tab) || tabs[0])[1];
  const shown = [...lots].sort(byPrice(up ? 1 : -1)).slice(0, VAULT_SIZE);
  return (
    <section className="vault" ref={ref}>
      <header className="vault-head">
        <div>
          <p className="vault-date"><b>In the case now</b> | Graded cards</p>
          <h2>From the vault</h2>
          <p className="vault-place"><Icon name="pin" size={16} stroke={1.4} />Sydney</p>
        </div>
        <div>
          <p>Open</p>
          <p>Certified pieces <b>{slabs.length}</b></p>
          <nav aria-label="About graded cards"><Link to="/about">Our story</Link><Link to="/shipping-returns">Shipping and returns</Link><Link to="/contact">Sell or trade</Link></nav>
          <Link to="/psa-slabs" className="vault-btn">View all slabs</Link>
        </div>
      </header>
      <div className="vault-tabs" role="group" aria-label="Filter by grade">
        {tabs.map(([t, xs]) => <button key={t} className={cls(t === tab && 'on')} aria-pressed={t === tab} onClick={() => setTab(t)}>{t} ({xs.length})</button>)}
      </div>
      <div className="vault-bar">
        <Link to="/psa-slabs">Filters<Icon name="filter" size={18} stroke={1.3} /></Link>
        <button onClick={() => setUp((x) => !x)}>Price, {up ? 'low to high' : 'high to low'}<span className="sort" /></button>
      </div>
      <div className="pgrid">{shown.map((l) => <ProductTile key={l.unitId} l={l} />)}</div>
    </section>
  );
}
