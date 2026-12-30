// Vercel serverless function: the public list of cards for sale, cached at the edge so that a busy
// day reaches the database a few times a minute instead of once per visitor. Slightly stale is fine
// here because checkout always checks price and stock again in the database.
const SOURCE = `${process.env.VITE_ONLINE_STORE_URL || 'https://mnoofbxcmnzddnuyvrtr.supabase.co/functions/v1'}/storefront`;

export default async function handler(req, res) {
  const page = Number(req.query.page ?? 0);
  if (!Number.isInteger(page) || page < 0) return res.status(400).json({ error: 'Invalid page' });
  try {
    const upstream = await fetch(`${SOURCE}?page=${page}${req.query.unpriced === '1' ? '&unpriced=1' : ''}`, { signal: AbortSignal.timeout(8000) });
    if (!upstream.ok) return res.status(502).json({ error: 'The online store is unavailable' });
    const body = await upstream.json();
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=15, stale-while-revalidate=30');
    return res.status(200).json(body);
  } catch {
    return res.status(502).json({ error: 'The online store is unavailable' });
  }
}
