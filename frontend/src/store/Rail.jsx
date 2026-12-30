import { useEffect, useRef } from 'react';

/** Horizontal row of pieces with a hairline progress bar beneath. */
export default function Rail({ children }) {
  const rail = useRef(null);
  const bar = useRef(null);
  useEffect(() => {
    const el = rail.current;
    const draw = () => {
      const shown = Math.min(1, el.clientWidth / el.scrollWidth);
      bar.current.parentElement.style.visibility = shown >= 0.999 ? 'hidden' : 'visible';
      bar.current.style.width = `${shown * 100}%`;
      bar.current.style.transform = `translateX(${(el.scrollLeft / el.clientWidth) * 100}%)`;
    };
    draw();
    el.addEventListener('scroll', draw, { passive: true });
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    return () => { el.removeEventListener('scroll', draw); ro.disconnect(); };
  }, [children]);
  return (
    <>
      <div className="rail" ref={rail}>{children}</div>
      <div className="rail-bar" aria-hidden="true"><i ref={bar} /></div>
    </>
  );
}
