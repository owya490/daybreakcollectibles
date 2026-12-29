import { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { Wordmark } from '../components/Logo.jsx';
import { useWorkspace } from './workspace';
import { Preferences, BulkPrices } from './Preferences';
import { money, pricing } from './pricing';
import { Sales, SaleForm } from './Sales';
import { Shows } from './Shows';
import { Labels } from './Tools';
import QuickScan from './QuickScan';
import AddStock from './AddStock';
import SetForm from './SetForm';
import Export from './Transfer';
import { today } from './saleMath';
import { LeftFromShows, OnlineOrders, OnlineStoreSettings } from './OnlineStore';
import { Stock, Editor, Expenses } from './Stock';
import './inventory.css';

// Card show mode swaps Inventory for Shows and Labels. Sales and Settings are in both.
const adminTabs = ['Inventory', 'Sales', 'Settings'];
const showTabs = ['Shows', 'Labels', 'Sales', 'Settings'];

function useStored(key, fallback) {
  const [value, setValue] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  });
  return [value, (next) => {
    setValue(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Private browsing: the choice lasts until the page closes.
    }
  }];
}

// Sets are left out: their pieces are already counted.
function Summary({ items: all, pieces, fees }) {
  const items = all.filter((item) => !pieces[item.id]);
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

function Modal({ close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <button className="dismiss" aria-label="Close" onClick={close}>
        <Icon name="x" size={18} />
      </button>
      {children}
    </dialog>
  );
}

export default function InventoryApp() {
  const [showMode, setShowMode] = useStored('daybreak.inventory.showMode', false);
  const [picked, setPicked] = useStored('daybreak.inventory.show', null);
  const [tab, setTab] = useState(showMode ? 'Shows' : 'Inventory');
  const [scanning, setScanning] = useState(null);
  const guard = useRef('');
  const [selectedIds, setLabels] = useState([]);
  const [modal, setModal] = useState(null);
  const {
    data,
    pending,
    error,
    reload,
    saveItem,
    saveSet,
    upsertItems,
    deleteItems,
    clearInventory,
    allocateCost,
    saveSale,
    voidSale,
    saveShow,
    deleteShow,
    saveSettings,
    saveOnline,
    packForShow,
    releaseFromShow,
    markPosted,
  } = useWorkspace();
  const setGuard = (message) => {
    guard.current = message;
  };
  const close = () => {
    if (guard.current && !confirm(guard.current)) return;
    guard.current = '';
    setModal(null);
  };
  const navigate = (page) => {
    setLabels([]);
    setTab(page);
  };
  const toggleMode = () => {
    setShowMode(!showMode);
    navigate(showMode ? 'Inventory' : 'Shows');
  };
  // A picked show only counts for that day, so tomorrow's sales can't land on yesterday's show.
  const shows = data?.shows || [];
  const current = showMode
    ? shows.find((s) => picked?.day === today() && s.id === picked.id) || shows.find((s) => s.date === today())
    : null;
  const sell = (options) => (options.item ? setScanning({ item: options.item }) : setModal({ saleOptions: options }));
  const leaveScanFor = (item) => {
    setScanning(null);
    setModal(item);
  };
  const props = {
    ...data,
    saveItem,
    saveSet,
    upsertItems,
    deleteItems,
    allocateCost,
    saveSale,
    voidSale,
    saveShow,
    deleteShow,
    saveSettings,
    saveOnline,
    packForShow,
    releaseFromShow,
    markPosted,
    sell,
    editItem: setModal,
    makeSet: (ids = []) => setModal({ setOf: ids }),
    bulk: ids => setModal({ bulkIds: ids }),
    selectedIds,
    currentId: current?.id,
    chooseShow: (id) => setPicked({ id, day: today() }),
    // Labels belong to shows, so they are only offered in show mode.
    printLabels: showMode
      ? (ids) => {
          setLabels(ids);
          setTab('Labels');
        }
      : undefined,
  };
  const Page = { Sales, Shows, Labels, Settings: Expenses }[tab];
  useEffect(() => {
    const title = document.title;
    document.title = 'Inventory · Daybreak Collectibles';
    return () => {
      document.title = title;
    };
  }, []);
  return (
    <div className={`ims${showMode ? ' in-show' : ''}`}>
      <header>
        <div className="wrap">
          <div className="top">
            <button type="button" className="mode-switch" role="switch" aria-checked={showMode} onClick={toggleMode}>
              <i aria-hidden="true" />
              Card show mode
            </button>
            <a className="identity" href="/" aria-label="Daybreak Collectibles home">
              <Wordmark height={46} inverse={showMode} />
            </a>
            <div className="actions">
              {data && (
                <>
                  <button type="button" className="primary scan-button" onClick={() => setScanning({})}>
                    <Icon name="scan" size={18} /> Scan
                  </button>
                  <Export {...props} items={data.items.filter((item) => !data.pieces[item.id])} />
                </>
              )}
            </div>
          </div>
          <nav>
            {(showMode ? showTabs : adminTabs).map((page) => (
              <button
                key={page}
                aria-current={tab === page ? 'page' : undefined}
                onClick={() => navigate(page)}
              >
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
                  {data.items.length > 0 && <button onClick={() => props.makeSet()}>Make a set</button>}
                  <button onClick={() => setModal({})}>
                    <Icon name="plus" size={18} />
                    Add stock
                  </button>
                </>
              )}
            </div>
            {tab === 'Inventory' && <Summary {...props} />}
            {tab === 'Inventory' && <LeftFromShows {...props} />}
            {tab === 'Inventory' && <Stock {...props} edit={setModal} />}
            {tab === 'Sales' && <OnlineOrders {...props} />}
            {tab === 'Settings' && <OnlineStoreSettings key={data.online.notice} {...props} />}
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
                {modal.setOf || data.pieces[modal.id] ? <SetForm {...props} item={modal.setOf ? {} : modal} startWith={modal.setOf} close={close} /> : modal.bulkIds ? <BulkPrices {...props} ids={modal.bulkIds} close={close}/> : modal.saleOptions ? <SaleForm {...props} initial={modal.saleOptions} close={close}/> : modal.id == null ? <AddStock item={modal} {...props} close={close} setGuard={setGuard} /> : <Editor item={modal} {...props} close={close} />}
              </Modal>
            )}
            {scanning && (
              <QuickScan
                {...props}
                showMode={showMode}
                showId={current?.id}
                initialItem={scanning.item}
                close={() => setScanning(null)}
                addItem={(sku) => leaveScanFor({ sku })}
                editItem={leaveScanFor}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
