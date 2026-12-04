import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, snapshot, SimulationClock } from '../server/physics.js';
import { createAim, setAim, zeroAim, observe, measure } from '../server/sensors.js';

const fixture = () => createWorld({ targetPosition: [800, 600, 200] });
const approx = (actual, expected, tolerance = 1e-8) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
const approxVector = (actual, expected) => actual.forEach((value, i) => approx(value, expected[i]));
const pointing = vector => ({
  azimuth: Math.atan2(vector[1], vector[0]) * 180 / Math.PI,
  elevation: Math.atan2(vector[2], Math.hypot(vector[0], vector[1])) * 180 / Math.PI,
});
const reconstruct = measurement => {
  const az = measurement.azimuth * Math.PI / 180;
  const el = measurement.elevation * Math.PI / 180;
  return [measurement.distance * Math.cos(el) * Math.cos(az), measurement.distance * Math.cos(el) * Math.sin(az), measurement.distance * Math.sin(el)];
};

test('document fixture: independent station / target velocities and three relative positions', () => {
  const world = fixture();
  assert.deepEqual(snapshot(world, 10).stationPosition, [50, 30, 0]);
  assert.deepEqual(snapshot(world, 10).targetPosition, [650, 530, 150]);
  assert.deepEqual(snapshot(world, 0).relativePosition, [800, 600, 200]);
  assert.deepEqual(snapshot(world, 10).relativePosition, [600, 500, 150]);
  assert.deepEqual(snapshot(world, 20).relativePosition, [400, 400, 100]);
  assert.deepEqual(snapshot(world, 20).relativeVelocity, [-20, -10, -5]);
});

test('two measured positions determine relative velocity; third confirms prediction', () => {
  const world = fixture();
  const aim = createAim();
  const records = [0, 10, 20].map(time => {
    setAim(aim, pointing(snapshot(world, time).relativePosition));
    return measure(world, time, aim);
  });
  const [p1, p2, p3] = records.map(reconstruct);
  const velocity = p2.map((value, i) => (value - p1[i]) / (records[1].time - records[0].time));
  approxVector(velocity, [-20, -10, -5]);
  approxVector(velocity.map((value, i) => value + world.station.velocity[i]), [-15, -7, -5]);
  approxVector(p2.map((value, i) => value + velocity[i] * 10), p3);
});

test('measurement is deterministic, accurate and preserves a single snapshot', () => {
  const world = fixture();
  const aim = createAim();
  const time = 17.125;
  setAim(aim, pointing(snapshot(world, time).relativePosition));
  const first = measure(world, time, aim);
  assert.deepEqual(first, measure(world, time, aim));
  approx(first.time, time);
  approxVector(reconstruct(first), snapshot(world, time).relativePosition);
  assert.equal(observe(world, time, aim).aligned, true);
  approx(observe(world, time, aim).target.x, 0);
  approx(observe(world, time, aim).target.y, 0);
});

test('manual alignment gate is exact and center measurement never changes aim', () => {
  const world = createWorld({ targetPosition: [1000, 0, 0] });
  const aim = createAim();
  setAim(aim, { azimuth: 0.49, elevation: 0 });
  const before = { ...aim };
  const result = measure(world, 0, aim);
  approx(result.azimuth, 0);
  approx(result.distance, 1000);
  assert.deepEqual(aim, before);
  setAim(aim, { azimuth: 0.51, elevation: 0 });
  assert.throws(() => measure(world, 0, aim), /准星尚未对准/);
});

test('each zero offset leaves optics and universe untouched and reconstructs common reference', () => {
  const world = fixture();
  const aim = createAim();
  setAim(aim, pointing(snapshot(world, 10).relativePosition));
  const stateBefore = snapshot(world, 10);
  const viewBefore = observe(world, 10, aim);
  zeroAim(aim, 'azimuth');
  assert.equal(aim.zeroElevation, 0);
  zeroAim(aim, 'elevation');
  const record = measure(world, 10, aim);
  approx(record.displayAzimuth, 0);
  approx(record.displayElevation, 0);
  approx(record.displayAzimuth + record.zeroAzimuth, record.azimuth);
  approx(record.displayElevation + record.zeroElevation, record.elevation);
  assert.deepEqual(snapshot(world, 10), stateBefore);
  assert.deepEqual(observe(world, 10, aim), viewBefore);
  zeroAim(aim, 'reset');
  assert.equal(aim.zeroAzimuth, 0);
  assert.equal(aim.zeroElevation, 0);
});

test('deterministic visibility, measurement range, and rear hemisphere rejection', () => {
  const aim = createAim();
  setAim(aim, { azimuth: 0, elevation: 0 });
  const visible = createWorld({ targetPosition: [25000, 0, 0] });
  assert.equal(observe(visible, 0, aim).visible, true);
  assert.throws(() => measure(visible, 0, aim), /20,000/);
  const far = createWorld({ targetPosition: [31000, 0, 0] });
  assert.deepEqual(observe(far, 0, aim).target, null);
  const behind = createWorld({ targetPosition: [-1000, 0, 0] });
  assert.equal(observe(behind, 0, aim).visible, false);
  assert.throws(() => measure(behind, 0, aim), /视野内没有/);
});

test('projection uses screen y down and no truth coordinates are returned by sensors', () => {
  const aim = createAim();
  setAim(aim, { azimuth: 0, elevation: 0 });
  const world = createWorld({ targetPosition: [1000, 100, 100] });
  const view = observe(world, 0, aim);
  assert.ok(view.target.x > 0);
  assert.ok(view.target.y < 0);
  assert.deepEqual(Object.keys(view.target).sort(), ['radius', 'x', 'y']);
  assert.deepEqual(Object.keys(view).sort(), ['aligned', 'fov', 'target', 'visible']);
});

test('clock pause/resume/rate settle previous intervals and survive no-poll intervals', () => {
  let wallTime = 0;
  const clock = new SimulationClock(() => wallTime);
  wallTime = 1000;
  clock.configure({ rate: 5 });
  approx(clock.time, 1);
  wallTime = 3000;
  clock.configure({ paused: true });
  approx(clock.time, 11);
  wallTime = 103000;
  clock.configure({ rate: 20 });
  approx(clock.time, 11);
  wallTime = 203000;
  clock.configure({ paused: false });
  approx(clock.time, 11);
  wallTime = 203500;
  approx(clock.settle(), 21);
  clock.configure({ rate: 0.1 });
  wallTime += 1000;
  approx(clock.settle(), 21.1);
});

test('invalid commands cannot partially change control values', () => {
  const clock = new SimulationClock(() => 0);
  assert.throws(() => clock.configure({ paused: true, rate: -1 }));
  assert.equal(clock.paused, false);
  assert.equal(clock.rate, 1);
  const aim = createAim();
  assert.throws(() => setAim(aim, { azimuth: 70, elevation: 100 }));
  assert.equal(aim.azimuth, 30);
  assert.throws(() => setAim(aim, { azimuth: NaN, elevation: 0 }));
});
