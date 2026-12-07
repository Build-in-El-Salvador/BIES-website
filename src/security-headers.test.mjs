import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker, { SECURITY_HEADERS, withSecurityHeaders } from './worker.js';

const origin = 'https://buildinelsalvador.com';
const assets = (response) => ({ fetch: async () => response });

function assertHardened(response) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    assert.equal(response.headers.get(name), value, name);
  }
}

test('pages the assets layer returns through the Worker get the headers', async () => {
  const page = new Response('<!doctype html><title>x</title>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  const res = await worker.fetch(new Request(`${origin}/no-such-file`), { ASSETS: assets(page) }, {});
  assertHardened(res);
  assert.equal(res.headers.get('Content-Type'), 'text/html; charset=utf-8');
  assert.equal(await res.text(), '<!doctype html><title>x</title>');
});

test('Worker-built responses (unknown API path) get the headers', async () => {
  const res = await worker.fetch(new Request(`${origin}/api/nope`), {}, {});
  assert.equal(res.status, 404);
  assertHardened(res);
});

test('status, redirects and existing values are kept', async () => {
  const redirect = withSecurityHeaders(Response.redirect(`${origin}/events`, 302));
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('Location'), `${origin}/events`);
  assertHardened(redirect);

  const own = new Response('ok', { headers: { 'X-Frame-Options': 'SAMEORIGIN' } });
  const out = withSecurityHeaders(own);
  assert.equal(out.headers.get('X-Frame-Options'), 'SAMEORIGIN');
  assert.equal(out.headers.get('X-Content-Type-Options'), 'nosniff');

  const complete = new Response('ok', { headers: SECURITY_HEADERS });
  assert.equal(withSecurityHeaders(complete), complete);
});

test('_headers applies the same values to every file', async () => {
  const text = await readFile(new URL('../_headers', import.meta.url), 'utf8');
  const all = /^\/\*\n((?:[ \t]+.+\n?)+)/m.exec(text);
  assert.ok(all, 'a /* rule exists');
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    assert.ok(all[1].includes(`${name}: ${value}`), name);
  }
});
