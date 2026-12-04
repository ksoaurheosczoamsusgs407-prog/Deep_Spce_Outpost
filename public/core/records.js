import {finiteNumber} from './expression.js';

export function validateTargetId(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/.test(id)) {
    throw new Error('目标编号只能包含字母、数字、下划线和短横线，长度 1–32');
  }
  return id;
}

function validTime(value) {
  finiteNumber(value);
  if (value < 0) throw new Error('观测时间不能小于零');
  return value;
}

function validPosition(position) {
  if (!Array.isArray(position) || position.length !== 3) throw new Error('坐标须包含 X、Y、Z 三个数值');
  return position.map(finiteNumber);
}

function cloneMeasurement(measurement, time) {
  if (measurement == null) return null;
  if (typeof measurement !== 'object' || measurement.time !== time) throw new Error('测量快照与记录时间不一致');
  const result = {time: validTime(measurement.time)};
  for (const key of ['azimuth', 'elevation', 'zeroAzimuth', 'zeroElevation', 'displayAzimuth', 'displayElevation', 'distance']) {
    result[key] = finiteNumber(measurement[key]);
  }
  if (result.distance < 0) throw new Error('测量距离不能小于零');
  if (typeof measurement.id === 'string') result.id = measurement.id.slice(0, 100);
  return Object.freeze(result);
}

function cloneTarget(target) {
  return {...target, binding: target.binding ? {...target.binding} : null,
    records: target.records.map(record => ({...record, position: [...record.position], measurement: record.measurement ? {...record.measurement} : null}))};
}

export class PlayerRecords {
  constructor() { this.targets = new Map(); this.nextId = 1; }

  getTargets() { return [...this.targets.values()].map(cloneTarget); }

  _target(targetId, create = false) {
    validateTargetId(targetId);
    if (!this.targets.has(targetId)) {
      if (!create) throw new Error(`星图中不存在目标：${targetId}`);
      if (this.targets.size >= 32) throw new Error('标记目标数量达到上限 32');
      this.targets.set(targetId, {id: targetId, records: [], connected: false, binding: null});
    }
    return this.targets.get(targetId);
  }

  add({targetId, time, position, measurement = null}) {
    validateTargetId(targetId);
    validTime(time);
    const coords = validPosition(position);
    const snapshot = cloneMeasurement(measurement, time);
    const count = [...this.targets.values()].reduce((sum, t) => sum + t.records.length, 0);
    if (count >= 1000) throw new Error('历史记录达到上限 1000');
    const target = this._target(targetId, true);
    const record = {id: `r${this.nextId++}`, targetId, time, position: coords, measurement: snapshot};
    target.records.push(record);
    target.records.sort((a, b) => a.time - b.time);
    return {...record, position: [...coords], measurement: snapshot ? {...snapshot} : null};
  }

  _find(id) {
    for (const target of this.targets.values()) {
      const record = target.records.find(r => r.id === id);
      if (record) return {target, record};
    }
    throw new Error('找不到该条观测记录');
  }

  update(recordId, patch) {
    const {target, record} = this._find(recordId);
    const time = patch.time === undefined ? record.time : validTime(patch.time);
    const position = patch.position === undefined ? [...record.position] : validPosition(patch.position);
    const targetId = patch.targetId === undefined ? record.targetId : validateTargetId(patch.targetId);
    const destination = this._target(targetId, true);
    const updated = {...record, targetId, time, position, measurement: time === record.time ? record.measurement : null};
    target.records.splice(target.records.indexOf(record), 1);
    destination.records.push(updated);
    destination.records.sort((a, b) => a.time - b.time);
    return {...updated, position: [...position], measurement: updated.measurement ? {...updated.measurement} : null};
  }

  remove(recordId) {
    const {target, record} = this._find(recordId);
    target.records.splice(target.records.indexOf(record), 1);
  }

  deleteTarget(targetId) {
    this._target(targetId);
    this.targets.delete(targetId);
  }

  setConnected(targetId, value) {
    if (typeof value !== 'boolean') throw new Error('连接状态必须为布尔值');
    this._target(targetId).connected = value;
  }

  bind(targetId, binding) {
    if (!binding || !['x', 'y', 'z'].every(axis => typeof binding[axis] === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(binding[axis]))) {
      throw new Error('请分别指定 X、Y、Z 的时间函数名');
    }
    this._target(targetId).binding = {x: binding.x, y: binding.y, z: binding.z};
  }

  unbind(targetId) { this._target(targetId).binding = null; }

  serialize() { return {version: 1, nextId: this.nextId, targets: this.getTargets()}; }

  restore(data) {
    if (!data || data.version !== 1 || !Array.isArray(data.targets) || data.targets.length > 32) throw new Error('星图存档格式无效');
    const candidate = new PlayerRecords();
    const ids = new Set();
    let highestId = 0;
    for (const target of data.targets) {
      if (!target || !Array.isArray(target.records) || candidate.targets.has(target.id)) throw new Error('目标存档格式无效');
      candidate._target(target.id, true);
      for (const record of target.records) {
        if (!record || record.targetId !== target.id || typeof record.id !== 'string' || !/^r[1-9]\d{0,8}$/.test(record.id) || ids.has(record.id)) throw new Error('记录存档格式无效');
        const added = candidate.add(record);
        candidate._find(added.id).record.id = record.id;
        ids.add(record.id);
        highestId = Math.max(highestId, Number(record.id.slice(1)));
        candidate.nextId = highestId + 1;
      }
      candidate.setConnected(target.id, target.connected);
      if (target.binding !== null) candidate.bind(target.id, target.binding);
    }
    candidate.nextId = highestId + 1;
    this.targets = candidate.targets;
    this.nextId = candidate.nextId;
  }
}
