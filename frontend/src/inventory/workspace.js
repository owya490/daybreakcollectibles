import { useEffect, useRef, useState } from 'react';

const API_BASE = '/api/personal-inventory';
const DEFAULT_SETTINGS = {
  fees: [],
  categories: ['Pokémon', 'Supplies', 'Other'],
};

async function apiFetch(path = '', { method = 'GET', body } = {}) {
  const headers = { 'X-Daybreak': 'inventory' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(API_BASE + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Start the local inventory server with npm run dev.');
  }
  const result = await response.json();
  if (!response.ok) {
    const message = typeof result === 'string' ? result : result?.error || result?.message || 'Request failed.';
    throw new Error(message);
  }
  return result;
}

function encodePhotoPath(photoPath) {
  return String(photoPath)
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

const photoCache = new Map();

export async function fetchTradePhoto(photoPath) {
  if (!photoPath) throw new Error('Missing photo path.');
  if (photoCache.has(photoPath)) return photoCache.get(photoPath);
  const result = await apiFetch('/photos/' + encodePhotoPath(photoPath));
  photoCache.set(photoPath, result);
  return result;
}

/** Store the new pictures in `photos` and return every path, reporting each as it is stored. */
export async function uploadNewPhotos(itemId, photos, onStored) {
  // Keep each path as it arrives, so trying again after a failure does not upload twice.
  let paths = photos;
  for (const photo of photos) {
    if (!photo.startsWith('data:')) continue;
    const { path } = await apiFetch('/item-photos', { method: 'POST', body: { itemId, jpeg: photo } });
    paths = paths.map((p) => (p === photo ? path : p));
    onStored(paths);
  }
  return paths;
}

function normalizeWorkspace(result) {
  return {
    items: [],
    pieces: {},
    shows: [],
    sales: [],
    ...DEFAULT_SETTINGS,
    ...result,
  };
}

function syncIncomingInSales(sales, updatedById) {
  if (!updatedById.size) return sales;
  return sales.map((sale) => {
    if (!sale.incoming?.length) return sale;
    let changed = false;
    const nextIncoming = sale.incoming.map((inc) => {
      const updated = updatedById.get(inc.id);
      if (!updated) return inc;
      changed = true;
      return {
        ...inc,
        ...updated,
        qty: inc.qty,
      };
    });
    return changed ? { ...sale, incoming: nextIncoming } : sale;
  });
}

export function useWorkspace() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(0);
  const queue = useRef(Promise.resolve());
  const writes = useRef(0);

  useEffect(() => {
    let active = true;
    apiFetch('')
      .then((result) => {
        if (!active) return;
        setError('');
        setData(normalizeWorkspace(result));
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);

  // Online sales arrive without anyone touching this page. Skip the result if something was saved
  // here meanwhile, because it may be older than what is on screen.
  async function refresh() {
    const before = writes.current;
    try {
      const fresh = normalizeWorkspace(await apiFetch(''));
      if (before === writes.current) setData(fresh);
    } catch {
      // The next refresh or save will report a lost connection.
    }
  }

  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const timer = setInterval(check, 60000);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  useEffect(() => {
    if (!pending) return;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending]);

  function enqueue(task) {
    setPending((n) => n + 1);
    writes.current += 1;
    const run = queue.current.then(task, task);
    queue.current = run.catch(() => {});
    return run
      .then((result) => {
        writes.current += 1;
        setError('');
        // One save can change other items too: a set follows its pieces.
        refresh();
        return result;
      })
      .catch((err) => {
        const nextErr = err instanceof Error ? err : new Error(String(err));
        setError(nextErr.message);
        throw nextErr;
      })
      .finally(() => {
        setPending((n) => n - 1);
      });
  }

  function reload() {
    return enqueue(async () => {
      const fresh = normalizeWorkspace(await apiFetch(''));
      setData(fresh);
      return fresh;
    });
  }

  function saveItem(item) {
    return enqueue(async () => {
      const { item: saved } = await apiFetch('/items', { method: 'POST', body: { item } });
      setData((prev) => {
        if (!prev) return prev;
        const exists = prev.items.some((i) => i.id === saved.id);
        const items = exists
          ? prev.items.map((i) => (i.id === saved.id ? saved : i))
          : [...prev.items, saved];
        const sales = saved.tradeSaleId
          ? syncIncomingInSales(prev.sales, new Map([[saved.id, saved]]))
          : prev.sales;
        return { ...prev, items, sales };
      });
      return saved;
    });
  }

  function saveSet(set, pieces) {
    return enqueue(async () => {
      await apiFetch('/sets', { method: 'POST', body: { set, pieces } });
      setData(normalizeWorkspace(await apiFetch('')));
    });
  }

  function upsertItems(list) {
    return enqueue(async () => {
      const { items: savedList } = await apiFetch('/items/bulk', {
        method: 'POST',
        body: { items: list },
      });
      const byId = new Map(savedList.map((i) => [i.id, i]));
      setData((prev) => {
        if (!prev) return prev;
        const seen = new Set();
        const merged = prev.items.map((i) => {
          const updated = byId.get(i.id);
          if (!updated) return i;
          seen.add(i.id);
          return updated;
        });
        for (const item of savedList) {
          if (!seen.has(item.id)) merged.push(item);
        }
        return {
          ...prev,
          items: merged,
          sales: syncIncomingInSales(prev.sales, byId),
        };
      });
      return savedList;
    });
  }

  function deleteItems(ids) {
    return enqueue(async () => {
      await apiFetch('/items/delete', { method: 'POST', body: { ids } });
      const idSet = new Set(ids);
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          items: prev.items.filter((i) => !idSet.has(i.id)),
          sales: prev.sales.map((sale) =>
            sale.incoming?.some((inc) => idSet.has(inc.id))
              ? { ...sale, incoming: sale.incoming.filter((inc) => !idSet.has(inc.id)) }
              : sale,
          ),
        };
      });
    });
  }

  function clearInventory() {
    return enqueue(async () => {
      await apiFetch('/items', { method: 'DELETE' });
      setData((prev) => (prev ? { ...prev, items: [] } : prev));
    });
  }

  function allocateCost(itemId, cost, itemPatch) {
    return enqueue(async () => {
      const result = await apiFetch(`/items/${encodeURIComponent(itemId)}/allocate-cost`, {
        method: 'POST',
        body: { cost, ...(itemPatch ? { itemPatch } : {}) },
      });
      setData((prev) => (prev ? { ...prev, items: result.items, sales: result.sales } : prev));
      return result;
    });
  }

  function saveSale(sale, options) {
    const photo = options?.photo;
    return enqueue(async () => {
      const result = await apiFetch('/sales', {
        method: 'POST',
        body: { sale, ...(photo !== undefined ? { photo } : {}) },
      });
      if (photo && result.sale?.photoPath) {
        photoCache.set(result.sale.photoPath, { path: result.sale.photoPath, jpeg: photo });
      }
      setData((prev) => (prev ? { ...prev, items: result.items, sales: result.sales } : prev));
      return result;
    });
  }

  function voidSale(saleId) {
    return enqueue(async () => {
      const result = await apiFetch(`/sales/${encodeURIComponent(saleId)}`, {
        method: 'DELETE',
      });
      setData((prev) => (prev ? { ...prev, items: result.items, sales: result.sales } : prev));
      return result;
    });
  }

  function saveShow(show) {
    return enqueue(async () => {
      const result = await apiFetch('/shows', {
        method: 'POST',
        body: { show },
      });
      setData((prev) => {
        if (!prev) return prev;
        const exists = prev.shows.some((s) => s.id === result.show.id);
        const shows = exists
          ? prev.shows.map((s) => (s.id === result.show.id ? result.show : s))
          : [result.show, ...prev.shows];
        return { ...prev, shows };
      });
      return result.show;
    });
  }

  function deleteShow(showId) {
    return enqueue(async () => {
      await apiFetch(`/shows/${encodeURIComponent(showId)}`, { method: 'DELETE' });
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          shows: prev.shows.filter((s) => s.id !== showId),
          sales: prev.sales.map((r) => (r.showId === showId ? { ...r, showId: null } : r)),
        };
      });
    });
  }

  function saveSettings(patch) {
    return enqueue(async () => {
      const settings = await apiFetch('/settings', { method: 'PATCH', body: patch });
      setData((prev) => (prev ? { ...prev, ...settings } : prev));
      return settings;
    });
  }

  const saveOnline = (patch) =>
    enqueue(async () => {
      const online = await apiFetch('/online', { method: 'PATCH', body: patch });
      setData((prev) => (prev ? { ...prev, online } : prev));
    });
  const packForShow = (showId, items) =>
    enqueue(async () => (await apiFetch('/show-stock', { method: 'POST', body: { showId, items } })).packed);
  const releaseFromShow = (showId, itemId) =>
    enqueue(() => apiFetch('/show-stock/release', { method: 'POST', body: { showId, itemId } }));
  const markPosted = (orderId, tracking) =>
    enqueue(() => apiFetch(`/orders/${orderId}/posted`, { method: 'POST', body: { tracking } }));

  return {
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
  };
}
