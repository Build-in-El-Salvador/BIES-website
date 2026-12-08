// node --test src/explorer.test.mjs
// Explorer, the free tier, through the memberships page: with EXPLORER_WHATSAPP
// on, the application goes to the app for a WhatsApp code instead of a call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { TERMS_VERSION } from './membership-catalog.js';
import { membershipRoute } from './membership-routes.js';
import { localMemberships } from './membership-preview.mjs';

const site = 'https://buildinelsalvador.com';
const key = 'membership-test-only-'.repeat(3);

// Satlantis's catalog shape, with a free Explorer tier (contacts only).
function catalog() {
  const rows = [];
  const ref = value => {
    const n = rows.length; rows.push(null);
    rows[n] = Array.isArray(value) ? value.map(ref) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, ref(v)])) : value;
    return n;
  };
  ref({community:{id:1000093}, tiers:[{communityId:1000093, id:12, isHidden:false, isPaid:false, name:'Explorer', description:'Free', currency:'USD', registrationQuestions:null}]});
  return {nodes:[{data:rows}]};
}

function setup(t, vars = {}, appStatus = 201) {
  const local = localMemberships(':memory:', {BIES_MEMBERSHIP_BRIDGE_KEY:key});
  const env = {...local.bindings, BIES_MEMBERSHIP_BRIDGE_KEY:key, ...vars};
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (String(url) === 'https://app.buildinelsalvador.com/api/explorer/applications') {
      calls.push(opts);
      return appStatus === 201
        ? Response.json({code:'EXP-1A2B3C', message:'Hi BIES! … EXP-1A2B3C.', whatsappUrl:'https://wa.me/50370000000?text=x'}, {status:201})
        : new Response('down', {status:appStatus});
    }
    if (String(url).includes('app.buildinelsalvador.com')) return new Response(null, {status:204});
    return Response.json(catalog());
  });
  const previous = globalThis.caches;
  globalThis.caches = {default:{match:async () => null, put:async () => {}}};
  t.after(() => { if (previous) globalThis.caches = previous; else delete globalThis.caches; });
  const route = (path, method = 'GET', payload) => membershipRoute(new Request(site + path, {
    method, headers:{Origin:site, 'Content-Type':'application/json'}, body:payload ? JSON.stringify(payload) : undefined,
  }), env, {waitUntil:() => {}});
  const apply = async (extra = {}) => {
    const plans = await (await route('/api/membership-plans')).json();
    return {plans, res:await route('/api/membership-applications', 'POST', {
      id:randomUUID(), tierId:12, period:'free', version:plans.tiers[0].version, termsVersion:TERMS_VERSION,
      accepted:true, account:false, answers:['Ana Rivera', 'Ana@Example.org', '+50370001111'], ...extra,
    })};
  };
  return {apply, calls};
}

test('With Explorer on WhatsApp, a free application returns a WhatsApp code from the app', async t => {
  const {apply, calls} = setup(t, {EXPLORER_WHATSAPP:'1'});
  const {plans, res} = await apply();
  assert.equal(plans.freeInterview, 'whatsapp');
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), {ok:true, explorer:{code:'EXP-1A2B3C', message:'Hi BIES! … EXP-1A2B3C.', whatsappUrl:'https://wa.me/50370000000?text=x'}});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers['X-BIES-Provision-Signature'], createHmac('sha256', key).update(calls[0].body).digest('hex'));
  const sent = JSON.parse(calls[0].body);
  assert.deepEqual({...sent, issued:0}, {purpose:'bies-explorer-v1', name:'Ana Rivera', email:'ana@example.org', phone:'+50370001111', publicBio:'', eventEmails:false, consent:true, issued:0});
});

test('Ticking "Keep me up to date" reaches the app as the applicant’s email choice', async t => {
  const {apply, calls} = setup(t, {EXPLORER_WHATSAPP:'1'});
  assert.equal((await apply({emailUpdates:true})).res.status, 201);
  assert.equal(JSON.parse(calls[0].body).eventEmails, true);
  assert.equal((await apply({emailUpdates:'yes'})).res.status, 422);
});

test('Without the switch, the free tier keeps today’s interview booking', async t => {
  const {apply, calls} = setup(t);
  const {plans, res} = await apply();
  assert.equal(plans.freeInterview, undefined);
  const receipt = await res.json();
  assert.ok(receipt.bookingRef, JSON.stringify(receipt));
  assert.equal(calls.length, 0);
});

test('If the app can’t take the application, the page is told to try again', async t => {
  const {apply} = setup(t, {EXPLORER_WHATSAPP:'1'}, 503);
  const {res} = await apply();
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), {error:'unavailable'});
});

test('An Explorer who ticks "Keep me up to date" is on the email-updates list once; one who doesn’t is not', async t => {
  const feedKey = 'email-updates-test-only-'.repeat(2);
  const local = localMemberships(':memory:', {BIES_MEMBERSHIP_BRIDGE_KEY:key});
  const env = {...local.bindings, BIES_MEMBERSHIP_BRIDGE_KEY:key, EXPLORER_WHATSAPP:'1', EMAIL_UPDATES_KEY:feedKey};
  t.mock.method(globalThis, 'fetch', async url => String(url) === 'https://app.buildinelsalvador.com/api/explorer/applications'
    ? Response.json({code:'EXP-1A2B3C', message:'x', whatsappUrl:'https://wa.me/50370000000?text=x'}, {status:201})
    : Response.json(catalog()));
  const previous = globalThis.caches;
  globalThis.caches = {default:{match:async () => null, put:async () => {}}};
  t.after(() => { if (previous) globalThis.caches = previous; else delete globalThis.caches; });
  const ctx = {waitUntil:() => {}};
  const route = (path, init) => membershipRoute(new Request(site + path, init), env, ctx);
  const plans = await (await route('/api/membership-plans')).json();
  const body = extra => ({id:randomUUID(), tierId:12, period:'free', version:plans.tiers[0].version, termsVersion:TERMS_VERSION,
    accepted:true, account:false, answers:['Ana Rivera', 'Ana@Example.org', '+50370001111'], ...extra});
  const post = b => route('/api/membership-applications', {method:'POST', headers:{Origin:site, 'Content-Type':'application/json'}, body:JSON.stringify(b)});
  const ticked = body({emailUpdates:true});
  assert.equal((await post(ticked)).status, 201);
  assert.equal((await post(ticked)).status, 201);
  assert.equal((await post(body({answers:['Luis Paz', 'luis@example.org', '+50370002222']}))).status, 201);
  const list = await (await route('/api/admin/email-updates', {headers:{Authorization:'Bearer ' + feedKey}})).json();
  assert.deepEqual(list.items.map(({name, email, plan}) => ({name, email, plan})), [{name:'Ana Rivera', email:'ana@example.org', plan:'Explorer'}]);
});
