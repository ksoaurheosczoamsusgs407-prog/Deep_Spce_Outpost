import test from 'node:test';
import assert from 'node:assert/strict';
import {PlayerRecords} from '../public/core/records.js';

const measurement = (time = 10) => ({id: 'm1', time, azimuth: 30, elevation: 15,
  zeroAzimuth: 20, zeroElevation: 5, displayAzimuth: 10, displayElevation: 10, distance: 1000});

test('records preserve multiple timestamped positions and original measurement independently', () => {
  const records = new PlayerRecords();
  const snapshot = measurement();
  const result = records.add({targetId: 'ICE-001', time: 10, position: [600, 500, 150], measurement: snapshot});
  records.add({targetId: 'ICE-001', time: 0, position: [800, 600, 200]});
  snapshot.distance = 999;
  result.position[0] = -999;
  const target = records.getTargets()[0];
  assert.deepEqual(target.records.map(r => r.time), [0, 10]);
  assert.deepEqual(target.records[1].position, [600, 500, 150]);
  assert.equal(target.records[1].measurement.distance, 1000);
  assert.equal(target.connected, false);
  assert.equal(target.binding, null);
  target.records[1].measurement.distance = -1;
  assert.equal(records.getTargets()[0].records[1].measurement.distance, 1000);
});

test('manual edit, connection, formula binding and delete operate only on player data', () => {
  const records = new PlayerRecords();
  const first = records.add({targetId: 'ICE-001', time: 10, position: [1, 2, 3], measurement: measurement()});
  records.update(first.id, {position: [4, 5, 6]});
  assert.equal(records.getTargets()[0].records[0].measurement.distance, 1000);
  records.update(first.id, {time: 12});
  assert.equal(records.getTargets()[0].records[0].measurement, null);
  records.setConnected('ICE-001', true);
  records.bind('ICE-001', {x: 'x', y: 'y', z: 'z'});
  assert.deepEqual(records.getTargets()[0].binding, {x: 'x', y: 'y', z: 'z'});
  records.unbind('ICE-001');
  assert.equal(records.getTargets()[0].binding, null);
  records.remove(first.id);
  assert.equal(records.getTargets()[0].records.length, 0);
  records.deleteTarget('ICE-001');
  assert.deepEqual(records.getTargets(), []);
});

test('rejects invalid IDs, coordinates, times, and mismatched snapshot timestamps', () => {
  const records = new PlayerRecords();
  const base = {targetId: 'ICE-001', time: 10, position: [1, 2, 3]};
  for (const changes of [{targetId: '<script>'}, {time: -1}, {position: [NaN, 2, 3]},
    {position: [1, 2]}, {position: [1e16, 2, 3]}, {measurement: measurement(20)}]) {
    assert.throws(() => records.add({...base, ...changes}));
  }
  assert.deepEqual(records.getTargets(), []);
});

test('save and restore preserves IDs, coordinates, bindings and raw readings', () => {
  const records = new PlayerRecords();
  const first = records.add({targetId: 'ICE-001', time: 10, position: [1, 2, 3], measurement: measurement()});
  records.add({targetId: 'ICE-001', time: 0, position: [4, 5, 6]});
  records.setConnected('ICE-001', true);
  records.bind('ICE-001', {x: 'x', y: 'y', z: 'z'});
  const restored = new PlayerRecords();
  restored.restore(JSON.parse(JSON.stringify(records.serialize())));
  assert.deepEqual(restored.getTargets(), records.getTargets());
  restored.update(first.id, {position: [7, 8, 9]});
  assert.deepEqual(restored.getTargets()[0].records[1].position, [7, 8, 9]);
  const last = restored.add({targetId: 'ICE-001', time: 20, position: [0, 0, 0]});
  assert.notEqual(last.id, first.id);
  assert.throws(() => restored.restore({version: 1, targets: [{id: 'bad', records: [{id: 'r1'}]}]}));
  assert.equal(restored.getTargets()[0].records.length, 3);
});
