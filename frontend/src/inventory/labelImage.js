import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import {zipSync} from 'fflate';

export const labelSizes = {
  '2x1': ['2in','1in'], '4x2':['4in','2in'], '3x2':['3in','2in'], '4x3':['4in','3in'],
  '30x20':['30mm','20mm'], '40x30':['40mm','30mm'], '50x25':['50mm','25mm'], '50x30':['50mm','30mm'],
};
export const payload = item => 'TCGIMS:' + String(item.id ?? '') + ':' + String(item.sku ?? '').trim();
export function dimensions(size, dpi) {
  const pair = labelSizes[size] || labelSizes['2x1'];
  return pair.map(value => Math.round(parseFloat(value) * dpi / (value.endsWith('mm') ? 25.4 : 1)));
}

function surface(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#000000';
  return ctx;
}

// Keep modules on whole printer dots and preserve four white modules on each edge.
function drawQR(ctx, code, x, y, side) {
  let modules = QRCode.create(code, { errorCorrectionLevel: 'M' }).modules;
  let scale = Math.floor(side / (modules.size + 8));
  if (scale < 2) {
    modules = QRCode.create(code, { errorCorrectionLevel: 'L' }).modules;
    scale = Math.floor(side / (modules.size + 8));
  }
  if (scale < 2) throw new Error('This code needs a larger label or higher resolution.');
  const { size, data } = modules;
  const offset = Math.floor((side - size * scale) / 2);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, side, side);
  ctx.fillStyle = '#000000';
  for (let i = 0; i < data.length; i++) {
    if (data[i]) ctx.fillRect(x + offset + (i % size) * scale, y + offset + Math.floor(i / size) * scale, scale, scale);
  }
}

export function qrImage(item) {
  const ctx = surface(1024, 1024);
  drawQR(ctx, payload(item), 0, 0, 1024);
  return ctx.canvas.toDataURL('image/png');
}

function drawBarcode(ctx, code, x, y, w, h) {
  const canvas = document.createElement('canvas');
  try {
    const render = width => JsBarcode(canvas, code, { format: 'CODE128', height: h, width, margin: 0, displayValue: false });
    render(1);
    const scale = Math.floor(w / (canvas.width + 20));
    if (!scale) throw new Error();
    render(scale);
  } catch {
    throw new Error('Barcode does not fit. Choose QR code or a larger label.');
  }
  ctx.drawImage(canvas, Math.round(x + (w - canvas.width) / 2), y);
}

export function thermalImage(item, { format, size, dpi, price }) {
  const [w, h] = dimensions(size, dpi);
  const ctx = surface(w, h);
  const pad = Math.ceil(h * 0.04);
  const code = String(item.sku ?? '').trim() || String(item.id ?? '');
  const qr = format !== 'barcode';
  const bars = format !== 'qr';
  const side = qr ? Math.min(h - 2 * pad, Math.floor(w * (bars ? 0.42 : 0.50))) : 0;
  if (qr) drawQR(ctx, payload(item), pad, Math.floor((h - side) / 2), side);
  const gap = qr ? Math.ceil(pad / 2) : 0;
  const x = pad + side + gap;
  const available = Math.max(1, w - x - pad);
  const text = (value, at, ratio, bold = false) => {
    if (!value) return;
    let font = Math.floor(h * ratio);
    do {
      ctx.font = (bold ? 'bold ' : '') + font + 'px Arial, sans-serif';
      font--;
    } while (ctx.measureText(value).width > available && font > h * 0.075);
    ctx.fillStyle = '#000000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(value, x + available / 2, h * at, available);
  };
  const rawName = String(item.name ?? '').trim();
  const name = rawName.length > 32 ? rawName.slice(0, 31) + '…' : rawName;
  const hasPrice = Boolean(price);
  text(name, bars ? 0.15 : hasPrice ? 0.25 : 0.35, bars ? 0.15 : 0.17, true);
  if (bars) drawBarcode(ctx, code, x, Math.floor(h * 0.27), available, Math.floor(h * (hasPrice ? 0.27 : 0.43)));
  if (hasPrice) text(price, bars ? 0.67 : 0.54, bars ? 0.16 : 0.23, true);
  text(code, bars ? 0.87 : hasPrice ? 0.79 : 0.65, 0.12);
  return ctx.canvas.toDataURL('image/png');
}

export function pngFile(item, url, kind) {
  const base = String(item.sku || item.name || item.id || 'label')
    .replace(/[^a-z0-9_-]/gi, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 90) || 'label';
  const bytes = Uint8Array.from(atob(url.split(',')[1]), c => c.charCodeAt(0));
  return new File([bytes], `${base}-${kind}.png`, { type: 'image/png' });
}

export async function labelZip(items, image, kind) {
  const files = {};
  for (const [index, item] of items.entries()) {
    const file = pngFile(item, image(item), kind);
    files[`${index + 1}-${file.name}`] = new Uint8Array(await file.arrayBuffer());
  }
  return new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' });
}
