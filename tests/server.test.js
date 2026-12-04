import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server/index.js';

async function start(t, options = {}) {
  const server = createServer(options);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  async function request(route = '/api/state', body, extra = {}) {
    const response = await fetch(`${base}${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...extra.headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...Object.fromEntries(Object.entries(extra).filter(([key]) => key !== 'headers')),
    });
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return { response, data: await response.json() };
  }
  return { base, request };
}

test('public API has no target truth fields; session cookie and reset identity work', async t => {
  const { request } = await start(t, { now: () => 0 });
  const initial = await request();
  assert.equal(initial.response.status, 200);
  assert.match(initial.response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.deepEqual(Object.keys(initial.data).sort(), ['aim', 'capture', 'paused', 'rate', 'scenarioId', 'stationVelocity', 'time', 'view']);
  assert.deepEqual(initial.data.stationVelocity, [5, 3, 0]);
  assert.equal(initial.data.time, 0);
  assert.equal(initial.data.paused, false);
  const repeated = await request();
  assert.equal(repeated.data.scenarioId, initial.data.scenarioId);
  const reset = await request('/api/reset', {});
  assert.notEqual(reset.data.scenarioId, initial.data.scenarioId);
  assert.equal(reset.data.time, 0);
  assert.equal(reset.data.rate, 1);
});

test('API performs aim, independent zeroing, center measurement, and pause/rate accurately', async t => {
  let wall = 0;
  const { request } = await start(t, { now: () => wall, scenarioOptions: { targetPosition: [800, 600, 200] } });
  await request();
  const paused = await request('/api/time', { paused: true });
  assert.equal(paused.data.paused, true);
  const azimuth = Math.atan2(600, 800) * 180 / Math.PI;
  const elevation = Math.atan2(200, 1000) * 180 / Math.PI;
  await request('/api/aim', { azimuth, elevation });
  await request('/api/zero', { axis: 'azimuth' });
  const zeroed = await request('/api/zero', { axis: 'elevation' });
  assert.ok(Math.abs(zeroed.data.aim.displayAzimuth) < 1e-10);
  assert.equal(zeroed.data.aim.displayElevation, 0);
  const measured = await request('/api/measure', {});
  assert.equal(measured.response.status, 200);
  assert.equal(measured.data.id, 'M-0001');
  assert.equal(measured.data.time, 0);
  assert.equal(measured.data.distance, Math.hypot(800, 600, 200));
  assert.ok(!('targetPosition' in measured.data));
  wall = 10000;
  assert.equal((await request()).data.time, 0);
  await request('/api/time', { paused: false, rate: 5 });
  wall = 12000;
  assert.equal((await request()).data.time, 10);
  await request('/api/time', { rate: 20 });
  wall = 12500;
  assert.equal((await request()).data.time, 20);
});

test('misses, invalid JSON shapes, invalid aim/rate, methods and cross-site writes fail clearly', async t => {
  const { base, request } = await start(t, { now: () => 0 });
  await request();
  const missed = await request('/api/measure', {});
  assert.equal(missed.response.status, 422);
  assert.match(missed.data.error, /准星/);
  assert.equal((await request('/api/aim', { azimuth: 20, elevation: 91 })).response.status, 400);
  assert.equal((await request('/api/time', { rate: 100 })).response.status, 400);
  assert.equal((await request('/api/zero', { axis: 'unknown' })).response.status, 400);
  assert.equal((await request('/api/measure')).response.status, 405);
  assert.equal((await request('/api/state', {})).response.status, 405);
  assert.equal((await request('/api/reset', {}, { headers: { Origin: 'https://another-host.example' } })).response.status, 403);
  const malformed = await fetch(`${base}/api/time`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '[' });
  assert.equal(malformed.status, 400);
  const array = await request('/api/time', []);
  assert.equal(array.response.status, 400);
  assert.equal((await request()).data.rate, 1);
});

test('private server sources and traversal are not served; separate sessions remain isolated', async t => {
  const { base, request } = await start(t, { now: () => 0 });
  const first = await request();
  await request('/api/time', { paused: true });
  const second = await fetch(`${base}/api/state`).then(response => response.json());
  assert.notEqual(first.data.scenarioId, second.scenarioId);
  assert.equal(second.paused, false);
  assert.equal((await request()).data.paused, true);
  for (const route of ['/server/physics.js', '/server/index.js', '/../server/physics.js', '/%2e%2e%5cserver%5cphysics.js', '/api/truth']) {
    assert.equal((await fetch(base + route)).status, 404, route);
  }
});

test('prediction input has no authority over world time or station physics', async t => {
  const { request } = await start(t, { now: () => 0 });
  const original = (await request()).data;
  const response = await request('/api/predict', { t: 100000, x: 0, y: 0, z: 0 });
  assert.equal(response.response.status, 404);
  const after = (await request()).data;
  assert.deepEqual(after, original);
});

test('capture samples real range and speed, rejects early firing, and survives repeated firing until reset', async t => {
  let wall=0;
  const {request}=await start(t,{now:()=>wall});
  await request();
  assert.equal((await request('/api/capture',{time:440})).response.status,400);
  assert.equal((await request()).data.capture.capturedAt,null);
  wall=440000;
  const shot=await request('/api/capture',{});
  assert.equal(shot.data.capture.capturedAt,440);
  wall+=1000000;
  assert.equal((await request('/api/capture',{})).data.capture.capturedAt,440);
  assert.equal((await request('/api/reset',{})).data.capture.capturedAt,null);
  const fast=await start(t,{now:()=>0,scenarioOptions:{targetPosition:[500,0,0],targetVelocity:[100,0,0]}});
  assert.match((await fast.request('/api/capture',{})).data.error,/速度/);
});
