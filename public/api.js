// The UI consumes observations only; physics and sensor truth stay on the server.
export class ObservationClient {
  async request(path, body) {
    const response = await fetch(`/api/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `请求失败：${response.status}`);
    return data;
  }
  state() { return this.request('state'); }
  aim(azimuth, elevation) { return this.request('aim', { azimuth, elevation }); }
  zero(axis) { return this.request('zero', { axis }); }
  measure() { return this.request('measure', {}); }
  time(value) { return this.request('time', value); }
  reset() { return this.request('reset', {}); }
}
