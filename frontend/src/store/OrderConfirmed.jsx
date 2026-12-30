import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { refreshStore } from '../data/db.js';
import { fetchReceipt, forgetCheckout, pendingCheckout } from '../data/onlineStore.js';
import { Empty } from '../components/ui.jsx';
import { useShop } from './shop.jsx';
import { aud } from '../lib/util.js';

const MESSAGES = {
  pending: ['Confirming your payment…', 'This usually takes a few seconds.'],
  processing: ['Your payment is on its way', 'Your items are held for you. We’ll send them as soon as the payment arrives.'],
  paid: ['Thank you for your order', 'Your payment went through and we’re getting your order ready.'],
  posted: ['Your order has been sent', 'Thank you. It’s on its way.'],
  refund_due: ['That card sold just before you paid', 'We’re refunding you in full. No action is needed.'],
  refunded: ['This order was refunded', 'Your money is on its way back to you. Banks usually take 5 to 10 business days to show it.'],
  expired: ['This checkout ended', 'You were not charged.'],
  failed: ['The payment did not go through', 'You were not charged. You’re welcome to try again.'],
};

/** Where Stripe sends the shopper after paying. */
export default function OrderConfirmed() {
  const [params] = useSearchParams();
  const sessionId = params.get('session_id') || '';
  const shop = useShop();
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let timer;
    let active = true;
    async function check(triesLeft) {
      try {
        const receipt = await fetchReceipt(sessionId);
        if (!active) return;
        setOrder(receipt);
        if (receipt.status === 'pending' && triesLeft) timer = setTimeout(() => check(triesLeft - 1), 2000);
        if (['paid', 'processing'].includes(receipt.status) && pendingCheckout()) {
          shop.removeMany(pendingCheckout().itemIds);
          forgetCheckout();
          refreshStore({ fresh: true });
        }
      } catch (err) {
        if (active) setError(err.message);
      }
    }
    check(10);
    return () => { active = false; clearTimeout(timer); };
  }, [sessionId]);

  if (error) return <div className="wrap"><Empty title="We couldn’t load this order" action={<Link className="btn" to="/contact">Contact us</Link>}>{error} If you paid, your receipt is in your email.</Empty></div>;
  if (!order) return <div className="wrap"><p className="empty" role="status">Loading your order…</p></div>;
  const [title, text] = MESSAGES[order.status];
  return (
    <div className="prose" style={{ maxWidth: 820 }}>
      <h1 role="status">{title}</h1>
      <p>Order <b>{order.number}</b>. {text}</p>
      <div className="panel" style={{ marginTop: 20 }}>
        {order.items.map((i, index) => <div key={index} className="sum-row"><span>{i.name} × {i.qty}</span><span>{aud(i.unit_amount * i.qty / 100)}</span></div>)}
        <hr className="divider" />
        <div className="sum-row"><span>{order.shipping_name}</span><span>{order.shipping_amount ? aud(order.shipping_amount / 100) : 'Free'}</span></div>
        <div className="sum-row total"><span>Total (AUD)</span><span>{aud(order.total_amount / 100)}</span></div>
      </div>
      <div className="row" style={{ marginTop: 20 }}><Link to="/new-arrivals" className="btn">Keep browsing</Link></div>
    </div>
  );
}
