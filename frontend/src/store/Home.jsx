import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDB, listings } from '../data/db.js';
import { LIGHTS } from '../data/onlineStore.js';
import { BRAND } from '../components/Logo.jsx';
import Icon from '../components/Icon.jsx';
import ProductTile from './ProductTile.jsx';
import Shelf, { pickShelf } from './Shelf.jsx';
import Vault, { VAULT_SIZE } from './Vault.jsx';
import Rail from './Rail.jsx';
import Intro, { introPending } from './Intro.jsx';
import { byPrice, cls } from '../lib/util.js';
import { useReveal } from '../lib/motion.js';

// Public domain (CC0) woodblock prints, Cleveland Museum of Art Open Access. Sources: public/art/CREDITS.md
// Try other artwork on your own computer: save it as public/art/preview-1, -2 or -3 (.jpg, .png or .webp).
// Previews only load on the development server and are ignored by git.
const ART = {
  fuji: { slot: 1, src: '/art/fuji', w: 2800, alt: 'Mount Fuji in crimson beneath a navy sky, woodblock print by Katsushika Hokusai, early 1830s' },
  geese: { slot: 2, src: '/art/geese', w: 2400, alt: 'Wild geese crossing a full moon over a bay, woodblock print by Utagawa Hiroshige, about 1831' },
  carp: { slot: 3, src: '/art/carp', w: 2400, alt: 'Two carp swimming among water weeds, woodblock print by Katsushika Hokusai, 1831' },
};
const SLIDES = [ART.fuji, ART.geese];

function usePreview(slot) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    let live = true;
    const attempt = ([ext, ...rest]) => {
      if (!ext) return;
      const probe = new Image();
      probe.onload = () => live && setSrc(probe.src);
      probe.onerror = () => attempt(rest);
      probe.src = `/art/preview-${slot}.${ext}`;
    };
    attempt(['jpg', 'png', 'webp']);
    return () => { live = false; };
  }, [slot]);
  return src;
}

function Art({ art, eager }) {
  const preview = usePreview(art.slot);
  if (preview) return <img className="art" src={preview} alt="Artwork preview" />;
  return <img className="art" src={`${art.src}.webp`} srcSet={`${art.src}-1400.webp 1400w, ${art.src}.webp ${art.w}w`} sizes="(max-aspect-ratio: 5/3) 167vh, 100vw" alt={art.alt} loading={eager ? 'eager' : 'lazy'} decoding="async" />;
}
const More = ({ to, children }) => <Link to={to} className="more">{children}<Icon name="right" size={14} stroke={1.3} /></Link>;

function Reveal({ as: Tag = 'section', className, children, ...rest }) {
  const ref = useReveal();
  return <Tag ref={ref} className={cls('reveal', className)} {...rest}>{children}</Tag>;
}

const Head = ({ title, children }) => <div className="split-head"><h2>{title}</h2><div>{children}</div></div>;

function Hero({ banners }) {
  const [intro, setIntro] = useState(introPending);
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const n = Math.max(1, banners.length);
  const at = i % n;
  const b = banners[at];
  const endIntro = useCallback(() => setIntro(false), []);
  useEffect(() => {
    if (n < 2 || paused || intro) return undefined;
    const t = setTimeout(() => setI((x) => x + 1), 8000);
    return () => clearTimeout(t);
  }, [n, paused, intro, i]);

  return (
    <section className={cls('hero', intro && 'opening')} id="hero">
      {intro && <Intro onDone={endIntro} />}
      {SLIDES.slice(0, n).map((a, k) => <div key={a.src} className={cls('slide', k === at % SLIDES.length && 'on')}><Art art={a} eager={k === 0} /></div>)}
      <div className="shade" aria-hidden="true" />
      {b && (
        <div className="hero-copy" key={b.id}>
          {b.eyebrow && <p>{b.eyebrow}</p>}
          <h1>{b.title}</h1>
          <More to={b.link || '/shop'}>{b.cta || 'Explore'}</More>
        </div>
      )}
      {n > 1 && (
        <>
          <button className="hero-pause" onClick={() => setPaused((p) => !p)} aria-label={paused ? 'Play slideshow' : 'Pause slideshow'}><span className={paused ? 'play' : 'pause'} /></button>
          <div className="hero-dots">{banners.map((x, k) => <button key={x.id} className={cls(k === at && 'on', paused && 'held')} onClick={() => setI(k)} aria-label={`Show slide ${k + 1}`}><i /></button>)}</div>
        </>
      )}
    </section>
  );
}

// Slabs shown in our guards, from public/guards, with each guard's name in the inventory.
const GUARDS = [
  ['cramorant-jp--sunlit-tide', 'Cramorant', 'Cramorant, Japanese Promo, Sunlit Tide Art Guard'],
  ['mega-charizard-x-ex--tidal-ember', 'Mega Charizard X ex', 'Mega Charizard X ex Special Illustration Rare, Phantasmal Flames, Tidal Ember Art Guard'],
  ['mew-ex-shiny--dawn-blossom', 'Mew ex', 'Mew EX, Shiny Collection (Japanese), Dawn Blossom Art Guard'],
  ['gengar-ir--royal-amethyst', 'Gengar', 'Gengar Illustration Rare, Royal Amethyst Art Guard'],
].map(([file, name, label], i) => ({ unitId: file, label, light: i % LIGHTS, type: 'guard', name: `${name} art guard`, to: '/extended-art-guards', images: [{ url: `/guards/${file}.webp` }] }));

const PRINCIPLES = [
  ['Verified first', 'PSA certificates are checked against PSA records wherever possible, and marked plainly when entered by hand.'],
  ['One of one', 'Each slab and single is tracked as its own copy. The card you see is the card you receive.'],
  ['Shipped with care', 'Tracked Australia Post, double-boxed slabs, signature on high-value orders.'],
  ['Buy, sell, trade', 'Find us at Sydney card shows. Store credit carries between the booth and online.'],
];

export default function Home() {
  const s = useDB();
  const all = useMemo(() => listings(s), [s]);
  const avail = all.filter((l) => l.available > 0);
  const withImg = (xs) => xs.filter((l) => l.images?.length);
  const newest = withImg(avail.filter((l) => l.type !== 'guard').sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)));
  const slabs = withImg(avail.filter((l) => l.type === 'slab')).sort(byPrice(-1));
  const singles = withImg(avail.filter((l) => l.type === 'single')).sort(byPrice(-1));
  // Whole sets are too wide for the shelf, and the vault above already shows its first few slabs.
  const loose = slabs.filter((l) => !l.pieces?.length);
  const fresh = loose.filter((l) => !slabs.slice(0, VAULT_SIZE).includes(l));
  const shelfSlabs = pickShelf(fresh.length >= 4 ? fresh : loose);
  const shelfSingles = pickShelf(singles, shelfSlabs);
  const japanese = withImg(avail.filter((l) => l.language === 'Japanese'));
  const guards = GUARDS.map((g) => {
    const listed = avail.find((l) => l.label === g.label);
    return listed ? { ...g, to: `/item/${listed.unitId}` } : g;
  });
  const banners = s.settings.banners.filter((b) => b.active);

  return (
    <div className="home">
      <Hero banners={banners} />

      {slabs.length > 0 && <Vault slabs={slabs} />}

      <Reveal className="scene">
        <Art art={ART.carp} />
        <div className="shade" aria-hidden="true" />
        <Head title="Framed like artwork">
          <p>Extended Art Guards, designed in-house to carry the illustration past the label and out to the edge.</p>
          <More to="/extended-art-guards">Discover the guards</More>
        </Head>
      </Reveal>

      <Reveal className="block">
        <Head title="Graded and raw"><p>Certified slabs for the cabinet, and raw cards in every major print language.</p></Head>
        <Shelf className="slabs" title="PSA slabs" text="Sealed, graded and certified. Ready for the cabinet." to="/psa-slabs" action="Shop slabs" pieces={shelfSlabs} />
        <Shelf title="Singles" text="Raw cards, chosen for the artwork." to="/singles" action="Shop singles" pieces={shelfSingles} />
        <Shelf className="slabs" title="Art guards" text="Carry the artwork past the label, right to the edge of the slab." note="Shown on a slab. Cards are not included." to="/extended-art-guards" action="Discover guards" pieces={guards} />
      </Reveal>

      <Reveal className="block">
        <Head title="Just arrived"><More to="/new-arrivals">View all</More></Head>
        <Rail>{newest.slice(0, 10).map((l) => <ProductTile key={l.unitId} l={l} />)}</Rail>
      </Reveal>

      <Reveal className="house">
        <img className="house-crest" src={BRAND.crest} alt="Daybreak Collectibles crest, a crane before the rising sun" />
        <h2>The house of Daybreak</h2>
        <p>A Sydney house for Japanese and Asian Pokémon cards. Every listing is a single, real card from our own case, described honestly and priced by hand.</p>
        <More to="/about">Our story</More>
      </Reveal>

      {japanese.length > 0 && (
        <Reveal className="block">
          <Head title="Japanese prints"><More to="/shop?language=Japanese">View all</More></Head>
          <Rail>{japanese.slice(0, 10).map((l) => <ProductTile key={l.unitId} l={l} />)}</Rail>
        </Reveal>
      )}

      <Reveal className="principles">{PRINCIPLES.map(([t, d]) => <div key={t}><h3>{t}</h3><p>{d}</p></div>)}</Reveal>
    </div>
  );
}
