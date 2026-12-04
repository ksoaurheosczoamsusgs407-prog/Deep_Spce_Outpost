import {Calculator} from './expression.js';
import {PlayerRecords} from './records.js';

export const TERMINAL_HELP = `数学终端 · 角度制 · 仅计算玩家输入
四则运算 + - * /，乘方 ^，括号；sin cos tan asin acos atan atan2 sqrt abs min max pi
变量：a = 1000；时间函数：f(t) = a + 2*t；求值：f(10)
use measurement  将选中快照载入 d、theta、phi、tObs、zeroTheta、zeroPhi、displayTheta、displayPhi
theta / phi 为统一参考角，displayTheta / displayPhi 为归零后的显示角
map add 编号 X Y Z [@时间]  手工输入计算结果，或输入不含空格的表达式
map bind 编号 x y z  绑定自己定义的三个时间函数
map unbind 编号  取消预测绑定
vars  查看变量；functions  查看公式；help  显示帮助
没有公式时不显示预测轨迹；终端不会替你解算坐标或速度。`;

function format(value) { return Number(value.toPrecision(13)).toString(); }

// Split command arguments at whitespace outside parentheses. No quoting or code execution.
function argumentsOf(line) {
  let depth = 0, token = '';
  const tokens = [];
  for (const char of line) {
    if (char === '(') depth++;
    if (char === ')') depth--;
    if (depth < 0) throw new Error('括号不匹配');
    if (/\s/.test(char) && depth === 0) {
      if (token) { tokens.push(token); token = ''; }
    } else token += char;
  }
  if (depth !== 0) throw new Error('括号不匹配');
  if (token) tokens.push(token);
  return tokens;
}

export class Terminal {
  constructor({calculator = new Calculator(), records = new PlayerRecords(), getMeasurement = () => null, getTime = () => 0} = {}) {
    this.calculator = calculator; this.records = records;
    this.getMeasurement = getMeasurement; this.getTime = getTime;
  }

  run(input) {
    if (typeof input !== 'string' || input.length > 2048) throw new Error('命令过长（最多 2048 字符）');
    const line = input.trim();
    if (!line) return '';
    if (line === 'help') return TERMINAL_HELP;
    if (line === 'vars') return [...this.calculator.variables].map(([name, value]) => `${name} = ${format(value)}`).join('\n') || '尚未定义变量';
    if (line === 'functions') return [...this.calculator.functions].map(([name, fn]) => `${name}(t) = ${fn.expression}`).join('\n') || '尚未定义时间函数';
    if (line === 'use measurement') {
      const measurement = this.getMeasurement();
      if (!measurement) throw new Error('请先成功测距并选择一条测量快照');
      const values = {
        d: measurement.distance, theta: measurement.azimuth, phi: measurement.elevation,
        tObs: measurement.time, zeroTheta: measurement.zeroAzimuth, zeroPhi: measurement.zeroElevation,
        displayTheta: measurement.displayAzimuth, displayPhi: measurement.displayElevation,
      };
      // Validate as one transaction so a malformed snapshot cannot partially replace data.
      const candidate = new Calculator(); candidate.restore(this.calculator.serialize());
      for (const [name, value] of Object.entries(values)) candidate.setVariable(name, value);
      this.calculator.variables = candidate.variables;
      return `已载入测量快照 t = ${format(measurement.time)} s\n${Object.entries(values).map(([name, value]) => `${name} = ${format(value)}`).join('\n')}`;
    }
    if (line.startsWith('map ')) {
      const args = argumentsOf(line);
      const [verb, action, targetId] = args;
      if (verb !== 'map') throw new Error('无效星图命令');
      if (action === 'add') {
        if (args.length !== 6 && args.length !== 7) throw new Error('用法：map add 编号 X Y Z [@时间]；表达式中的空格请用括号包围');
        const measurement = this.getMeasurement();
        let time = measurement?.time ?? this.getTime();
        if (args.length === 7) {
          if (!args[6].startsWith('@') || args[6].length < 2) throw new Error('显式时间须使用 @时间，例如 @10');
          time = this.calculator.evaluate(args[6].slice(1));
        }
        const position = args.slice(3, 6).map(value => this.calculator.evaluate(value));
        const associated = measurement?.time === time ? measurement : null;
        this.records.add({targetId, time, position, measurement: associated});
        return `已记录 ${targetId} · t = ${format(time)} s · (${position.map(format).join(', ')}) m${associated ? ' · 已关联原始测量' : ' · 手工记录'}`;
      }
      if (action === 'bind') {
        if (args.length !== 6) throw new Error('用法：map bind 编号 x函数 y函数 z函数');
        for (const name of args.slice(3)) if (!this.calculator.functions.has(name)) throw new Error(`请先定义时间函数：${name}(t)`);
        this.records.bind(targetId, {x: args[3], y: args[4], z: args[5]});
        return `已将 ${targetId} 的预测绑定到 ${args.slice(3).map(name => `${name}(t)`).join(' / ')}；结果仅由你的公式决定`;
      }
      if (action === 'unbind') {
        if (args.length !== 3) throw new Error('用法：map unbind 编号');
        this.records.unbind(targetId); return `已取消 ${targetId} 的预测绑定`;
      }
      throw new Error('未知星图命令，输入 help 查看帮助');
    }
    const result = this.calculator.execute(line);
    if (result.type === 'function') return `已定义 ${result.name}(t) = ${result.expression}`;
    if (result.type === 'assignment') return `${result.name} = ${format(result.value)}`;
    return format(result.value);
  }
}
