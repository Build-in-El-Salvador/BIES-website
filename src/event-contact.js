// The contact form on event recap pages (/photos/christmas-mixer).
//
//   POST /api/event-contact    emailed to info@buildinelsalvador.com through Resend
//
// Needs the Worker secret RESEND_API_KEY ("Sending access" only). Without it the form answers
// 503 and the page tells people to email us instead. The message is not stored here.
//
// Resend's daily allowance is shared with the app's sign-in codes, so this form may only use
// DAILY_MAX of it: a flood of messages here must never stop people signing in.

import { json, sameOrigin, PUBLIC_HOSTS } from './admin-lib.js';
import { boundedBytes, receiptPattern } from './membership-calendly.js';

const PATH = '/api/event-contact';
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const TO = 'info@buildinelsalvador.com';
const FROM = 'BIES website <website@buildinelsalvador.com>';
const DAILY_MAX = 20;
const EVENTS = { 'christmas-mixer-2026': 'Christmas Mixer 2026' };
const INTERESTS = {
  notify: 'Hearing about the next event', sponsor: 'Sponsoring', speaker: 'Speaking at the open mic',
  prize: 'Donating a raffle prize', volunteer: 'Volunteering',
};
const EMAIL = /^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]{2,}$/;
const oneLine = (value) => value.replace(/\p{C}/gu, ' ').trim();

export const isContactPath = (pathname) => pathname === PATH;

/** The checked message, or null. */
export function contactEntry(body) {
  if (!body || typeof body !== 'object') return null;
  if (!Object.hasOwn(EVENTS, body.event) || !Object.hasOwn(INTERESTS, body.interest)) return null;
  if (typeof body.name !== 'string' || typeof body.contact !== 'string' || typeof body.message !== 'string') return null;
  const name = oneLine(body.name), contact = oneLine(body.contact);
  const message = body.message.replace(/\r\n?/g, '\n').replace(/[^\P{C}\n]/gu, ' ').trim();
  if (!name || name.length > 150 || contact.length > 200 || message.length > 3000) return null;
  const isEmail = EMAIL.test(contact);
  const isPhone = /^[+\d\s().-]+$/.test(contact) && contact.replace(/\D/g, '').length >= 8;
  if (!isEmail && !isPhone) return null;
  return { event: EVENTS[body.event], interest: INTERESTS[body.interest], name, contact, message, replyTo: isEmail ? contact : '' };
}

export async function contactRoute(request, env) {
  try {
    const { hostname } = new URL(request.url);
    if (!PUBLIC_HOSTS.includes(hostname) && !LOCAL_HOSTS.includes(hostname)) return json({ error: 'not_found' }, 404);
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, 0, { Allow: 'POST' });
    if (!env.MEMBERSHIP_LIMIT || !env.SITE || !env.RESEND_API_KEY) return json({ error: 'unavailable' }, 503);
    if (!sameOrigin(request)) return json({ error: 'bad_origin' }, 403);
    const { success } = await env.MEMBERSHIP_LIMIT.limit({ key: `contact:${request.headers.get('CF-Connecting-IP') || 'local'}` });
    if (!success) return json({ error: 'too_many_attempts' }, 429, 0, { 'Retry-After': '60' });
    const bytes = await boundedBytes(request, 16384);
    let body = null;
    try { body = bytes && JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { /* invalid below */ }
    if (!body || !receiptPattern.test(body.id)) return json({ error: 'invalid_message' }, 400);
    // The hidden "Leave this empty" field: only bots fill it in.
    if (body.website) return json({ ok: true }, 201);
    const entry = contactEntry(body);
    if (!entry) return json({ error: 'invalid_message' }, 422);

    const day = `contact-sent:${new Date().toISOString().slice(0, 10)}`;
    const sent = Number(await env.SITE.get(day)) || 0;
    if (sent >= DAILY_MAX) return json({ error: 'unavailable' }, 503);

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000),
      // A retry has the same id, so Resend sends it once.
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `event-contact/${body.id}` },
      body: JSON.stringify({
        from: FROM, to: [TO], ...(entry.replyTo ? { reply_to: entry.replyTo } : {}),
        subject: `${entry.event}: ${entry.interest} (${entry.name})`,
        text: `From the ${entry.event} page on buildinelsalvador.com\n\nName: ${entry.name}\nContact: ${entry.contact}\nInterested in: ${entry.interest}\n\nMessage:\n${entry.message || '(none)'}\n`,
      }),
    });
    if (!res.ok) return json({ error: 'unavailable' }, 503);
    // The message has gone: failing to count it must not tell them it hasn't.
    try { await env.SITE.put(day, String(sent + 1), { expirationTtl: 172800 }); } catch { /* counted next time */ }
    return json({ ok: true }, 201);
  } catch {
    return json({ error: 'unavailable' }, 503);
  }
}
