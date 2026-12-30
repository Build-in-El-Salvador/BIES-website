import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import worker from './worker.js';
import { mediaEntry } from './media-applications.js';
import { localMemberships } from './membership-preview.mjs';

const site = 'https://buildinelsalvador.com';
const key = 'bridge-test-only-'.repeat(3);
const form = (over = {}) => ({
  id: randomUUID(), name: 'Test Person', business: 'Test Clinic', whatsapp: '+503 7000-0000', links: ['testclinic.example', '@testclinic'], fit: true, website: '', ...over,
});
const lead = { code: 'MED-0A1B2C', message: 'Hi BIES! My application code is MED-0A1B2C.', whatsappUrl: 'https://wa.me/50370000001?text=Hi' };
const setup = () => ({ ...localMemberships().bindings, BIES_MEMBERSHIP_BRIDGE_KEY: key, BIES_APP_ORIGIN: 'https://app.test' });
const apply = (env, body, headers = { Origin: site }, method = 'POST') => worker.fetch(new Request(site + '/api/media-applications', {
  method, headers: { 'Content-Type': 'application/json', ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body),
}), env, { waitUntil() {} });

/** The BIES app, answering `reply`; returns what it was sent. */
function app(t, reply = () => Response.json(lead, { status: 201 })) {
  const real = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return reply(); };
  t.after(() => { globalThis.fetch = real; });
  return calls;
}

test('an application goes to the app, signed, and the page gets the WhatsApp link', async (t) => {
  const calls = app(t), sent = form();
  const res = await apply(setup(), sent);
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { ok: true, message: lead.message, whatsappUrl: lead.whatsappUrl });
  const [{ url, init }] = calls;
  assert.equal(url, 'https://app.test/api/explorer/media-leads');
  assert.equal(init.headers['X-BIES-Provision-Signature'], createHmac('sha256', key).update(init.body).digest('hex'));
  const { issued, ...body } = JSON.parse(init.body);
  assert.deepEqual(body, { purpose: 'bies-media-v1', requestId: sent.id, name: 'Test Person', business: 'Test Clinic', links: ['testclinic.example', '@testclinic'], phone: '+50370000000', consent: true });
  assert.ok(Math.abs(issued - Date.now() / 1000) < 5);
});

test('when the app can’t take it, the page says so instead of thanking them', async (t) => {
  for (const reply of [() => new Response('', { status: 500 }), () => Response.json({ code: 'EXP-0A1B2C' }, { status: 201 }), () => { throw new Error('offline'); }]) {
    app(t, reply);
    assert.equal((await apply(setup(), form())).status, 503);
  }
  const calls = app(t);
  assert.equal((await apply({ ...setup(), BIES_MEMBERSHIP_BRIDGE_KEY: undefined }, form())).status, 503);
  assert.equal(calls.length, 0);
});

test('a link that isn’t WhatsApp is never passed on', async (t) => {
  app(t, () => Response.json({ ...lead, whatsappUrl: 'https://example.com/' }, { status: 201 }));
  assert.equal((await (await apply(setup(), form())).json()).whatsappUrl, '');
});

test('every answer and the tick are required, and the number needs its country code', () => {
  assert.ok(mediaEntry(form()));
  assert.equal(mediaEntry(form({ whatsapp: '00503 7000 0000' })).phone, '+50370000000');
  assert.deepEqual(mediaEntry(form({ links: [' a.example ', '', 'a.example', 'b.example\nc'] })).links, ['a.example', 'b.example c']); // tidied, once each
  for (const over of [{ name: ' ' }, { business: '' }, { links: undefined }, { links: 'a.example' }, { links: [] }, { links: [' '] }, { links: ['x'.repeat(301)] }, { links: Array(7).fill('a.example') }, { links: [5] },
    { fit: false }, { fit: 'true' }, { whatsapp: '7000 0000' }, { whatsapp: '+503 call me' }, { whatsapp: 5037 }]) {
    assert.equal(mediaEntry(form(over)), null, JSON.stringify(over).slice(0, 60));
  }
  assert.equal(mediaEntry(form({ name: 'A\nWhatsApp: +1' })).name, 'A WhatsApp: +1'); // can't fake a second line
});

test('only this site can send applications; bots and floods are stopped', async (t) => {
  const env = setup(), calls = app(t);
  assert.equal((await apply(env, form(), {})).status, 403);
  assert.equal((await apply(env, form(), { Origin: 'https://example.com' })).status, 403);
  assert.equal((await apply(env, null, {}, 'GET')).status, 405);
  assert.equal((await apply(env, form({ fit: false }))).status, 422);
  assert.equal((await apply(env, form({ id: 'nope' }))).status, 400);
  assert.equal((await apply(env, form({ website: 'spam' }))).status, 201); // told ok, not passed on
  assert.equal(calls.length, 0);
  let last;
  for (let i = 0; i < 12; i++) last = await apply(env, form());
  assert.equal(last.status, 429);
});
