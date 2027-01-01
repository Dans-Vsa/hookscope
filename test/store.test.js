import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openStore } from '../src/store.js';

const hook = (path = '/', body = '') => ({
  method: 'POST', path, query: '', headers: [['Host', 'x']], body: Buffer.from(body),
});
const all = { limit: 100, before: Number.MAX_SAFE_INTEGER };

test('keeps only the newest requests of each inbox', () => {
  const store = openStore(':memory:', { maxRequests: 3 });
  const a = store.createInbox('a').id;
  const b = store.createInbox('b').id;
  store.addRequest(b, hook('/other'));
  for (const path of ['/1', '/2', '/3', '/4', '/5']) store.addRequest(a, hook(path));

  assert.deepEqual(store.listRequests(a, all).map((r) => r.path), ['/5', '/4', '/3']);
  assert.equal(store.listRequests(b, all).length, 1);
  store.close();
});

test('deleting an inbox deletes its requests', () => {
  const store = openStore(':memory:');
  const { id } = store.createInbox('a');
  const requestId = store.addRequest(id, hook());
  assert.equal(store.deleteInbox(id), true);
  assert.equal(store.getRequest(requestId), undefined);
  assert.equal(store.deleteInbox(id), false);
  store.close();
});

test('reads back an empty body as zero bytes', () => {
  const store = openStore(':memory:');
  const requestId = store.addRequest(store.createInbox('a').id, hook());
  assert.deepEqual(store.getRequest(requestId).body, Buffer.alloc(0));
  store.close();
});

test('lists inboxes newest first with their request counts', () => {
  const store = openStore(':memory:');
  const first = store.createInbox('first').id;
  store.createInbox('second');
  store.addRequest(first, hook());
  store.addRequest(first, hook());
  assert.deepEqual(
    store.listInboxes().map((i) => [i.name, i.requestCount, i.lastRequestAt !== null]),
    [['second', 0, false], ['first', 2, true]],
  );
  store.close();
});
