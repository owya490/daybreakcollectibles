import { Fragment, useMemo, useState, useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useDB, listings, unitById, productById, availableQty } from '../data/db.js';
import { ProductImage, Empty } from '../components/ui.jsx';
import Icon from '../components/Icon.jsx';
import ProductTile, { setSize } from './ProductTile.jsx';
import Rail from './Rail.jsx';
import CardArt, { isScan } from './CardArt.jsx';
import { useShop } from './shop.jsx';
import { aud, cls, gradeOf, onRequest, priceOf, typeLabel, TYPE_PATH, fmtDate } from '../lib/util.js';

export default function ProductPage() {
  const { unitId } = useParams();
  const s = useDB();
  const shop = useShop();
  const unit = unitById(s, unitId);
  const product = unit && productById(s, unit.productId);
  const [img, setImg] = useState(0);
  const [qty, setQty] = useState(1);
  useEffect(() => { setImg(0); setQty(1); }, [unitId]);
  const all = useMemo(() => listings(s), [s]);

  if (!unit || !product || !unit.published || unit.status === 'archived') {
    return <div className="wrap"><Empty title="This listing isn't available" action={<Link className="btn" to="/shop">Browse the case</Link>}>It may have sold, or been taken down while we update it.</Empty></div>;
  }
  const l = { ...product, ...unit, unitId: unit.id };
  const avail = availableQty(unit, shop.holder);
  const sold = unit.status === 'sold' || unit.qty <= 0;
  const heldElsewhere = !sold && avail <= 0;
  const enquire = onRequest(unit);
  const inCart = shop.inCart(unit.id);
  const otherCopies = all.filter((x) => x.productId === product.id && x.unitId !== unit.id);
  const related = all.filter((x) => x.unitId !== unit.id && x.productId !== product.id && x.available > 0 && (x.pokemon && x.pokemon === product.pokemon || x.set === product.set || x.type === product.type)).slice(0, 8);
  const guards = (product.compatibleGuardIds || []).flatMap((gid) => all.filter((x) => x.productId === gid && x.available > 0));
  const gallery = unit.images?.length ? { ...product, images: unit.images } : product; // guard finishes carry their own photo
  const imgs = gallery.images?.length ? gallery.images : [null];
  const finishes = product.type === 'guard' ? all.filter((x) => x.productId === product.id).concat(all.some((x) => x.unitId === unit.id) ? [] : [{ ...l, available: avail }]).sort((a, b) => String(a.variant).localeCompare(String(b.variant))) : [];
  const ship = s.settings.shipping.filter((x) => x.active);

  const size = setSize(unit);
  const spec = size ? [['Pieces', size], ['Set', product.set], ['Grade', unit.grade && gradeOf(unit)], ['Sold as', 'One set']].filter(([, v]) => v) : {
    slab: [['Pokémon', product.pokemon], ['Set', product.set], ['Card number', product.number], ['Language', product.language], ['Grade', gradeOf(unit)], ['Certification', unit.cert], ['Rarity', product.rarity], ['Variant', product.variant], ['Era', product.era]],
    single: [['Pokémon', product.pokemon], ['Set', product.set], ['Card number', product.number], ['Language', product.language], ['Rarity', product.rarity], ['Variant', product.variant], ['Condition', unit.condition], ['Quantity available', avail]],
    sealed: [['Product type', product.productType], ['Set', product.set], ['Language', product.language], ['Release year', product.releaseYear], ['Condition', unit.condition], ['Quantity available', avail]],
    guard: [['Artwork', product.design], ['From', product.artwork], ['Border', unit.variant || product.colour], ['Finish', unit.style || product.style], ['Fits', product.compatibility || 'PSA slabs (standard holder)'], ['Card', 'Not included'], ['Stock', avail > 0 ? `${avail} available` : 'Sold out']],
  }[product.type].filter(([, v]) => v !== '' && v !== null && v !== undefined);

  const status = sold ? ['red', 'Sold'] : heldElsewhere ? ['amber', "In another client's checkout"] : avail === 1 ? ['', 'One available'] : ['', `${avail} available`];
  return (
    <div className="pdp-page">
      <div className="crumbs wide">
        <Link to="/">Home</Link><span>/</span><Link to={`/${TYPE_PATH[product.type]}`}>{typeLabel({ ...unit, type: product.type })}</Link><span>/</span><span>{product.name}</span>
      </div>
      <div className="pdp">
        <div className="pdp-gallery">
          {imgs.length > 1 ? (
            <div className="pdp-thumbs">{imgs.map((im, i) => <button key={i} className={cls(i === img && 'on')} onClick={() => setImg(i)} aria-label={`Image ${i + 1}`}><ProductImage product={gallery} index={i} compact /></button>)}</div>
          ) : <div />}
          <div className="pdp-stage">
            <CardArt key={img} l={{ ...l, images: gallery.images }} index={img} compact={false} />
            {product.type !== 'guard' && gallery.images?.[img]?.source && <p className="tiny muted center" style={{ marginTop: 22, letterSpacing: '0.04em' }}>{gallery.images[img].label ? `${gallery.images[img].label} · ` : ''}Card image: {gallery.images[img].source}{product.type === 'slab' && isScan(gallery.images[img]) ? '. Case and label are illustrative.' : ''}</p>}
          </div>
        </div>

        <div className="pdp-info">
          <div className="kicker label">
            <span>{typeLabel({ ...unit, type: product.type })}</span>
            {product.language && <span>{product.language}</span>}
            {product.demo && <span className="badge grey">Sample</span>}
          </div>
          <h1 style={{ marginTop: 14 }}>{product.name}</h1>
          <p className="sub">{[[product.set, product.number].filter(Boolean).join(', '), unit.grade && gradeOf(unit)].filter(Boolean).join(' · ')}</p>
          <div className="pdp-price">{priceOf(unit)}</div>
          {unit.online && !enquire && <p className="tiny muted">Online price, including our cost of taking payment online.</p>}
          <div className="pdp-status">
            <span><span className={cls('dot', status[0])} />{status[1]}</span>
            {unit.negotiable && !sold && <span>Negotiable at shows</span>}
            {unit.certVerified ? <span style={{ color: 'var(--green)' }}>PSA verified</span> : unit.cert ? <span>Cert entered by hand</span> : null}
          </div>

          {!sold && (
            <div className="row" style={{ marginTop: 28, gap: 10 }}>
              {!enquire && avail > 1 && (
                <div className="qty"><button onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Decrease">−</button><span>{qty}</span><button onClick={() => setQty((q) => Math.min(avail, q + 1))} aria-label="Increase">+</button></div>
              )}
              {enquire ? (
                <Link className="btn lg grow" to={`/contact?${new URLSearchParams({ about: `${product.name}${unit.grade ? `, ${gradeOf(unit)}` : ''} (SKU ${unit.sku})` })}`}>Enquire</Link>
              ) : <button className="btn lg grow" disabled={heldElsewhere || (inCart && unit.qty === 1)} onClick={() => shop.add(unit.id, qty)}>
                {inCart && unit.qty === 1 ? 'In your bag' : heldElsewhere ? 'Currently held' : 'Add to bag'}
              </button>}
              <button className="btn secondary lg square" onClick={() => shop.toggleWish(unit.id)} aria-label="Wishlist" style={{ width: 52 }}>
                <Icon name="heart" stroke={1.4} style={shop.wish.includes(unit.id) ? { fill: 'var(--red)', color: 'var(--red)' } : undefined} />
              </button>
            </div>
          )}
          {sold && <Link to={`/${TYPE_PATH[product.type]}${product.pokemon ? `?pokemon=${encodeURIComponent(product.pokemon)}` : ''}`} className="btn secondary lg block" style={{ marginTop: 28 }}>See similar pieces</Link>}

          {finishes.length > 1 && (
            <div style={{ marginTop: 26 }}>
              <div className="eyebrow muted" style={{ marginBottom: 10 }}>Border · {unit.variant}</div>
              <div className="row wrap" style={{ gap: 8 }}>
                {finishes.map((f) => <Link key={f.unitId} to={`/item/${f.unitId}`} className={cls('chip', f.unitId === unit.id && 'on')} style={{ height: 'auto', padding: '6px 10px', gap: 10 }}>
                  <span style={{ width: 22 }}><ProductImage product={f} compact /></span>{f.variant}{f.available <= 0 ? ' · sold' : ''}
                </Link>)}
              </div>
            </div>
          )}

          <dl className="spec">{spec.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{k === 'Certification' ? <>{v} {unit.certVerified && <a className="small" style={{ color: 'var(--navy)', marginLeft: 8, borderBottom: '1px solid var(--line-2)' }} href={`https://www.psacard.com/cert/${String(v).replace(/\D/g, '')}`} target="_blank" rel="noreferrer">Verify on PSA</a>}</> : v}</dd></Fragment>)}</dl>

          {size > 0 && (
            <details className="acc" open><summary>In this set</summary>
              <ul style={{ paddingLeft: 18, margin: 0 }}>
                {unit.pieces.map((piece, i) => <li key={i}>{piece.qty > 1 ? `${piece.qty} × ` : ''}{piece.name}{piece.cert ? `, cert ${piece.cert}` : ''}</li>)}
              </ul>
            </details>
          )}

          {product.description && <details className="acc" open><summary>Description</summary><div>{product.description}</div></details>}

          {product.type === 'guard' && <p className="tiny muted" style={{ marginTop: 18, lineHeight: 1.6 }}>The card shown is for display and is not included. Daybreak Extended Art Guards are unofficial fan accessories and are not affiliated with, endorsed, sponsored, or approved by Nintendo, Creatures, GAME FREAK or The Pokémon Company.</p>}

          {product.type !== 'guard' && otherCopies.length > 0 && (
            <details className="acc" open><summary>Other copies of this card</summary>
              <div className="copies" style={{ marginTop: 0 }}>
                <Link to={`/item/${unit.id}`} className="on"><span>{unit.grade ? gradeOf(unit) : unit.condition} · viewing</span><span>{priceOf(unit)}</span></Link>
                {otherCopies.map((c) => <Link key={c.unitId} to={`/item/${c.unitId}`}><span>{c.grade ? gradeOf(c) : c.condition}{c.available <= 0 ? ' · sold' : ''}</span><span>{priceOf(c)}</span></Link>)}
              </div>
            </details>
          )}

          {guards.length > 0 && (
            <details className="acc" open><summary>Pairs with</summary>
              <div className="row" style={{ gap: 16 }}>
                {guards.slice(0, 2).map((g) => <Link key={g.unitId} to={`/item/${g.unitId}`} className="row grow" style={{ gap: 12 }}><div style={{ width: 48 }}><ProductImage product={g} compact /></div><div className="small"><div className="serif" style={{ fontSize: 15 }}>{g.name.replace('Daybreak Guard: ', '')}</div><div>{priceOf(g)}</div></div></Link>)}
              </div>
            </details>
          )}

          <details className="acc"><summary>Shipping & returns</summary>
            <div><ul style={{ paddingLeft: 18, margin: 0 }}>
              {ship.map((x) => <li key={x.id}>{x.name}: {x.price ? aud(x.price) : 'Free'}{x.freeOver ? `, free over ${aud(x.freeOver, { round: true })}` : ''}</li>)}
              <li>Slabs ship double-boxed with tracking. See <Link to="/shipping-returns" style={{ borderBottom: '1px solid var(--line-2)' }}>shipping & returns</Link>.</li>
            </ul></div>
          </details>
          <p className="eyebrow muted" style={{ marginTop: 20 }}>SKU {unit.sku} · Listed {fmtDate(unit.createdAt)}</p>
        </div>
      </div>
      {related.length > 0 && (
        <section className="section wide">
          <div className="section-head"><h2>From the same shelf</h2></div>
          <Rail>{related.map((x) => <ProductTile key={x.unitId} l={x} />)}</Rail>
        </section>
      )}
    </div>
  );
}
