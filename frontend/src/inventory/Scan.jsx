import {pricing} from './pricing';
import { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon';
import './scan.css';

const defaultCategories = [
  'Pokémon',
  'Supplies',
  'Other',
  'Booster Box',
  'Booster Pack',
  'Elite Trainer Box',
  'Collection Box',
  'Singles',
  'Accessories',
];
const priceFields = [
  ['cost', 'Buy cost'],
  ['market', 'Market price'],
  ['price', 'Price'],
];
const currency = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const emptyFields = {
  name: '',
  category: 'Pokémon',
  qty: '1',
  cost: '',
  market: '',
  price: '',
};

function splitLabel(sku) {
  const code = sku.trim();
  const label = /^TCGIMS:([^:]+):?(.*)$/i.exec(code);
  return { id: label?.[1], code: label ? label[2].trim() : code };
}

export function findSku(items, sku) {
  const { id, code } = splitLabel(sku);
  const matchById = id && items.find((item) => String(item.id) === id);
  if(matchById || !code) return matchById || undefined;
  const exact = items.find(item=>item.sku.toLowerCase()===code.toLowerCase());
  if(exact || !/^0+\d+$/.test(code)) return exact;
  return items.find(item=>item.sku===code.replace(/^0+(?=\d)/,''));
}

async function createBarcodeReader() {
  if (window.BarcodeDetector) {
    try {
      const detector = new window.BarcodeDetector();
      return async (video) => (await detector.detect(video))[0]?.rawValue;
    } catch {
      // Use the portable decoder if the native constructor is unavailable.
    }
  }

  const [{ BrowserMultiFormatReader }, { NotFoundException, ChecksumException, FormatException }] = await Promise.all([
    import('@zxing/browser'),
    import('@zxing/library'),
  ]);
  const decoder = new BrowserMultiFormatReader();
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  return (video) => {
    if (!video.videoWidth) return undefined;
    const ratio = Math.min(1, 1280 / video.videoWidth);
    const width = Math.round(video.videoWidth * ratio);
    const height = Math.round(video.videoHeight * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.drawImage(video, 0, 0, width, height);
    try {
      return decoder.decodeFromCanvas(canvas).getText();
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof ChecksumException || error instanceof FormatException) return undefined;
      throw error;
    }
  };
}

function useScanPreference(name, defaultValue) {
  const key = `daybreak.inventory.scan.${name}`;
  const [value, setValue] = useState(() => {
    const saved = window.localStorage.getItem(key);
    return saved === null ? defaultValue : saved === 'true';
  });

  function update(next) {
    setValue(next);
    window.localStorage.setItem(key, String(next));
  }

  return [value, update];
}

async function decodeBarcodeFromFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();

    if (window.BarcodeDetector) {
      try {
        const detector = new window.BarcodeDetector();
        const detected = (await detector.detect(image))[0]?.rawValue;
        if (detected) return detected;
      } catch {
        // Fall through to portable ZXing decoder.
      }
    }

    const [{ BrowserMultiFormatReader }, { NotFoundException, ChecksumException, FormatException }] = await Promise.all([
      import('@zxing/browser'),
      import('@zxing/library'),
    ]);
    const decoder = new BrowserMultiFormatReader();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });

    for (const maxDim of [1400, 900, 2200]) {
      const ratio = Math.min(1, maxDim / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      try {
        const text = decoder.decodeFromCanvas(canvas).getText();
        if (text) return text;
      } catch (error) {
        if (error instanceof NotFoundException || error instanceof ChecksumException || error instanceof FormatException) {
          continue;
        }
        throw error;
      }
    }
    return undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function CameraPhotoScanButton({ onChange, disabled = false, label = 'Scan from camera photo' }) {
  return (
    <label className={`scan-photo-btn${disabled ? ' is-disabled' : ''}`}>
      <Icon name="camera" size={16} />
      {disabled ? 'Reading QR…' : label}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        className="scan-photo-input"
        disabled={disabled}
        onChange={onChange}
      />
    </label>
  );
}

export function useBarcodeCamera(onCode, setMessage, skuInput) {
  const [camera, setCamera] = useState(false);
  const [decodingPhoto, setDecodingPhoto] = useState(false);
  const video = useRef(null);
  const pendingStream = useRef(null);
  const callbacks = useRef({ onCode, setMessage });
  const lastBarcode = useRef('');
  callbacks.current = { onCode, setMessage };
  const insecureContext = typeof window !== 'undefined' && window.isSecureContext === false;

  useEffect(() => () => {
    pendingStream.current?.getTracks().forEach((track) => track.stop());
    pendingStream.current = null;
  }, []);

  useEffect(() => {
    if (!camera) return;
    let stream = pendingStream.current;
    pendingStream.current = null;
    let frame;
    let stopped = false;

    async function start() {
      try {
        const [detect, mediaStream] = await Promise.all([
          createBarcodeReader(),
          stream
            ? Promise.resolve(stream)
            : navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: 'environment' } },
                audio: false,
              }),
        ]);
        stream = mediaStream;
        if (stopped) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        if (video.current) {
          video.current.srcObject = stream;
          video.current.setAttribute('playsinline', '');
          await video.current.play();
        }

        async function read() {
          if (stopped) return;
          try {
            const code = video.current ? await detect(video.current) : undefined;
            if (stopped) return;
            if (!code) lastBarcode.current = '';
            if (code && code !== lastBarcode.current) {
              lastBarcode.current = code;
              callbacks.current.setMessage('');
              setCamera(false);
              callbacks.current.onCode(code);
              return;
            }
            frame = window.setTimeout(read, 150);
          } catch {
            if (!stopped) {
              callbacks.current.setMessage('The camera could not read barcodes. Try Scan from camera photo or enter the SKU.');
              setCamera(false);
            }
          }
        }

        frame = window.setTimeout(read, 150);
      } catch {
        if (!stopped) {
          callbacks.current.setMessage('Camera access is unavailable. Try Scan from camera photo or enter the SKU.');
          setCamera(false);
        }
      }
    }

    start();
    return () => {
      stopped = true;
      window.clearTimeout(frame);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [camera]);

  async function openCamera({ skipPrevious = false } = {}) {
    if (!skipPrevious) lastBarcode.current = '';
    if (navigator.mediaDevices?.getUserMedia) {
      setMessage('');
      try {
        // Call getUserMedia directly inside the user tap gesture for mobile Chrome/Safari.
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        pendingStream.current = stream;
        setCamera(true);
      } catch {
        setMessage('Camera access was blocked or unavailable. Try Scan from camera photo or enter the SKU.');
        setCamera(false);
      }
    } else if (insecureContext) {
      setMessage('Live camera preview requires HTTPS on mobile Chrome. Tap "Scan from camera photo" to scan with your rear camera.');
    } else {
      setMessage('Live camera scanning is unavailable in this browser. Tap "Scan from camera photo" or enter the SKU.');
      skuInput.current?.focus();
    }
  }

  async function scanPhotoFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setDecodingPhoto(true);
    setMessage('');
    try {
      const code = await decodeBarcodeFromFile(file);
      if (code) {
        lastBarcode.current = code;
        setCamera(false);
        callbacks.current.onCode(code);
      } else {
        setMessage('No QR code or barcode was found in that photo. Try moving closer in good light.');
      }
    } catch {
      setMessage('Could not read that photo. Try another shot or enter the SKU.');
    } finally {
      setDecodingPhoto(false);
    }
  }

  function closeCamera() {
    setCamera(false);
  }

  function toggleCamera() {
    if (camera) closeCamera();
    else openCamera();
  }

  return { camera, video, toggleCamera, openCamera, closeCamera, scanPhotoFile, decodingPhoto, insecureContext };
}

export function Lookup({ items, onScan, sell, fees }) {
  const [sku, setSku] = useState('');
  const [message, setMessage] = useState('');
  const skuInput = useRef(null);
  const { camera, video, toggleCamera, openCamera, scanPhotoFile, decodingPhoto, insecureContext } = useBarcodeCamera(setSku, setMessage, skuInput);
  const item = findSku(items, sku);
  const { code } = splitLabel(sku);

  return (
    <section className="panel">
      <div className="ims-scan">
        <div className="scan-heading">
          <h2>QR &amp; Barcode Lookup</h2>
          <div className="scan-camera-controls">
            <button type="button" className="scan-secondary" onClick={toggleCamera}>
              <Icon name="scan" size={16} />
              {camera ? 'Close camera' : 'Open camera'}
            </button>
            <CameraPhotoScanButton onChange={scanPhotoFile} disabled={decodingPhoto} />
          </div>
        </div>
        {insecureContext && (
          <p className="scan-http-note">
            On a phone over HTTP, Chrome requires HTTPS for live viewfinder — use <strong>Scan from camera photo</strong> to scan with your rear camera right away.
          </p>
        )}
        {camera && (
          <video ref={video} className="scan-camera" autoPlay muted playsInline aria-label="Barcode camera preview" />
        )}
        <label>
          Barcode / SKU
          <input
            ref={skuInput}
            value={sku}
            onChange={(event) => {
              setMessage('');
              setSku(event.target.value);
            }}
            autoComplete="off"
            spellCheck={false}
            placeholder="Scan or enter a SKU"
          />
        </label>
        {message && <span role="status">{message}</span>}
        {item && (
          <div>
            <strong>{item.name}</strong>
            <p className="scan-stock">
              {item.category} · {item.qty} in stock
            </p>
            <dl className="scan-prices">
              {priceFields.map(([key, label]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd>
                    {key === 'cost' && item.cost == null ? (
                      <span className="pending-pill">Pending</span>
                    ) : (
                      currency.format(item[key] ?? 0)
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            {item.price > 0 && item.cost != null && (
              <p>Net margin at price: {(pricing(item,fees).net(item.price)*100/item.price).toFixed(1)}%</p>
            )}
            {item.cost == null && (
              <p className="scan-stock">Traded-in item — allocate buy cost in Inventory when ready.</p>
            )}
          </div>
        )}
        {sku.trim() && !item && <p className="scan-empty">No product found for {code || sku.trim()}.</p>}
        {(item || code) && (
          <>
            {item && (
              <div className="scan-sell-bar" aria-label="Card-show transaction">
                <button type="button" className="primary" disabled={!item.qty} onClick={() => sell({ item, payment: 'cash' })}>
                  Cash sale
                </button>
                <button type="button" disabled={!item.qty} onClick={() => sell({ item, payment: 'trade' })}>
                  Trade
                </button>
                <button type="button" disabled={!item.qty} onClick={() => sell({ item, payment: 'mixed' })}>
                  Part trade + cash
                </button>
              </div>
            )}
            <div className="scan-actions">
              <button type="button" onClick={() => onScan(item?.sku ?? code)}>
                {item ? 'Adjust stock' : 'Add product'}
              </button>
              <button type="button" className="scan-secondary" onClick={() => {
                setSku('');
                openCamera({ skipPrevious: true });
              }}>Scan next</button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

export default function Scan({ items, saveItem, sell, initialSku, initialMode = 'sell', categories = defaultCategories }) {
  const [sku, setSku] = useState(initialSku ?? '');
  const [fields, setFields] = useState(emptyFields);
  const [mode, setMode] = useState(initialSku ? 'add' : initialMode);
  const [askCost, setAskCost] = useScanPreference('askCost', true);
  const [repeatCamera, setRepeatCamera] = useScanPreference('repeatCamera', false);
  const fromCamera = useRef(false);
  const [message, setMessage] = useState('');
  const skuInput = useRef(null);
  const costInput = useRef(null);
  const known = findSku(items, sku);
  const details = known ?? fields;
  const buyCost = fields.cost === '' ? known?.cost ?? '' : fields.cost;

  useEffect(() => {
    if (initialSku) setSku(initialSku);
  }, [initialSku]);

  useEffect(() => {
    if (initialMode) setMode(initialMode);
  }, [initialMode]);

  const { camera, video, toggleCamera, openCamera, scanPhotoFile, decodingPhoto, insecureContext } = useBarcodeCamera((code) => {
    fromCamera.current = true;
    selectSku(findSku(items, code)?.sku ?? splitLabel(code).code);
    if (mode === 'add' && askCost && findSku(items, code)) costInput.current?.focus();
  }, setMessage, skuInput);

  function selectSku(code) {
    if (code.trim().toLowerCase() !== sku.trim().toLowerCase()) {
      setFields((previous) => ({ ...emptyFields, qty: previous.qty }));
    }
    setMessage('');
    setSku(code);
  }

  function changeField(key, value) {
    setFields((previous) => ({ ...previous, [key]: value }));
  }

  async function submit(event) {
    event.preventDefault();
    const code = known?.sku ?? splitLabel(sku).code;
    const quantity = Number(fields.qty);
    if (!code || !Number.isSafeInteger(quantity) || quantity < 1) {
      setMessage('Enter a SKU and a whole quantity of at least 1.');
      return;
    }
    if (mode === 'remove' && (!known || known.qty < quantity)) {
      setMessage(known ? `Only ${known.qty} in stock.` : 'This SKU is not in inventory.');
      return;
    }
    if (mode === 'add' && !known && (!fields.name.trim() || !fields.category.trim())) {
      setMessage('Enter a product name and category.');
      return;
    }
    if (mode === 'add' && askCost && buyCost === '') {
      setMessage('Enter a buy cost, or turn off the buy cost prompt.');
      costInput.current?.focus();
      return;
    }

    const item = known
      ? { ...known, qty: known.qty + (mode === 'add' ? quantity : -quantity) }
      : {
          id: crypto.randomUUID(),
          sku: code,
          name: fields.name.trim(),
          category: fields.category.trim(),
          qty: quantity,
          ...Object.fromEntries(priceFields.map(([key]) => [key, Number(fields[key])])),
        };
    if (known && mode === 'add' && fields.cost !== '') {
      item.cost = known.cost == null
        ? Number(buyCost)
        : (known.qty * known.cost + quantity * Number(buyCost)) / item.qty;
    }
    try {
      await saveItem(item);
      setMessage(`${mode === 'add' ? 'Added' : 'Removed'} ${quantity} × ${item.name}.`);
      setSku('');
      setFields(emptyFields);
      if (fromCamera.current && repeatCamera) openCamera({ skipPrevious: true });
      else skuInput.current?.focus();
      fromCamera.current = false;
    } catch (err) {
      setMessage(err.message);
    }
  }

  return (
    <div className="ims-scan">
      <section className="panel">
        <div className="scan-heading">
          <h2>Scan Product</h2>
          <div className="scan-camera-controls">
            <button type="button" className="scan-secondary" onClick={toggleCamera}>
              <Icon name="scan" size={16} />
              {camera ? 'Close camera' : 'Open camera'}
            </button>
            <CameraPhotoScanButton onChange={scanPhotoFile} disabled={decodingPhoto} />
          </div>
        </div>
        {insecureContext && (
          <p className="scan-http-note">
            On a phone over HTTP, Chrome requires HTTPS for live viewfinder — use <strong>Scan from camera photo</strong> to scan with your rear camera right away.
          </p>
        )}
        {camera && (
          <video ref={video} className="scan-camera" autoPlay muted playsInline aria-label="Barcode camera preview" />
        )}
        <form onSubmit={submit}>
          <div className="scan-modes" aria-label="Scan mode">
            {sell && (
              <button type="button" aria-pressed={mode === 'sell'} onClick={() => setMode('sell')}>
                Sell / Trade
              </button>
            )}
            <button type="button" aria-pressed={mode === 'add'} onClick={() => setMode('add')}>
              + Add stock
            </button>
            <button type="button" aria-pressed={mode === 'remove'} onClick={() => setMode('remove')}>
              − Remove stock
            </button>
          </div>
          {mode === 'sell' ? (
            <div className="scan-sell-panel">
              <label>
                Card QR / Barcode
                <input
                  ref={skuInput}
                  value={sku}
                  onChange={(event) => {
                    fromCamera.current = false;
                    selectSku(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.preventDefault();
                  }}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Scan card QR code or enter SKU"
                />
              </label>
              {message && <span role="status">{message}</span>}
              {known ? (
                <div className="scan-known-bar">
                  <div>
                    <strong>{known.name}</strong>
                    <p className="scan-stock">
                      {known.category} · {known.qty} in stock
                      {known.price > 0 && ` · ${currency.format(known.price)}`}
                      {known.cost == null && <> · <span className="pending-pill">Cost pending</span></>}
                    </p>
                  </div>
                  <div className="scan-sell-bar" aria-label="Record card-show transaction">
                    <button type="button" className="primary" disabled={!known.qty} onClick={() => sell({ item: known, payment: 'cash' })}>
                      Cash sale
                    </button>
                    <button type="button" disabled={!known.qty} onClick={() => sell({ item: known, payment: 'trade' })}>
                      Trade
                    </button>
                    <button type="button" disabled={!known.qty} onClick={() => sell({ item: known, payment: 'mixed' })}>
                      Part trade + cash
                    </button>
                  </div>
                  <div className="scan-actions">
                    <button type="button" className="scan-secondary" onClick={() => { setSku(''); openCamera({ skipPrevious: true }); }}>
                      Scan next card
                    </button>
                    <button type="button" onClick={() => setMode('add')}>Adjust stock</button>
                  </div>
                </div>
              ) : sku.trim() ? (
                <div className="scan-known-bar">
                  <p className="scan-empty">No product found for {splitLabel(sku).code || sku.trim()}.</p>
                  <div className="scan-actions">
                    <button type="button" onClick={() => setMode('add')}>Add as new product</button>
                    <button type="button" className="scan-secondary" onClick={() => { setSku(''); openCamera({ skipPrevious: true }); }}>
                      Scan next
                    </button>
                  </div>
                </div>
              ) : (
                <p className="scan-stock">Scan any card QR code to record a Cash sale, Trade, or Part trade + cash.</p>
              )}
            </div>
          ) : (
          <>
          <div className="scan-fields">
            <label>
              Barcode / SKU
              <input
                ref={skuInput}
                value={sku}
                onChange={(event) => {
                  fromCamera.current = false;
                  selectSku(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || !sku.trim()) return;
                  event.preventDefault();
                  if (mode === 'remove') event.currentTarget.form.requestSubmit();
                  else if (known && askCost) costInput.current?.focus();
                  else event.currentTarget.form.elements[known ? 'quantity' : 'productName']?.focus();
                }}
                autoComplete="off"
                spellCheck={false}
                placeholder="Scan or enter a SKU"
                required
              />
            </label>
            <label>
              Quantity
              <input
                type="number"
                name="quantity"
                max={mode === 'remove' ? known?.qty : undefined}
                min="1"
                step="1"
                value={fields.qty}
                onChange={(event) => changeField('qty', event.target.value)}
                required
              />
            </label>
            {(mode === 'add' || known) && (
              <>
                <label>
                  Product name
                  <input
                    name="productName"
                    value={details.name}
                    onChange={(event) => changeField('name', event.target.value)}
                    readOnly={Boolean(known)}
                    placeholder="Product name"
                    required
                  />
                </label>
                <label>
                  Category
                  <input
                    list="scan-categories"
                    value={details.category}
                    readOnly={Boolean(known)}
                    onChange={(event) => changeField('category', event.target.value)}
                    placeholder="Choose or enter a category"
                    required
                  />
                </label>
                <datalist id="scan-categories">
                  {[...new Set([...categories, ...items.map((item) => item.category)])]
                    .filter(Boolean)
                    .map((category) => (
                      <option key={category} value={category} />
                    ))}
                </datalist>
              </>
            )}
          </div>
          {known && (
            <div className="scan-known-bar">
              <p className="scan-stock">
                {known.qty} in stock
                {known.cost == null && <> · <span className="pending-pill">Cost pending</span></>}
              </p>
              {sell && (
                <div className="scan-sell-bar" aria-label="Record card-show transaction">
                  <button type="button" className="primary" disabled={!known.qty} onClick={() => sell({ item: known, payment: 'cash' })}>
                    Cash sale
                  </button>
                  <button type="button" disabled={!known.qty} onClick={() => sell({ item: known, payment: 'trade' })}>
                    Trade
                  </button>
                  <button type="button" disabled={!known.qty} onClick={() => sell({ item: known, payment: 'mixed' })}>
                    Part trade + cash
                  </button>
                </div>
              )}
            </div>
          )}
          {mode === 'add' && (
            <>
              <div className="scan-prices">
                {priceFields.map(([key, label]) => (
                  <label key={key}>
                    {label} (AUD)
                    <input
                      ref={key === 'cost' ? costInput : undefined}
                      type="number"
                      min="0"
                      step={key==='cost'?'any':'0.01'}
                      value={key === 'cost' ? buyCost : details[key]}
                      onChange={(event) => changeField(key, event.target.value)}
                      readOnly={Boolean(known) && key !== 'cost'}
                      placeholder="0.00"
                    />
                  </label>
                ))}
              </div>
              <label className="scan-check">
                <input
                  type="checkbox"
                  checked={askCost}
                  onChange={(event) => setAskCost(event.target.checked)}
                />
                Prompt for buy cost
              </label>
            </>
          )}
          <label className="scan-check">
            <input
              type="checkbox"
              checked={repeatCamera}
              onChange={(event) => setRepeatCamera(event.target.checked)}
            />
            Reopen camera after saving a scan
          </label>
          <div className="scan-actions">
            <button type="submit" className="primary">
              {mode === 'add' ? 'Add to inventory' : 'Remove from inventory'}
            </button>
            {message && <span role="status">{message}</span>}
          </div>
          </>
          )}
        </form>
      </section>
    </div>
  );
}
