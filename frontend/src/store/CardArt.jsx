import { ProductImage } from '../components/ui.jsx';
import { cls } from '../lib/util.js';

// Catalogue scans show a bare card. Photographs taken by Daybreak or PSA already show the holder.
const SCAN = /pokemontcg\.io|tcgdex\.net/;
export const isScan = (img) => SCAN.test(img?.url || '');
const GRADES = { 10: 'Gem Mint', 9: 'Mint', 8: 'Near Mint-Mint', 7: 'Near Mint', 6: 'Excellent-Mint' };

/**
 * A piece as it is displayed in the store. Graded cards that only have a catalogue scan are drawn
 * in a clear display case with a plain Daybreak label. It is an illustration, not a photograph of
 * the slab: the label carries no PSA mark, barcode or certificate number.
 */
export default function CardArt({ l, index = 0, className, compact = true }) {
  if (l.type !== 'slab' || !l.grade || !isScan(l.images?.[index])) {
    return <div className={cls('piece', l.photo || (l.type === 'guard' && 'cutout'), className)}><ProductImage product={l} index={index} compact={compact} /></div>;
  }
  return (
    <div className={cls('piece', 'case', className)}>
      <div className="case-label" aria-hidden="true">
        <div><span>{[l.releaseYear, l.language].filter(Boolean).join(' ')}</span><b>{l.pokemon || l.name}</b><span>{l.set}</span></div>
        <div><span>{l.number}</span><b>{l.grade}</b><span>{GRADES[l.grade] || 'Graded'}</span></div>
      </div>
      <div className="case-well"><ProductImage product={l} index={index} compact={compact} /></div>
      <i className="case-light" aria-hidden="true" />
    </div>
  );
}
