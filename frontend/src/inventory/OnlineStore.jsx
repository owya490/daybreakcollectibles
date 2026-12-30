import { useState } from 'react';
import { money } from './pricing';
import { heldForShow } from './showStock';
import { today } from './saleMath';

/** Settings: open or close the shop, and the message shown across the top of it. */
export function OnlineStoreSettings({ online, saveOnline }) {
  const [notice, setNotice] = useState(online.notice);
  const listed = Object.keys(online.listings).length;
  const save = (patch) => saveOnline({ isOpen: online.isOpen, notice, ...patch }).catch(() => {});
  return (
    <form className="panel stack" onSubmit={(e) => { e.preventDefault(); save({}); }}>
      <h2>Online store</h2>
      <p>
        {online.isOpen ? 'Open. ' : 'Closed. '}
        {listed} {listed === 1 ? 'item is' : 'items are'} ready to sell: in stock, priced above cost, and not set aside for a show.
      </p>
      <div>
        <button
          type="button"
          className={online.isOpen ? undefined : 'primary'}
          onClick={() => {
            if (online.isOpen || confirm(`Open the online store with ${listed} ${listed === 1 ? 'item' : 'items'} for sale?`)) save({ isOpen: !online.isOpen });
          }}
        >
          {online.isOpen ? 'Close the online store' : 'Open the online store'}
        </button>
      </div>
      <label>
        Announcement on the shop
        <input maxLength={200} value={notice} placeholder="We’re at a card show today. Orders post on Monday." onChange={(e) => setNotice(e.target.value)} />
      </label>
      <div><button>Save announcement</button></div>
      <p>Online prices are your sale price plus Stripe’s fee, rounded up to the cent.</p>
    </form>
  );
}

/** Cards from a finished show stay off the online store until someone says they are back. */
export function LeftFromShows({ shows, sales, online, releaseFromShow }) {
  return shows.filter((show) => show.date < today()).map((show) => {
    const left = heldForShow(online.showStock, sales, show.id).reduce((sum, row) => sum + row.qty, 0);
    if (!left) return null;
    return (
      <p className="cost-pending-banner line" key={show.id}>
        <span>{left} unsold {left === 1 ? 'card' : 'cards'} from {show.name} {left === 1 ? 'is' : 'are'} still off the online store.</span>
        <button type="button" onClick={() => releaseFromShow(show.id).catch(() => {})}>Put back online</button>
      </p>
    );
  });
}

function Order({ order, markPosted }) {
  const [tracking, setTracking] = useState('');
  const { name, email, phone, address } = order.customer;
  const lines = address
    ? [address.line1, address.line2, [address.city, address.state, address.postal_code].filter(Boolean).join(' ')].filter(Boolean)
    : [];
  return (
    <li className="online-order">
      <div>
        <strong>Order {order.number} · {money(order.total)}</strong>
        {order.items.map((item) => <div key={item.sku}>{item.qty} × {item.name}</div>)}
        <small>{order.shipping}{order.refunded > 0 && ` · ${money(order.refunded)} refunded`}</small>
        <address>{[name, ...lines, email, phone].filter(Boolean).map((line) => <div key={line}>{line}</div>)}</address>
      </div>
      <form className="line" onSubmit={(e) => { e.preventDefault(); markPosted(order.id, tracking).catch(() => {}); }}>
        <input aria-label={`Tracking number for order ${order.number}`} placeholder="Tracking number (optional)" value={tracking} onChange={(e) => setTracking(e.target.value)} />
        <button className="primary">Mark sent</button>
      </form>
    </li>
  );
}

/** Sales: paid online orders waiting to be sent, and refunds that need a decision about stock. */
export function OnlineOrders({ online, sales, markPosted }) {
  const waiting = online.orders.filter((order) => order.status === 'paid').reverse();
  const refunded = online.orders.filter((order) => order.status === 'refunded' && sales.some((sale) => sale.onlineOrderId === order.id));
  const stuck = online.orders.filter((order) => order.status === 'refund_due');
  if (!waiting.length && !refunded.length && !stuck.length) return null;
  return (
    <section className="panel ims-tools">
      {waiting.length > 0 && (
        <>
          <h2>Online orders to send ({waiting.length})</h2>
          <ul className="ims-tool-list">{waiting.map((order) => <Order key={order.id} order={order} markPosted={markPosted} />)}</ul>
        </>
      )}
      {refunded.map((order) => (
        <p key={order.id}>Order {order.number} was refunded in Stripe. Void its sale below to put the card back in stock.</p>
      ))}
      {stuck.map((order) => (
        <p role="alert" key={order.id}>Order {order.number} sold out before payment and its refund has not gone through yet. Check it in Stripe.</p>
      ))}
    </section>
  );
}
