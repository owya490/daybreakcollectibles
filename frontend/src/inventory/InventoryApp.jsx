import { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { Wordmark, BRAND } from '../components/Logo.jsx';
import { useWorkspace } from './workspace';
import { Preferences, BulkPrices } from './Preferences';
import { money, pricing, priceScenarios } from './pricing';
import { Sales, SaleForm } from './Sales';
import { Vendors } from './Vendors';
import { Labels } from './Tools';
import Scan, { Lookup } from './Scan';
import Transfer from './Transfer';
import { Stock, Editor, Expenses } from './Stock';
import './inventory.css';

const tabs = {
  Inventory: 'box',
  Scan: 'scan',
  Sales: 'receipt',
  Report: 'chart',
  Vendors: 'store',
  Labels: 'tag',
  Lookup: 'search',
  Settings: 'settings',
};

function Summary({ items, fees }) {
  const sum = (fn) => items.reduce((a, i) => a + i.qty * fn(i), 0);
  const metrics = [
    ['Unique SKUs', items.length, 'layers'],
    ['Total units', sum(() => 1), 'box'],
    ['Inventory cost', money(sum((i) => (i.cost == null ? 0 : pricing(i, fees).landed))), 'dollar'],
    ['Est. profit', money(sum((i) => (i.cost == null ? 0 : pricing(i, fees).net(i.price || i.market) ?? 0))), 'chart'],
  ];
  return (
    <section className="metrics">
      {metrics.map(([label, value, icon]) => (
        <div key={label}>
          <span>
            <Icon name={icon} size={20} />
          </span>
          <div>
            {label}
            <strong>{value}</strong>
          </div>
        </div>
      ))}
    </section>
  );
}

function PriceReport({ items, fees }) {
  return (
    <section className="panel stack">
      <h2>Projected sales</h2>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Price basis</th>
              <th>Priced units</th>
              <th>Sell value</th>
              <th>Net profit</th>
              <th>Margin</th>
            </tr>
          </thead>
          <tbody>
            {priceScenarios().map(({label,key,price}) => {

              const priced = items.filter((i) => price(i) > 0 && i.cost != null);
              const total = (fn) => priced.reduce((sum, i) => sum + i.qty * fn(i), 0);
              const sales = total(price);
              const gain = total((i) => pricing(i, fees).net(price(i)));
              return (
                <tr key={key}>
                  <td>{label}</td>
                  <td>{total(() => 1)}</td>
                  <td>{money(sales)}</td>
                  <td>{money(gain)}</td>
                  <td>{sales ? ((gain * 100) / sales).toFixed(1) + '%' : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Modal({ close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current.showModal();
  }, []);
  return (
    <dialog ref={ref} onCancel={close}>
      <button className="dismiss" aria-label="Close" onClick={close}>
        <Icon name="x" size={18} />
      </button>
      {children}
    </dialog>
  );
}

export default function InventoryApp() {
  const [tab, setTab] = useState('Inventory');
  const [sku, setSku] = useState('');
  const [scanMode, setScanMode] = useState('sell');
  const [selectedIds, setLabels] = useState([]);
  const [modal, setModal] = useState(null);
  const {
    data,
    pending,
    error,
    reload,
    saveItem,
    upsertItems,
    deleteItems,
    clearInventory,
    allocateCost,
    saveSale,
    voidSale,
    saveShow,
    deleteShow,
    saveSettings,
  } = useWorkspace();
  const close = () => setModal(null);
  const navigate = (page) => {
    setLabels([]);
    setTab(page);
    setSku('');
  };
  const scan = (code, mode = 'add') => {
    setSku(code);
    setScanMode(mode);
    setTab('Scan');
  };
  const sell = options => setModal({ saleOptions: options });
  const props = {
    ...data,
    saveItem,
    upsertItems,
    deleteItems,
    allocateCost,
    saveSale,
    voidSale,
    saveShow,
    deleteShow,
    saveSettings,
    sell,
    editItem: setModal,
    bulk: ids => setModal({ bulkIds: ids }),
    selectedIds,
    printLabels: ids => {
      setLabels(ids);
      setTab('Labels');
    },
  };
  const Page = { Sales, Vendors, Labels, Settings: Expenses }[tab];
  useEffect(() => {
    const title = document.title;
    document.title = 'Inventory · Daybreak Collectibles';
    return () => {
      document.title = title;
    };
  }, []);
  return (
    <div className="ims">
      <header>
        <div className="wrap">
          <div className="top">
            <div className="ims-house">
              <img src={BRAND.crest} alt="" />
              <span>Inventory Management</span>
            </div>
            <a className="identity" href="/" aria-label="Daybreak Collectibles home">
              <Wordmark height={46} />
            </a>
            <div className="actions">{data && <Transfer {...props} />}</div>
          </div>
          <nav>
            {Object.entries(tabs).map(([page, icon]) => (
              <button
                key={page}
                aria-current={tab === page ? 'page' : undefined}
                onClick={() => navigate(page)}
              >
                <Icon name={icon} size={17} />
                {page}
              </button>
            ))}
          </nav>
        </div>
      </header>
      <main className="wrap">
        {error && (
          <div role="alert">
            {error}{' '}
            <button disabled={pending > 0} onClick={() => reload().catch(() => {})}>Reload</button>
          </div>
        )}
        {!data ? (
          !error && 'Loading inventory…'
        ) : (
          <>
            <div className="titlebar">
              <h1>{tab}</h1>
              <span className="status" data-state={error ? 'error' : pending ? 'pending' : 'ready'}>
                {error ? 'Unsaved' : pending ? 'Saving…' : 'Synced'}
              </span>
              {tab === 'Inventory' && (
                <>
                  <button className="primary" onClick={() => scan('', 'sell')}>
                    <Icon name="scan" size={16} />
                    Scan to sell / trade
                  </button>
                  <button onClick={() => sell({})}>
                    <Icon name="receipt" size={16} />
                    Sell / Trade
                  </button>
                  <button onClick={() => setModal({})}>
                    <Icon name="plus" size={18} />
                    Add item
                  </button>
                </>
              )}
            </div>
            {['Inventory', 'Scan', 'Report'].includes(tab) && <Summary {...props} />}
            {tab === 'Report' && <PriceReport {...props} />}
            {['Inventory', 'Report'].includes(tab) && (
              <Stock key={tab} {...props} edit={setModal} report={tab === 'Report'} />
            )}
            {tab === 'Scan' && <Scan {...props} initialSku={sku} initialMode={scanMode} />}
            {tab === 'Lookup' && <Lookup {...props} onScan={scan} />}
            {Page && <Page {...props} />}
            {tab === 'Settings' && <Preferences {...props}/>}
            {tab === 'Settings' && (
              <section className="panel stack">
                <h2>Workspace</h2>
                <p>
                  Private Daybreak inventory. Prices are in AUD. Estimated profit uses price, then market
                  price. Unpriced or pending-cost stock contributes no estimated profit.
                </p>
                <button
                  onClick={() => {
                    if (confirm('Clear all inventory items?')) clearInventory().catch(() => {});
                  }}
                >
                  Clear inventory
                </button>
              </section>
            )}
            {modal && (
              <Modal close={close}>
                {modal.bulkIds ? <BulkPrices {...props} ids={modal.bulkIds} close={close}/> : modal.saleOptions ? <SaleForm {...props} initial={modal.saleOptions} close={close}/> : <Editor item={modal} {...props} close={close} />}
              </Modal>
            )}
          </>
        )}
      </main>
    </div>
  );
}
