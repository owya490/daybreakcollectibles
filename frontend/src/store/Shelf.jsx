import { Link } from 'react-router-dom';
import Icon from '../components/Icon.jsx';
import CardArt from './CardArt.jsx';
import { cls, gradeOf } from '../lib/util.js';
import { useReveal } from '../lib/motion.js';

const SIZE = 4;
const FULL_ART = /special|illustration|art rare|\bSAR\b|secret/i;

// "Team Rocket's Mewtwo ex", "Mega Gengar ex" -> "Mewtwo", "Gengar"
const character = (l) => l.name.replace(/^.*['’]s /, '').replace(/^(Mega|M|Dark|Shining|Origin Forme|Origin|Flying|Surfing|Captain) /, '').split(' ')[0];

/** A few pieces that look good together: full-art cards first, no character twice, none already on `other`. */
export function pickShelf(pieces, other = []) {
  const taken = new Set(other.map(character));
  const chosen = new Map();
  for (const l of [...pieces].sort((a, b) => FULL_ART.test(b.rarity) - FULL_ART.test(a.rarity))) {
    if (chosen.size === SIZE) break;
    if (!taken.has(character(l)) && !chosen.has(character(l))) chosen.set(character(l), l);
  }
  return [...chosen.values()];
}

/** One category on the home page: what it is on the left, a row of evenly hung pieces on the right. */
export default function Shelf({ title, text, note, to, action, pieces, className }) {
  const ref = useReveal();
  if (!pieces.length) return null;
  return (
    <div ref={ref} className={cls('shelf', className)}>
      <div className="shelf-copy">
        <h3>{title}</h3>
        <p>{text}</p>
        <Link to={to} className="more">{action}<Icon name="right" size={14} stroke={1.3} /></Link>
        {note && <small>{note}</small>}
      </div>
      <div className="shelf-row">
        {pieces.map((l) => <Link key={l.unitId} to={l.to || `/item/${l.unitId}`} aria-label={`${l.name}${l.grade ? `, ${gradeOf(l)}` : ''}`}><CardArt l={l} /></Link>)}
      </div>
    </div>
  );
}
