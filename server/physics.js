/** Authoritative universe. This module is never served to the browser. */
export const DEFAULT_SCENARIO = Object.freeze({
  stationPosition: Object.freeze([0, 0, 0]),
  stationVelocity: Object.freeze([5, 3, 0]),
  targetPosition: Object.freeze([8000, 6000, 2000]),
  targetVelocity: Object.freeze([-15, -7, -5]),
});

export const TIME_RATES = Object.freeze([0.1, 1, 5, 20]);

function vector(value, label) {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite)) {
    throw new TypeError(`${label} must contain three finite numbers`);
  }
  return [...value];
}

export function createWorld(options = {}) {
  const config = { ...DEFAULT_SCENARIO, ...options };
  return {
    station: {
      initialPosition: vector(config.stationPosition, 'stationPosition'),
      velocity: vector(config.stationVelocity, 'stationVelocity'),
    },
    target: {
      initialPosition: vector(config.targetPosition, 'targetPosition'),
      velocity: vector(config.targetVelocity, 'targetVelocity'),
    },
  };
}

export function positionAt(body, time) {
  if (!Number.isFinite(time) || time < 0) throw new RangeError('Invalid simulation time');
  return body.initialPosition.map((position, i) => position + body.velocity[i] * time);
}

/** Private snapshot in the common fixed reference frame. */
export function snapshot(world, time) {
  const stationPosition = positionAt(world.station, time);
  const attached = world.capturedAt != null && time >= world.capturedAt;
  const targetPosition = attached
    ? stationPosition.map((value, i) => value + world.attachmentOffset[i])
    : positionAt(world.target, time);
  return {
    time,
    stationPosition,
    targetPosition,
    relativePosition: targetPosition.map((position, i) => position - stationPosition[i]),
    relativeVelocity: attached ? [0, 0, 0] : world.target.velocity.map((velocity, i) => velocity - world.station.velocity[i]),
  };
}

/** Integrates elapsed wall time at the previous rate before changing controls. */
export class SimulationClock {
  constructor(now = () => performance.now()) {
    this.now = now;
    this.lastWallTime = now();
    this.time = 0;
    this.paused = false;
    this.rate = 1;
  }

  settle() {
    const current = this.now();
    if (!Number.isFinite(current) || current < this.lastWallTime) {
      throw new Error('Monotonic clock moved backwards');
    }
    if (!this.paused) this.time += ((current - this.lastWallTime) / 1000) * this.rate;
    this.lastWallTime = current;
    return this.time;
  }

  configure({ paused, rate } = {}) {
    if (paused !== undefined && typeof paused !== 'boolean') {
      throw new TypeError('暂停状态必须为布尔值');
    }
    if (rate !== undefined && !TIME_RATES.includes(rate)) {
      throw new RangeError('时间倍率仅支持 0.1、1、5、20');
    }
    this.settle();
    if (paused !== undefined) this.paused = paused;
    if (rate !== undefined) this.rate = rate;
  }
}
