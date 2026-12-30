import { useMemo, useState } from 'react';
import { download } from '../lib/util';
import { dimensions, thermalImage, qrImage, pngFile, labelZip } from './labelImage';

function makeLabel(item, settings) {
  try {
    return { url: thermalImage(item, settings) };
  } catch (error) {
    return { error: error.message || 'Unable to render this label.' };
  }
}

function canShareFiles(files) {
  if (!files?.length || typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
  try {
    return typeof navigator.canShare === 'function' ? navigator.canShare({ files }) : false;
  } catch {
    return false;
  }
}

export function LabelPreview({ selected, counts, size, format, dpi, priceText, printing, onLabelled }) {
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [w, h] = dimensions(size, dpi);
  const kind = `label-${w}x${h}`;
  const render = (item) => thermalImage(item, { format, size, dpi, price: priceText(item) });

  async function exportZip(qr) {
    try {
      setBusy(true);
      const file = await labelZip(selected, qr ? qrImage : render, qr ? 'qr' : kind);
      download(qr ? 'daybreak-qr-codes.zip' : 'daybreak-labels.zip', file);
      onLabelled(selected);
      setNotice('One PNG per product saved in the ZIP. Set copies in your thermal printer app.');
    } catch (error) {
      setNotice(error.message || 'Unable to create ZIP archive.');
    } finally {
      setBusy(false);
    }
  }

  async function shareAll() {
    try {
      setBusy(true);
      const files = selected.map((item) => pngFile(item, render(item), kind));
      if (canShareFiles(files)) {
        await navigator.share({ files, title: `Daybreak labels (${files.length})` });
        onLabelled(selected);
        setNotice(`Shared ${files.length} label PNGs.`);
      } else {
        const zip = await labelZip(selected, render, kind);
        download('daybreak-labels.zip', zip);
        onLabelled(selected);
        setNotice('Direct multi-file sharing is unavailable here — downloaded labels ZIP instead.');
      }
    } catch (error) {
      if (error.name === 'AbortError') return;
      try {
        const zip = await labelZip(selected, render, kind);
        download('daybreak-labels.zip', zip);
        onLabelled(selected);
        setNotice('Sharing unavailable — downloaded labels ZIP instead.');
      } catch (zipError) {
        setNotice(zipError.message || 'Unable to export labels.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (printing) {
    return selected.flatMap((item) => {
      const { url } = makeLabel(item, { format, size, dpi, price: priceText(item) });
      if (!url) return [];
      return Array.from({ length: counts[item.id] }, (_, i) => (
        <img
          className="ims-print-label"
          key={`${item.id}-${i}`}
          width={w}
          height={h}
          src={url}
          alt={item.name}
        />
      ));
    });
  }

  return (
    <>
      <div className="ims-tool-heading">
        <h2>Label preview</h2>
        {selected.length > 1 && (
          <div className="line">
            <button type="button" disabled={busy} onClick={() => exportZip(false)}>
              Download labels ZIP
            </button>
            <button type="button" disabled={busy} onClick={() => exportZip(true)}>
              Download QR codes ZIP
            </button>
            <button type="button" disabled={busy} onClick={shareAll}>
              Share all
            </button>
          </div>
        )}
      </div>
      {selected.length ? (
        <>
          <p>
            Save or share a full thermal label PNG or a standalone 1024 × 1024 QR PNG to your phone, then open it in your thermal printer app at the selected size.
          </p>
          <div className="ims-label-preview">
            {selected.slice(0, 48).map((item) => (
              <Card
                key={item.id}
                item={item}
                format={format}
                size={size}
                dpi={dpi}
                price={priceText(item)}
                kind={kind}
                count={counts[item.id]}
                onNotice={setNotice}
                onLabelled={() => onLabelled([item])}
              />
            ))}
          </div>
          {selected.length > 48 && <p>Previewing 48 products. ZIP files include the full selection.</p>}
        </>
      ) : (
        <p>Select inventory items above to preview and download labels.</p>
      )}
      {notice && <p role="status">{notice}</p>}
    </>
  );
}

function Card({ item, format, size, dpi, price, kind, count, onNotice, onLabelled }) {
  const { id, sku, name } = item;
  const { url, error } = useMemo(
    () => makeLabel({ id, sku, name }, { format, size, dpi, price }),
    [id, sku, name, format, size, dpi, price],
  );
  const [width, height] = dimensions(size, dpi);
  const file = useMemo(
    () => (url ? pngFile({ id, sku, name }, url, kind) : null),
    [id, sku, name, url, kind],
  );

  function saveQR() {
    try {
      const qr = pngFile({ id, sku, name }, qrImage({ id, sku, name }), 'qr');
      download(qr.name, qr);
      onLabelled();
      onNotice(`Saved QR PNG for ${name || sku || id}.`);
    } catch (e) {
      onNotice(e.message || 'Unable to generate QR PNG.');
    }
  }

  async function shareLabel() {
    if (!file) return;
    if (canShareFiles([file])) {
      try {
        await navigator.share({ files: [file], title: name || sku || 'Daybreak label' });
        onLabelled();
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }
    download(file.name, file);
    onLabelled();
    onNotice('Direct sharing is unavailable in this browser — downloaded the PNG instead.');
  }

  return (
    <div className="ims-label-card">
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <img
          width={width}
          height={height}
          style={{ aspectRatio: `${width} / ${height}` }}
          src={url}
          alt={`${format === 'barcode' ? 'Barcode' : 'QR code'} label for ${name}`}
        />
      )}
      <small>
        {width} × {height} px · {dpi} dpi · {count} {count === 1 ? 'copy' : 'copies'}
      </small>
      <div className="line">
        {file && (
          <button
            type="button"
            className="primary"
            onClick={() => {
              download(file.name, file);
              onLabelled();
              onNotice(`Saved label PNG for ${name || sku || id}.`);
            }}
          >
            Label PNG
          </button>
        )}
        <button type="button" onClick={saveQR}>
          QR only PNG
        </button>
        {file && (
          <button type="button" onClick={shareLabel}>
            Share
          </button>
        )}
      </div>
    </div>
  );
}
