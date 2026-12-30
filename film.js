/* film.js: the camera move and the turn of one find, one short H.264 film per find and screen shape.
   Frames 0..lean-1 = the camera leans in (60 a second), then 360 frames = one turn, one degree each, a key frame every 8.
   The browser's own video chip decodes them (WebCodecs); where that is missing, a hidden <video> plays the same file. */
const mod = (a, n) => ((a % n) + n) % n, TURN = 360, GOP = 8;
let index; const list = () => index ||= fetch('m/index.json?v=2').then(r => r.json());

export class Film {
  constructor(id, wide) { this.id = id; this.key = `${id}-${wide ? 'l' : 'p'}`; this.keep = wide ? 48 : 32; this.queue = []; this.bag = new Map(); this.asked = new Map(); this.at = 0; this.got = 0; this.phase = 'lean'; this.open = this.load().catch(e => { console.warn('film', e); this.dead = true; }); }
  async load() {
    const m = this.m = (await list())[this.key]; if (!m) return this.pictures(); this.lean = m.lean; this.w = m.w; this.h = m.h; let p = m.off; this.pos = m.sizes.map(s => (p += s) - s); this.url = `m/${this.key}.mp4?v=2`;
    const cfg = {codec: m.codec, codedWidth: m.w, codedHeight: m.h, description: Uint8Array.from(atob(m.desc), c => c.charCodeAt(0)), optimizeForLatency: true};
    this.chip = !location.search.includes('video') && 'VideoDecoder' in window && await VideoDecoder.isConfigSupported(cfg).then(r => r.supported, () => false);
    if (this.gone) return; if (!this.chip) return this.openVideo();
    this.data = new Uint8Array(p); this.cfg = cfg; this.start(); const r = await fetch(this.url); if (!r.ok) throw Error(r.status);
    if (r.body) { const rd = r.body.getReader(); for (;;) { const {done, value} = await rd.read(); if (done || this.gone) { if (this.gone) rd.cancel(); break; } this.data.set(value.subarray(0, Math.max(0, p - this.got)), this.got); this.got += value.length; this.feed(); } }
    else { this.data.set(new Uint8Array(await r.arrayBuffer()).subarray(0, p)); this.got = p; this.feed(); }
  }
  /* a find whose film is not made yet: 60 single pictures */
  pictures() { this.old = true; this.lean = 12; this.m = {w: this.w = 720, h: this.h = 720}; const g = this.im = Array.from({length: 60}, (_, i) => { const p = new Image(); p.src = `f/${this.id}/${String(i).padStart(2, '0')}.webp`; p.decode().then(() => { p.ok = true; if (i > 12) this.onpic?.(); }, () => 0); return p; });
    this.near = i => { for (let d = 0; d < 60; d++) for (const j of [i - d, i + d]) if (g[j]?.ok) return g[j]; };
    this.ready = async () => { const t = performance.now(); while (!g.slice(0, 13).every(p => p.ok) && performance.now() - t < 12000) await new Promise(r => setTimeout(r, 30)); };
    this.leanAt = x => { const i = Math.round(x * 12); this.k = x; return this.near(i); }; this.leaned = () => 0; this.look = () => 0; this.turnAt = a => { this.k = 1; return this.near(12 + mod(Math.round(a / 7.5), 48)); }; }
  has(i) { return this.got >= this.pos[i] + this.m.sizes[i]; }
  start() {
    this.next = 0; const d = this.dec = new VideoDecoder({output: f => this.out(f), error: e => { console.warn('film', e.message); if (!this.gone && d === this.dec) { this.chip = false; this.drop(); this.openVideo(); } }}); d.configure(this.cfg); }
  chunk(i, key) { return new EncodedVideoChunk({type: key ? 'key' : 'delta', timestamp: i * 1000, data: this.data.subarray(this.pos[i], this.pos[i] + this.m.sizes[i])}); }
  /* lean-in: pictures go straight from the chip to the screen; the chip waits by itself while a few are held */
  feed() { if (this.phase !== 'lean' || !this.chip) return; while (this.next < this.lean && this.has(this.next) && this.next - (this.queue[0]?.[0] ?? 0) < 16) { this.dec.decode(this.chunk(this.next, !this.next)); if (++this.next === this.lean) this.dec.flush().catch(() => 0); } }
  out(f) {
    const i = Math.round(f.timestamp / 1000); if (this.gone) return f.close();
    if (i < this.lean) { if (this.phase === 'lean') this.queue.push([i, f]); else f.close(); this.feed(); return; }
    const k = i - this.lean; createImageBitmap(f).then(b => { this.asked.delete(k); if (this.gone) return b.close(); this.bag.get(k)?.close(); this.bag.set(k, b); this.trim(); this.onpic?.(); }, () => this.asked.delete(k)).finally(() => f.close());
  }
  /* how many pictures from the start can be shown without waiting */
  async ready() { await this.open0(); if (this.old) return this.ready(); const t0 = performance.now(); while (!this.dead && performance.now() - t0 < 15000) { if (this.chip ? this.queue.length > 2 && this.has(Math.min(this.lean - 1, 60)) : this.v?.readyState > 2) return; await new Promise(r => setTimeout(r, 30)); } }
  async open0() { while (!this.m && !this.dead) await new Promise(r => setTimeout(r, 20)); }
  leanAt(x) { // x 0..1 of the way
    if (!this.chip) { this.k = Math.min(1, (this.v?.currentTime || 0) * 60 / this.lean); return this.v; } const n = x * this.lean + .01, q = this.queue; while (q.length > 1 && q[1][0] <= n) q.shift()[1].close(); this.feed(); this.k = (q[0]?.[0] ?? 0) / this.lean; return q[0]?.[1]; }
  leaned() { if (!this.chip) return this.toTurn(); this.phase = 'turn'; this.look(0, 0); }
  look(a, v) { // a = degrees, v = degrees per picture on the screen
    if (this.dead) return; if (!this.chip) return this.seek(a); this.at = a; if (this.phase !== 'turn' || this.dec.decodeQueueSize > 2 * GOP) return;
    const g0 = Math.floor(mod(a, TURN) / GOP), n = TURN / GOP, s = v < 0 ? -1 : 1, fast = Math.abs(v) > 5; let sent = false;
    for (const d of fast ? [0, s, 2 * s] : [0, s, -s]) { const g = mod(g0 + d, n), last = fast ? 1 : GOP; let miss = false; for (let i = 0; i < last; i++) { const k = g * GOP + i; if (!this.bag.has(k) && !this.asked.has(k)) miss = true; }
      if (!miss) continue; for (let i = 0; i < last; i++) { const k = g * GOP + i, f = this.lean + k; if (!this.has(f)) return; this.asked.set(k, 1); this.dec.decode(this.chunk(f, !i)); } sent = true; if (this.dec.decodeQueueSize > 2 * GOP) break; }
    if (sent) this.dec.flush().catch(() => 0);
  }
  trim() { if (this.bag.size <= this.keep) return; const far = k => { const d = mod(k - this.at, TURN); return Math.min(d, TURN - d); }; const all = [...this.bag.keys()].sort((a, b) => far(b) - far(a)); while (this.bag.size > this.keep) { const k = all.shift(); this.bag.get(k).close(); this.bag.delete(k); } }
  turnAt(a) { if (this.bag.size || !this.chip) this.k = 1; if (!this.chip) return this.v; let b = null, best = 1e9; for (const [k, p] of this.bag) { let d = mod(k - a, TURN); d = Math.min(d, TURN - d); if (d < best) { best = d; b = p; } } if (b) { if (this.queue.length) this.hush(); return this.last = b; } return this.queue.at(-1)?.[1]; }   // k = how far the camera has come in the picture that was handed out last
  hush() { this.queue.forEach(q => q[1].close()); this.queue = []; }
  /* without WebCodecs */
  openVideo() { const v = this.v = document.createElement('video'); v.muted = v.playsInline = true; v.preload = 'auto'; fetch(this.url).then(r => r.blob()).then(b => { if (this.gone) return; v.src = this.blob = URL.createObjectURL(b); v.load(); }).catch(() => { this.dead = true; }); v.addEventListener('seeked', () => { this.onpic?.(); if (this.goal != null && Math.abs(this.goal - v.currentTime) > .008) v.currentTime = this.goal; }); }
  play() { if (this.v) { this.v.currentTime = 0; this.v.playbackRate = 1; this.v.play().catch(() => 0); } }
  toTurn() { this.v?.pause(); this.seek(0); }
  seek(a) { const v = this.v; if (!v) return; this.goal = (this.lean + mod(Math.round(a), TURN) + .5) / 60; if (!v.seeking && v.readyState > 1 && Math.abs(this.goal - v.currentTime) > .008) v.currentTime = this.goal; }
  drop() { this.hush(); this.bag.forEach(b => b.close()); this.bag.clear(); this.asked.clear(); }
  close() { this.gone = true; this.drop(); try { this.dec?.close(); } catch {} if (this.v) { this.v.removeAttribute('src'); this.v.load(); URL.revokeObjectURL(this.blob); } this.data = null; }
}
