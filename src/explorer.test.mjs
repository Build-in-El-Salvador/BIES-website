// node --test src/explorer.test.mjs
// Explorer through the memberships page: with EXPLORER_WHATSAPP on, the
// application goes to the app for a WhatsApp code instead of a call. Explorer
// is paid since December 2026, so this goes by plan (WHATSAPP_TIERS), not by
// price.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { TERMS_VERSION } from './membership-catalog.js';
import { membershipRoute } from './membership-routes.js';
import { localMemberships } from './membership-preview.mjs';

const site = 'https://buildinelsalvador.com';
const key = 'membership-test-only-'.repeat(3);

// Satlantis's catalog shape, with a paid Explorer (contacts only) and Builder.
function catalog({explorerPaid = true} = {}) {
  const rows = [];
  const ref = value => {
    const n = rows.length; rows.push(null);
    rows[n] = Array.isArray(value) ? value.map(ref) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, ref(v)])) : value;
    return n;
  };
  const explorer = explorerPaid ? {isPaid:true, yearlyAmount:50000} : {isPaid:false};
  ref({community:{id:1000093}, tiers:[
    {communityId:1000093, id:1000083, isHidden:false, ...explorer, name:'Explorer', description:'Discover El Salvador', currency:'USD', rank:0, registrationQuestions:null},
    {communityId:1000093, id:1000084, isHidden:false, isPaid:true, yearlyAmount:100000, name:'Builder', description:'Build here', currency:'USD', rank:1, registrationQuestions:null},
  ]});
  return {nodes:[{data:rows}]};
}

function setup(t, vars = {}, appStatus = 201, shape = {}) {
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
    return Response.json(catalog(shape));
  });
  const previous = globalThis.caches;
  globalThis.caches = {default:{match:async () => null, put:async () => {}}};
  t.after(() => { if (previous) globalThis.caches = previous; else delete globalThis.caches; });
  const route = (path, method = 'GET', payload) => membershipRoute(new Request(site + path, {
    method, headers:{Origin:site, 'Content-Type':'application/json'}, body:payload ? JSON.stringify(payload) : undefined,
  }), env, {waitUntil:() => {}});
  const apply = async (extra = {}, tierId = 1000083) => {
    const plans = await (await route('/api/membership-plans')).json();
    const tier = plans.tiers.find(x => x.id === tierId);
    return {plans, res:await route('/api/membership-applications', 'POST', {
      id:randomUUID(), tierId, period:tier.isPaid ? 'yearly' : 'free', version:tier.version, termsVersion:TERMS_VERSION,
      accepted:true, account:false, answers:['Ana Rivera', 'Ana@Example.org', '+50370001111'], ...extra,
    })};
  };
  return {apply, calls};
}

test('With Explorer on WhatsApp, a paid Explorer application returns a WhatsApp code from the app', async t => {
  const {apply, calls} = setup(t, {EXPLORER_WHATSAPP:'1'});
  const {plans, res} = await apply();
  assert.deepEqual(plans.whatsappTiers, [1000083]);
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

test('Other plans book the call straight away, with the switch on', async t => {
  const {apply, calls} = setup(t, {EXPLORER_WHATSAPP:'1'});
  const {res} = await apply({}, 1000084);
  const receipt = await res.json();
  assert.ok(receipt.bookingRef, JSON.stringify(receipt));
  assert.equal(calls.length, 0);
});

test('Explorer goes to WhatsApp whether or not it has a price, and only Explorer', async t => {
  const {apply, calls} = setup(t, {EXPLORER_WHATSAPP:'1'}, 201, {explorerPaid:false});
  const {plans, res} = await apply();
  assert.deepEqual(plans.whatsappTiers, [1000083]);
  assert.equal(res.status, 201);
  assert.equal(calls.length, 1);
});

test('Without the switch, Explorer keeps today’s interview booking', async t => {
  const {apply, calls} = setup(t);
  const {plans, res} = await apply();
  assert.equal(plans.whatsappTiers, undefined);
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
