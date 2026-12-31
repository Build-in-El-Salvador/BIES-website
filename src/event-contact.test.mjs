import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './worker.js';
import { contactEntry } from './event-contact.js';

const good = { id: '3f2b8c1e-5a4d-4c6b-9e7f-0a1b2c3d4e5f', event: 'christmas-mixer-2026', interest: 'sponsor', name: 'Ana', contact: 'ana@example.com', message: 'Hola\nWe want to sponsor', website: '' };
function setup({ status = 200, limit = true, sent = 0, key = 'test-key', putFails = false } = {}) {
  const calls = [], kv = new Map(sent ? [[`contact-sent:${new Date().toISOString().slice(0, 10)}`, String(sent)]] : []);
  globalThis.fetch = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return new Response('{}', { status }); };
  const env = { RESEND_API_KEY: key, MEMBERSHIP_LIMIT: { limit: async () => ({ success: limit }) },
    SITE: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { if (putFails) throw new Error('kv'); kv.set(k, v); } } };
  const send = (body, { origin = 'https://buildinelsalvador.com', method = 'POST', host = 'buildinelsalvador.com' } = {}) =>
    worker.fetch(new Request(`https://${host}/api/event-contact`, { method, headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) }), env, { waitUntil() {} });
  return { calls, kv, send };
}

test('sends one email to info@ that can be answered directly', async () => {
  const t = setup(), res = await t.send(good);
  assert.equal(res.status, 201);
  assert.equal(t.calls.length, 1);
  const { url, init, body } = t.calls[0];
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(init.headers.Authorization, 'Bearer test-key');
  assert.ok(init.headers['Idempotency-Key'].includes(good.id));
  assert.deepEqual(body.to, ['info@buildinelsalvador.com']);
  assert.equal(body.reply_to, 'ana@example.com');
  assert.equal(body.subject, 'Christmas Mixer 2026: Sponsoring (Ana)');
  assert.match(body.text, /Hola\nWe want to sponsor/);
  assert.deepEqual([...t.kv.values()], ['1']);
});
test('a WhatsApp number is accepted and has no reply address', async () => {
  const t = setup();
  assert.equal((await t.send({ ...good, contact: '+503 7000-0000', message: '' })).status, 201);
  assert.equal('reply_to' in t.calls[0].body, false);
  assert.match(t.calls[0].body.text, /\(none\)/);
});
test('bad messages are refused and nothing is sent', async () => {
  const t = setup();
  for (const bad of [{ name: ' ' }, { contact: 'abc' }, { contact: 'a@b' }, { interest: 'x' }, { interest: 'constructor' }, { event: 'other' }, { message: 'x'.repeat(3001) }, { name: 'x'.repeat(151) }, { message: 5 }])
    assert.equal((await t.send({ ...good, ...bad })).status, 422, JSON.stringify(bad).slice(0, 60));
  assert.equal((await t.send({ ...good, id: 'no' })).status, 400);
  assert.equal(t.calls.length, 0);
});
test('a line break in the name cannot add email headers', () => {
  const e = contactEntry({ ...good, name: 'Ana\r\nBcc: x@example.com' });
  assert.ok(!/[\r\n]/.test(e.name));
  assert.equal(contactEntry({ ...good, contact: 'a@b.co\nBcc: x@y.co' }), null);
});
test('bots, other sites, floods and a used-up day send nothing', async () => {
  let t = setup(); assert.equal((await t.send({ ...good, website: 'x' })).status, 201); assert.equal(t.calls.length, 0);
  t = setup(); assert.equal((await t.send(good, { origin: 'https://evil.example' })).status, 403); assert.equal((await t.send(good, { origin: '' })).status, 403); assert.equal(t.calls.length, 0);
  t = setup({ limit: false }); assert.equal((await t.send(good)).status, 429); assert.equal(t.calls.length, 0);
  t = setup({ sent: 20 }); assert.equal((await t.send(good)).status, 503); assert.equal(t.calls.length, 0);
  t = setup(); assert.equal((await t.send(good, { method: 'GET' })).status, 405);
});
test('says so when it could not be sent', async () => {
  for (const o of [{ status: 500 }, { status: 401 }, { key: '' }]) { const t = setup(o); assert.equal((await t.send(good)).status, 503); assert.equal(t.kv.size, 0); }
  const t = setup({ putFails: true }); assert.equal((await t.send(good)).status, 201);
});
