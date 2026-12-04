import { snapshot } from './physics.js';

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
export const SENSOR_CONFIG = Object.freeze({
  fov: 60,
  visibleRange: 30000,
  measurementRange: 20000,
  alignmentTolerance: 0.5,
  targetRadius: 30,
});

export function normalizeAzimuth(value) {
  return ((value % 360) + 360) % 360;
}

export function signedAngle(value) {
  return ((value + 180) % 360 + 360) % 360 - 180;
}

export function createAim() {
  return { azimuth: 30, elevation: 10, zeroAzimuth: 0, zeroElevation: 0 };
}

export function setAim(aim, input) {
  if (!Number.isFinite(input.azimuth) || !Number.isFinite(input.elevation)) {
    throw new TypeError('方位角和仰角必须是有限数字');
  }
  if (input.elevation < -90 || input.elevation > 90) {
    throw new RangeError('仰角范围为 -90° 至 90°');
  }
  aim.azimuth = normalizeAzimuth(input.azimuth);
  aim.elevation = input.elevation;
}

export function zeroAim(aim, axis) {
  if (!['azimuth', 'elevation', 'both', 'reset'].includes(axis)) {
    throw new TypeError('未知归零轴');
  }
  if (axis === 'azimuth' || axis === 'both') aim.zeroAzimuth = aim.azimuth;
  if (axis === 'elevation' || axis === 'both') aim.zeroElevation = aim.elevation;
  if (axis === 'reset') {
    aim.zeroAzimuth = 0;
    aim.zeroElevation = 0;
  }
}

export function aimReadout(aim) {
  return {
    ...aim,
    displayAzimuth: signedAngle(aim.azimuth - aim.zeroAzimuth),
    displayElevation: aim.elevation - aim.zeroElevation,
  };
}

const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);

function sensorSnapshot(world, time, aim) {
  const { relativePosition } = snapshot(world, time);
  const distance = Math.hypot(...relativePosition);
  const azimuth = normalizeAzimuth(Math.atan2(relativePosition[1], relativePosition[0]) * DEG);
  const elevation = Math.atan2(relativePosition[2], Math.hypot(relativePosition[0], relativePosition[1])) * DEG;
  const yaw = aim.azimuth * RAD;
  const pitch = aim.elevation * RAD;
  const forward = [Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)];
  const right = [-Math.sin(yaw), Math.cos(yaw), 0];
  const up = [-Math.sin(pitch) * Math.cos(yaw), -Math.sin(pitch) * Math.sin(yaw), Math.cos(pitch)];
  const depth = dot(relativePosition, forward);
  const halfFov = Math.tan((SENSOR_CONFIG.fov / 2) * RAD);
  const x = depth > 0 ? dot(relativePosition, right) / (depth * halfFov) : 0;
  const y = depth > 0 ? -dot(relativePosition, up) / (depth * halfFov) : 0;
  const visible = distance > 0 && distance <= SENSOR_CONFIG.visibleRange && depth > 0 && Math.abs(x) <= 1 && Math.abs(y) <= 1;
  const error = distance > 0 ? Math.acos(Math.max(-1, Math.min(1, depth / distance))) * DEG : Infinity;
  return { distance, azimuth, elevation, x, y, visible, error, depth, halfFov };
}

/** Only optical appearance leaves the server. No world coordinates or velocity. */
export function observe(world, time, aim) {
  const sensor = sensorSnapshot(world, time, aim);
  return {
    visible: sensor.visible,
    target: sensor.visible ? {
      x: sensor.x,
      y: sensor.y,
      radius: Math.max(0.018, Math.min(0.08, SENSOR_CONFIG.targetRadius / (sensor.depth * sensor.halfFov))),
    } : null,
    fov: SENSOR_CONFIG.fov,
    aligned: sensor.visible && sensor.error <= SENSOR_CONFIG.alignmentTolerance,
  };
}

export class MeasurementError extends Error {}

/** Successful range uses target-center bearing and distance from ONE snapshot.
 * Center bearing extraction within the manual 0.5° gate is a documented
 * prototype abstraction. It does not rotate the instrument or track the target.
 */
export function measure(world, time, aim, id = 'M-0001') {
  const sensor = sensorSnapshot(world, time, aim);
  if (!sensor.visible) throw new MeasurementError('视野内没有可测量的目标，请手动调整方向');
  if (sensor.distance > SENSOR_CONFIG.measurementRange) throw new MeasurementError('目标超出 20,000 m 测距范围');
  if (sensor.error > SENSOR_CONFIG.alignmentTolerance) throw new MeasurementError('准星尚未对准目标中心，请继续手动瞄准');
  return {
    id,
    time,
    azimuth: sensor.azimuth,
    elevation: sensor.elevation,
    zeroAzimuth: aim.zeroAzimuth,
    zeroElevation: aim.zeroElevation,
    displayAzimuth: signedAngle(sensor.azimuth - aim.zeroAzimuth),
    displayElevation: sensor.elevation - aim.zeroElevation,
    distance: sensor.distance,
  };
}
