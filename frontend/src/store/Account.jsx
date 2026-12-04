import { Link } from 'react-router-dom';

/**
 * Customer accounts are disabled for now; all online purchases are guest checkout.
 */
export default function Account() {
  return (
    <div className="prose" style={{ maxWidth: 520 }}>
      <h1>Customer accounts</h1>
      <div className="panel stack" style={{ marginTop: 18 }}>
        <p style={{ margin: 0 }}>Customer accounts are not available yet. You can browse and check out as a guest, and reach out anytime if you have a question about an order.</p>
        <div className="row wrap">
          <Link to="/shop" className="btn">Browse collection</Link>
          <Link to="/contact" className="btn secondary">Contact us</Link>
        </div>
      </div>
    </div>
  );
}
