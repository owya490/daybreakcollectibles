import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { BRAND } from '../components/Logo.jsx';
import { reducedMotion } from '../lib/motion.js';
import { cls } from '../lib/util.js';

const KEY = 'daybreak.intro';
const seen = () => { try { return !!sessionStorage.getItem(KEY); } catch { return true; } };

/** True on the first home page visit of a browsing session, unless reduced motion is on. */
export const introPending = () => !reducedMotion() && !seen();

/**
 * Opening sequence: the crest over a filling line, then the picture opens from a narrow band
 * to full screen. Any click, key or scroll hurries it along.
 */
export default function Intro({ onDone }) {
  const [skip, setSkip] = useState(false);
  useEffect(() => {
    const done = () => { try { sessionStorage.setItem(KEY, '1'); } catch { /* private mode */ } onDone(); };
    const t = setTimeout(done, skip ? 500 : 3700);
    const hurry = () => setSkip(true);
    const on = ['pointerdown', 'keydown', 'wheel', 'touchmove'];
    on.forEach((e) => window.addEventListener(e, hurry, { passive: true }));
    return () => { clearTimeout(t); on.forEach((e) => window.removeEventListener(e, hurry)); };
  }, [skip, onDone]);
  return createPortal(
    <div className={cls('intro', skip && 'skip')} aria-hidden="true">
      <i className="shut top" /><i className="shut bottom" />
      <div className="intro-mark">
        <span className="intro-crest"><img src={BRAND.crest} alt="" /></span>
        <span className="intro-line"><b>Daybreak</b><i /><b>Collectibles</b></span>
      </div>
    </div>, document.body);
}
