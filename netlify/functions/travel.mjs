// Travel fee: driving distance from a private starting point to the game location.
//
// The starting point is NEVER in this file or in the website. It comes from
// Netlify environment variables, set in the Netlify dashboard:
//   ORS_API_KEY            free key from https://account.heigit.org (openrouteservice)
//   TRAVEL_ORIGIN_ADDRESS  the private starting address, OR
//   TRAVEL_ORIGIN_LONLAT   the same point as "longitude,latitude" (skips one lookup)
//   ORS_BASE (optional)    defaults to https://api.heigit.org
//
// The response only ever contains: the rounded driving miles, the fee, and the
// customer's own destination label. Never the origin.

const BASE = () => (process.env.ORS_BASE || 'https://api.heigit.org').replace(/\/+$/, '');
const METERS_PER_MILE = 1609.344;

// Fee tiers (miles are rounded to 0.1 first, so the shown distance matches the fee).
// 0-15 free, over 15-25 $5, over 25-35 $10, over 35-50 $15, over 50 custom quote.
export const TIERS = [
  { max: 15, fee: 0 },
  { max: 25, fee: 5 },
  { max: 35, fee: 10 },
  { max: 50, fee: 15 },
];

export function feeFor(miles) {
  if (typeof miles !== 'number' || !isFinite(miles) || miles < 0) return null;
  for (const t of TIERS) if (miles <= t.max) return { fee: t.fee, quote: false };
  return { fee: null, quote: true };
}

const TOO_VAGUE = new Set(['country', 'macroregion', 'region', 'macrocounty', 'county', 'dependency', 'empire', 'continent', 'ocean', 'marinearea']);

let originCache = null;              // [lon, lat]
const destCache = new Map();         // normalized query -> result (per warm instance)

function authHeaders(key) {
  return { Authorization: key, Accept: 'application/json, application/geo+json' };
}

async function geocode(text, key, focus) {
  const p = new URLSearchParams({ text, size: '1', 'boundary.country': 'USA' });
  if (focus) { p.set('focus.point.lon', String(focus[0])); p.set('focus.point.lat', String(focus[1])); }
  const r = await fetch(`${BASE()}/pelias/v1/search?${p}`, { headers: authHeaders(key) });
  if (!r.ok) throw new Error(`geocode ${r.status}`);
  const j = await r.json();
  const f = j && Array.isArray(j.features) && j.features[0];
  if (!f || !f.geometry || !Array.isArray(f.geometry.coordinates)) return null;
  const props = f.properties || {};
  return { coords: f.geometry.coordinates.slice(0, 2), label: String(props.label || ''), layer: String(props.layer || '') };
}

async function getOrigin(key) {
  if (originCache) return originCache;
  const ll = (process.env.TRAVEL_ORIGIN_LONLAT || '').split(',').map(Number);
  if (ll.length === 2 && ll.every(isFinite)) return (originCache = ll);
  const addr = process.env.TRAVEL_ORIGIN_ADDRESS;
  if (!addr) throw new Error('origin not configured');
  const g = await geocode(addr, key, null);
  if (!g) throw new Error('origin not found');
  return (originCache = g.coords);
}

async function drivingMeters(from, to, key) {
  const r = await fetch(`${BASE()}/openrouteservice/v2/directions/driving-car`, {
    method: 'POST',
    headers: { ...authHeaders(key), 'Content-Type': 'application/json' },
    body: JSON.stringify({ coordinates: [from, to], instructions: false }),
  });
  if (r.status === 404) return null; // no route between the points
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    const code = j && j.error && j.error.code;
    // 2009 = route not found, 2010 = point not routable, 2004 = route too long
    if (code === 2009 || code === 2010 || code === 2004) return null;
    throw new Error(`route ${r.status}`);
  }
  const d = j && j.routes && j.routes[0] && j.routes[0].summary && j.routes[0].summary.distance;
  return typeof d === 'number' ? d : null;
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

export async function quoteTravel(rawText) {
  const text = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (text.length < 3 || text.length > 200) return { status: 400, body: { ok: false, error: 'invalid' } };
  const key = process.env.ORS_API_KEY;
  if (!key || (!process.env.TRAVEL_ORIGIN_ADDRESS && !process.env.TRAVEL_ORIGIN_LONLAT)) {
    return { status: 503, body: { ok: false, error: 'unavailable' } };
  }
  const norm = text.toLowerCase();
  if (destCache.has(norm)) return { status: 200, body: destCache.get(norm) };
  try {
    const origin = await getOrigin(key);
    const dest = await geocode(text, key, origin);
    if (!dest) return { status: 200, body: { ok: false, error: 'not_found' } };
    if (TOO_VAGUE.has(dest.layer)) return { status: 200, body: { ok: false, error: 'vague', place: dest.label } };
    const meters = await drivingMeters(origin, dest.coords, key);
    if (meters === null) return { status: 200, body: { ok: false, error: 'no_route', place: dest.label } };
    const miles = Math.round((meters / METERS_PER_MILE) * 10) / 10;
    const f = feeFor(miles);
    const body = { ok: true, miles, fee: f.fee, quote: f.quote, place: dest.label };
    if (destCache.size > 500) destCache.clear();
    destCache.set(norm, body);
    return { status: 200, body };
  } catch (e) {
    console.error('travel quote failed:', e && e.message);
    return { status: 502, body: { ok: false, error: 'unavailable' } };
  }
}

export default async (req) => {
  if (req.method !== 'GET') return json({ ok: false, error: 'method' }, 405);
  const to = new URL(req.url).searchParams.get('to');
  const r = await quoteTravel(to);
  return json(r.body, r.status);
};

// Test hook: clear caches between test cases.
export function _reset() { originCache = null; destCache.clear(); }
