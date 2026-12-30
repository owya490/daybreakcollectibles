import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDB, refreshStore } from '../data/db.js';
import { pendingCheckout, releaseCheckout, startCheckout } from '../data/onlineStore.js';
import { ProductImage, Empty, useToast } from '../components/ui.jsx';
import { useShop } from './shop.jsx';
import { aud, cls, gradeOf } from '../lib/util.js';

/** Checkout for cards sold from the inventory. Payment and address are taken on Stripe's own page. */
export default function StripeCheckout() {
  const shop = useShop();
  const toast = useToast();
  const online = useDB((s) => s.online);
  const [shipId, setShipId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [releasing, setReleasing] = useState(() => Boolean(pendingCheckout()));

  // Coming back from Stripe without paying: free the held stock so it can be bought again.
  useEffect(() => {
    let active = true;
    async function release() {
      if (!pendingCheckout()) return;
      setReleasing(true);
      try {
        const result = await releaseCheckout();
        if (['paid', 'processing'].includes(result?.status)) {
          shop.removeMany(result.itemIds);
          toast('That order has already gone through. Check your email for the receipt.');
        }
        await refreshStore({ fresh: true });
      } catch {
        // The hold ends by itself, and checkout will explain if something is unavailable.
      }
      if (active) { setReleasing(false); setBusy(false); }
    }
    release();
    const restored = (event) => event.persisted && release(); // Back button with the page kept in memory
    window.addEventListener('pageshow', restored);
    return () => { active = false; window.removeEventListener('pageshow', restored); };
  }, []);

  const lines = shop.lines.filter((l) => l.unit.online);
  const others = shop.lines.length - lines.length;
  if (releasing) return <div className="wrap"><p className="empty" role="status">Getting your bag ready…</p></div>;
  if (!lines.length || !online) {
    return <div className="wrap"><Empty title="Your bag is empty" action={<Link to="/new-arrivals" className="btn">See new arrivals</Link>}>Add something special first.</Empty></div>;
  }

  const rates = online.shippingRates;
  const ship = rates.find((r) => r.id === shipId) || rates[0];
  // Work in cents, like the server, so the total here always matches Stripe's.
  const subtotal = lines.reduce((sum, l) => sum + Math.round(l.price * 100) * l.qty, 0);
  const cost = (rate) => (rate.free_over && subtotal >= rate.free_over ? 0 : rate.amount);
  const blocked = !online.isOpen || lines.some((l) => l.problem);

  async function pay() {
    setBusy(true);
    try {
      window.location.assign(await startCheckout(lines.map((l) => ({ itemId: l.unitId, qty: l.qty })), ship.id));
    } catch (error) {
      toast(error.message, 'err');
      await releaseCheckout().catch(() => {});
      await refreshStore({ fresh: true });
      setBusy(false);
    }
  }

  return (
    <div className="wrap">
      <div className="cat-head"><div><div className="crumbs"><Link to="/">Home</Link><span>/</span><span>Checkout</span></div><h1>Checkout</h1></div></div>
      {!online.isOpen && <div className="notice warn" style={{ marginBottom: 14 }}>Online sales are closed right now. Your bag will be here when we reopen.</div>}
      {others > 0 && <div className="notice" style={{ marginBottom: 14 }}>{others === 1 ? 'One item in your bag is' : `${others} items in your bag are`} paid for separately, and will stay there for a second checkout.</div>}
      <div className="checkout">
        <div className="panel">
          <h3>Delivery</h3>
          <div className="stack" style={{ gap: 8 }}>
            {rates.map((rate) => (
              <label key={rate.id} className={cls('radio-card', ship.id === rate.id && 'on')}>
                <input type="radio" name="ship" checked={ship.id === rate.id} onChange={() => setShipId(rate.id)} />
                <div className="grow"><b>{rate.name}</b>{rate.free_over && <div className="tiny muted">Free over {aud(rate.free_over / 100, { round: true })}</div>}</div>
                <b>{cost(rate) ? aud(cost(rate) / 100) : 'Free'}</b>
              </label>
            ))}
            <p className="tiny muted">We post within Australia only. You’ll enter your address on the next page.</p>
          </div>
        </div>
        <aside className="panel" style={{ position: 'sticky', top: 90 }}>
          <h3>Order summary</h3>
          {lines.map((l) => (
            <div className="cline" key={l.unitId} style={{ gridTemplateColumns: '46px 1fr auto' }}>
              <ProductImage product={l.product} compact />
              <div style={{ minWidth: 0 }}><div className="small" style={{ fontWeight: 600 }}>{l.product.name}{l.unit.grade ? ` · ${gradeOf(l.unit)}` : ''}</div><div className="tiny muted">Qty {l.qty}</div>{l.problem && <div className="err tiny">{l.problem}</div>}</div>
              <b className="small">{l.price == null ? '' : aud(l.price * l.qty)}</b>
            </div>
          ))}
          <div style={{ marginTop: 14 }}>
            <div className="sum-row"><span>Subtotal</span><span>{aud(subtotal / 100)}</span></div>
            <div className="sum-row"><span>Shipping</span><span>{cost(ship) ? aud(cost(ship) / 100) : 'Free'}</span></div>
            <div className="sum-row total"><span>Total (AUD)</span><span>{aud((subtotal + cost(ship)) / 100)}</span></div>
            <p className="tiny muted">Online prices include our cost of taking payment online. Nothing is added at checkout.</p>
          </div>
          <button className="btn lg block" style={{ marginTop: 14 }} disabled={busy || blocked} onClick={pay}>
            {busy ? 'Opening secure payment…' : 'Continue to payment'}
          </button>
          <p className="tiny muted center" style={{ marginTop: 10 }}>Paid securely through Stripe. Your items are held while you pay. By ordering you agree to our <Link to="/terms" style={{ textDecoration: 'underline' }}>terms</Link>.</p>
        </aside>
      </div>
    </div>
  );
}
