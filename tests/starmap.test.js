import test from 'node:test';
import assert from 'node:assert/strict';
import { projectPoint, predictPosition } from '../public/ui/starmap.js';

test('camera projection preserves 3D length and does not mutate fixed coordinates', () => {
  const position = [800, 600, 200];
  for (const [yaw, pitch] of [[0, 0], [1, 0.7], [-2, -1]]) {
    const projected = projectPoint(position, yaw, pitch);
    assert.ok(Math.abs(Math.hypot(projected.x, projected.y, projected.depth) - Math.hypot(...position)) < 1e-9);
  }
  assert.deepEqual(position, [800, 600, 200]);
});

test('unbound target never produces an automatic future position', () => {
  const calculator = { evaluateFunction() { throw new Error('must not be called'); } };
  assert.equal(predictPosition({ records: [{ time: 0, position: [800, 600, 200] }] }, calculator, 20), null);
});

test('prediction evaluates only player functions and leaves wrong formulas wrong', () => {
  const target = { binding: { x: 'x', y: 'y', z: 'z' } };
  const calculator = { evaluateFunction: (name, time) => ({ x: 600 - 20 * (time - 10), y: 500 - 10 * (time - 10), z: 150 - 5 * (time - 10) })[name] };
  assert.deepEqual(predictPosition(target, calculator, 20), [400, 400, 100]);
  const wrongCalculator = { evaluateFunction: (name, time) => name === 'x' ? 999 : time };
  assert.deepEqual(predictPosition(target, wrongCalculator, 20), [999, 20, 20]);
  assert.deepEqual(target, { binding: { x: 'x', y: 'y', z: 'z' } });
});

test('invalid function outputs are reported rather than silently repaired', () => {
  const target = { binding: { x: 'x', y: 'y', z: 'z' } };
  assert.throws(() => predictPosition(target, { evaluateFunction: () => Infinity }, 20), /有限坐标/);
  assert.throws(() => predictPosition(target, {}, -1), /非负有限数/);
});
