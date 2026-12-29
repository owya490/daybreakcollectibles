import crypto from 'node:crypto';
import { loadEnv } from 'vite';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const photoPathPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/i;
const jpegPrefix = 'data:image/jpeg;base64,';
const maxPhotoBytes = 2 * 1024 * 1024;
const defaultCategories = ['Pokémon', 'Supplies', 'Other'];

const detailColumns = {
  set: 'set_name',
  number: 'card_number',
  rarity: 'rarity',
  variant: 'variant',
  grader: 'grader',
  grade: 'grade',
  cert: 'cert',
  condition: 'condition',
  acquired: 'acquired_on',
  notes: 'notes',
  sourceKey: 'source_key',
};

function mapItemFromDb(row) {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    category: row.category,
    qty: Number(row.qty),
    cost: row.cost == null ? null : Number(row.cost),
    market: Number(row.market_price),
    price: Number(row.price),
    tradeSaleId: row.trade_sale_id ?? null,
    version: row.version,
    photos: row.photos ?? [],
    details: Object.fromEntries(Object.entries(detailColumns).map(([key, column]) => [key, row[column] ?? ''])),
  };
}

// One request must send the same columns for every row, so new items get the defaults.
function mapItemToDb(item, { includeCost = true } = {}) {
  const id = item.id && uuidPattern.test(item.id) ? item.id : crypto.randomUUID();
  const sku = String(item.sku ?? '').trim() || `DB-${id.slice(0, 8).toUpperCase()}`;
  const row = {
    id,
    sku,
    name: String(item.name ?? '').trim(),
    category: String(item.category ?? 'Pokémon').trim() || 'Pokémon',
    qty: Number(item.qty ?? 0),
    market_price: Number(item.market ?? 0),
    price: Number(item.price ?? 0),
    version: item.version ?? 1,
    photos: item.photos ?? [],
  };
  for (const [key, column] of Object.entries(detailColumns)) {
    row[column] = key === 'acquired' ? item.details?.acquired || null : String(item.details?.[key] ?? '').trim();
  }
  if (includeCost) {
    row.cost = item.cost == null || item.cost === '' ? null : Number(item.cost);
  }
  return row;
}

function mapShowFromDb(row) {
  return {
    id: row.id,
    name: row.name,
    date: row.event_date,
    expenses: Array.isArray(row.expenses) ? row.expenses : [],
    notes: row.notes ?? '',
  };
}

function mapShowToDb(show) {
  return {
    id: show.id && uuidPattern.test(show.id) ? show.id : crypto.randomUUID(),
    name: String(show.name ?? '').trim(),
    event_date: show.date,
    expenses: Array.isArray(show.expenses) ? show.expenses : [],
    notes: String(show.notes ?? ''),
  };
}

function mapSettingsFromDb(row) {
  return {
    fees: Array.isArray(row?.fees) ? row.fees : [],
    categories: Array.isArray(row?.categories) ? row.categories : defaultCategories,
  };
}

function attachIncomingToSales(salesRows, mappedItems) {
  const incomingBySaleId = new Map();
  for (const item of mappedItems) {
    if (!item.tradeSaleId) continue;
    let list = incomingBySaleId.get(item.tradeSaleId);
    if (!list) {
      list = [];
      incomingBySaleId.set(item.tradeSaleId, list);
    }
    list.push({ ...item });
  }

  return salesRows.map((row) => {
    const incoming = incomingBySaleId.get(row.id);
    const sale = {
      id: row.id,
      date: row.sale_date,
      showId: row.show_id ?? null,
      itemId: row.item_id ?? null,
      sku: row.sku ?? '',
      name: row.name,
      qty: Number(row.qty),
      price: Number(row.unit_price),
      cost: Number(row.unit_cost),
      fee: Number(row.unit_fee),
      payment: row.payment_method,
      photoPath: row.photo_path ?? null,
      onlineOrderId: row.online_order_id ?? null,
    };
    if (incoming?.length || row.payment_method === 'trade' || row.payment_method === 'mixed') {
      sale.incoming = incoming || [];
    }
    return sale;
  });
}

function parseJpegDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(jpegPrefix)) {
    throw Object.assign(new Error('Invalid photo.'), { status: 400 });
  }
  const base64 = dataUrl.slice(jpegPrefix.length);
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
    throw Object.assign(new Error('Invalid JPEG photo.'), { status: 400 });
  }
  if (buffer.length > maxPhotoBytes) {
    throw Object.assign(new Error('Photo exceeds 2 MB limit.'), { status: 413 });
  }
  return buffer;
}

async function readJsonBody(req, maxBytes = 4_000_000) {
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    body += chunk;
    if (body.length > maxBytes) {
      throw Object.assign(new Error('Request payload too large.'), { status: 413 });
    }
  }
  if (!body) return {};
  try {
    return JSON.parse(body);
  } catch {
    throw Object.assign(new Error('Invalid JSON payload.'), { status: 400 });
  }
}

function formatSupabaseError(status, payload) {
  if (payload?.code === '23505') {
    if (payload.message?.includes('items_cert_key')) {
      return { status: 409, message: 'That cert number is already on another slab.' };
    }
    return { status: 409, message: 'This SKU already exists. Edit that item to change its quantity.' };
  }
  if (payload?.code === '23503' && payload.message?.includes('set_pieces')) {
    return { status: 409, message: 'That item is part of a set. Remove the set first.' };
  }
  if (payload?.message?.includes('items_cert_single')) {
    return { status: 400, message: 'A slab with a cert number is one card. Add the others as separate items.' };
  }
  const msg = payload?.message || payload?.error || 'Supabase request failed.';
  return { status: status >= 400 && status < 500 ? status : 502, message: msg };
}

// This middleware belongs only on a local Vite server, never a public endpoint.
export function inventoryServer(mode) {
  const key = loadEnv(mode, process.cwd(), 'INVENTORY_').INVENTORY_WORKSPACE_KEY;
  const base = 'https://mnoofbxcmnzddnuyvrtr.supabase.co';
  const apikey = 'sb_publishable_I7Rc8WjgHnzSYjn3Iq5cYg_U1GgLiqI';
  let session;

  async function accessToken() {
    if (session?.expires_at > Date.now() / 1000 + 60) return session.access_token;
    const response = await fetch(base + '/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: { apikey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'inventory@daybreak.invalid', password: key }),
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error('Inventory authentication failed.');
    session = await response.json();
    return session.access_token;
  }

  async function restJson(path, { method = 'GET', headers, body, timeout = 15000 } = {}) {
    const response = await fetch(base + path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
    const text = await response.text();
    const payload = text ? JSON.parse(text) : null;
    if (!response.ok) {
      const { status, message } = formatSupabaseError(response.status, payload);
      throw Object.assign(new Error(message), { status });
    }
    return payload;
  }

  // Supabase returns at most 1000 rows at a time.
  async function restAll(path, headers) {
    const rows = [];
    for (;;) {
      const page = await restJson(`${path}&limit=1000&offset=${rows.length}`, { headers });
      rows.push(...page);
      if (page.length < 1000) return rows;
    }
  }

  async function fetchItemsAndSales(headers) {
    const [itemRows, saleRows] = await Promise.all([
      restAll('/rest/v1/items?select=*&order=created_at.asc,id.asc', headers),
      restAll('/rest/v1/sales?select=*&order=sale_date.desc,created_at.desc,id.asc', headers),
    ]);
    const items = itemRows.map(mapItemFromDb);
    const sales = attachIncomingToSales(saleRows, items);
    return { items, sales };
  }

  async function fetchOnline(headers) {
    const [[store], listings, showStock, orders] = await Promise.all([
      restJson('/rest/v1/online_store?select=is_open,notice', { headers }),
      restAll('/rest/v1/online_listings?select=id,unit_amount,available&order=id', headers),
      restAll('/rest/v1/show_stock?select=item_id,show_id,qty&order=item_id', headers),
      restJson(
        '/rest/v1/online_orders?select=*,items:online_order_items(name,sku,qty,unit_amount)' +
          '&status=in.(paid,posted,refund_due,refunded)&order=paid_at.desc&limit=200',
        { headers },
      ),
    ]);
    return {
      isOpen: store.is_open,
      notice: store.notice,
      listings: Object.fromEntries(
        listings.map((row) => [row.id, { price: row.unit_amount / 100, available: row.available }]),
      ),
      showStock: showStock.map((row) => ({ itemId: row.item_id, showId: row.show_id, qty: row.qty })),
      orders: orders.map((row) => ({
        id: row.id,
        number: row.number,
        status: row.status,
        paidAt: row.paid_at,
        customer: row.customer,
        shipping: row.shipping_name,
        total: row.total_amount / 100,
        refunded: row.refunded_amount / 100,
        tracking: row.tracking,
        items: row.items,
      })),
    };
  }

  // Photos of stock are public, for the shop. Each upload gets a new path, so it can be cached for good.
  const uploadItemPhoto = (itemId, dataUrl, token) =>
    uploadPhoto('item-photos', itemId, dataUrl, token, { 'Cache-Control': 'max-age=31536000' });
  const uploadTradePhoto = (saleId, dataUrl, token) =>
    uploadPhoto('trade-photos', saleId, dataUrl, token, { 'x-upsert': 'true' });

  async function uploadPhoto(bucket, folder, dataUrl, token, extraHeaders) {
    const buffer = parseJpegDataUrl(dataUrl);
    const photoPath = `${folder}/${crypto.randomUUID()}.jpg`;
    const response = await fetch(`${base}/storage/v1/object/${bucket}/${photoPath}`, {
      method: 'POST',
      headers: {
        apikey,
        Authorization: 'Bearer ' + token,
        'Content-Type': 'image/jpeg',
        ...extraHeaders,
      },
      body: buffer,
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      const text = await response.text();
      let payload = null;
      try {
        payload = text ? JSON.parse(text) : null;
      } catch {
        // non-JSON storage error
      }
      throw Object.assign(new Error(payload?.message || payload?.error || 'Could not upload the photo.'), {
        status: response.status >= 400 && response.status < 500 ? response.status : 502,
      });
    }
    return photoPath;
  }

  async function deleteTradePhoto(photoPath, token) {
    if (!photoPath || !photoPathPattern.test(photoPath)) return;
    await fetch(`${base}/storage/v1/object/trade-photos/${photoPath}`, {
      method: 'DELETE',
      headers: {
        apikey,
        Authorization: 'Bearer ' + token,
      },
      signal: AbortSignal.timeout(10000),
    }).catch(() => {});
  }

  async function savedPhotos(filter, headers) {
    const rows = await restAll(`/rest/v1/items?select=photos&${filter}&order=id`, headers);
    return rows.flatMap((row) => row.photos);
  }

  // Called after the database no longer refers to these files. A file left behind does no harm.
  async function deleteItemPhotos(paths, token) {
    for (let i = 0; i < paths.length; i += 100) {
      await fetch(`${base}/storage/v1/object/item-photos`, {
        method: 'DELETE',
        headers: { apikey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: paths.slice(i, i + 100) }),
        signal: AbortSignal.timeout(10000),
      }).catch(() => {});
    }
  }

  const install = (server) => {
    server.middlewares.use('/api/personal-inventory', async (req, res) => {
      const send = (status, data) => {
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(data));
      };
      if (
        !['::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
        !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host) ||
        req.headers['sec-fetch-site'] !== 'same-origin' ||
        req.headers['x-daybreak'] !== 'inventory'
      ) {
        return send(403, 'Local access only.');
      }
      if (!key) return send(503, 'Missing INVENTORY_WORKSPACE_KEY in frontend/.env.local');

      const reqPath = (req.url || '/').split('?')[0];
      try {
        const token = await accessToken();
        const headers = {
          apikey,
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        };
        const upsertHeaders = {
          ...headers,
          Prefer: 'resolution=merge-duplicates,return=representation',
        };

        // GET /api/personal-inventory -> load full workspace from 4 tables
        if ((reqPath === '/' || reqPath === '') && req.method === 'GET') {
          const [{ items, sales }, pieceRows, showRows, settingsRows, online] = await Promise.all([
            fetchItemsAndSales(headers),
            restAll('/rest/v1/set_pieces?select=set_id,item_id,qty&order=set_id,item_id', headers),
            restJson('/rest/v1/shows?select=*&order=event_date.desc,created_at.desc', { headers }),
            restJson('/rest/v1/settings?id=eq.main&select=*', { headers }),
            fetchOnline(headers),
          ]);
          const shows = showRows.map(mapShowFromDb);
          const settings = mapSettingsFromDb(settingsRows[0]);
          const pieces = {};
          for (const row of pieceRows) (pieces[row.set_id] ||= []).push({ itemId: row.item_id, qty: row.qty });
          return send(200, { items, pieces, shows, sales, online, ...settings });
        }

        // PATCH /api/personal-inventory/online -> open or close the store, change its notice
        if (reqPath === '/online' && req.method === 'PATCH') {
          const { isOpen, notice } = await readJsonBody(req);
          await restJson('/rest/v1/online_store?id=eq.main', {
            method: 'PATCH',
            headers: { ...headers, Prefer: 'return=minimal' },
            body: { is_open: Boolean(isOpen), notice: String(notice ?? '').trim() },
          });
          return send(200, await fetchOnline(headers));
        }

        // POST /api/personal-inventory/show-stock -> take labelled copies off the online store
        if (reqPath === '/show-stock' && req.method === 'POST') {
          const { showId, items } = await readJsonBody(req);
          if (!uuidPattern.test(showId || '') || !Array.isArray(items)) return send(400, 'Invalid show stock.');
          const packed = await restJson('/rest/v1/rpc/pack_for_show', {
            method: 'POST',
            headers,
            body: { p_show_id: showId, p_items: items },
          });
          return send(200, { packed });
        }

        // POST /api/personal-inventory/show-stock/release -> put copies back online
        if (reqPath === '/show-stock/release' && req.method === 'POST') {
          const { showId, itemId } = await readJsonBody(req);
          if (!uuidPattern.test(showId || '') || (itemId && !uuidPattern.test(itemId))) {
            return send(400, 'Invalid show stock.');
          }
          await restJson(`/rest/v1/show_stock?show_id=eq.${showId}${itemId ? `&item_id=eq.${itemId}` : ''}`, {
            method: 'DELETE',
            headers: { ...headers, Prefer: 'return=minimal' },
          });
          return send(200, { ok: true });
        }

        // POST /api/personal-inventory/orders/:id/posted -> mark a paid order as sent
        const postedMatch = /^\/orders\/([^/]+)\/posted$/.exec(reqPath);
        if (postedMatch && req.method === 'POST') {
          if (!uuidPattern.test(postedMatch[1])) return send(400, 'Invalid order id.');
          const { tracking } = await readJsonBody(req);
          await restJson(`/rest/v1/online_orders?id=eq.${postedMatch[1]}&status=eq.paid`, {
            method: 'PATCH',
            headers: { ...headers, Prefer: 'return=minimal' },
            body: { status: 'posted', tracking: String(tracking ?? '').trim(), posted_at: new Date().toISOString() },
          });
          return send(200, { ok: true });
        }

        // POST /api/personal-inventory/photos -> upload trade photo to Storage
        if (reqPath === '/photos' && req.method === 'POST') {
          const { saleId, jpeg } = await readJsonBody(req);
          if (!uuidPattern.test(saleId || '')) return send(400, 'Invalid sale id.');
          const photoPath = await uploadTradePhoto(saleId, jpeg, token);
          return send(200, { photoPath });
        }

        // GET /api/personal-inventory/photos/* -> download trade photo from Storage
        if (reqPath.startsWith('/photos/')) {
          if (req.method !== 'GET') return send(405, 'Unsupported method.');
          const photoPath = reqPath
            .slice('/photos/'.length)
            .split('/')
            .map((segment) => decodeURIComponent(segment))
            .join('/');
          if (!photoPathPattern.test(photoPath)) return send(400, 'Invalid photo path.');
          const response = await fetch(`${base}/storage/v1/object/authenticated/trade-photos/${photoPath}`, {
            headers: {
              apikey,
              Authorization: 'Bearer ' + token,
            },
            signal: AbortSignal.timeout(15000),
          });
          if (response.status === 404 || response.status === 400) {
            return send(404, 'Trade photo not found.');
          }
          if (!response.ok) return send(502, 'Could not fetch trade photo.');
          const buffer = Buffer.from(await response.arrayBuffer());
          return send(200, {
            path: photoPath,
            jpeg: jpegPrefix + buffer.toString('base64'),
          });
        }

        // POST /api/personal-inventory/item-photos -> upload one photo of an item
        if (reqPath === '/item-photos' && req.method === 'POST') {
          const { itemId, jpeg } = await readJsonBody(req);
          if (!uuidPattern.test(itemId || '')) return send(400, 'Invalid item id.');
          return send(200, { path: await uploadItemPhoto(itemId, jpeg, token) });
        }

        // POST /api/personal-inventory/items -> create or update single item
        if (reqPath === '/items' && req.method === 'POST') {
          const { item } = await readJsonBody(req);
          if (!item || typeof item !== 'object') return send(400, 'Invalid item.');
          const photos = item.photos ?? [];
          if (!Array.isArray(photos) || !photos.every((path) => photoPathPattern.test(path))) {
            return send(400, 'Invalid photos.');
          }
          const before = uuidPattern.test(item.id || '') ? await savedPhotos(`id=eq.${item.id}`, headers) : [];
          const rows = await restJson('/rest/v1/items?on_conflict=id', {
            method: 'POST',
            headers: upsertHeaders,
            body: mapItemToDb(item),
          });
          await deleteItemPhotos(before.filter((path) => !photos.includes(path)), token);
          return send(200, { item: mapItemFromDb(rows[0]) });
        }

        // POST /api/personal-inventory/sets -> create a set, or change one
        if (reqPath === '/sets' && req.method === 'POST') {
          const { set, pieces } = await readJsonBody(req);
          if (!uuidPattern.test(set?.id || '') || !Array.isArray(pieces)) return send(400, 'Invalid set.');
          const photos = set.photos ?? [];
          if (!Array.isArray(photos) || !photos.every((path) => photoPathPattern.test(path))) {
            return send(400, 'Invalid photos.');
          }
          const row = mapItemToDb({ ...set, category: 'Sets', details: { notes: set.notes } }, { includeCost: false });
          const before = await savedPhotos(`id=eq.${set.id}`, headers);
          await restJson('/rest/v1/rpc/save_set', {
            method: 'POST',
            headers,
            body: { p_set: row, p_pieces: pieces.map(({ itemId, qty }) => ({ item_id: itemId, qty })) },
          });
          await deleteItemPhotos(before.filter((path) => !photos.includes(path)), token);
          return send(200, { ok: true });
        }

        // DELETE /api/personal-inventory/items -> clear all items
        if (reqPath === '/items' && req.method === 'DELETE') {
          const photos = await savedPhotos('id=not.is.null', headers);
          await restJson('/rest/v1/rpc/delete_items', { method: 'POST', headers, body: {} });
          await deleteItemPhotos(photos, token);
          return send(200, { ok: true });
        }

        // POST /api/personal-inventory/items/bulk -> bulk upsert items
        if (reqPath === '/items/bulk' && req.method === 'POST') {
          const { items } = await readJsonBody(req, 10_000_000);
          if (!Array.isArray(items)) return send(400, 'Invalid items list.');
          if (!items.length) return send(200, { items: [] });
          const rows = await restJson('/rest/v1/items?on_conflict=id', {
            method: 'POST',
            headers: upsertHeaders,
            body: items.map((item) => mapItemToDb(item)),
          });
          return send(200, { items: rows.map(mapItemFromDb) });
        }

        // POST /api/personal-inventory/items/delete -> delete selected items
        if (reqPath === '/items/delete' && req.method === 'POST') {
          const { ids } = await readJsonBody(req);
          if (!Array.isArray(ids) || !ids.every((id) => uuidPattern.test(id))) {
            return send(400, 'Invalid item ids.');
          }
          if (!ids.length) return send(200, { ok: true });
          const photos = await savedPhotos(`id=in.(${ids.join(',')})`, headers);
          await restJson('/rest/v1/rpc/delete_items', { method: 'POST', headers, body: { p_ids: ids } });
          await deleteItemPhotos(photos, token);
          return send(200, { ok: true });
        }

        // POST /api/personal-inventory/items/:id/allocate-cost
        const allocateMatch = /^\/items\/([^/]+)\/allocate-cost$/.exec(reqPath);
        if (allocateMatch && req.method === 'POST') {
          const itemId = decodeURIComponent(allocateMatch[1]);
          if (!uuidPattern.test(itemId)) return send(400, 'Invalid item id.');
          const { cost, itemPatch } = await readJsonBody(req);
          const numericCost = Number(cost);
          if (!Number.isFinite(numericCost) || numericCost < 0) {
            return send(400, 'Enter a valid non-negative cost.');
          }
          if (itemPatch && typeof itemPatch === 'object') {
            const patchRow = mapItemToDb({ ...itemPatch, id: itemId }, { includeCost: false });
            delete patchRow.id;
            if (!Array.isArray(patchRow.photos) || !patchRow.photos.every((path) => photoPathPattern.test(path))) {
              return send(400, 'Invalid photos.');
            }
            const before = await savedPhotos(`id=eq.${itemId}`, headers);
            await restJson(`/rest/v1/items?id=eq.${itemId}`, {
              method: 'PATCH',
              headers: { ...headers, Prefer: 'return=minimal' },
              body: patchRow,
            });
            await deleteItemPhotos(before.filter((path) => !patchRow.photos.includes(path)), token);
          }
          await restJson('/rest/v1/rpc/allocate_item_cost', {
            method: 'POST',
            headers,
            body: { p_item_id: itemId, p_cost: numericCost },
          });
          const state = await fetchItemsAndSales(headers);
          return send(200, state);
        }

        // POST /api/personal-inventory/sales -> create or update sale/trade via RPC
        if (reqPath === '/sales' && req.method === 'POST') {
          const { sale, photo } = await readJsonBody(req);
          if (!sale || typeof sale !== 'object') return send(400, 'Invalid sale.');

          const saleId = sale.id && uuidPattern.test(sale.id) ? sale.id : crypto.randomUUID();
          let previousPhotoPath = null;
          if (sale.id && uuidPattern.test(sale.id) && (photo !== undefined || sale.photoPath === null)) {
            const existing = await restJson(`/rest/v1/sales?id=eq.${saleId}&select=photo_path`, { headers });
            previousPhotoPath = existing[0]?.photo_path ?? null;
          }

          let photoPath = sale.photoPath ?? null;
          let uploadedPhotoPath = null;
          if (photo) {
            uploadedPhotoPath = await uploadTradePhoto(saleId, photo, token);
            photoPath = uploadedPhotoPath;
          } else if (photoPath && !photoPathPattern.test(photoPath)) {
            return send(400, 'Invalid photo path.');
          }

          const pSale = {
            id: saleId,
            sale_date: sale.date,
            show_id: sale.showId || null,
            item_id: sale.itemId || null,
            sku: sale.sku ?? '',
            name: sale.name,
            qty: Number(sale.qty),
            unit_price: Number(sale.price ?? 0),
            unit_cost: Number(sale.cost ?? 0),
            unit_fee: Number(sale.fee ?? 0),
            payment_method: sale.payment || 'cash',
            photo_path: photoPath,
          };
          const pIncoming = (Array.isArray(sale.incoming) ? sale.incoming : []).map((inc) => ({
            id: inc.id && uuidPattern.test(inc.id) ? inc.id : crypto.randomUUID(),
            sku: String(inc.sku ?? '').trim(),
            name: String(inc.name ?? '').trim(),
            category: String(inc.category ?? 'Singles').trim() || 'Singles',
            qty: Number(inc.qty),
            cost: inc.cost == null || inc.cost === '' ? null : Number(inc.cost),
            market_price: Number(inc.market ?? 0),
            price: Number(inc.price ?? 0),
          }));

          try {
            await restJson('/rest/v1/rpc/record_sale_or_trade', {
              method: 'POST',
              headers,
              body: { p_sale: pSale, p_incoming: pIncoming },
              timeout: 20000,
            });
          } catch (err) {
            if (uploadedPhotoPath) await deleteTradePhoto(uploadedPhotoPath, token);
            throw err;
          }

          if (previousPhotoPath && previousPhotoPath !== photoPath) {
            await deleteTradePhoto(previousPhotoPath, token);
          }

          const state = await fetchItemsAndSales(headers);
          const savedSale = state.sales.find((s) => s.id === saleId) || null;
          return send(200, { sale: savedSale, ...state });
        }

        // DELETE /api/personal-inventory/sales/:id -> void sale/trade via RPC
        const saleIdMatch = /^\/sales\/([^/]+)$/.exec(reqPath);
        if (saleIdMatch && req.method === 'DELETE') {
          const saleId = decodeURIComponent(saleIdMatch[1]);
          if (!uuidPattern.test(saleId)) return send(400, 'Invalid sale id.');
          const voided = await restJson('/rest/v1/rpc/void_sale', {
            method: 'POST',
            headers,
            body: { p_sale_id: saleId },
          });
          if (voided?.photo_path) {
            await deleteTradePhoto(voided.photo_path, token);
          }
          const state = await fetchItemsAndSales(headers);
          return send(200, state);
        }

        // POST /api/personal-inventory/shows -> create or update show
        if (reqPath === '/shows' && req.method === 'POST') {
          const { show } = await readJsonBody(req);
          if (!show || typeof show !== 'object') return send(400, 'Invalid show.');
          const showRows = await restJson('/rest/v1/shows?on_conflict=id', {
            method: 'POST',
            headers: upsertHeaders,
            body: mapShowToDb(show),
          });
          return send(200, { show: mapShowFromDb(showRows[0]) });
        }

        // DELETE /api/personal-inventory/shows/:id -> delete show (FK sets sales.show_id = null)
        const showIdMatch = /^\/shows\/([^/]+)$/.exec(reqPath);
        if (showIdMatch && req.method === 'DELETE') {
          const showId = decodeURIComponent(showIdMatch[1]);
          if (!uuidPattern.test(showId)) return send(400, 'Invalid show id.');
          await restJson(`/rest/v1/shows?id=eq.${showId}`, {
            method: 'DELETE',
            headers: { ...headers, Prefer: 'return=minimal' },
          });
          return send(200, { ok: true });
        }

        // PATCH /api/personal-inventory/settings -> update fees, categories
        if (reqPath === '/settings' && req.method === 'PATCH') {
          const patch = await readJsonBody(req);
          if (!patch || typeof patch !== 'object') return send(400, 'Invalid settings.');
          const allowed = {};
          if (Object.hasOwn(patch, 'fees')) allowed.fees = patch.fees;
          if (Object.hasOwn(patch, 'categories')) allowed.categories = patch.categories;
          if (!Object.keys(allowed).length) return send(400, 'No valid settings fields provided.');
          const rows = await restJson('/rest/v1/settings?on_conflict=id', {
            method: 'POST',
            headers: upsertHeaders,
            body: { id: 'main', ...allowed },
          });
          return send(200, mapSettingsFromDb(rows[0]));
        }

        return send(404, 'Not found.');
      } catch (err) {
        const status = Number.isInteger(err?.status) ? err.status : 502;
        const message =
          Number.isInteger(err?.status) && err.message
            ? err.message
            : 'Could not reach inventory. Check your connection.';
        return send(status, message);
      }
    });
  };

  return { name: 'daybreak-inventory', configureServer: install, configurePreviewServer: install };
}
