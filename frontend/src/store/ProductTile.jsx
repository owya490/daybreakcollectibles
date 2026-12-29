import { Link } from 'react-router-dom';
import CardArt from './CardArt.jsx';
import { useShop } from './shop.jsx';
import { useReveal } from '../lib/motion.js';
import { aud, cls, LANG_SHORT, gradeOf, onRequest, typeLabel } from '../lib/util.js';

export const isNew = (l, days = 14) => Date.now() - new Date(l.createdAt).getTime() < days * 86400000;

export function metaLine(l) {
  if (l.type === 'guard') return [l.artwork, l.finishes > 1 ? null : l.variant].filter(Boolean).join(' · ');
  if (l.type === 'sealed') return [l.productType, l.set].filter(Boolean).join(' · ');
  return [l.set, l.number].filter(Boolean).join(' · ');
}

export function searchText(l) {
  return [l.name, l.pokemon, l.set, l.setCode, l.number, l.cert, l.sku, l.language, l.variant, l.rarity, l.productType, l.design, l.artwork, l.colour, l.grade && gradeOf(l), ...(l.pieces ?? []).flatMap((piece) => [piece.name, piece.cert])].filter(Boolean).join(' ').toLowerCase();
}
export function matches(l, q) {
  if (!q) return true;
  const hay = searchText(l);
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w) || hay.includes(w.replace(/^0+/, '')));
}

export const setSize = (l) => (l.pieces ?? []).reduce((sum, piece) => sum + piece.qty, 0);

const detail = (l) => {
  if (setSize(l)) return ['Set', `${setSize(l)} pieces${l.grade ? `, ${gradeOf(l)}` : ''}`];
  if (l.type === 'slab') return ['Grade', gradeOf(l)];
  if (l.type === 'single') return ['Condition', l.condition];
  if (l.type === 'guard') return ['Finish', l.finishes > 1 ? `${l.finishes} finishes` : l.variant];
  return ['Condition', l.condition || 'Factory sealed'];
};

export default function ProductTile({ l }) {
  const shop = useShop();
  const ref = useReveal();
  const sold = l.status === 'sold' || l.available <= 0;
  const wished = shop.wish.includes(l.unitId);
  const [label, value] = detail(l);
  const name = l.type === 'guard' && l.design ? l.design : l.name;
  return (
    <Link ref={ref} to={`/item/${l.unitId}`} className={cls('ptile', sold && 'sold')}>
      <div className="well"><CardArt l={l} /></div>
      <div className="cap">
        <div className="lot truncate">{typeLabel(l)}{l.language && l.type !== 'guard' ? ` · ${LANG_SHORT[l.language] || l.language}` : ''}</div>
        <div className="nm truncate" title={name}>{name}</div>
        <div className="sub truncate">{metaLine(l) || 'Daybreak'}</div>
        <div className="k">{label}</div>
        <div className="v soft truncate">{value || 'Not stated'}</div>
        <div className="k ink">Price</div>
        <div className="v price">{onRequest(l) ? 'On request' : aud(l.ask)}</div>
        <div className="state">{sold ? 'Sold' : isNew(l) ? 'New in the case' : l.available > 1 ? `${l.available} available` : 'Available'}</div>
        <button className="follow" aria-pressed={wished} aria-label={wished ? `Remove ${name} from wishlist` : `Save ${name} to wishlist`} onClick={(e) => { e.preventDefault(); shop.toggleWish(l.unitId); }}>{wished ? 'Saved' : 'Save'}</button>
      </div>
    </Link>
  );
}
