import { snapshot } from './physics.js';

export const LIMITS = Object.freeze({ range: 2200, maxSpeed: 25 });

// A station-mounted device samples the physical world only when fired.
export function fireCapture(world, time) {
  if (world.capturedAt != null) return;
  const { relativePosition, relativeVelocity } = snapshot(world, time);
  if (Math.hypot(...relativePosition) > LIMITS.range) throw new RangeError('捕获器未能接触目标：目标在作用范围外。请核对预测与模拟时间。');
  if (Math.hypot(...relativeVelocity) > LIMITS.maxSpeed) throw new RangeError('相对速度超过设备上限，捕获失败。');
  world.capturedAt = time;
  world.attachmentOffset = relativePosition;
}
