import test from 'node:test';
import assert from 'node:assert/strict';
import {Calculator} from '../public/core/expression.js';
import {PlayerRecords} from '../public/core/records.js';
import {Terminal} from '../public/core/terminal.js';

function snapshot(time, [x, y, z], zeros = [0, 0]) {
  const distance = Math.hypot(x, y, z);
  const azimuth = Math.atan2(y, x) * 180 / Math.PI;
  const elevation = Math.asin(z / distance) * 180 / Math.PI;
  return {id: `m${time}`, time, distance, azimuth, elevation,
    zeroAzimuth: zeros[0], zeroElevation: zeros[1],
    displayAzimuth: azimuth - zeros[0], displayElevation: elevation - zeros[1]};
}

test('measurement -> manual math -> timestamped records -> two-point formula -> third validation', () => {
  const calculator = new Calculator(), records = new PlayerRecords();
  let current = snapshot(0, [800, 600, 200]);
  const terminal = new Terminal({calculator, records, getMeasurement: () => current});
  assert.equal(records.getTargets().length, 0);
  terminal.run('use measurement');
  terminal.run('x1=d*cos(phi)*cos(theta)');
  terminal.run('y1=d*cos(phi)*sin(theta)');
  terminal.run('z1=d*sin(phi)');
  terminal.run('t1=tObs');
  terminal.run('map add ICE-001 x1 y1 z1');
  current = snapshot(10, [600, 500, 150], [30, 10]);
  terminal.run('use measurement');
  terminal.run('x2=d*cos(phi)*cos(theta)');
  terminal.run('y2=d*cos(phi)*sin(theta)');
  terminal.run('z2=d*sin(phi)');
  terminal.run('t2=tObs');
  terminal.run('map add ICE-001 x2 y2 z2');
  assert.equal(records.getTargets()[0].binding, null);
  terminal.run('vx=(x2-x1)/(t2-t1)');
  terminal.run('vy=(y2-y1)/(t2-t1)');
  terminal.run('vz=(z2-z1)/(t2-t1)');
  for (const [name, expected] of [['vx', -20], ['vy', -10], ['vz', -5]]) {
    assert.ok(Math.abs(calculator.evaluate(name) - expected) < 1e-9);
  }
  terminal.run('x(t)=x2+vx*(t-t2)');
  terminal.run('y(t)=y2+vy*(t-t2)');
  terminal.run('z(t)=z2+vz*(t-t2)');
  terminal.run('map bind ICE-001 x y z');
  const before = JSON.stringify(records.getTargets());
  const prediction = ['x', 'y', 'z'].map(name => calculator.evaluateFunction(name, 20));
  assert.equal(JSON.stringify(records.getTargets()), before, 'prediction does not move historical points');
  assert.equal(current.time, 10, 'evaluating future does not move observation time');
  current = snapshot(20, [400, 400, 100]);
  terminal.run('use measurement');
  const third = ['d*cos(phi)*cos(theta)', 'd*cos(phi)*sin(theta)', 'd*sin(phi)'].map(e => calculator.evaluate(e));
  third.forEach((coordinate, i) => assert.ok(Math.abs(coordinate - prediction[i]) < 1e-8));
  terminal.run('map add ICE-001 d*cos(phi)*cos(theta) d*cos(phi)*sin(theta) d*sin(phi)');
  assert.deepEqual(records.getTargets()[0].records.map(r => r.time), [0, 10, 20]);
  assert.equal(records.getTargets()[0].records[1].measurement.zeroAzimuth, 30);
  terminal.run('x(t)=12345');
  assert.equal(calculator.evaluateFunction('x', 20), 12345, 'wrong prediction is not silently corrected');
  assert.equal(current.distance, Math.hypot(400, 400, 100), 'wrong formula does not modify measurement');
});

test('terminal map commands validate arguments and associate only matching snapshots', () => {
  const calculator = new Calculator(), records = new PlayerRecords();
  const current = snapshot(10, [600, 500, 150]);
  const terminal = new Terminal({calculator, records, getMeasurement: () => current, getTime: () => 35});
  terminal.run('map add ICE-001 (600 + 2) 500 150 @20');
  assert.equal(records.getTargets()[0].records[0].time, 20);
  assert.equal(records.getTargets()[0].records[0].measurement, null);
  assert.equal(records.getTargets()[0].records[0].position[0], 602);
  assert.throws(() => terminal.run('map bind ICE-001 x y z'), /先定义/);
  assert.throws(() => terminal.run('map add ICE-001 1 2 3 20'), /@/);
  assert.throws(() => terminal.run('map add ICE-001 1/0 2 3'));
  assert.equal(records.getTargets()[0].records.length, 1);
  assert.match(terminal.run('help'), /角度制/);
  assert.match(terminal.run('functions'), /尚未/);
});

test('loading measurement is explicit, atomic and leaves player formulas intact', () => {
  const calculator = new Calculator();
  calculator.execute('d=7'); calculator.execute('x(t)=d+t');
  let current = snapshot(10, [600, 500, 150]);
  const terminal = new Terminal({calculator, getMeasurement: () => current});
  assert.equal(calculator.evaluateFunction('x', 0), 7, 'new snapshot does not auto-import');
  terminal.run('use measurement');
  assert.equal(calculator.evaluateFunction('x', 0), current.distance);
  const saved = calculator.serialize();
  current = {...current, distance: 42, elevation: NaN};
  assert.throws(() => terminal.run('use measurement'));
  assert.deepEqual(calculator.serialize(), saved);
  for (let i = 0; calculator.variables.size < 128; i++) calculator.setVariable(`custom${i}`, i);
  current = snapshot(20, [400, 400, 100]);
  terminal.run('use measurement');
  assert.equal(calculator.evaluateFunction('x', 0), current.distance, 'replacing existing values at limit remains possible');
  calculator.variables.delete('zeroPhi'); calculator.setVariable('replacement', 1);
  const full = calculator.serialize();
  assert.throws(() => terminal.run('use measurement'), /128/);
  assert.deepEqual(calculator.serialize(), full);
});
