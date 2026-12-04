import test from 'node:test';
import assert from 'node:assert/strict';
import {Calculator} from '../public/core/expression.js';

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test('arithmetic has mathematical precedence and degree trigonometry', () => {
  const calc = new Calculator();
  assert.equal(calc.evaluate('2+3*4'), 14);
  assert.equal(calc.evaluate('(2+3)*4'), 20);
  assert.equal(calc.evaluate('-2^2'), -4);
  assert.equal(calc.evaluate('2^-2'), 0.25);
  assert.equal(calc.evaluate('2^3^2'), 512);
  assert.equal(calc.evaluate('.5 + 1e-3'), 0.501);
  close(calc.evaluate('1000*cos(30)*cos(45)'), 612.3724356957946);
  close(calc.evaluate('sin(90)'), 1);
  close(calc.evaluate('asin(1)'), 90);
  close(calc.evaluate('acos(0)'), 90);
  close(calc.evaluate('atan(1)'), 45);
  close(calc.evaluate('atan2(1,-1)'), 135);
  assert.equal(calc.evaluate('max(2,3)+min(-1,4)+sqrt(16)+abs(-2)'), 8);
});

test('user variables and time functions stay driven by user input', () => {
  const calc = new Calculator();
  assert.deepEqual(calc.execute('vx = (600-800)/10'), {type: 'assignment', name: 'vx', value: -20});
  calc.execute('x(t) = 600 + vx*(t-10)');
  assert.equal(calc.evaluateFunction('x', 20), 400);
  assert.equal(calc.evaluate('x(20)'), 400);
  calc.execute('vx = 999');
  assert.equal(calc.evaluateFunction('x', 20), 10590);
  calc.execute('x(t) = 42');
  assert.equal(calc.evaluateFunction('x', 20), 42);
});

test('rejects arbitrary JavaScript, property access, unbounded and undefined math', () => {
  const calc = new Calculator();
  for (const source of [
    'globalThis.process.exit()', 'constructor(1)', 'Math.sin(1)', 'alert(1)',
    '1;2', '(()=>1)()', '[1,2]', '1/0', 'sqrt(-1)', 'tan(90)',
    '2^1000', '1e999', '1e16', 'atan2(0,0)', 'sin()', 'sin(1,2)', 'acos(2)',
    '2(3)', '1+', 'unknown+2', '('.repeat(100) + '1' + ')'.repeat(100),
  ]) assert.throws(() => calc.execute(source), undefined, source);
  for (const source of ['sin=1', 'pi=2', 'constructor=1']) assert.throws(() => calc.execute(source));
  assert.equal(calc.variables.size, 0);
});

test('recursive formulas are rejected at evaluation, failed assignment is atomic', () => {
  const calc = new Calculator();
  calc.execute('a=2');
  assert.throws(() => calc.execute('a = 1/0'));
  assert.equal(calc.evaluate('a'), 2);
  calc.execute('loop(t)=loop(t)');
  assert.throws(() => calc.evaluate('loop(1)'), /循环/);
  calc.execute('aFn(t)=bFn(t)+bFn(t)');
  calc.execute('bFn(t)=aFn(t)');
  assert.throws(() => calc.evaluate('aFn(1)'), /循环/);
});

test('calculator persistence validates data and does not execute saved code', () => {
  const original = new Calculator();
  original.execute('v=-20'); original.execute('x(t)=800+v*t');
  const restored = new Calculator();
  restored.restore(JSON.parse(JSON.stringify(original.serialize())));
  assert.equal(restored.evaluate('x(10)'), 600);
  assert.throws(() => restored.restore({version: 1, variables: [['v', Infinity]], functions: []}));
  assert.equal(restored.evaluate('x(10)'), 600);
  assert.throws(() => restored.restore({version: 1, variables: [], functions: [['bad', 'window.alert(1)']]}));
  assert.equal(restored.evaluate('x(10)'), 600);
});

test('formula replacement and storage limits fail without changing existing definitions', () => {
  const calc = new Calculator();
  calc.execute('x(t)=t+1');
  assert.throws(() => calc.execute('x(t)=t+'));
  assert.equal(calc.evaluateFunction('x', 10), 11);
  for (let i = 0; i < 128; i++) calc.setVariable(`v${i}`, i);
  assert.throws(() => calc.setVariable('overflow', 1), /128/);
  calc.setVariable('v0', 9);
  assert.equal(calc.evaluate('v0'), 9);
  for (let i = 1; i < 32; i++) calc.defineFunction(`f${i}`, 't');
  assert.throws(() => calc.defineFunction('overflow', 't'), /32/);
  assert.throws(() => calc.evaluate('1+'.repeat(600) + '1'), /复杂|过长/);
});
