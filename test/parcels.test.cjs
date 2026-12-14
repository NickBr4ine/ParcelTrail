const assert = require('node:assert/strict');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { parcelServer } = require('../dist/server');

async function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'parceltrail-'));
  const path = join(dir, 'test.sqlite');
  let server;
  let url;

  async function restart() {
    if (server) await server[Symbol.asyncDispose]();
    server = parcelServer(path);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    url = 'http://127.0.0.1:' + server.address().port + '/parcels';
  }

  t.after(async () => {
    if (server) await server[Symbol.asyncDispose]();
    rmSync(dir, { recursive: true, force: true });
  });
  await restart();

  async function request(suffix, body) {
    const res = await fetch(url + suffix, body === undefined ? {} : {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { code: res.status, data: await res.json() };
  }

  return {
    restart,
    request,
    create: id => request('', { id }),
    get: id => request('/' + id),
    add: (id, eventId, status) => request('/' + id + '/events', { eventId, status }),
  };
}

test('history and replay keys survive restart, including after delivery', async t => {
  const api = await setup(t);
  const created = await api.create('box');
  assert.equal(created.code, 201);
  assert.equal(created.data.status, 'created');
  assert.equal(created.data.history[0].eventId, null);
  assert.equal((await api.add('box', 'pickup', 'in_transit')).code, 201);
  const delivered = await api.add('box', 'drop', 'delivered');
  assert.equal(delivered.code, 201);
  const history = delivered.data.history;
  assert.deepEqual(history.map(e => [e.position, e.eventId, e.status]), [
    [1, null, 'created'], [2, 'pickup', 'in_transit'], [3, 'drop', 'delivered'],
  ]);
  await api.restart();
  const replay = await api.add('box', 'pickup', 'in_transit');
  assert.equal(replay.code, 200);
  assert.equal(replay.data.duplicate, true);
  assert.equal(replay.data.status, 'delivered');
  assert.deepEqual(replay.data.history, history);
  assert.equal((await api.add('box', 'late', 'cancelled')).code, 409);
  assert.deepEqual((await api.get('box')).data.history, history);
});

test('simultaneous retries write exactly one event', async t => {
  const api = await setup(t);
  await api.create('crate');
  const results = await Promise.all(Array.from({ length: 6 }, () =>
    api.add('crate', 'pickup', 'in_transit')));
  assert.deepEqual(results.map(r => r.code).sort(), [200, 200, 200, 200, 200, 201]);
  assert.equal(results.filter(r => r.data.duplicate === false).length, 1);
  assert.equal((await api.get('crate')).data.history.length, 2);
});

test('event IDs are scoped per parcel, conflicts do not consume keys', async t => {
  const api = await setup(t);
  await api.create('one');
  await api.create('two');
  assert.equal((await api.create('one')).code, 409);
  assert.equal((await api.add('one', 'a', 'delivered')).code, 409);
  assert.equal((await api.add('one', 'a', 'in_transit')).code, 201);
  assert.equal((await api.add('one', 'a', 'delivered')).code, 409);
  assert.equal((await api.add('one', 'b', 'cancelled')).code, 409);
  assert.equal((await api.add('one', 'b', 'created')).code, 409);
  assert.equal((await api.add('two', 'a', 'cancelled')).code, 201);
  assert.equal((await api.add('two', 'b', 'in_transit')).code, 409);
  assert.equal((await api.get('one')).data.status, 'in_transit');
  assert.equal((await api.get('two')).data.status, 'cancelled');
});

test('malformed and missing requests have no side effects', async t => {
  const api = await setup(t);
  assert.equal((await api.get('missing')).code, 404);
  assert.equal((await api.add('missing', 'a', 'cancelled')).code, 404);
  for (const body of ['{', [], {}, { id: 'bad ID' }, { id: 'x'.repeat(65) }, { id: 'box', extra: 1 }]) {
    assert.equal((await api.request('', body)).code, 400);
  }
  assert.equal((await api.request('', 'x'.repeat(8193))).code, 413);
  assert.equal((await api.create('box')).code, 201);
  assert.equal((await api.add('box', '', 'cancelled')).code, 400);
  assert.equal((await api.add('box', 'a', 'unknown')).code, 400);
  assert.equal((await api.get('box')).data.history.length, 1);
});
