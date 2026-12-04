// Deliberately small mathematical language: input is parsed, never executed as JavaScript.
const MAX_VALUE = 1e15;
const MAX_INPUT = 2048;
const MAX_TOKENS = 512;
const DEG = Math.PI / 180;
const RESERVED = new Set(['constructor', 'prototype', '__proto__', 'window', 'globalThis', 'eval', 'Function']);
const builtins = new Map([
  ['sin', [1, 1, x => Math.sin(x * DEG)]],
  ['cos', [1, 1, x => Math.cos(x * DEG)]],
  ['tan', [1, 1, x => {
    if (Math.abs(Math.cos(x * DEG)) < 1e-12) throw new Error('tan 在该角度无定义');
    return Math.tan(x * DEG);
  }]],
  ['asin', [1, 1, x => Math.asin(x) / DEG]],
  ['acos', [1, 1, x => Math.acos(x) / DEG]],
  ['atan', [1, 1, x => Math.atan(x) / DEG]],
  ['atan2', [2, 2, (y, x) => {
    if (y === 0 && x === 0) throw new Error('atan2(0,0) 无方向');
    return Math.atan2(y, x) / DEG;
  }]],
  ['sqrt', [1, 1, Math.sqrt]], ['abs', [1, 1, Math.abs]],
  ['min', [1, 16, Math.min]], ['max', [1, 16, Math.max]],
]);

export function finiteNumber(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > MAX_VALUE) {
    throw new Error('结果必须是绝对值不超过 10^15 的有限数值');
  }
  return Object.is(value, -0) ? 0 : value;
}

function checkName(name) {
  if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(name) || RESERVED.has(name)) {
    throw new Error('名称须以字母或下划线开头，且不超过 32 个字符');
  }
  if (builtins.has(name) || name === 'pi') throw new Error(`${name} 是内置名称，不能覆盖`);
}

function tokenize(source) {
  if (typeof source !== 'string' || !source.trim()) throw new Error('请输入数学表达式');
  if (source.length > MAX_INPUT) throw new Error('表达式过长（最多 2048 字符）');
  const tokens = [];
  let offset = 0;
  while (offset < source.length) {
    const rest = source.slice(offset);
    const space = /^\s+/.exec(rest);
    if (space) { offset += space[0].length; continue; }
    const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (number) {
      tokens.push({type: 'number', value: finiteNumber(Number(number[0]))});
      offset += number[0].length;
    } else if (name) {
      if (name[0].length > 32 || RESERVED.has(name[0])) throw new Error('不允许使用该名称');
      tokens.push({type: 'name', value: name[0]});
      offset += name[0].length;
    } else if ('+-*/^(),'.includes(source[offset])) {
      tokens.push({type: source[offset], value: source[offset]}); offset++;
    } else {
      throw new Error(`无法识别第 ${offset + 1} 个字符：${source[offset]}`);
    }
    if (tokens.length > MAX_TOKENS) throw new Error('表达式过于复杂');
  }
  tokens.push({type: 'end'});
  return tokens;
}

function parse(source) {
  const tokens = tokenize(source);
  let index = 0;
  let depth = 0;
  const peek = () => tokens[index].type;
  const take = type => {
    if (peek() !== type) throw new Error(`语法错误：需要 ${type}`);
    return tokens[index++];
  };
  function guarded(callback) {
    if (++depth > 48) throw new Error('表达式嵌套过深');
    const result = callback(); depth--; return result;
  }
  function sum() {
    let node = product();
    while (peek() === '+' || peek() === '-') {
      const op = tokens[index++].type;
      node = {kind: 'binary', op, left: node, right: product()};
    }
    return node;
  }
  function product() {
    let node = unary();
    while (peek() === '*' || peek() === '/') {
      const op = tokens[index++].type;
      node = {kind: 'binary', op, left: node, right: unary()};
    }
    return node;
  }
  function unary() {
    return guarded(() => {
      if (peek() === '+' || peek() === '-') {
        const op = tokens[index++].type;
        return {kind: 'unary', op, argument: unary()};
      }
      return power();
    });
  }
  function power() {
    let node = primary();
    if (peek() === '^') {
      index++;
      node = {kind: 'binary', op: '^', left: node, right: unary()};
    }
    return node;
  }
  function primary() {
    if (peek() === 'number') return {kind: 'number', value: tokens[index++].value};
    if (peek() === '(') {
      index++; const node = guarded(sum); take(')'); return node;
    }
    if (peek() === 'name') {
      const name = tokens[index++].value;
      if (peek() !== '(') return {kind: 'variable', name};
      index++;
      const args = [];
      if (peek() !== ')') {
        args.push(guarded(sum));
        while (peek() === ',') { index++; args.push(guarded(sum)); }
      }
      take(')'); return {kind: 'call', name, args};
    }
    throw new Error('语法错误：需要数值、变量或括号表达式');
  }
  const ast = sum();
  if (peek() !== 'end') throw new Error('语法错误：表达式未结束（乘法请写 *）');
  return ast;
}

export class Calculator {
  constructor() { this.variables = new Map(); this.functions = new Map(); }

  evaluate(expression, locals = {}) {
    return this._evaluate(parse(expression), locals, {steps: 0, calls: 0});
  }

  _evaluate(ast, locals, budget) {
    if (++budget.steps > 4096) throw new Error('计算过于复杂或存在循环引用');
    const next = node => this._evaluate(node, locals, budget);
    let value;
    switch (ast.kind) {
      case 'number': value = ast.value; break;
      case 'variable':
        if (ast.name === 'pi') value = Math.PI;
        else if (Object.hasOwn(locals, ast.name)) value = locals[ast.name];
        else if (this.variables.has(ast.name)) value = this.variables.get(ast.name);
        else throw new Error(`未定义变量：${ast.name}`);
        break;
      case 'unary': value = (ast.op === '-' ? -1 : 1) * next(ast.argument); break;
      case 'binary': {
        const left = next(ast.left), right = next(ast.right);
        if (ast.op === '+') value = left + right;
        else if (ast.op === '-') value = left - right;
        else if (ast.op === '*') value = left * right;
        else if (ast.op === '/') {
          if (right === 0) throw new Error('不能除以零');
          value = left / right;
        } else value = Math.pow(left, right);
        break;
      }
      case 'call': {
        const args = ast.args.map(next);
        if (builtins.has(ast.name)) {
          const [min, max, fn] = builtins.get(ast.name);
          if (args.length < min || args.length > max) throw new Error(`${ast.name} 的参数数量不正确`);
          value = fn(...args);
        } else {
          if (args.length !== 1) throw new Error('自定义时间函数需要一个参数');
          const fn = this.functions.get(ast.name);
          if (!fn) throw new Error(`未定义函数：${ast.name}`);
          if (++budget.calls > 24) throw new Error('函数调用过深，可能存在循环引用');
          value = this._evaluate(fn.ast, {t: args[0]}, budget);
          budget.calls--;
        }
        break;
      }
      default: throw new Error('无效表达式');
    }
    return finiteNumber(value);
  }

  setVariable(name, value) {
    checkName(name);
    if (!this.variables.has(name) && this.variables.size >= 128) throw new Error('变量数量达到上限 128');
    this.variables.set(name, finiteNumber(value));
    return value;
  }

  defineFunction(name, expression) {
    checkName(name);
    if (!this.functions.has(name) && this.functions.size >= 32) throw new Error('函数数量达到上限 32');
    const ast = parse(expression);
    this.functions.set(name, {expression: expression.trim(), ast});
    return {name, expression: expression.trim()};
  }

  evaluateFunction(name, t) {
    const fn = this.functions.get(name);
    if (!fn) throw new Error(`未定义函数：${name}`);
    return this._evaluate(fn.ast, {t: finiteNumber(t)}, {steps: 0, calls: 0});
  }

  execute(line) {
    if (typeof line !== 'string' || line.length > MAX_INPUT) throw new Error('输入过长');
    const fn = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*t\s*\)\s*=\s*(.+)$/s.exec(line);
    if (fn) {
      this.defineFunction(fn[1], fn[2]);
      return {type: 'function', name: fn[1], expression: fn[2].trim()};
    }
    const assignment = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/s.exec(line);
    if (assignment) {
      const value = this.evaluate(assignment[2]);
      this.setVariable(assignment[1], value);
      return {type: 'assignment', name: assignment[1], value};
    }
    return {type: 'value', value: this.evaluate(line)};
  }

  serialize() {
    return {version: 1, variables: [...this.variables], functions: [...this.functions].map(([name, fn]) => [name, fn.expression])};
  }

  restore(data) {
    if (!data || data.version !== 1 || !Array.isArray(data.variables) || !Array.isArray(data.functions) || data.variables.length > 128 || data.functions.length > 32) {
      throw new Error('计算器存档格式无效');
    }
    const candidate = new Calculator();
    for (const entry of data.variables) {
      if (!Array.isArray(entry) || entry.length !== 2) throw new Error('变量存档格式无效');
      candidate.setVariable(...entry);
    }
    for (const entry of data.functions) {
      if (!Array.isArray(entry) || entry.length !== 2) throw new Error('函数存档格式无效');
      candidate.defineFunction(...entry);
    }
    this.variables = candidate.variables;
    this.functions = candidate.functions;
  }
}
