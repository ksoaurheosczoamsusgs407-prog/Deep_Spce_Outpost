/**
 * Player-built station-centred map. This module intentionally has no world or
 * sensor dependency: historical records and player formulas are its only data.
 * Camera rotation changes the view, never the fixed X/Y/Z reference axes.
 */
const TAU = Math.PI * 2;
const CYAN = '#79d5dc';
const AMBER = '#e9b66e';
const FONT = '12px ui-monospace, SFMono-Regular, Consolas, monospace';

export function projectPoint(position, yaw, pitch) {
  const [x, y, z] = position;
  const sy = Math.sin(yaw), cy = Math.cos(yaw);
  const sp = Math.sin(pitch), cp = Math.cos(pitch);
  return {
    x: -sy * x + cy * y,
    y: -cy * sp * x - sy * sp * y + cp * z,
    depth: cy * cp * x + sy * cp * y + sp * z,
  };
}

/** Only explicitly bound player functions can produce a predicted point. */
export function predictPosition(target, calculator, time) {
  if (!target?.binding) return null;
  if (!Number.isFinite(time) || time < 0) throw new Error('预测时刻必须是非负有限数');
  const position = ['x', 'y', 'z'].map(axis => calculator.evaluateFunction(target.binding[axis], time));
  if (position.some(value => !Number.isFinite(value))) throw new Error('公式结果不是有限坐标');
  return position;
}

function niceStep(value) {
  const exponent = 10 ** Math.floor(Math.log10(Math.max(value, 1e-12)));
  const fraction = value / exponent;
  return (fraction < 2 ? 1 : fraction < 5 ? 2 : 5) * exponent;
}

function labelNumber(value) {
  if (Math.abs(value) >= 1e6 || (value !== 0 && Math.abs(value) < 0.01)) return value.toExponential(1);
  return Number(value.toFixed(2)).toLocaleString('en-US');
}

function finitePoint(point) {
  return Array.isArray(point) && point.length === 3 && point.every(Number.isFinite);
}

export class StarMap {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.targets = [];
    this.calculator = null;
    this.predictionTime = 0;
    this.selectedTargetId = null;
    this.error = '';
    this.yaw = Math.PI / 4;
    this.pitch = 0.48;
    this.extent = 10000;
    this.zoom = 1;
    this.hasFramedRecords = false;
    this.drag = null;
    this.width = 1;
    this.height = 1;
    this.destroyed = false;
    this.canvas.style.touchAction = 'none';
    if (!this.canvas.hasAttribute('tabindex')) this.canvas.tabIndex = 0;
    if (!this.canvas.hasAttribute('aria-label')) {
      this.canvas.setAttribute('aria-label', '三维星图：拖动旋转，滚轮或加减键缩放；仅显示手工记录与玩家公式');
    }
    this.listeners = {
      pointerdown: event => {
        if (event.button !== 0) return;
        this.drag = { x: event.clientX, y: event.clientY, id: event.pointerId };
        this.canvas.setPointerCapture(event.pointerId);
        this.canvas.style.cursor = 'grabbing';
      },
      pointermove: event => {
        if (!this.drag || this.drag.id !== event.pointerId) return;
        this.yaw = (this.yaw - (event.clientX - this.drag.x) * 0.008) % TAU;
        this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch + (event.clientY - this.drag.y) * 0.008));
        this.drag.x = event.clientX;
        this.drag.y = event.clientY;
        this.draw();
      },
      pointerup: () => this.endDrag(),
      pointercancel: () => this.endDrag(),
      lostpointercapture: () => this.endDrag(),
      wheel: event => {
        event.preventDefault();
        this.zoomBy(Math.exp(Math.max(-1, Math.min(1, -event.deltaY * 0.001))));
      },
      keydown: event => {
        if (['+', '=', '-', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home'].includes(event.key)) {
          event.preventDefault();
          if (event.key === '+' || event.key === '=') this.zoomBy(1.2);
          else if (event.key === '-') this.zoomBy(1 / 1.2);
          else if (event.key === 'Home') this.resetView();
          else {
            this.yaw += event.key === 'ArrowLeft' ? 0.1 : event.key === 'ArrowRight' ? -0.1 : 0;
            this.pitch = Math.max(-1.45, Math.min(1.45,
              this.pitch + (event.key === 'ArrowUp' ? -0.1 : event.key === 'ArrowDown' ? 0.1 : 0)));
            this.draw();
          }
        }
      },
    };
    for (const [event, handler] of Object.entries(this.listeners)) {
      canvas.addEventListener(event, handler, event === 'wheel' ? { passive: false } : undefined);
    }
    this.canvas.style.cursor = 'grab';
    this.resizeObserver = new ResizeObserver(() => this.draw());
    this.resizeObserver.observe(canvas);
    this.draw();
  }

  endDrag() {
    this.drag = null;
    this.canvas.style.cursor = 'grab';
  }

  setData(targets, calculator, predictionTime, selectedTargetId) {
    this.targets = targets ?? [];
    this.calculator = calculator;
    this.predictionTime = predictionTime;
    this.selectedTargetId = selectedTargetId;
    const hasRecords = this.targets.some(target => target.records?.length);
    if (hasRecords && !this.hasFramedRecords) this.fitRecords();
    if (!hasRecords) this.hasFramedRecords = false;
    this.draw();
  }

  fitRecords() {
    const points = this.targets.flatMap(target => target.records.map(record => record.position)).filter(finitePoint);
    this.extent = Math.max(100, ...points.map(point => Math.hypot(...point))) * 1.25;
    this.zoom = 1;
    this.hasFramedRecords = points.length > 0;
  }

  resetView() {
    this.yaw = Math.PI / 4;
    this.pitch = 0.48;
    this.fitRecords();
    if (!this.hasFramedRecords) this.extent = 10000;
    this.draw();
  }

  zoomBy(factor) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    this.zoom = Math.max(0.001, Math.min(1000, this.zoom * factor));
    this.draw();
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, bounds.width);
    this.height = Math.max(1, bounds.height);
    const ratio = Math.min(globalThis.devicePixelRatio || 1, 3);
    const width = Math.round(this.width * ratio), height = Math.round(this.height * ratio);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  screen(position) {
    const point = projectPoint(position, this.yaw, this.pitch);
    const scale = Math.min(this.width, this.height) * 0.34 / this.extent * this.zoom;
    return { x: this.width * 0.5 + point.x * scale, y: this.height * 0.53 - point.y * scale, depth: point.depth };
  }

  line(points, color, dash = [], width = 1) {
    if (points.length < 2) return;
    const ctx = this.context;
    ctx.beginPath();
    points.forEach((point, index) => {
      const { x, y } = this.screen(point);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Keep nearby historical observations readable without moving the plotted points.
  label(text, x, y, color) {
    const ctx = this.context;
    ctx.font = FONT;
    const width = Math.min(ctx.measureText(text).width, this.width - 24);
    const left = Math.max(12, Math.min(this.width - width - 12, x));
    for (let attempt = 0; attempt < 25; attempt++) {
      const offset = attempt === 0 ? 0 : Math.ceil(attempt / 2) * 20 * (attempt % 2 ? -1 : 1);
      const baseline = Math.max(76, Math.min(this.height - 74, y + offset));
      const box = { x: left, y: baseline - 13, width, height: 16 };
      if (this.labels.some(other => box.x < other.x + other.width + 5 && box.x + width + 5 > other.x && box.y < other.y + other.height + 4 && box.y + box.height + 4 > other.y)) continue;
      this.labels.push(box);
      if (Math.abs(baseline - y) > 5) {
        ctx.strokeStyle = '#486374';
        ctx.lineWidth = 0.6;
        ctx.beginPath(); ctx.moveTo(x - 5, y + 5); ctx.lineTo(left - 3, baseline - 4); ctx.stroke();
      }
      ctx.fillStyle = color;
      ctx.fillText(text, left, baseline, width);
      return;
    }
    // Dense records remain available in the exact numeric record list.
  }

  drawAxes() {
    const ctx = this.context;
    const radius = this.extent / this.zoom;
    const step = niceStep(radius / 4);
    const limit = Math.ceil(radius / step) * step;
    // Fixed XY reference plane. Rotation is a camera operation only.
    for (let value = -limit; value <= limit + step * 0.01; value += step) {
      this.line([[value, -limit, 0], [value, limit, 0]], '#152d3c');
      this.line([[-limit, value, 0], [limit, value, 0]], '#152d3c');
    }
    const axes = [
      { index: 0, text: 'X · 前', color: '#698c99' },
      { index: 1, text: 'Y · 右', color: '#5e8c99' },
      { index: 2, text: 'Z · 上', color: '#6f9eaa' },
    ];
    ctx.font = FONT;
    for (const axis of axes) {
      const negative = [0, 0, 0], positive = [0, 0, 0];
      negative[axis.index] = -limit;
      positive[axis.index] = limit;
      this.line([negative, [0, 0, 0]], '#345260', [3, 5]);
      this.line([[0, 0, 0], positive], axis.color);
      const end = this.screen(positive);
      ctx.fillStyle = axis.color;
      ctx.fillText(axis.text, end.x + 8, end.y + 3);
    }
    const origin = this.screen([0, 0, 0]);
    ctx.fillStyle = '#d5e6eb';
    ctx.fillRect(origin.x - 3, origin.y - 3, 6, 6);
    this.label('观测站 · 原点', origin.x + 10, origin.y + 30, '#d5e6eb');
    ctx.fillStyle = '#7b98a5';
    ctx.fillText(`网格 ${labelNumber(step)} m · 固定坐标轴`, 16, this.height - 52);
  }

  drawHistory() {
    const ctx = this.context;
    const pointLabels = [];
    for (const target of this.targets) {
      const selected = !this.selectedTargetId || target.id === this.selectedTargetId;
      const records = [...(target.records ?? [])].filter(record => finitePoint(record.position)).sort((a, b) => a.time - b.time);
      if (target.connected) this.line(records.map(record => record.position), selected ? '#487f8b' : '#314c58', [], 1.5);
      for (const record of records) pointLabels.push({ target, record, selected, screen: this.screen(record.position) });
    }
    // Painter ordering makes overlapping three-dimensional observations readable.
    pointLabels.sort((a, b) => a.screen.depth - b.screen.depth);
    for (const { target, record, selected, screen } of pointLabels) {
      if (screen.x < -50 || screen.y < -50 || screen.x > this.width + 50 || screen.y > this.height + 50) continue;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, selected ? 4.5 : 3.5, 0, TAU);
      ctx.fillStyle = selected ? CYAN : '#4d7781';
      ctx.fill();
      ctx.strokeStyle = '#0a1722';
      ctx.lineWidth = 2;
      ctx.stroke();
      if (selected) {
        ctx.font = FONT;
        ctx.fillStyle = '#b2d6dc';
        this.label(`${target.id} · ${labelNumber(record.time)} s`, screen.x + 9, screen.y - 9, '#b2d6dc');
      }
    }
  }

  drawPredictions() {
    const ctx = this.context;
    this.error = '';
    const errors = [];
    for (const target of this.targets) {
      if (!target.binding) continue;
      try {
        const selected = !this.selectedTargetId || target.id === this.selectedTargetId;
        const time = this.predictionTime;
        const current = predictPosition(target, this.calculator, time);
        const start = Math.max(0, time - 60), end = time + 60;
        const path = Array.from({ length: 61 }, (_, index) => predictPosition(target, this.calculator, start + (end - start) * index / 60));
        this.line(path, selected ? AMBER : '#806a4a', [6, 6], 1.5);
        const point = this.screen(current);
        ctx.strokeStyle = selected ? AMBER : '#806a4a';
        ctx.beginPath();
        ctx.moveTo(point.x, point.y - 6);
        ctx.lineTo(point.x + 6, point.y);
        ctx.lineTo(point.x, point.y + 6);
        ctx.lineTo(point.x - 6, point.y);
        ctx.closePath();
        ctx.lineWidth = 1.5;
        ctx.stroke();
        if (selected) {
          ctx.fillStyle = AMBER;
          ctx.font = FONT;
          this.label(`预测 · ${labelNumber(time)} s`, point.x + 11, point.y + 18, AMBER);
        }
      } catch (error) {
        errors.push(`${target.id}：${error.message}`);
      }
    }
    this.error = errors.join('；');
    if (this.error) {
      ctx.font = FONT;
      ctx.fillStyle = '#eeac92';
      ctx.fillText(`公式无法求值：${this.error}`, 16, 76, this.width - 32);
    }
  }

  draw() {
    if (this.destroyed || !this.context) return;
    this.resize();
    const ctx = this.context;
    this.labels = [];
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = '#091520';
    ctx.fillRect(0, 0, this.width, this.height);
    this.drawAxes();
    this.drawPredictions();
    this.drawHistory();
    ctx.font = FONT;
    ctx.fillStyle = '#7b98a5';
    ctx.fillText('历史站心坐标 · 非实时位置', 16, 53);
    if (!this.targets.some(target => target.records?.length)) {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#a4bdc8';
      ctx.font = '14px system-ui, sans-serif';
      ctx.fillText('尚无观测记录', this.width / 2, this.height * 0.28);
      ctx.fillStyle = '#6b8999';
      ctx.font = FONT;
      ctx.fillText('计算坐标后手工记录，逐步建立你的星图', this.width / 2, this.height * 0.28 + 25, this.width - 32);
      ctx.textAlign = 'left';
    }
  }

  destroy() {
    this.destroyed = true;
    this.resizeObserver.disconnect();
    for (const [event, handler] of Object.entries(this.listeners)) this.canvas.removeEventListener(event, handler);
  }
}
