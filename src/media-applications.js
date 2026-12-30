// Applications from the Media Engine page (/media).
//
//   POST /api/media-applications    the form on the page
//
// The application lives in the BIES app (Staff -> Buildy -> Media Leads), like Explorer's
// (src/explorer-intake.js): the Worker checks the form and hands it to the app, signed with
// BIES_MEMBERSHIP_BRIDGE_KEY. The app answers with a code, and the page opens WhatsApp with
// that code already typed. Buildy looks at the website and social links they gave, asks the
// media team's questions there, and the team takes it on from the app. Nothing is stored here.

import { json, sameOrigin, PUBLIC_HOSTS } from './admin-lib.js';
import { boundedBytes, receiptPattern } from './membership-calendly.js';
import { APP_ORIGIN, hmacHex } from './explorer-intake.js';

const PATH = '/api/media-applications';
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const LIMITS = { name: 150, business: 150 };
/** Their website and social media: up to this many, each one line of at most `LINK` characters. */
const LINKS = 6, LINK = 300;
// One line per answer, with no control or hidden direction characters.
const oneLine = (value) => value.replace(/\p{C}/gu, ' ').trim();

export const isMediaPath = (pathname) => pathname === PATH;

/** The checked application, or null. */
export function mediaEntry(body) {
  if (!body || typeof body !== 'object' || body.fit !== true) return null;
  const entry = {};
  for (const [field, max] of Object.entries(LIMITS)) {
    if (typeof body[field] !== 'string') return null;
    const text = oneLine(body[field]);
    if (!text || text.length > max) return null;
    entry[field] = text;
  }
  if (!Array.isArray(body.links) || body.links.length > LINKS || body.links.some((link) => typeof link !== 'string' || link.length > LINK)) return null;
  entry.links = [...new Set(body.links.map(oneLine).filter(Boolean))];
  if (!entry.links.length) return null;
  if (typeof body.whatsapp !== 'string') return null;
  entry.phone = body.whatsapp.replace(/[\s().-]/g, '').replace(/^00/, '+');
  return /^\+[1-9]\d{6,14}$/.test(entry.phone) ? entry : null;
}

/** Ask the app for their WhatsApp code; null when it can't take the application now. */
async function requestMediaCode(env, requestId, entry) {
  const key = env.BIES_MEMBERSHIP_BRIDGE_KEY;
  if (typeof key !== 'string' || key.length < 32) return null;
  // The app checks the signature over these exact bytes. A retry has the same requestId, so it's one lead.
  const body = JSON.stringify({ purpose: 'bies-media-v1', requestId, ...entry, consent: true, issued: Math.floor(Date.now() / 1000) });
  const res = await fetch((env.BIES_APP_ORIGIN || APP_ORIGIN) + '/api/explorer/media-leads', {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/json', 'X-BIES-Provision-Signature': await hmacHex(key, body) }, body,
  });
  if (res.status !== 201) return null;
  const out = await res.json().catch(() => ({}));
  if (typeof out.code !== 'string' || !/^MED-[0-9A-F]{6}$/.test(out.code)) return null;
  const whatsappUrl = typeof out.whatsappUrl === 'string' && out.whatsappUrl.startsWith('https://wa.me/') ? out.whatsappUrl : '';
  return { code: out.code, message: String(out.message || ''), whatsappUrl };
}

export async function mediaRoute(request, env) {
  try {
    const { hostname } = new URL(request.url);
    if (!PUBLIC_HOSTS.includes(hostname) && !LOCAL_HOSTS.includes(hostname)) return json({ error: 'not_found' }, 404);
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, 0, { Allow: 'POST' });
    if (!env.MEMBERSHIP_LIMIT) return json({ error: 'unavailable' }, 503);
    if (!sameOrigin(request)) return json({ error: 'bad_origin' }, 403);
    const { success } = await env.MEMBERSHIP_LIMIT.limit({ key: `media:${request.headers.get('CF-Connecting-IP') || 'local'}` });
    if (!success) return json({ error: 'too_many_attempts' }, 429, 0, { 'Retry-After': '60' });
    const bytes = await boundedBytes(request, 16384);
    let body = null;
    try { body = bytes && JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { /* invalid below */ }
    if (!body || !receiptPattern.test(body.id)) return json({ error: 'invalid_application' }, 400);
    // The hidden "Leave this empty" field: only bots fill it in.
    if (body.website) return json({ ok: true, message: '', whatsappUrl: '' }, 201);
    const entry = mediaEntry(body);
    if (!entry) return json({ error: 'invalid_application' }, 422);
    const lead = await requestMediaCode(env, body.id, entry);
    return lead ? json({ ok: true, message: lead.message, whatsappUrl: lead.whatsappUrl }, 201) : json({ error: 'unavailable' }, 503);
  } catch {
    return json({ error: 'unavailable' }, 503);
  }
}
