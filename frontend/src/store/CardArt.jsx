import { useState } from 'react';
import { ProductImage } from '../components/ui.jsx';
import { cls } from '../lib/util.js';
import { setSize, slabSlots } from './setLayout.js';

// Catalogue scans show a bare card. Photographs taken by Daybreak or PSA already show the holder.
const SCAN = /pokemontcg\.io|tcgdex\.net/;
export const isScan = (img) => SCAN.test(img?.url || '');
const GRADES = { 10: 'Gem Mint', 9: 'Mint', 8: 'Near Mint-Mint', 7: 'Near Mint', 6: 'Excellent-Mint' };

/** A magnetic case: the photograph with the bevel, reflections and shadow of clear acrylic over it. */
function Guard({ l, index, className, compact }) {
  const [shape, setShape] = useState(0.65);
  // A photo that is not cropped to the case has no edge to put light on.
  const cropped = shape > 0.58 && shape < 0.7;
  return (
    <div className={cls('piece', cropped ? 'guard' : l.photo, className)} style={{ '--shape': shape }}>
      <div className="fit">
        <ProductImage product={l} index={index} compact={compact} onShape={setShape} />
        {cropped && <i className={`acrylic light-${l.light ?? 0}`} aria-hidden="true" />}
      </div>
    </div>
  );
}

/** Slabs photographed together: each one casts its own shadow. */
function SetPhoto({ l, index, className, compact }) {
  const [shape, setShape] = useState(null);
  return (
    <div className={cls('piece', l.photo, className)} style={shape && { '--shape': shape }}>
      <div className="fit">
        {shape && slabSlots(setSize(l), shape).map((s, i) => <i key={i} className="slot" style={{ left: `${s.left}%`, top: `${s.top}%`, width: `${s.width}%`, height: `${s.height}%` }} aria-hidden="true" />)}
        <ProductImage product={l} index={index} compact={compact} onShape={setShape} />
      </div>
    </div>
  );
}

/**
 * A piece as it is displayed in the store. Graded cards that only have a catalogue scan are drawn
 * in a clear display case with a plain Daybreak label. It is an illustration, not a photograph of
 * the slab: the label carries no PSA mark, barcode or certificate number.
 */
export default function CardArt({ l, index = 0, className, compact = true }) {
  if (l.type === 'guard' && l.images?.length) return <Guard l={l} index={index} className={className} compact={compact} />;
  if (l.pieces?.length && l.photo === 'on-white') return <SetPhoto l={l} index={index} className={className} compact={compact} />;
  if (l.type !== 'slab' || !l.grade || !isScan(l.images?.[index])) {
    return <div className={cls('piece', l.photo, className)}><ProductImage product={l} index={index} compact={compact} /></div>;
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
