import { useEffect, useRef, useState } from 'react';
import Lenis from 'lenis';

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const HEADER_H = 72;

let lenis = null;

/** Weighted wheel scrolling for the storefront only (admin and inventory keep native scroll). */
export function useSmoothScroll() {
  useEffect(() => {
    if (reducedMotion()) return undefined;
    lenis = new Lenis({ autoRaf: true, lerp: 0.1, prevent: (n) => !!n.closest?.('.drawer, .scrim, .modal, .search-overlay') });
    return () => { lenis?.destroy(); lenis = null; };
  }, []);
}

export function scrollToTop() {
  if (lenis) lenis.scrollTo(0, { immediate: true, force: true });
  window.scrollTo(0, 0);
}

/** Runs fn once now, then at most once per frame while the page scrolls or resizes. */
export function onScrollFrame(fn) {
  let raf = 0;
  const run = () => { raf = 0; fn(); };
  const ask = () => { if (!raf) raf = requestAnimationFrame(run); };
  fn();
  window.addEventListener('scroll', ask, { passive: true });
  window.addEventListener('resize', ask);
  return () => { cancelAnimationFrame(raf); window.removeEventListener('scroll', ask); window.removeEventListener('resize', ask); };
}

/** Adds the "in" class the first time the element enters the viewport. */
export function useReveal() {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { el.classList.add('in'); io.disconnect(); } }, { rootMargin: '0px 0px -7% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return ref;
}

/**
 * Header behaviour. Over the opening picture it is transparent and stays put; past it, it turns
 * solid, slides away when scrolling down and returns when scrolling up.
 */
export function useHeaderState(routeKey, isHome) {
  const [state, setState] = useState({ over: isHome, hidden: false });
  useEffect(() => {
    let last = window.scrollY;
    return onScrollFrame(() => {
      const y = Math.max(0, window.scrollY);
      const hero = document.getElementById('hero');
      const over = !!hero && y < hero.offsetTop + hero.offsetHeight - HEADER_H;
      const moved = Math.abs(y - last) > 4;
      setState((s) => {
        const hidden = over || y < 160 ? false : moved ? y > last : s.hidden;
        return s.over === over && s.hidden === hidden ? s : { over, hidden };
      });
      if (moved) last = y;
    });
  }, [routeKey]);
  return state;
}
