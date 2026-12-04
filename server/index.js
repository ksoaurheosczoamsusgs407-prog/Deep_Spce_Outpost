import http from 'node:http';
import { fireCapture, LIMITS } from './capture.js';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorld, SimulationClock } from './physics.js';
import { createAim, setAim, zeroAim, aimReadout, observe, measure, MeasurementError } from './sensors.js';

const PUBLIC_ROOT = fileURLToPath(new URL('../public/', import.meta.url));
const SESSION_TTL = 6 * 60 * 60 * 1000;
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon',
};

function newSession(now, scenarioOptions) {
  return {
    scenarioId: randomUUID(), world: createWorld(scenarioOptions),
    clock: new SimulationClock(now), aim: createAim(), measurementCount: 0,
    lastSeen: now(),
  };
}

export function publicState(session) {
  const { time, paused, rate } = session.clock;
  return {
    scenarioId: session.scenarioId,
    time, paused, rate,
    capture: { ...LIMITS, capturedAt: session.world.capturedAt ?? null },
    stationVelocity: [...session.world.station.velocity],
    aim: aimReadout(session.aim),
    view: observe(session.world, time, session.aim),
  };
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function readJson(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
    throw new HttpError(415, '请使用 application/json 请求体');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16384) throw new HttpError(413, '请求体超过 16 KB');
    chunks.push(chunk);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  catch { throw new HttpError(400, '请求体不是有效 JSON'); }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new HttpError(400, '请求体必须为对象');
  }
  return data;
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

/** Injectable monotonic time makes API/time behavior deterministic in tests.
 * Replace the session repository/world adapter here for a future engine backend.
 */
export function createServer({ now = () => performance.now(), scenarioOptions = {} } = {}) {
  const sessions = new Map();
  return http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        const allowedPost = ['/api/aim', '/api/zero', '/api/measure', '/api/time', '/api/reset', '/api/capture'];
        if (url.pathname !== '/api/state' && !allowedPost.includes(url.pathname)) {
          throw new HttpError(404, '未知接口');
        }
        if ((url.pathname === '/api/state' && req.method !== 'GET') ||
            (url.pathname !== '/api/state' && req.method !== 'POST')) {
          throw new HttpError(405, '此接口不支持该请求方法');
        }
        if (req.method === 'POST' && req.headers.origin) {
          let origin;
          try { origin = new URL(req.headers.origin); }
          catch { throw new HttpError(403, '无效来源'); }
          if (origin.host !== req.headers.host) throw new HttpError(403, '不允许跨站修改模拟状态');
        }
        const body = req.method === 'POST' ? await readJson(req) : {};
        const wallTime = now();
        for (const [id, session] of sessions) {
          if (wallTime - session.lastSeen > SESSION_TTL) sessions.delete(id);
        }
        const cookieId = /(?:^|;\s*)outpost_session=([a-f0-9-]{36})(?:;|$)/i.exec(req.headers.cookie || '')?.[1];
        let sessionId = cookieId;
        let session = sessions.get(sessionId);
        if (!session) {
          if (sessions.size >= 256) throw new HttpError(503, '原型会话容量已满，请稍后再试');
          sessionId = randomUUID();
          session = newSession(now, scenarioOptions);
          sessions.set(sessionId, session);
          res.setHeader('Set-Cookie', `outpost_session=${sessionId}; Path=/; HttpOnly; SameSite=Strict${process.env.COOKIE_SECURE === '1' ? '; Secure' : ''}`);
        }
        session.lastSeen = wallTime;
        session.clock.settle();
        switch (url.pathname) {
          case '/api/capture': fireCapture(session.world, session.clock.time); break;
          case '/api/aim': setAim(session.aim, body); break;
          case '/api/zero': zeroAim(session.aim, body.axis); break;
          case '/api/time': session.clock.configure(body); break;
          case '/api/reset':
            session = newSession(now, scenarioOptions);
            sessions.set(sessionId, session);
            break;
          case '/api/measure': {
            const id = `M-${String(session.measurementCount + 1).padStart(4, '0')}`;
            const result = measure(session.world, session.clock.time, session.aim, id);
            session.measurementCount += 1;
            json(res, 200, result);
            return;
          }
        }
        json(res, 200, publicState(session));
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, '此路径仅支持 GET / HEAD');
      let pathname;
      try { pathname = decodeURIComponent(url.pathname); }
      catch { throw new HttpError(400, '路径编码错误'); }
      if (pathname.includes('\\') || pathname.includes('\0')) throw new HttpError(404, '文件不存在');
      const filename = path.resolve(PUBLIC_ROOT, `.${pathname === '/' ? '/index.html' : pathname}`);
      if (!filename.startsWith(path.resolve(PUBLIC_ROOT) + path.sep) || pathname.split('/').some(segment => segment.startsWith('.'))) {
        throw new HttpError(404, '文件不存在');
      }
      const mime = MIME_TYPES[path.extname(filename)];
      if (!mime) throw new HttpError(404, '文件不存在');
      let contents;
      try { contents = await readFile(filename); }
      catch { throw new HttpError(404, '文件不存在'); }
      res.writeHead(200, { 'Content-Type': mime, 'Content-Length': contents.length });
      res.end(req.method === 'HEAD' ? undefined : contents);
    } catch (error) {
      if (res.headersSent) { res.end(); return; }
      const status = error.status || (error instanceof MeasurementError ? 422 : error instanceof TypeError || error instanceof RangeError ? 400 : 500);
      if (status === 500) console.error(error);
      json(res, status, { error: status === 500 ? '模拟服务内部错误' : error.message });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 3000);
  const server = createServer();
  server.listen(port, host, () => console.log(`深空前哨 V0.31: http://${host}:${port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
}
