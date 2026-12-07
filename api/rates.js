import { DEFAULT_RATES_USD, filterUnRates } from '../src/currencies.js';

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const upstreamUrls = [
    'https://open.er-api.com/v6/latest/USD',
    'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json',
    'https://api.frankfurter.dev/v1/latest?base=USD'
  ];

  for (const url of upstreamUrls) {
    try {
      const upstream = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(4000)
      });
      if (!upstream.ok) continue;
      const json = await upstream.json();
      const rawRates = json?.rates || json?.usd;
      if (!rawRates || typeof rawRates !== 'object') continue;

      const filtered = filterUnRates(rawRates);
      if (Object.keys(filtered).length < 20) continue;
      if (!filtered.KPW && DEFAULT_RATES_USD.KPW) {
        filtered.KPW = DEFAULT_RATES_USD.KPW;
      }

      const lastUnix = Number(json?.time_last_update_unix);
      const nextUnix = Number(json?.time_next_update_unix);
      const parsedJsonDate = (() => {
        if (typeof json?.date !== 'string' || !json.date.trim()) return '';
        const trimmed = json.date.trim();
        const candidate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T00:00:00Z` : trimmed;
        const ms = Date.parse(candidate);
        return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
      })();
      const updatedAt =
        lastUnix > 0
          ? new Date(lastUnix * 1000).toISOString()
          : parsedJsonDate || new Date().toISOString();
      const nextUpdateAt = nextUnix > 0 ? new Date(nextUnix * 1000).toISOString() : '';

      // Cache at Vercel Edge CDN until upstream's scheduled next update (clamped 15m..6h)
      // so origin calls stay minimal while rates roll over promptly after upstream updates.
      const nowUnix = Math.floor(Date.now() / 1000);
      const secondsUntilNext = nextUnix > nowUnix ? nextUnix - nowUnix + 120 : 3600;
      const edgeMaxAge = Math.max(900, Math.min(21600, Math.floor(secondsUntilNext)));

      res.setHeader(
        'Cache-Control',
        `public, max-age=900, s-maxage=${edgeMaxAge}, stale-while-revalidate=86400`
      );

      return res.status(200).json({
        base: 'USD',
        rates: filtered,
        updatedAt,
        nextUpdateAt
      });
    } catch {
      // Try secondary provider
    }
  }

  return res.status(503).json({ error: 'Unable to fetch exchange rates right now' });
}