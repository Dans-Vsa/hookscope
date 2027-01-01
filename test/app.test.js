import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';
import { openStore } from '../src/store.js';

const store = openStore(':memory:');
const server = createApp(store, { maxBody: 1000 });
let base;

before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  server.closeAllConnections();
  store.close();
});

const json = async (path, init) => (await fetch(base + path, init)).json();
const post = (path, body) => fetch(base + path, { method: 'POST', body });
const newInbox = async () => (await (await post('/api/inboxes', '{"name":"test"}')).json()).id;

/** fetch() cannot set Host or repeat a header, so these cases use node:http directly. */
async function raw(path, options) {
  const req = request(base + path, options).end();
  const [res] = await once(req, 'response');
  res.resume();
  return res;
}

test('creates an inbox and validates its name', async () => {
  const res = await post('/api/inboxes', '{"name":"  Stripe test "}');
  assert.equal(res.status, 201);
  const inbox = await res.json();
  assert.equal(inbox.name, 'Stripe test');
  assert.match(inbox.id, /^[0-9a-f]{24}$/);

  assert.equal((await (await post('/api/inboxes')).json()).name, 'Untitled');
  for (const bad of ['{', '{"name":""}', '{"name":5}', JSON.stringify({ name: 'x'.repeat(81) })]) {
    assert.equal((await post('/api/inboxes', bad)).status, 400, bad);
  }
});

test('captures method, path, query, headers and body', async () => {
  const inbox = await newInbox();
  const sent = await json(`/in/${inbox}/orders/42?a=1&b=x?y`, {
    method: 'PATCH', headers: { 'X-Event': 'order.paid' }, body: '{"total":"€5"}',
  });
  assert.equal(sent.ok, true);

  const got = await json(`/api/requests/${sent.id}`);
  assert.equal(got.inboxId, inbox);
  assert.equal(got.method, 'PATCH');
  assert.equal(got.path, '/orders/42');
  assert.equal(got.query, 'a=1&b=x?y');
  assert.equal(got.bodyEncoding, 'utf8');
  assert.equal(got.body, '{"total":"€5"}');
  assert.equal(got.size, 16);
  assert.ok(got.headers.some(([k, v]) => k.toLowerCase() === 'x-event' && v === 'order.paid'));
});

test('keeps repeated headers and their original case', async () => {
  const inbox = await newInbox();
  await raw(`/in/${inbox}`, { headers: { 'X-Tag': ['one', 'two'] } });
  const [{ id, path }] = await json(`/api/inboxes/${inbox}/requests`);
  assert.equal(path, '/');
  const { headers } = await json(`/api/requests/${id}`);
  assert.deepEqual(headers.filter(([k]) => k === 'X-Tag'), [['X-Tag', 'one'], ['X-Tag', 'two']]);
});

test('returns binary bodies unchanged', async () => {
  const inbox = await newInbox();
  const bytes = Buffer.from([0xff, 0x00, 0xfe, 0x80]);
  const { id } = await (await post(`/in/${inbox}`, bytes)).json();

  const got = await json(`/api/requests/${id}`);
  assert.equal(got.bodyEncoding, 'base64');
  assert.deepEqual(Buffer.from(got.body, 'base64'), bytes);

  const download = await fetch(`${base}/api/requests/${id}/body`);
  assert.equal(download.headers.get('content-type'), 'application/octet-stream');
  assert.match(download.headers.get('content-disposition'), /^attachment/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
});

test('rejects a body over the limit and stores nothing', async () => {
  const inbox = await newInbox();
  assert.equal((await post(`/in/${inbox}`, 'x'.repeat(1000))).status, 200);
  assert.equal((await post(`/in/${inbox}`, 'x'.repeat(1001))).status, 413);
  assert.equal((await json(`/api/inboxes/${inbox}/requests`)).length, 1);
});

test('pages through requests, newest first', async () => {
  const inbox = await newInbox();
  for (const n of [1, 2, 3]) await post(`/in/${inbox}/${n}`);
  const url = `/api/inboxes/${inbox}/requests`;
  const first = await json(`${url}?limit=2`);
  assert.deepEqual(first.map((r) => r.path), ['/3', '/2']);
  const second = await json(`${url}?limit=2&before=${first[1].id}`);
  assert.deepEqual(second.map((r) => r.path), ['/1']);
  for (const bad of ['limit=0', 'limit=201', 'limit=abc', 'before=-1', 'limit=']) {
    assert.equal((await fetch(`${base}${url}?${bad}`)).status, 400, bad);
  }
});

test('clears requests and deletes inboxes', async () => {
  const inbox = await newInbox();
  await post(`/in/${inbox}`);
  const url = `/api/inboxes/${inbox}`;
  assert.deepEqual(await json(`${url}/requests`, { method: 'DELETE' }), { deleted: 1 });
  assert.equal((await fetch(base + url, { method: 'DELETE' })).status, 204);
  assert.equal((await post(`/in/${inbox}`)).status, 404);
  assert.equal((await fetch(base + url, { method: 'DELETE' })).status, 404);
});

test('the API refuses foreign Host names, capture URLs accept them', async () => {
  const inbox = await newInbox();
  const headers = { Host: 'demo.tunnel.example' };
  assert.equal((await raw('/api/inboxes', { headers })).statusCode, 403);
  assert.equal((await raw(`/in/${inbox}`, { headers })).statusCode, 200);
  assert.equal((await raw('/api/inboxes', { headers: { Host: 'localhost:4600' } })).statusCode, 200);
});

test('answers 404 and 405 for unknown routes and methods', async () => {
  assert.equal((await fetch(`${base}/nope`)).status, 404);
  assert.equal((await fetch(`${base}/api/requests/999999`)).status, 404);
  const res = await fetch(`${base}/api/inboxes`, { method: 'PUT' });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('allow'), 'GET, POST');
});
