import { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon';
import { compress, compressFile } from './PhotoInput';
import { createQrReader, decodeQrFromFile, findSku, splitLabel } from './scanner';
import { quickSale } from './saleMath';
import { money } from './pricing';
import './quick.css';

// One camera stream stays open for the whole sheet, so the trade photo is ready the moment it is needed.
function useCamera(video) {
  const [status, setStatus] = useState('starting');
  useEffect(() => {
    let stream;
    let stopped = false;
    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('unavailable');
        const next = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (stopped) return next.getTracks().forEach((track) => track.stop());
        stream = next;
        video.current.srcObject = stream;
        await video.current.play();
        if (!stopped) setStatus('live');
      } catch {
        if (!stopped) setStatus('off');
      }
    }
    // Phones end the stream when the app is put away; bring it back on return.
    function resume() {
      if (document.visibilityState !== 'visible' || !stream) return;
      if (stream.getTracks().some((track) => track.readyState === 'ended')) start();
      else video.current?.play().catch(() => {});
    }
    start();
    document.addEventListener('visibilitychange', resume);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', resume);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);
  return status;
}

const newIds = () => ({ saleId: crypto.randomUUID(), incomingId: crypto.randomUUID() });

export default function QuickScan({ items, shows, showMode, showId, fees, saveSale, voidSale, initialItem, close, addItem, editItem }) {
  const dialog = useRef(null);
  const video = useRef(null);
  const camera = useCamera(video);
  const [step, setStep] = useState(initialItem ? 'card' : 'scan');
  const [itemId, setItemId] = useState(initialItem?.id);
  const [payment, setPayment] = useState('cash');
  const [amount, setAmount] = useState('');
  const [qty, setQty] = useState(1);
  const [photo, setPhoto] = useState('');
  const [query, setQuery] = useState('');
  const [unknown, setUnknown] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const ids = useRef(newIds());
  const seen = useRef({ code: '', at: 0 });
  const item = items.find((row) => row.id === itemId);
  const show = shows.find((row) => row.id === showId);
  const search = query.trim().toLowerCase();
  const matches = search
    ? items.filter((row) => `${row.name} ${row.sku}`.toLowerCase().includes(search)).slice(0, 8)
    : [];

  useEffect(() => { dialog.current.showModal(); }, []);

  function open(row) {
    ids.current = newIds();
    setItemId(row.id);
    setQty(1);
    setPhoto('');
    setQuery('');
    setUnknown('');
    setError('');
    setStep('card');
  }

  function read(code) {
    const row = findSku(items, code);
    if (row) {
      navigator.vibrate?.(30);
      open(row);
    } else setUnknown(splitLabel(code).code || code);
  }
  const latest = useRef(read);
  latest.current = read;

  useEffect(() => {
    if (step !== 'scan' || camera !== 'live') return;
    let stopped = false;
    let timer;
    let detect;
    async function look() {
      try {
        detect ||= await createQrReader();
        const code = video.current ? await detect(video.current) : '';
        if (stopped) return;
        if (code) {
          // The label just handled is often still in view, so wait until it has been moved away.
          const repeat = code === seen.current.code && Date.now() - seen.current.at < 1500;
          seen.current = { code, at: Date.now() };
          if (!repeat) latest.current(code);
        }
      } catch {
        // A frame that cannot be read is skipped.
      }
      if (!stopped) timer = setTimeout(look, 140);
    }
    look();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [step, camera]);

  function scanNext() {
    setItemId(undefined);
    setDone(null);
    setPhoto('');
    setError('');
    setUnknown('');
    seen.current.at = Date.now();
    setStep('scan');
  }

  function choose(next) {
    setPayment(next);
    setError('');
    setAmount(next === 'cash' ? String(item.price || item.market || '') : '');
    setStep(next === 'cash' ? 'amount' : 'photo');
  }

  async function take(getPhoto, mode = payment) {
    setBusy(true);
    setError('');
    try {
      setPhoto(await getPhoto());
      setPayment(mode);
      setStep('amount');
    } catch {
      setError('That photo did not work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function scanFile(event) {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const code = await decodeQrFromFile(file);
      if (code) read(code);
      else setError('No QR code found in that photo. Move closer and try again.');
    } catch {
      setError('Could not read that photo. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      // The ids are kept until this saves, so trying again after a dropped connection cannot record it twice.
      const sale = quickSale({ ...ids.current, item, payment, amount, qty, showId, fees });
      await saveSale(sale, photo ? { photo } : undefined);
      setDone(sale);
      setStep('done');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    setBusy(true);
    setError('');
    try {
      await voidSale(done.id);
      ids.current = newIds();
      setDone(null);
      setPhoto('');
      setStep('card');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function leave() {
    if (busy) return;
    if (photo && step !== 'done' && !confirm('Leave without saving this trade?')) return;
    close();
  }

  // Without a live camera, the button itself opens the phone's own camera app.
  const tradeButton = (mode, label, hint) =>
    camera === 'off' ? (
      <label className="quick-choice" role="button">
        <strong>{label}</strong>
        <span>{hint}</span>
        <input
          type="file"
          accept="image/*"
          capture="environment"
          className="scan-photo-input"
          onChange={(event) => {
            const [file] = event.target.files;
            event.target.value = '';
            if (!file) return;
            setAmount('');
            take(() => compressFile(file), mode);
          }}
        />
      </label>
    ) : (
      <button type="button" className="quick-choice" disabled={!item?.qty} onClick={() => choose(mode)}>
        <strong>{label}</strong>
        <span>{hint}</span>
      </button>
    );

  const filming = step === 'scan' || step === 'photo';
  const total = Number(amount || 0) * qty;

  return (
    <dialog
      ref={dialog}
      className={`quick ${filming ? 'is-filming' : ''}`}
      aria-label="Quick scan"
      onCancel={(event) => {
        event.preventDefault();
        leave();
      }}
    >
      <video ref={video} muted playsInline aria-hidden="true" />

      <div className="quick-top">
        <span>{show ? `Selling at ${show.name}` : showMode ? 'No show picked: saves as a direct sale' : 'Direct sale'}</span>
        <button type="button" aria-label="Close" onClick={leave}><Icon name="x" size={22} /></button>
      </div>

      {step === 'scan' && (
        <div className="quick-stage">
          <div className="quick-frame" aria-hidden="true">{camera === 'live' && <i />}</div>
          <div className="quick-sheet">
            {error && <p role="alert">{error}</p>}
            {unknown && (
              <div className="quick-unknown" role="status">
                <span>{unknown} isn’t in your inventory.</span>
                <button type="button" onClick={() => addItem(unknown)}>Add it</button>
              </div>
            )}
            {camera === 'off' && (
              <label className="quick-main">
                <Icon name="camera" size={20} />
                {busy ? 'Reading…' : 'Scan with camera'}
                <input type="file" accept="image/*" capture="environment" className="scan-photo-input" disabled={busy} onChange={scanFile} />
              </label>
            )}
            {matches.length > 0 && (
              <ul className="quick-matches">
                {matches.map((row) => (
                  <li key={row.id}>
                    <button type="button" onClick={() => open(row)}>
                      <span>{row.name}</span>
                      <small>{row.price ? money(row.price) : 'No price'} · {row.qty} in stock</small>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {search && !matches.length && <p>Nothing matches “{query.trim()}”.</p>}
            <input
              type="search"
              aria-label="Search by name or SKU"
              placeholder={camera === 'live' ? 'Point at the QR code, or type a name' : 'Or type a name'}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        </div>
      )}

      {step === 'photo' && (
        <div className="quick-stage">
          <div className="quick-sheet quick-shoot">
            {error && <p role="alert">{error}</p>}
            <p>Photograph the card you’re receiving</p>
            <div>
              <button type="button" onClick={() => setStep('card')}>Back</button>
              <button
                type="button"
                className="quick-shutter"
                aria-label="Take photo"
                disabled={busy || camera !== 'live'}
                onClick={() => take(() => compress(video.current, video.current.videoWidth, video.current.videoHeight))}
              />
              <span />
            </div>
          </div>
        </div>
      )}

      {step === 'card' && item && (
        <div className="quick-page">
          <div className="quick-card">
            <small>{item.sku}</small>
            <h2>{item.name}</h2>
            <p className="quick-price">{item.price || item.market ? money(item.price || item.market) : 'No list price'}</p>
            <p>{item.qty} in stock{!item.price && item.market ? ' · market price' : ''}</p>
            {item.qty > 1 && (
              <div className="quick-qty" role="group" aria-label="How many?">
                <button type="button" aria-label="One fewer" disabled={qty <= 1} onClick={() => setQty(qty - 1)}><Icon name="minus" size={18} /></button>
                <strong>{qty}</strong>
                <button type="button" aria-label="One more" disabled={qty >= item.qty} onClick={() => setQty(qty + 1)}><Icon name="plus" size={18} /></button>
              </div>
            )}
          </div>
          {item.qty > 0 ? (
            <div className="quick-choices">
              <button type="button" className="quick-choice is-main" onClick={() => choose('cash')}>
                <strong>Cash</strong>
                <span>List price, or what you agreed</span>
              </button>
              {tradeButton('trade', 'Trade', 'Take a photo')}
              {tradeButton('mixed', 'Part trade + cash', 'Take a photo, then enter the cash')}
            </div>
          ) : (
            <div className="quick-choices">
              <p>None left in stock. If you’re holding it, fix the quantity first.</p>
              <button type="button" className="quick-main" onClick={() => editItem(item)}>Edit quantity</button>
            </div>
          )}
          <button type="button" className="quick-link" onClick={scanNext}>Scan a different card</button>
        </div>
      )}

      {step === 'amount' && item && (
        <form className="quick-page" onSubmit={save}>
          <div className="quick-card">
            <small>{payment === 'cash' ? 'Cash sale' : payment === 'trade' ? 'Trade' : 'Part trade + cash'}</small>
            <h2>{qty > 1 ? `${qty} × ` : ''}{item.name}</h2>
            {photo && <img className={payment === 'trade' ? 'is-large' : ''} src={photo} alt="Card received" />}
            {payment !== 'trade' && (
              <label className="quick-amount">
                {payment === 'cash' ? 'Sold for' : 'Cash received'}{qty > 1 ? ' each' : ''}
                <span>
                  $
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step=".01"
                    required
                    autoFocus={payment === 'mixed'}
                    value={amount}
                    onFocus={(event) => event.target.select()}
                    onChange={(event) => setAmount(event.target.value)}
                  />
                </span>
              </label>
            )}
            {payment === 'cash' && item.price > 0 && Number(amount) !== item.price && (
              <button type="button" className="quick-link" onClick={() => setAmount(String(item.price))}>
                Back to list price, {money(item.price)}
              </button>
            )}
            {payment !== 'cash' && <p>Fill in the card’s details later, in Inventory under “To finish”.</p>}
          </div>
          {error && <p role="alert">{error}</p>}
          <div className="quick-choices">
            <button className="quick-main" disabled={busy}>
              {busy ? 'Saving…' : payment === 'trade' ? 'Save trade' : payment === 'mixed' ? (total ? `Save trade + ${money(total)}` : 'Save trade') : `Sold for ${money(total)}`}
            </button>
            <button
              type="button"
              className="quick-link"
              disabled={busy}
              onClick={() => {
                setPhoto('');
                setError('');
                setStep(payment !== 'cash' && camera === 'live' ? 'photo' : 'card');
              }}
            >
              {payment === 'cash' ? 'Back' : 'Retake photo'}
            </button>
          </div>
        </form>
      )}

      {step === 'done' && done && (
        <div className="quick-page">
          <div className="quick-card quick-done" role="status">
            <Icon name="check" size={44} />
            <h2>{done.payment === 'cash' ? 'Sold' : 'Trade saved'}</h2>
            <p>{done.qty > 1 ? `${done.qty} × ` : ''}{done.name}{done.payment === 'trade' ? '' : ` · ${money(done.price * done.qty)}${done.payment === 'mixed' ? ' cash' : ''}`}</p>
          </div>
          {error && <p role="alert">{error}</p>}
          <div className="quick-choices">
            <button type="button" className="quick-main" disabled={busy} onClick={scanNext}>Scan next card</button>
            <button type="button" className="quick-link" disabled={busy} onClick={undo}>{busy ? 'Undoing…' : 'Undo'}</button>
          </div>
        </div>
      )}
    </dialog>
  );
}
