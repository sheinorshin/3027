/* sand.js: dry sand on a photo. It moves under a finger, slides, throws shadows and shows a find below. No libraries.

   import {Sand} from './sand.js'
   const s = new Sand(canvas, {maxDpr, wind:true, grains:250, brush:.21, power:1.75, reduced})      all options may be left out
   await s.load({dig, cover, height, poke})   addresses (or Blobs) of the files pack.py writes; call again for the next find
                                              (cover may be left out then); every load starts with untouched sand
   s.start(); s.stop(); s.resize()            size follows the canvas element by itself; resize() forces it
   await s.drawText('3027', '700 1em Georgia', {ms:1400, width:.8, y:.5})   grooves with ridges; font size is fitted to width (share of
                                              the screen); ms = how long the writing takes (0 = at once)
   await s.clear(1600)                        the wind takes the rest, up-left to down-right; afterwards the canvas shows exactly `dig`
   s.onProgress(p => ...)                     0..1, share of the visible part of the find that is uncovered
   s.onStroke(({id,x,y,speed,pressure,down}) => ...)   x,y in css pixels of the canvas, speed 0..1; once per frame and once with down:false
   s.touch(id, x, y, down, pressure)          the same as a finger, for demos and hints
   s.enabled = false                          fingers do nothing (drawText and clear still work)
   s.mode                                     'webgl2' or '2d' (weaker look, same callbacks);   s.destroy()

   Coordinates inside: u,v 0..1 over the square picture, v down. S = level of the sand top (1 = untouched), G = level of what lies below
   (ground about 0..0.2, find 0.2..0.88 + poke). Sand is seen where S > G. S may go MARGIN below G, so that the last film can vanish. */

const N = 320, TILE = 16, TN = N / TILE, MARGIN = .16;      // grid, tiles
const DEPTH = .05;                                          // thickness of the cover in picture widths
const SUNX = -.718, SUNY = -.696, SINE = .4226, COSE = .9063, RISE = .424;   // toward the sun in the picture (camera tilt included), height gained per length
const REPOSE = .6745 / N / DEPTH;                           // tan 34 degrees as level difference between neighbours
const WINDX = .76, WINDY = .65, GO = .16;                   // GO = width of the front of the last wind
const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { x = clamp((x - a) / (b - a)); return x * x * (3 - 2 * x); };

function rng(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/* tileable value noise, n x n, `cells` lumps across */
function lumps(n, cells, seed, out = new Float32Array(n * n), amp = 1) {
  const r = rng(seed), g = Float32Array.from({length: cells * cells}, r), k = cells / n;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const fx = x * k, fy = y * k, ix = fx | 0, iy = fy | 0, jx = (ix + 1) % cells, jy = (iy + 1) % cells; let u = fx - ix, v = fy - iy; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    out[y * n + x] += amp * ((g[iy * cells + ix] * (1 - u) + g[iy * cells + jx] * u) * (1 - v) + (g[jy * cells + ix] * (1 - u) + g[jy * cells + jx] * u) * v);
  }
  return out;
}

/* ---------------------------------------------------------------- the sand itself, no drawing */
class Field {
  constructor() {
    const n = N * N; this.S = new Float32Array(n).fill(1); this.G = new Float32Array(n); this.F = new Float32Array(n).fill(-MARGIN); this.W = new Float32Array(n); this.B = new Float32Array(n); this.M = new Uint8Array(n);
    this.act = new Uint8Array(TN * TN); this.wet = new Uint8Array(TN * TN); this.noise = lumps(N, 80, 5, lumps(N, 160, 6, undefined, .55), .45);
    this.box = null; this.shape = true; this.view = [0, 0, N, N]; this.touchBox(0, 0, N, N);
  }
  reset() { this.S.fill(1); this.W.fill(0); this.B.fill(0); this.act.fill(0); this.wet.fill(0); this.shape = true; this.touchBox(0, 0, N, N); }
  /* raw height picture (R, G, B arrays 0..1, size n) -> levels */
  ground(R, Mk, span, n, poke) {
    let lo = 1, hi = 0, gl = 1, gh = 0; const s = [], f = [];
    for (let i = 0; i < n * n; i += 3) (Mk[i] > .5 ? f : s).push(R[i]);
    s.sort((a, b) => a - b); f.sort((a, b) => a - b);
    gl = s[s.length * .02 | 0] || 0; gh = Math.max(s[s.length * .98 | 0] || 0, gl + .02); if (f.length) { lo = f[f.length * .02 | 0]; hi = Math.max(f[f.length * .995 | 0], lo + .02); } else { lo = gl; hi = 1; }
    const lev = (h, m) => { const a = .16 * clamp((h - gl) / (gh - gl), 0, 1.6), b = .36 + (.50 + poke) * Math.pow(clamp((h - lo) / (hi - lo), 0, 1.02), .85); return a + (b - a) * smooth(.25, .75, m); };
    const L = new Float32Array(n * n); for (let i = 0; i < n * n; i++) L[i] = lev(R[i], Mk[i]);
    const m = n * 2, h = this.hi = new Float32Array(m * m * 4), wt = [[.28125, .6875, .03125], [.03125, .6875, .28125]];      // twice as fine through a spline: no stairs at the rim
    for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) { const wx = wt[x & 1], wy = wt[y & 1], X = x >> 1, Y = y >> 1; let a = 0, b = 0, c = 0; for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) { const k = clamp(Y + j - 1, 0, n - 1) * n + clamp(X + i - 1, 0, n - 1), w = wx[i] * wy[j]; a += L[k] * w; b += R[k] * w; c += Mk[k] * w; } const q = (y * m + x) * 4; h[q] = a; h[q + 1] = b; h[q + 2] = c; }
    this.hn = n = m;                                                          // R level, G real height, B find
    this.real = {ground: s[s.length >> 1] || 0, top: hi, z: span * 3 / 5};    // picture is 5 world units wide
    const k = n / N, G = this.G, F = this.F, H = this.hi;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const X = Math.min(n - 1, (x + .5) * k | 0), Y = Math.min(n - 1, (y + .5) * k | 0), j = (Y * n + X) * 4; G[y * N + x] = H[j]; this.M[y * N + x] = H[j + 2] > .5 ? 1 : 0; }
    const T = new Float32Array(N * N);                                       // floor = lowest of 5 x 5, so that no thread of sand stays at the foot of the find
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let m = 9; for (let i = -2; i < 3; i++) m = Math.min(m, G[y * N + clamp(x + i, 0, N - 1)]); T[y * N + x] = m; }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let m = 9; for (let i = -2; i < 3; i++) m = Math.min(m, T[clamp(y + i, 0, N - 1) * N + x]); F[y * N + x] = m - MARGIN; }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) H[(y * n + x) * 4 + 3] = F[Math.min(N - 1, (y + .5) / k | 0) * N + Math.min(N - 1, (x + .5) / k | 0)];      // for the last wind, which the graphics chip does alone
  }
  touchBox(x0, y0, x1, y1) { x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(N, x1); y1 = Math.min(N, y1); const b = this.box; this.box = b ? [Math.min(b[0], x0), Math.min(b[1], y0), Math.max(b[2], x1), Math.max(b[3], y1)] : [x0, y0, x1, y1]; }
  wake(x0, y0, x1, y1, n = 6) { for (let y = Math.max(0, y0 / TILE | 0); y <= Math.min(TN - 1, y1 / TILE | 0); y++) for (let x = Math.max(0, x0 / TILE | 0); x <= Math.min(TN - 1, x1 / TILE | 0); x++) { const i = y * TN + x; if (this.act[i] < n) this.act[i] = n; } }

  /* one print of the finger: px,py,r in cells, dx,dy direction, step in cells. Returns the sand taken (0 = nothing there) */
  stamp(px, py, r, dx, dy, step, force, bristle) {
    const {S, G, F, W, B, noise} = this, R = r * 1.62, x0 = Math.max(1, px - R | 0), x1 = Math.min(N - 2, px + R + 1 | 0), y0 = Math.max(1, py - R | 0), y1 = Math.min(N - 2, py + R + 1 | 0);
    if (x1 <= x0 || y1 <= y0) return 0;
    const ir = 1 / r, k = force * step * ir; let mass = 0, sum = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0, i = y * N + x0; x <= x1; x++, i++) {
      const X = (x - px) * ir, Y = (y - py) * ir, q = Math.sqrt(X * X + Y * Y) * (.9 + .2 * noise[i]);
      if (q < 1) {
        const f = (1 - q * q), side = X * -dy + Y * dx, b = bristle[(side + 1.2) * 13 | 0], s = S[i]; let c = s - G[i], d = k * f * f * b;
        if (c <= 0) d *= .3; else { d *= 1 + 1.5 * (1 - s); if (c < .2) d *= 1.7; } if (s - d < F[i]) d = s - F[i];
        if (d > 0) { S[i] = s - d; if (c > 0) { const t = d < c ? d : c; mass += t; W[i] = Math.min(1, W[i] + t * 2.4 * (1.05 - s + .25)); } B[i] = Math.min(1, B[i] + d * 9); }
      } else if (q < 1.6) { const a = X * dx + Y * dy; if (a > -.7) { const e = q - 1.16; sum += Math.exp(-e * e * 22) * (.35 + noise[i]) * (a > .5 ? .7 : 1); } }
    }
    if (mass > 0 && sum > 0) {
      const put = mass * .44 / sum;
      for (let y = y0; y <= y1; y++) for (let x = x0, i = y * N + x0; x <= x1; x++, i++) {
        const X = (x - px) * ir, Y = (y - py) * ir, q = Math.sqrt(X * X + Y * Y) * (.9 + .2 * noise[i]); if (q < 1 || q >= 1.6) continue;
        const a = X * dx + Y * dy; if (a <= -.7) continue; const e = q - 1.16, h = put * Math.exp(-e * e * 22) * (.35 + noise[i]) * (a > .5 ? .7 : 1);
        if (S[i] < G[i] && this.M[i]) continue;                               // what is free stays free: only dust falls on the find
        S[i] += h; B[i] = Math.min(1, B[i] + h * 14);
      }
    }
    this.shape = true; this.wake(x0 - 2, y0 - 2, x1 + 2, y1 + 2); this.touchBox(x0, y0, x1 + 1, y1 + 1);
    for (let y = y0 / TILE | 0; y <= (y1 / TILE | 0); y++) for (let x = x0 / TILE | 0; x <= (x1 / TILE | 0); x++) this.wet[y * TN + x] = 1;
    return mass;
  }
  /* sand steeper than its angle of rest slides; true while something still moves */
  slide(times) {
    const {S, G, B, act, noise} = this; let any = false;
    for (let it = 0; it < times; it++) {
      const diag = it & 1, th0 = diag ? REPOSE * 1.414 : REPOSE, n1 = diag ? N + 1 : 1, n2 = diag ? N - 1 : N;
      for (let ty = 0; ty < TN; ty++) for (let tx = 0; tx < TN; tx++) {
        const t = ty * TN + tx; if (!act[t]) continue; let moved = 0;
        const x0 = Math.max(1, tx * TILE), x1 = Math.min(N - 1, tx * TILE + TILE), y0 = Math.max(1, ty * TILE), y1 = Math.min(N - 1, ty * TILE + TILE);
        for (let y = y0; y < y1; y++) for (let x = x0, i = y * N + x0; x < x1; x++, i++) {
          const th = th0 * (.66 + .68 * noise[i]);
          for (let p = 0; p < 2; p++) {
            const j = i + (p ? n2 : n1), a = S[i] > G[i] ? S[i] : G[i], b = S[j] > G[j] ? S[j] : G[j]; let d = a - b;
            if (d > th) { const c = S[i] - G[i]; if (c > 0) { d = (d - th) * .24; if (d > c) d = c; S[i] -= d; S[j] += d; B[i] = Math.min(1, B[i] + d * 14); B[j] = Math.min(1, B[j] + d * 14); moved = Math.max(moved, d); } }
            else if (d < -th) { const c = S[j] - G[j]; if (c > 0) { d = (-d - th) * .24; if (d > c) d = c; S[j] -= d; S[i] += d; B[i] = Math.min(1, B[i] + d * 14); B[j] = Math.min(1, B[j] + d * 14); moved = Math.max(moved, d); } }
          }
        }
        if (moved > 4e-4) { any = true; act[t] = Math.max(act[t], 5); this.shape = true; this.touchBox(x0 - 1, y0 - 1, x1 + 1, y1 + 1); if (moved > 2e-3) for (let v = -1; v < 2; v++) for (let u = -1; u < 2; u++) { const X = tx + u, Y = ty + v; if (X >= 0 && Y >= 0 && X < TN && Y < TN && act[Y * TN + X] < 2) act[Y * TN + X] = 2; } }
      }
    }
    for (let t = 0; t < TN * TN; t++) if (act[t]) { act[t]--; any = true; }
    return any;
  }
  dry(dt) {
    const {W, wet} = this, k = Math.exp(-dt / 4.5); let any = false;
    for (let t = 0; t < TN * TN; t++) if (wet[t]) {
      const X = t % TN * TILE, Y = (t / TN | 0) * TILE; let m = 0;
      for (let y = Y; y < Y + TILE; y++) for (let i = y * N + X, e = i + TILE; i < e; i++) { const w = W[i] * k; W[i] = w; if (w > m) m = w; }
      if (m < .012) { wet[t] = 0; for (let y = Y; y < Y + TILE; y++) W.fill(0, y * N + X, y * N + X + TILE); } any = true; this.touchBox(X, Y, X + TILE, Y + TILE);
    }
    return any;
  }
  progress() { const {S, G, M, view: [a, b, c, d]} = this; let n = 0, f = 0; for (let y = b; y < d; y++) for (let i = y * N + a, e = y * N + c; i < e; i++) if (M[i]) { n++; if (S[i] < G[i] - .02) f++; } return n ? f / n : 0; }
}

const levels = f => ({hi: f.hi, hn: f.hn, real: f.real, G: f.G, F: f.F, M: f.M});
if (typeof document === 'undefined') { let f; onmessage = e => { f = new Field(); f.ground(...e.data); const g = levels(f); postMessage(g, [g.hi.buffer, g.G.buffer, g.F.buffer, g.M.buffer]); }; }

/* ---------------------------------------------------------------- shaders */
const VERT = `#version 300 es
void main(){ gl_Position = vec4(gl_VertexID==1?3.:-1., gl_VertexID==2?3.:-1., 0., 1.); }`;
const HEAD = `#version 300 es
precision highp float; precision highp sampler2D; out vec4 o;
#define N ${N}.
#define ZS ${DEPTH}
#define MARGIN ${MARGIN}
const vec2 SD = vec2(${SUNX},${SUNY}); const float RISE=${RISE};
uniform sampler2D uF,uH; uniform vec3 uReal; uniform float uGo;
/* last wind: uF.a = when it reaches a place, uH.a = floor of the sand */
float gone(float at){ float q=clamp((uGo-at)/${GO},0.,1.); return q*q*(3.-2.*q); }`;            // uReal: usual ground, top of the find, height scale in picture widths
/* shadows and closeness, small picture, only when the sand changed: r = shadow of the find, g = shadow of sand, b = how enclosed */
const SHADE = HEAD + `
uniform float uSize;
float top(vec2 q,out bool sand){ vec4 f=textureLod(uF,q,0.), h=textureLod(uH,q,0.); float s=1.+f.r, g=h.r; if(uGo>-5.) s=mix(s,h.a,gone(f.a)); sand=s>g; return max(s,g); }
void main(){
  vec2 uv=gl_FragCoord.xy/uSize; bool sand,b; float h0=top(uv,sand); vec4 H=textureLod(uH,uv,0.);
  float j=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584)))), sh=0., fs=0.;
  for(int i=0;i<16;i++){ float t=.004+.15*pow((float(i)+j)/16.,1.4); vec2 q=uv+SD*t; float h=top(q,b); if(b){ float ray=h0*ZS+t*RISE; sh=max(sh,smoothstep(0.,.0016+t*.05,h*ZS-ray)); } }
  float lev=uReal.x+(uReal.y-uReal.x)*clamp((h0-.2)/.66,0.,1.25), r0=(sand?lev:H.g)*uReal.z, far=max(0.,(uReal.y*1.04*uReal.z-r0)/RISE);
  if(far>.004) for(int i=0;i<22;i++){ float t=.006+far*(float(i)+j)/22.; vec2 q=uv+SD*t; vec4 g=textureLod(uH,q,0.), f=textureLod(uF,q,0.); float s=1.+f.r; if(uGo>-5.) s=mix(s,g.a,gone(f.a)); if(g.b>.4&&g.r>s) fs=max(fs,smoothstep(0.,.004+t*.04,g.g*uReal.z-(r0+t*RISE))); }
  float ao=0.; for(int i=0;i<12;i++){ float a=float(i)*2.4+j*6.28, r=.006+.0022*float(i); float h=top(uv+vec2(cos(a),sin(a))*r,b); if(b||sand) ao+=clamp((h-h0)*ZS/r-.12,0.,1.); }
  o=vec4(fs,sh,ao/12.,1.); }`;
const MAIN = HEAD + `
uniform sampler2D uDig,uCover,uShade,uGrain,uTone; uniform vec2 uOff,uScale; uniform float uTime,uClean; uniform vec4 uVeil; uniform vec3 uFront; uniform float uPx;
vec3 lin(vec3 c){ return pow(c,vec3(2.2)); }
/* biquadratic spline: smooth value and smooth slope from 9 texels */
vec4 field(vec2 uv,out vec2 g,out vec2 ga){ ga=vec2(0.); vec2 p=uv*N, c=floor(p), f=p-c; ivec2 b=ivec2(c), m=ivec2(N)-1; vec3 wx=vec3(.5*(1.-f.x)*(1.-f.x),0.,.5*f.x*f.x), wy=vec3(.5*(1.-f.y)*(1.-f.y),0.,.5*f.y*f.y); wx.y=1.-wx.x-wx.z; wy.y=1.-wy.x-wy.z;
  vec3 dx=vec3(f.x-1.,1.-2.*f.x,f.x), dy=vec3(f.y-1.,1.-2.*f.y,f.y); vec4 s=vec4(0.); g=vec2(0.);
  for(int y=0;y<3;y++) for(int x=0;x<3;x++){ vec4 t=texelFetch(uF,clamp(b+ivec2(x-1,y-1),ivec2(0),m),0); s+=t*wx[x]*wy[y]; vec2 q=vec2(dx[x]*wy[y],wx[x]*dy[y]); g+=t.r*q; ga+=t.a*q; } g*=N; ga*=N; return s; }
void main(){
  vec2 uv=uOff+gl_FragCoord.xy*uScale; uv.y=1.-uv.y;
  vec3 dig=texture(uDig,uv,-.6).rgb, col=dig;
  vec4 gr=texture(uGrain,uv*5.), g2=texture(uGrain,uv.yx*1.37+.31); vec3 tone=texture(uTone,uv).rgb;
  if(uClean<.5){
    vec2 gd,ga; vec4 f=field(uv,gd,ga); vec4 H=texture(uH,uv);
    if(uGo>-5.){ float q=clamp((uGo-f.a)/${GO},0.,1.), c=q*q*(3.-2.*q); gd=gd*(1.-c)-(H.a-1.-f.r)*6.*q*(1.-q)/${GO}*ga; f.r=mix(f.r,H.a-1.,c); f.b=max(f.b,min(1.,q*4.)); f.g*=1.-c; } float lev=1.+f.r, d=lev-H.r;
    vec2 wob=(gr.rg-.5)*.004; vec2 so=uv+wob*step(.001,f.b); vec4 sh=.25*(texture(uShade,so+vec2(.0031,.0013))+texture(uShade,so+vec2(-.0013,.0031))+texture(uShade,so-vec2(.0031,.0013))+texture(uShade,so-vec2(-.0013,.0031)));
    float edge=d+(gr.b-.5)*.13+(g2.b-.5)*.09, a=smoothstep(-.02,.02,edge)*step(1e-4,d+MARGIN*.6);
    /* what is left on the find: single grains and a thin film, gone when the level reaches its floor */
    float rest=clamp(1.+d/(MARGIN*.92),0.,1.), stay=smoothstep(-.03,.03,gr.a-1.+.62*rest*rest)*smoothstep(.0,.06,rest);
    vec3 dl=lin(dig), tl=lin(tone);
    float ds=sh.g*(1.-sh.r)*.9; dl*=mix(vec3(1.),vec3(.36,.38,.46),ds)*(1.-.45*sh.b);
    if(d<.03&&rest>0.){ float film=rest*rest*(.25+.5*g2.b); vec3 dust=tl*.82*mix(vec3(1.),vec3(.30,.32,.39),max(sh.r,sh.g))*(1.-.8*sh.b)*(1.-.35*f.g); dl=mix(dl,dust,film*(1.-.4*stay)); dl=mix(dl,dust*(.75+.8*gr.b),stay*.9); }
    if(a>0.){
      vec3 cov=lin(texture(uCover,uv,-.6).rgb); float loose=f.b*f.b*(3.-2.*f.b);
      vec3 body=tl*(.78+.42*gr.b)*(.86+.28*g2.b);
      vec2 slope=gd*ZS+(gr.rg-.5)*loose*1.0+(g2.rg-.5)*loose*.62;
      vec3 n=normalize(vec3(-slope,1.)); float sun=max(0.,dot(n,vec3(SD*${COSE},${SINE})))/${SINE}; sun=sun>1.?1.+(sun-1.)/(1.+1.1*(sun-1.)):sun;
      float dark=max(sh.r,sh.g); vec3 amb=vec3(.32,.34,.42)*(1.-.85*sh.b)*(.6+.4*n.z);
      vec3 light=(1.-vec3(.32,.34,.42))*sun*(1.-dark)+amb; if(loose<.001&&dot(slope,slope)<1e-9) light=mix(vec3(1.),light,step(.004,dark+sh.b));
      vec3 c=mix(cov,body,loose)*light; float w=f.g*(.75+.5*g2.b); c*=mix(vec3(1.),vec3(.68,.63,.60),clamp(w,0.,1.));
      dl=mix(dl,c,a);
    }
    col=pow(max(dl,0.),vec3(1./2.2));
  }
  if(uVeil.x>0.||uFront.z>0.){ /* wind: long streaks of dust going right-down */
    vec2 w=vec2(dot(uv,vec2(${WINDX},${WINDY})),dot(uv,vec2(-${WINDY},${WINDX}))); float t=uTime;
    float n1=texture(uGrain,vec2(w.x*.055-t*.030,w.y*.23+.02*sin(w.x*9.+t))*.35,3.).b, n2=texture(uGrain,vec2(w.x*.12-t*.055,w.y*.5)*.4+.37,2.).b;
    float s=smoothstep(.36,.68,n1*.6+n2*.4), v=uVeil.x*s; float b=(w.x-uFront.x)/uFront.y; v=max(v,uFront.z*exp(-b*b*(b>0.?1.:.35))*(.45+.55*s));
    col=mix(col,tone*vec3(1.05,1.03,1.0),clamp(v,0.,.8)); }
  o=vec4(col,1.); }`;
const PV = `#version 300 es
precision highp float; precision highp int; layout(location=0) in vec4 a; layout(location=1) in vec4 b; uniform vec2 uOff,uScale,uRes; uniform float uPx; uniform int uPass; out vec4 v; out float k;
void main(){ vec2 p=a.xy; float h=a.z; if(uPass==1) p-=vec2(${SUNX},${SUNY})*h/${RISE}; else p.y-=h*.5; vec2 q=vec2(p.x,1.-p.y); q=(q-uOff)/uScale/uRes; gl_Position=vec4(q*2.-1.,0.,1.); gl_PointSize=max(1.,a.w*uPx); v=b; k=b.x; }`;
const PF = `#version 300 es
precision highp float; precision highp int; in vec4 v; in float k; uniform int uPass; uniform sampler2D uGrain; uniform vec3 uCol; out vec4 o;
void main(){ vec2 c=gl_PointCoord*2.-1.; float r=dot(c,c); if(r>1.) discard; float a=v.y;
  if(uPass==2){ float n=texture(uGrain,gl_PointCoord*.12+v.zw,2.5).b; a*=(1.-r)*(1.-r)*smoothstep(.25,.75,n+.12); o=vec4(uCol*a,a); return; }
  if(uPass==1){ a*=.30*(1.-r); o=vec4(vec3(.09,.06,.05)*a,a); return; }
  float l=clamp(1.-.42*dot(c,vec2(.7,.68)),.45,1.3); a*=smoothstep(1.,.6,r); o=vec4(uCol*k*l*a,a); }`;

/* ---------------------------------------------------------------- grain picture: thousands of little round grains, repeating */
function grains(n = 256) {
  const h = new Float32Array(n * n), id = new Float32Array(n * n), r = rng(11), big = lumps(n, 32, 21, lumps(n, 64, 22, undefined, .5), .5);
  for (let k = 0; k < 17000; k++) {
    const x = r() * n, y = r() * n, s = k > 16940 ? 2.2 + 1.3 * r() : .75 + 1.5 * Math.pow(r(), 5), c = r(), lift = r() * .8;
    for (let j = Math.floor(y - s); j <= y + s; j++) for (let i = Math.floor(x - s); i <= x + s; i++) { const dx = (i - x) / s, dy = (j - y) / s, q = dx * dx + dy * dy; if (q >= 1) continue; const z = Math.sqrt(1 - q) * s + lift, m = (j & n - 1) * n + (i & n - 1); if (z > h[m]) { h[m] = z; id[m] = c; } }
  }
  const o = new Uint8Array(n * n * 4); let q = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++, q += 4) {
    const i = y * n + x, e = (a, b) => h[(b & n - 1) * n + (a & n - 1)] * .55 + big[(b & n - 1) * n + (a & n - 1)] * 2.2;
    o[q] = clamp(128 + (e(x + 1, y) - e(x - 1, y)) * 60, 0, 255); o[q + 1] = clamp(128 + (e(x, y + 1) - e(x, y - 1)) * 60, 0, 255); o[q + 2] = clamp((big[i] * .7 + id[i] * .3) * 255, 0, 255); o[q + 3] = id[i] * 255;
  }
  return o;
}

class GLView {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl2', {alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false}); if (!gl) throw Error('no webgl2');
    this.c = canvas; this.up = new Float32Array(N * N * 4); this.tex = {}; this.build();
  }
  prog(v, f, names) {
    const gl = this.gl, p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); gl.attachShader(p, h); p['s' + t] = h; }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw Error('sand shader: ' + gl.getProgramInfoLog(p) + gl.getShaderInfoLog(p['s' + gl.FRAGMENT_SHADER]) + gl.getShaderInfoLog(p['s' + gl.VERTEX_SHADER]));
    const u = {p}; for (const n of names.split(' ')) u[n] = gl.getUniformLocation(p, n); return u;
  }
  texture(name, unit, filter, wrap) { const gl = this.gl, t = this.tex[name] = gl.createTexture(); t.unit = unit; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap || gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap || gl.CLAMP_TO_EDGE); return t; }
  use(name) { const gl = this.gl, t = this.tex[name]; gl.activeTexture(gl.TEXTURE0 + t.unit); gl.bindTexture(gl.TEXTURE_2D, t); }
  build() {
    const gl = this.gl; gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.disable(gl.DITHER);
    this.main = this.prog(VERT, MAIN, 'uF uH uReal uGo uDig uCover uShade uGrain uTone uOff uScale uTime uClean uVeil uFront uPx'); this.shade = this.prog(VERT, SHADE, 'uF uH uReal uGo uSize'); this.dots = this.prog(PV, PF, 'uOff uScale uRes uPx uPass uGrain uCol');
    this.texture('uF', 0); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, N, N, 0, gl.RGBA, gl.FLOAT, null); this.texture('uH', 1); this.texture('uDig', 2, true); this.texture('uCover', 3, true);
    this.size = 384; this.texture('uShade', 4); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.size, this.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); this.fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex.uShade, 0);
    this.texture('uGrain', 5, true, gl.REPEAT); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.gr || (this.gr = grains())); gl.generateMipmap(gl.TEXTURE_2D); this.texture('uTone', 6);
    for (const p of [this.main, this.shade, this.dots]) { gl.useProgram(p.p); for (const n in this.tex) if (p[n]) gl.uniform1i(p[n], this.tex[n].unit); }
    this.none = gl.createVertexArray(); this.vao = gl.createVertexArray(); this.vb = gl.createBuffer(); gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.vb); gl.bufferData(gl.ARRAY_BUFFER, 400 * 32, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16); gl.bindVertexArray(null);
  }
  pictures({dig, cover, tone}, field) {
    const gl = this.gl; for (const [n, i] of [['uDig', dig], ['uCover', cover]]) if (i) { this.use(n); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, i); gl.generateMipmap(gl.TEXTURE_2D); }
    if (tone) { this.use('uTone'); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, tone.n, tone.n, 0, gl.RGBA, gl.UNSIGNED_BYTE, tone.data); this.tint = tone.mean; }
    this.use('uH'); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, field.hn, field.hn, 0, gl.RGBA, gl.FLOAT, field.hi); const r = field.real;
    for (const p of [this.main, this.shade]) { gl.useProgram(p.p); gl.uniform3f(p.uReal, r.ground, r.top, r.z); }
  }
  draw(f, s) {
    const gl = this.gl, c = this.c; if (gl.isContextLost()) return; gl.disable(gl.BLEND); gl.bindVertexArray(this.none);
    if (f.box) {
      const [x0, y0, x1, y1] = f.box, u = this.up, w = x1 - x0; let k = 0; for (let y = y0; y < y1; y++) for (let i = y * N + x0, e = i + w; i < e; i++) { u[k] = f.S[i] - 1; u[k + 1] = f.W[i]; u[k + 2] = f.B[i]; u[k + 3] = f.at ? f.at[i] : 9; k += 4; }
      this.use('uF'); gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, w, y1 - y0, gl.RGBA, gl.FLOAT, u); f.box = null;
    }
    if (f.shape && !s.clean) { f.shape = false; gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.viewport(0, 0, this.size, this.size); gl.useProgram(this.shade.p); gl.uniform1f(this.shade.uSize, this.size); gl.uniform1f(this.shade.uGo, s.go ?? -9); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, c.width, c.height); const m = Math.max(c.width, c.height), sc = 1 / m, ox = .5 - c.width / 2 * sc, oy = .5 - c.height / 2 * sc, p = this.main;
    gl.useProgram(p.p); gl.uniform2f(p.uOff, ox, oy); gl.uniform2f(p.uScale, sc, sc); gl.uniform1f(p.uTime, s.time); gl.uniform1f(p.uGo, s.go ?? -9); gl.uniform1f(p.uClean, s.clean ? 1 : 0); gl.uniform4f(p.uVeil, s.veil, 0, 0, 0); gl.uniform3f(p.uFront, s.front[0], s.front[1], s.front[2]); gl.drawArrays(gl.TRIANGLES, 0, 3);
    const P = s.air; if (P.n + P.m) {
      const d = this.dots; gl.useProgram(d.p); gl.bindVertexArray(this.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.vb); const n = P.fill(); gl.bufferSubData(gl.ARRAY_BUFFER, 0, P.buf, 0, n * 8); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform2f(d.uOff, ox, oy); gl.uniform2f(d.uScale, sc, sc); gl.uniform2f(d.uRes, c.width, c.height); gl.uniform1f(d.uPx, m); gl.uniform3f(d.uCol, ...this.tint);
      if (P.m) { gl.uniform1i(d.uPass, 2); gl.drawArrays(gl.POINTS, P.n, P.m); } if (P.n) { gl.uniform1i(d.uPass, 1); gl.drawArrays(gl.POINTS, 0, P.n); gl.uniform1i(d.uPass, 0); gl.drawArrays(gl.POINTS, 0, P.n); }
    }
  }
  free() { const e = this.gl.getExtension('WEBGL_lose_context'); if (e) e.loseContext(); }
}

/* the same sand without WebGL2: cover picture cut by a small mask, light as a grey layer */
class FlatView {
  constructor(canvas) { this.c = canvas; this.x = canvas.getContext('2d', {alpha: false}); const mk = n => { const c = document.createElement('canvas'); c.width = c.height = n; return c; }; this.mask = mk(N); this.lite = mk(N); this.layer = mk(8); this.mi = new ImageData(N, N); this.li = new ImageData(N, N); this.gr = lumps(N, 160, 3); this.flat = true; }
  pictures({dig, cover, tone}) { if (dig) this.dig = dig; if (cover) this.cover = cover; if (tone) this.tint = tone.mean; }
  draw(f, s) {
    const c = this.c, x = this.x, m = Math.max(c.width, c.height), ox = (c.width - m) / 2, oy = (c.height - m) / 2; x.globalAlpha = 1; x.drawImage(this.dig, ox, oy, m, m);
    if (!s.clean) {
      if (f.box) {
        const {S, G, W} = f, [x0, y0, x1, y1] = f.box, a = this.mi.data, l = this.li.data, X0 = Math.max(1, x0 - 1), Y0 = Math.max(1, y0 - 1), X1 = Math.min(N - 1, x1 + 1), Y1 = Math.min(N - 1, y1 + 1);
        for (let y = y0; y < y1; y++) for (let X = x0; X < x1; X++) { const i = y * N + X; a[i * 4 + 3] = 255 * smooth(-.035, .035, S[i] - G[i] + (this.gr[i] - .5) * .11); }
        for (let y = Y0; y < Y1; y++) for (let X = X0; X < X1; X++) {
          const i = y * N + X, k = i * 4; if (S[i] < G[i]) { l[k + 3] = 0; continue; } const gx = (S[i + 1] - S[i - 1]) * N * DEPTH * .5, gy = (S[i + N] - S[i - N]) * N * DEPTH * .5;
          let sun = Math.max(0, (SINE - COSE * (gx * SUNX + gy * SUNY)) / Math.sqrt(1 + gx * gx + gy * gy)) / SINE, sh = 0; for (let t = 3; t < 22; t += 3) { const j = i + Math.round(SUNX * t) + Math.round(SUNY * t) * N; if (j < 0) break; const o = S[j] > G[j] ? (S[j] - S[i]) * DEPTH - t / N * RISE : 0; if (o > sh) sh = o; }
          const v = ((.34 + .66 * sun * (1 - Math.min(1, sh * 220))) * (1 - .4 * W[i])); if (v < 1) { l[k] = 34; l[k + 1] = 22; l[k + 2] = 22; l[k + 3] = 255 * .72 * (1 - Math.pow(v, .55)) / .45; } else { l[k] = 255; l[k + 1] = 226; l[k + 2] = 196; l[k + 3] = Math.min(110, (v - 1) * 90); }
        }
        this.mask.getContext('2d').putImageData(this.mi, 0, 0); this.lite.getContext('2d').putImageData(this.li, 0, 0); f.box = null; f.shape = false; this.old = true;
      }
      const L = this.layer; if (L.width !== c.width || L.height !== c.height) { L.width = c.width; L.height = c.height; } const y = L.getContext('2d'); y.globalCompositeOperation = 'copy'; y.drawImage(this.cover, ox, oy, m, m); y.globalCompositeOperation = 'source-atop'; y.drawImage(this.lite, ox, oy, m, m); y.globalCompositeOperation = 'destination-in'; y.drawImage(this.mask, ox, oy, m, m); x.drawImage(L, 0, 0);
    }
    const P = s.air, [r, g, b] = this.tint; for (let i = 0; i < P.n; i++) { const p = P.g[i], q = Math.max(1, p.s * m); x.globalAlpha = p.a; x.fillStyle = `rgb(${r * p.k * 255 | 0},${g * p.k * 255 | 0},${b * p.k * 255 | 0})`; x.fillRect(ox + p.x * m, oy + (p.y - p.h * .5) * m, q, q); } x.globalAlpha = 1;
  }
  free() {}
}

/* ---------------------------------------------------------------- flying grains (g) and dust puffs (d) */
class Air {
  constructor(max) { this.max = max; this.g = Array.from({length: max}, () => ({})); this.d = Array.from({length: max > 60 ? 26 : 0}, () => ({})); this.n = this.m = 0; this.buf = new Float32Array(400 * 8); }
  grain(x, y, vx, vy, up, size) { if (this.n >= this.max) return; const p = this.g[this.n++]; p.x = x; p.y = y; p.h = .001; p.vx = vx; p.vy = vy; p.vh = up; p.s = size; p.k = .7 + Math.random() * .55; p.t = 0; p.a = 1; }
  puff(x, y, vx, vy, size, a) { if (this.m >= this.d.length) return; const p = this.d[this.m++]; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.s = size; p.A = a; p.t = 0; p.l = .9 + Math.random() * .8; p.u = Math.random(); p.v = Math.random(); }
  move(dt, blow) {
    for (let i = 0; i < this.n; i++) { const p = this.g[i]; p.t += dt; const k = 1 - Math.exp(-dt * 2.6); p.vx += (WINDX * blow - p.vx) * k; p.vy += (WINDY * blow - p.vy) * k; p.vh -= .42 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.h += p.vh * dt; if (p.h < 0) { p.h = 0; p.vh = blow > .3 ? .05 * Math.random() : 0; p.vx *= .6; p.vy *= .6; p.a -= dt * 5; } if (p.a <= 0 || p.t > 2.6) { this.g[i--] = this.g[--this.n]; this.g[this.n] = p; } }
    for (let i = 0; i < this.m; i++) { const p = this.d[i]; p.t += dt; const k = 1 - Math.exp(-dt * 2); p.vx += (WINDX * blow * .5 - p.vx) * k; p.vy += (WINDY * blow * .5 - p.vy) * k; p.x += p.vx * dt; p.y += p.vy * dt; p.s += p.s * dt * .7; if (p.t > p.l) { this.d[i--] = this.d[--this.m]; this.d[this.m] = p; } }
  }
  fill() { const b = this.buf; let k = 0; for (let i = 0; i < this.n; i++) { const p = this.g[i]; b[k++] = p.x; b[k++] = p.y; b[k++] = p.h; b[k++] = p.s; b[k++] = p.k; b[k++] = clamp(p.a); b[k++] = 0; b[k++] = 0; } for (let i = 0; i < this.m; i++) { const p = this.d[i], q = p.t / p.l; b[k++] = p.x; b[k++] = p.y; b[k++] = 0; b[k++] = Math.min(p.s, .3); b[k++] = 1; b[k++] = p.A * Math.min(1, q * 6) * (1 - q); b[k++] = p.u; b[k++] = p.v; } return this.n + this.m; }
}

/* ---------------------------------------------------------------- the class the page uses */
export class Sand {
  constructor(canvas, opts = {}) {
    const calm = opts.reduced ?? matchMedia('(prefers-reduced-motion: reduce)').matches, coarse = matchMedia('(pointer: coarse)').matches;
    this.canvas = canvas; this.o = {maxDpr: coarse ? 1.5 : 2, maxPixels: coarse ? 1.3e6 : 2.4e6, wind: !calm, grains: calm ? 24 : 250, brush: .21, power: 1.75, ...opts}; this.calm = calm; this.enabled = true;
    this.field = new Field(); this.st = {clean: false, veil: 0, front: [0, 1, 0], time: 0, air: new Air(Math.min(this.o.grains, 370))}; this.fingers = new Map(); this.cbP = []; this.cbS = []; this.q = 1; this.job = null; this.nextGust = 7 + Math.random() * 6; this.gust = -1; this.last = 0; this.slow = 0; this.jsTime = 0;
    try { if (opts.force2d) throw 0; this.view = new GLView(canvas); this.mode = 'webgl2'; } catch (e) {
      if (e && e.message !== 'no webgl2') console.warn(e); if (e && e.message !== 'no webgl2') { const c = canvas.cloneNode(); canvas.replaceWith(c); this.canvas = canvas = c; }      // a canvas that had WebGL gives no 2D
      this.view = new FlatView(canvas); this.mode = '2d'; this.o.maxDpr = 1; }
    canvas.style.touchAction = 'none'; canvas.style.userSelect = canvas.style.webkitUserSelect = 'none'; canvas.style.webkitTouchCallout = 'none';
    this.off = []; const on = (t, n, f, o) => { t.addEventListener(n, f, o); this.off.push(() => t.removeEventListener(n, f, o)); };
    const at = (e, d) => { const b = this.rect || (this.rect = canvas.getBoundingClientRect()); this.touch(e.pointerId, e.clientX - b.left, e.clientY - b.top, d, e.pointerType === 'mouse' || !e.pressure ? .5 : e.pressure); };
    on(canvas, 'pointerdown', e => { if (e.button > 0 || !this.enabled) return; this.rect = null; try { canvas.setPointerCapture(e.pointerId); } catch {} at(e, true); });
    on(canvas, 'pointermove', e => { if (!this.fingers.has(e.pointerId) || !this.enabled) return; const l = e.getCoalescedEvents ? e.getCoalescedEvents() : []; for (const c of l.length ? l : [e]) at(c, true); });
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) on(canvas, n, e => { if (this.fingers.has(e.pointerId)) this.touch(e.pointerId, null, null, false); });
    on(canvas, 'touchmove', e => e.preventDefault(), {passive: false}); on(canvas, 'contextmenu', e => e.preventDefault());
    on(document, 'visibilitychange', () => { this.last = 0; if (!document.hidden) this.kick(); });
    on(canvas, 'webglcontextlost', e => { e.preventDefault(); this.lost = true; }); on(canvas, 'webglcontextrestored', async () => { try { this.view.build(); await this.pictures(); this.lost = false; this.field.shape = true; this.field.touchBox(0, 0, N, N); this.kick(); } catch (e) { console.warn(e); } });
    if (window.ResizeObserver) { this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(canvas); } else on(window, 'resize', () => this.resize());
    this.resize();
  }
  onProgress(f) { this.cbP.push(f); return this; }
  onStroke(f) { this.cbS.push(f); return this; }

  /* everything that takes thinking for the next find, done ahead and beside the page (in a worker) while the reader looks at this one */
  prepare(o) { const k = o.dig + o.height; if (this.next?.k === k) return this.next.p; const p = this.think(o); this.next = {k, p}; p.catch(() => { this.next = null; }); return p; }
  async think({dig, height, poke = 0}) {
    const blob = async s => (await fetch(s).then(r => { if (!r.ok) throw Error('sand: ' + r.status + ' ' + s); return r; })).blob(), [a, h] = await Promise.all([blob(dig), blob(height)]), [pic, hp] = await Promise.all([this.bitmap(a), this.bitmap(h)]);
    const n = hp.width, px = this.read(hp, n), R = new Float32Array(n * n), M = new Float32Array(n * n); for (let i = 0; i < n * n; i++) { R[i] = px[i * 4] / 255; M[i] = px[i * 4 + 1] / 255; } if (hp.close) hp.close();
    const job = [R, M, px[(n * (n >> 1) + (n >> 1)) * 4 + 2] / 255, n, clamp(poke, -.3, .3)]; let g;
    try { const w = this.worker ||= new Worker(import.meta.url, {type: 'module'}); g = await new Promise((ok, no) => { w.onmessage = e => ok(e.data); w.onerror = no; setTimeout(no, 8000); w.postMessage(job); }); } catch (e) { const f = new Field(); f.ground(...job); g = levels(f); }
    return {blob: a, pic, g};
  }
  async load({dig, cover, height, poke = 0}) {
    if (this.next && typeof dig === 'string' && this.next.k === dig + height && this.src && !cover) { const my = this.loading = (this.loading || 0) + 1; let d; try { d = await this.next.p; } catch {} this.next = null; if (my !== this.loading) return;
      if (d) { this.src.dig = d.blob; this.cancel(); Object.assign(this.field, d.g); this.field.reset(); this.st.clean = false; this.st.air.n = this.st.air.m = 0; this.done = -1; this.view.pictures({dig: d.pic}, this.field); if (this.mode === 'webgl2') d.pic.close?.(); this.ready = true; this.kick(); return this; } }
    const blob = async s => s instanceof Blob ? s : (await fetch(s).then(r => { if (!r.ok) throw Error('sand: ' + r.status + ' ' + s); return r; })).blob(), my = this.loading = (this.loading || 0) + 1;
    const [a, b, h] = await Promise.all([blob(dig), cover ? blob(cover) : this.src && this.src.cover, blob(height)]); const hp = await this.bitmap(h); if (my !== this.loading) return;
    this.src = {dig: a, cover: b}; const n = hp.width, px = this.read(hp, n), R = new Float32Array(n * n), M = new Float32Array(n * n); for (let i = 0; i < n * n; i++) { R[i] = px[i * 4] / 255; M[i] = px[i * 4 + 1] / 255; }
    this.cancel(); this.field.ground(R, M, px[(n * (n >> 1) + (n >> 1)) * 4 + 2] / 255, n, clamp(poke, -.3, .3)); this.field.reset(); this.st.clean = false; this.st.air.n = this.st.air.m = 0; this.done = -1; await this.pictures(); this.ready = true; this.kick();
    if (hp.close) hp.close(); return this;
  }
  async bitmap(b) { try { return await createImageBitmap(b, {premultiplyAlpha: 'none', colorSpaceConversion: 'none'}); } catch { const i = new Image(); i.src = URL.createObjectURL(b); await i.decode(); return i; } }
  read(img, n) { const c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d', {willReadFrequently: true}); x.drawImage(img, 0, 0, n, n); return x.getImageData(0, 0, n, n).data; }
  async pictures() {
    const [dig, cover] = await Promise.all([this.bitmap(this.src.dig), this.bitmap(this.src.cover)]), T = 40, k = 5, p = this.read(cover, T * k); let t = new Float32Array(T * T * 3);
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) { const l = []; for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const q = ((y * k + j) * T * k + x * k + i) * 4; l.push([p[q] + p[q + 1] + p[q + 2], p[q], p[q + 1], p[q + 2]]); } l.sort((a, b) => b[0] - a[0]); for (let c = 0; c < 3; c++) { let s = 0; for (let i = 3; i < 12; i++) s += l[i][c + 1]; t[(y * T + x) * 3 + c] = s / 9; } }
    const mean = [0, 1, 2].map(c => { const v = []; for (let i = c; i < t.length; i += 3) v.push(t[i]); return v.sort((a, b) => a - b)[v.length * .6 | 0]; }), lum = mean[0] + mean[1] + mean[2];      // colour of sunlit sand, with the ripple shadows taken out
    for (let i = 0; i < T * T; i++) { const l = t[i * 3] + t[i * 3 + 1] + t[i * 3 + 2], f = smooth(.82, .97, l / lum); for (let c = 0; c < 3; c++) t[i * 3 + c] = mean[c] + (t[i * 3 + c] - mean[c]) * f; }
    for (let r = 0; r < 3; r++) { const o = t.slice(); for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) for (let c = 0; c < 3; c++) { let s = 0; for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) s += o[(clamp(y + j, 0, T - 1) * T + clamp(x + i, 0, T - 1)) * 3 + c]; t[(y * T + x) * 3 + c] = s / 9; } }
    const d = new Uint8Array(T * T * 4); for (let i = 0; i < T * T; i++) { for (let c = 0; c < 3; c++) d[i * 4 + c] = t[i * 3 + c]; d[i * 4 + 3] = 255; }
    this.view.pictures({dig, cover, tone: {n: T, data: d, mean: mean.map(v => v / 255)}}, this.field); if (this.mode === 'webgl2') { dig.close && dig.close(); cover.close && cover.close(); }
  }

  resize() {
    const c = this.canvas, w = c.clientWidth || 300, h = c.clientHeight || 300; let d = Math.min(devicePixelRatio || 1, this.o.maxDpr); d = Math.min(d, Math.sqrt(this.o.maxPixels / (w * h))) * this.q; const W = Math.max(1, Math.round(w * d)), H = Math.max(1, Math.round(h * d)); this.w = w; this.h = h; this.rect = null;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; } const m = Math.max(w, h), a = (1 - w / m) / 2, b = (1 - h / m) / 2; this.field.view = [Math.floor(a * N), Math.floor(b * N), Math.ceil((1 - a) * N), Math.ceil((1 - b) * N)]; this.fresh = true; if (this.on && this.ready) this.frame(performance.now(), true);
  }
  start() { this.on = true; this.last = 0; this.kick(); }
  stop() { this.on = false; cancelAnimationFrame(this.raf); this.raf = 0; clearTimeout(this.nap); }
  destroy() { this.stop(); this.cancel(); this.worker?.terminate(); this.off.forEach(f => f()); this.ro && this.ro.disconnect(); this.view.free(); this.cbP = []; this.cbS = []; }
  cancel() { const j = this.job; this.job = null; this.st.front[2] = 0; this.st.go = -9; if (this.field.at) { this.field.at = null; this.field.touchBox(0, 0, N, N); } if (j) j.end(); }
  kick() { if (!this.on || this.raf) return; clearTimeout(this.nap); this.raf = requestAnimationFrame(t => { this.raf = 0; this.frame(t); }); }

  touch(id, x, y, down, pressure = .5) {
    let f = this.fingers.get(id); if (!down) { if (f) f.up = true; this.kick(); return; }
    if (!f) { const r = Math.random; f = {q: [], x, y, first: true, run: 0, seed: r() * 99, v: 0, dx: .7, dy: -.7, bristle: Float32Array.from({length: 34}, () => .72 + .56 * r())}; for (let k = 1; k < 33; k++) f.bristle[k] = (f.bristle[k - 1] + f.bristle[k] * 2 + f.bristle[k + 1]) / 4; this.fingers.set(id, f); }
    f.q.push([x, y, pressure]); this.kick();
  }
  /* moves the sand along everything the fingers did since the last frame */
  strokes(dt) {
    const m = Math.max(this.w, this.h), cell = N / m, ox = (1 - this.w / m) / 2 * N, oy = (1 - this.h / m) / 2 * N, short = Math.min(this.w, this.h), r0 = short * this.o.brush / 2 * cell, air = this.st.air;
    for (const [id, f] of this.fingers) {
      let len = 0, p = .5, took = 0;
      if (!this.st.clean && !(this.job && this.job.block)) for (const [x, y, pr] of f.q) {
        let ax = ox + f.x * cell, ay = oy + f.y * cell; const bx = ox + x * cell, by = oy + y * cell, L = Math.hypot(bx - ax, by - ay), step = r0 * .3, press = .8 + .4 * pr; p = pr;
        if (f.first) { f.first = false; f.x = x; f.y = y; took += this.field.stamp(bx, by, r0 * .8, f.dx, f.dy, r0 * .5, .4 * this.o.power * press, f.bristle); continue; }
        if (L < step * .6) continue; const dx = (bx - ax) / L, dy = (by - ay) / L, n = Math.max(1, Math.round(L / step)); let k = .5; f.dx += (dx - f.dx) * k; f.dy += (dy - f.dy) * k; const l = Math.hypot(f.dx, f.dy) || 1, ux = f.dx / l, uy = f.dy / l;
        for (let i = 1; i <= n; i++) { f.run += L / n / r0; const wob = 1 + .07 * Math.sin(f.run * 1.9 + f.seed) + .05 * Math.sin(f.run * 4.3 + f.seed * 2); took += this.field.stamp(ax + (bx - ax) * i / n, ay + (by - ay) * i / n, r0 * wob, ux, uy, L / n, .54 * this.o.power * press * (.9 + .2 * Math.sin(f.run * 3.1 + f.seed)), f.bristle); }
        len += L; f.x = x; f.y = y;
      }
      f.q.length = 0; const v = clamp(len / cell / short / Math.max(dt, .008) / 2.6); f.v += (v - f.v) * .45; if (len > 0) this.moved = true;
      if (took > 0 && f.v > .06) {                                            // grains thrown ahead and up, a little dust
        const u = f.x / m + ox / N, w = f.y / m + oy / N, k = Math.min(16, took * f.v * .5) * (this.calm ? .15 : 1), R = r0 / N; for (let i = 0; i < k; i++) { const a = (Math.random() - .5) * 2.4, c = Math.cos(a), s = Math.sin(a), X = f.dx * c - f.dy * s, Y = f.dx * s + f.dy * c, q = .05 + Math.random() * .34 * f.v; air.grain(u + X * R * (.7 + .5 * Math.random()), w + Y * R * (.7 + .5 * Math.random()), X * q, Y * q, .03 + Math.random() * .10 * (.4 + f.v), .0016 + .0024 * Math.pow(Math.random(), 3)); }
        if (Math.random() < f.v * .5) air.puff(u + f.dx * R, w + f.dy * R, f.dx * .1 * f.v, f.dy * .1 * f.v, R * (2 + 2 * Math.random()), .13 * f.v + .03);
      }
      const e = {id, x: f.x, y: f.y, speed: len > 0 ? f.v : 0, pressure: p, down: !f.up, sand: took > 0}; if (len > 0 || f.up || f.said === undefined || f.said > 0) for (const c of this.cbS) c(e); f.said = e.speed; if (f.up) this.fingers.delete(id);
    }
  }

  clear(ms = 1600) {
    if (this.st.clean) return Promise.resolve(); this.cancel(); const f = this.field, [x0, y0, x1, y1] = f.view, w = GO, a = x0 / N * WINDX + y0 / N * WINDY, b = x1 / N * WINDX + y1 / N * WINDY, S0 = f.S.slice(), hold = new Float32Array(N * N), nz = lumps(256, 32, 9), at = (p, q) => { const i = Math.floor(p), j = Math.floor(q), u = p - i, v = q - j, g = (a, b) => nz[(b & 255) * 256 + (a & 255)]; return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v; };
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const u = x / N * WINDX + y / N * WINDY, v = (y / N * WINDX - x / N * WINDY) + 1, n = at(u * 22, v * 52) * .7 + at(u * 60 + 40, v * 120) * .3; hold[y * N + x] = u + (n - .5) * .24 + Math.max(0, f.G[y * N + x] - .3) * -.03; }
    f.act.fill(0); if (this.calm) ms = Math.min(ms, 900); const chip = this.mode === 'webgl2'; if (chip) { f.at = hold; f.touchBox(0, 0, N, N); }
    return new Promise(ok => { this.job = {t: 0, n: 0, block: true, end: ok, run: dt => {
      const j = this.job; j.t += dt * 1000; const k = clamp(j.t / ms), e = k * (1.25 - .25 * k), pos = a - .1 + (b - a + w + .2) * e, {S, F, B, W, G} = f, air = this.st.air;
      if (chip) this.st.go = pos; else for (let i = 0; i < N * N; i++) { const q = (pos - hold[i]) / w; if (q <= 0) continue; const c = q >= 1 ? 1 : q * q * (3 - 2 * q); S[i] = S0[i] + (F[i] - S0[i]) * c; B[i] = Math.max(B[i], Math.min(1, q * 4)); W[i] *= .9; }
      if (!chip) f.touchBox(0, 0, N, N); f.shape = j.n++ % 2 === 0; this.st.front = [pos - w * .3, .12, (this.calm ? .2 : .62) * smooth(0, .12, k) * (1 - smooth(.8, 1, k))];
      for (let i = 0; i < (this.calm ? 0 : 14); i++) { const X = (x0 + Math.random() * (x1 - x0)) / N, Y = (pos - w * .4 - X * WINDX) / WINDY, c = (Y * N | 0) * N + (X * N | 0); if (Y > y0 / N && Y < y1 / N && S[c] > G[c]) { const v = .35 + Math.random() * .4; air.grain(X, Y, WINDX * v, WINDY * v, .04 + Math.random() * .07, .0016 + .0024 * Math.pow(Math.random(), 3)); } }
      this.blow = .75; if (k >= 1) { f.S.set(F); f.W.fill(0); f.wet.fill(0); f.at = null; this.st.go = -9; f.touchBox(0, 0, N, N); this.st.clean = true; this.st.front[2] = 0; this.job = null; ok(); }
    }}; this.kick(); });
  }

  async drawText(text, font = '700 1em Georgia, serif', {ms = 1400, width = .8, y = .5, depth = .27} = {}) {
    if (document.fonts && document.fonts.load) try { await document.fonts.load(font.replace('1em', '40px'), text); } catch {} this.cancel();
    const f = this.field, c = document.createElement('canvas'), K = 3; c.width = c.height = N * K; const x = c.getContext('2d', {willReadFrequently: true}), [x0, y0, x1, y1] = f.view, W = (x1 - x0) * K; x.font = font.replace(/(\d*\.?\d+)(em|px|rem)/, '100px'); const s = Math.min(100 * W * width / x.measureText(text).width, (y1 - y0) * K * .5); x.font = x.font.replace('100px', s + 'px'); x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#fff'; x.fillText(text, N * K / 2, (y0 + (y1 - y0) * y) * K);
    const px = x.getImageData(0, 0, N * K, N * K).data, a = new Float32Array(N * N); for (let Y = 0; Y < N; Y++) for (let X = 0; X < N; X++) { let t = 0; for (let j = 0; j < K; j++) for (let i = 0; i < K; i++) t += px[((Y * K + j) * N * K + X * K + i) * 4 + 3]; a[Y * N + X] = t / 255 / K / K; }
    const blur = (s, r) => { let o = s; for (let p = 0; p < 2; p++) for (const d of [1, N]) { const n = new Float32Array(N * N); for (let i = r * N + r; i < N * N - r * N - r; i++) { let t = 0; for (let k = -r; k <= r; k++) t += o[i + k * d]; n[i] = t / (2 * r + 1); } o = n; } return o; };
    const in1 = blur(a, 1), wide = blur(a, 3), S0 = f.S.slice(); let lx = N, rx = 0; for (let i = 0; i < N * N; i++) if (wide[i] > .01) { const X = i % N; if (X < lx) lx = X; if (X > rx) rx = X; } let done = lx - 1;
    const column = X => { for (let Y = 1; Y < N - 1; Y++) { const i = Y * N + X; if (wide[i] < .004) continue; const n = f.noise[i], g = in1[i] * in1[i] * (3 - 2 * in1[i]), r = Math.max(0, wide[i] - g * 1.15); const h = r * depth * (.4 + .9 * n) - g * depth * (.85 + .3 * n); f.S[i] = Math.max(f.F[i], S0[i] + h); f.B[i] = Math.min(1, f.B[i] + g * 2 + r * 6); f.W[i] = Math.min(1, f.W[i] + g * .5); } };
    return new Promise(ok => { this.job = {t: 0, end: ok, run: dt => { const j = this.job; j.t += dt * 1000; const to = ms > 0 ? Math.min(rx, lx + (rx - lx) * clamp(j.t / ms) | 0) : rx, from = done + 1; for (; done < to;) column(++done); if (done >= from) { f.touchBox(from, 0, done + 1, N); f.shape = true; f.wake(from - 2, y0, done + 2, y1, 8); for (let t = 0; t < TN * TN; t++) if (t % TN * TILE <= done && t % TN * TILE + TILE > from) f.wet[t] = 1; }
      if (!this.calm && done < rx) for (let k = 0; k < 2; k++) { const Y = y0 + Math.random() * (y1 - y0) | 0; if (a[Y * N + done] > .4) this.st.air.grain(done / N, Y / N, .1, -.02 + Math.random() * .1, .04 + Math.random() * .05, .0012 + Math.random() * .001); } if (done >= rx) { this.job = null; ok(); } }}; this.kick(); });
  }

  frame(now, quiet) {
    if (!this.on || !this.ready || this.lost) return; const t0 = performance.now(), gap = this.last ? now - this.last : 16; let dt = clamp(gap / 1000, .001, .05); if (quiet) dt = 0; else this.last = now; const f = this.field, s = this.st, air = s.air; let busy = false;
    s.time += dt; this.blow = Math.max(.12, (this.blow || .12) - dt * .5);
    if (dt) {
      if (this.fingers.size) { this.strokes(dt); busy = true; } if (this.job) { this.job.run(Math.min(gap, 200) / 1000); busy = true; } if (!s.clean && !(this.job && this.job.block) && f.slide(gap > 24 ? 5 : 3)) busy = true;
      if (air.n + air.m) { air.move(dt, this.blow); busy = true; }
      this.tick = (this.tick || 0) + dt; let damp = false; if (this.tick > .066 && !s.clean) { damp = f.dry(this.tick); this.tick = 0; } else damp = f.wet.some(v => v); this.damp = damp;
      if (this.o.wind && !this.job) { if (this.gust < 0) { this.nextGust -= dt; if (this.nextGust <= 0) { this.gust = 0; this.nextGust = 11 + Math.random() * 12; } } else { this.gust += dt / 5; if (this.gust >= 1) this.gust = -1; } s.veil = this.gust < 0 ? 0 : .32 * Math.sin(Math.PI * this.gust) ** 2; if (this.gust >= 0) this.blow = Math.max(this.blow, .12 + .3 * Math.sin(Math.PI * this.gust)); } else { s.veil = Math.max(0, s.veil - dt * .4); }
      this.count = (this.count || 0) + 1; if ((f.shape && this.count % 6 === 0) || (!busy && f.shape) || s.clean && this.done !== 1 || this.done < 0) this.tell();
    }
    const change = f.box || s.veil > 0 || busy || this.fresh || s.clean !== this.was || air.n + air.m || this.had; this.had = air.n + air.m; this.was = s.clean; if (change) { this.fresh = false; this.jsTime = performance.now() - t0; this.view.draw(f, s); this.jsAll = performance.now() - t0; }
    if (!busy && this.unsaid) this.tell(); if (quiet) return;
    if (busy) { this.speed(gap); this.kick(); } else { this.last = 0; this.slowN = 0; clearTimeout(this.nap); const wait = s.veil > 0 || this.gust >= 0 ? 30 : this.damp ? 80 : this.o.wind ? 500 : 0; if (wait) this.nap = setTimeout(() => { this.last = performance.now() - Math.min(wait, 50); if (wait === 500) this.nextGust -= .45; if (!document.hidden) this.kick(); }, wait); }
  }
  tell() { const p = this.st.clean ? 1 : this.field.progress(); if (Math.abs(p - this.done) > 1e-4) { this.done = p; for (const c of this.cbP) c(p); } }
  /* frames too slow: fewer pixels; if that does not help (a phone that caps at 30), back to where it was */
  speed(gap) {
    if (this.o.fixed || gap > 200 || this.job) return; this.sum = (this.sum || 0) + gap; this.slowN = (this.slowN || 0) + 1; if (this.slowN < 14) return; const ms = this.sum / this.slowN; this.sum = this.slowN = 0; if (this.hold > 0) { this.hold--; return; }
    if (this.try) { if (ms > this.try.ms * .88) { this.q = this.try.q; this.hold = 1e9; this.try = null; this.resize(); return; } this.try = null; }
    if (ms > 26 && this.q > .8) { this.try = {ms, q: this.q}; this.q = .8; this.hold = 1; this.resize(); }
  }
}
