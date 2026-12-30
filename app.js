import {Sand} from './sand.js?v=2';
import {T, FINDS, PHRASE} from './text.js?v=2';
import {Film} from './film.js?v=3';
const $ = s => document.querySelector(s), el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
const wait = ms => new Promise(r => setTimeout(r, ms)), clamp = (x, a, b) => x < a ? a : x > b ? b : x, calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const stage = $('#stage'), cv = $('#seq'), cx = cv.getContext('2d'), card = $('#card'), diary = $('#diary'), hint = $('#hint');
const wide = () => innerWidth >= 760 && innerWidth >= innerHeight;
document.body.className = 'dig'; let at = 0, mode = 'open';

/* ---- sound: real recordings, see snd/SOURCES.txt */
const S = {ac: null, buf: {}, mute: false,
  start() { if (S.ac) return; const A = window.AudioContext || window.webkitAudioContext; if (!A) return; S.ac = new A(); S.out = S.ac.createGain(); S.out.connect(S.ac.destination); S.ac.resume();
    S.wind = S.loop('wind', .55, .1, 32.1); S.brush = S.loop('brushloop', 0, .1, 5.1); ['brush1', 'brush2', 'brush3', 'brush4', 'gust', FINDS[0].id].forEach(S.get); },
  get(n) { return S.buf[n] ||= fetch(`snd/${n}.mp3`).then(r => r.ok ? r.arrayBuffer() : Promise.reject()).then(b => S.ac.decodeAudioData(b)).catch(() => { delete S.buf[n]; return null; }); },
  async play(n, vol = 1, delay = 0) { if (!S.ac) return; const b = await S.get(n); if (!b) return; const s = S.ac.createBufferSource(), g = S.ac.createGain(); g.gain.value = vol; s.buffer = b; s.connect(g); g.connect(S.out); s.start(S.ac.currentTime + delay); return g; },
  loop(n, vol, a, b) { const g = S.ac.createGain(); g.gain.value = 0; g.connect(S.out); S.get(n).then(x => { if (!x) return; const s = S.ac.createBufferSource(); s.buffer = x; s.loop = true; s.loopStart = a; s.loopEnd = b; s.connect(g); s.start(0, a); S.to(g, vol, 1.5); }); return g; },
  to(g, v, t = .1) { if (g && S.ac) g.gain.setTargetAtTime(v, S.ac.currentTime, t); }};
const btn = $('#snd'); const label = () => { btn.setAttribute('aria-label', S.mute ? T.sndOn : T.sndOff); btn.title = S.mute ? T.sndOn : T.sndOff; btn.classList.toggle('mute', S.mute); };
btn.onclick = () => { S.mute = !S.mute; S.to(S.out, S.mute ? 0 : 1, .08); label(); };
document.addEventListener('visibilitychange', () => { if (S.ac) document.hidden ? S.ac.suspend() : S.ac.resume(); });

/* ---- the camera: leans in, then turns round the find. Films with both cuts, tall for phones and wide for PCs, see film.js */
const LEAN = 1600, TURN = 360, UNIT = 1600 / 4.7;                                                             // UNIT = film pixels for the radius of the find when leaned in
const Q = {id: null, film: null, f: 0, lean: 0, vel: 0,
  load(id) { if (Q.id === id && Q.wide === wide()) return; Q.film?.close(); Q.id = id; Q.wide = wide(); Q.f = Q.lean = Q.vel = 0; Q.calm = false; Q.film = new Film(id, Q.wide); Q.film.onpic = () => { if (mode !== 'dig' && Q.lean === 1) Q.ask(); }; },
  ready() { return Q.film.ready(); },
  size() { Q.W = stage.clientWidth; Q.H = stage.clientHeight; Q.ch = card.offsetHeight; Q.cw = card.offsetWidth; const d = Math.min(devicePixelRatio || 1, 2), pw = Math.round(Q.W * d), ph = Math.round(Q.H * d); Q.d = d; if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; } cx.setTransform(d, 0, 0, d, 0, 0); cx.imageSmoothingQuality = 'high'; },
  room() { return wide() ? [Q.W - Q.cw, Q.H] : [Q.W, Q.H - Q.ch + 8]; },
  ask() { if (!Q.raf) Q.raf = requestAnimationFrame(() => { Q.raf = 0; Q.draw(); }); },
  draw() { const F = Q.film; if (!F?.m || cv.hidden) return; if (Q.lean === 1) Q.calm ? F.drift(Q.f, Q.vel) : F.look(Q.f, Q.vel); const g = Q.lean < 1 ? F.leanAt(Q.lean) : F.turnAt(); if (!g) return;
    const {W, H} = Q, k = F.k, e = k * k * (3 - 2 * k), [rw, rh] = Q.room(), w = F.w, h = F.h;
    let tx = 800 - 350 * e, ty = 800 - 320 * e; const side = F.old ? 720 : 1600, unit = F.old ? 720 / 2.75 : UNIT; if (F.old) tx = ty = .5; else if (Q.wide) { tx /= w; ty = (ty - Math.round(ty - 450)) / h; } else { ty /= h; tx = (tx - Math.round(tx - 450)) / w; }                    // where the find is in the film picture (cut out of 1600 x 1600)
    const s0 = Math.max(W, H) / side, s1 = (wide() ? Math.max(rw, rh) / 2.75 : W / 2.4) / unit, x = W / 2 + (Math.min(rw / 2, s1 * (Q.wide && !F.old ? 450 : w / 2)) - W / 2) * e, y = H / 2 + (Math.min(rh / 2, s1 * (Q.wide || F.old ? h / 2 : 480)) - H / 2) * e;
    let R = W, B = H; if (e > .3) { const c = card.getBoundingClientRect(); if (wide()) R = Math.min(W, c.left + 12); else B = Math.min(H, c.top + 12); }          // what the card covers needs no picture
    const s = Math.max(s0 + (s1 - s0) * e, x / (tx * w), (R - x) / ((1 - tx) * w), y / (ty * h), (B - y) / ((1 - ty) * h)); cx.drawImage(g, x - tx * w * s, y - ty * h * s, w * s, h * s); },
  /* fresh sand blows over it, from the top left */
  wipe(ms) { return new Promise(r => { const t0 = performance.now(), {W, H} = Q, L = (W + H) / 2, f = t => { const k = clamp((t - t0) / ms, 0, 1), p = k * 1.5 - .5, g = cx.createLinearGradient(p * L, p * L, (p + .5) * L, (p + .5) * L); Q.draw(); g.addColorStop(0, '#000'); g.addColorStop(1, '#0000'); cx.globalCompositeOperation = 'destination-out'; cx.fillStyle = g; cx.fillRect(0, 0, W, H); cx.globalCompositeOperation = 'source-over'; k < 1 ? requestAnimationFrame(f) : r(); }; requestAnimationFrame(f); }); },
  leanIn(ms) { return new Promise(r => { Q.size(); if (calm) { Q.lean = 1; Q.film.leaned(); Q.draw(); return r(); } Q.film.play(); const t0 = performance.now(), f = t => { Q.lean = clamp((t - t0) / ms, 0, 1); if (Q.lean === 1) Q.film.leaned(); Q.draw(); Q.lean < 1 ? requestAnimationFrame(f) : r(); }; requestAnimationFrame(f); }); },
  spin() { if (Q.run) return; const f = () => { Q.run = 0; if (Q.held || mode !== 'look') return; Q.f += Q.vel; Q.vel *= .95; if (Math.abs(Q.vel) < .08) Q.vel = 0; Q.draw(); if (Q.vel) Q.run = requestAnimationFrame(f); }; Q.run = requestAnimationFrame(f); },
/* while she reads: a slow drift, 5 degrees to each side in 18 seconds, twice, with a long soft start and end. A touch stops it where it is */
  sway() { if (calm || !Q.film.slow) return; const id = Q.id, P = 18, soft = k => k * k * (3 - 2 * k); let t0 = 0, was = 0, li = null; Q.calm = true;
    const f = t => { if (Q.touched || Q.id !== id || mode !== 'look') { Q.calm = false; return; } t0 ||= t; const s = (t - t0) / 1000; Q.f = -5 * Math.sin(s / P * Math.PI * 2) * soft(clamp(s / 7, 0, 1)) * soft(clamp((2 * P - s) / 7, 0, 1)); Q.vel = Q.f - was; was = Q.f; const i = Math.round(Q.f * 10); if (i !== li) { li = i; Q.draw(); } if (s < 2 * P) requestAnimationFrame(f); else { Q.f = Q.vel = 0; Q.draw(); } }; requestAnimationFrame(f); }};
{ let x0 = 0, f0 = 0, lx = 0, lt = 0; const px = () => 225 / Math.min(stage.clientWidth, 900);                  // one swipe over the screen = 225 degrees
  cv.addEventListener('pointerdown', e => { if (mode !== 'look') return; Q.held = Q.touched = true; Q.calm = false; cv.setPointerCapture(e.pointerId); x0 = lx = e.clientX; f0 = Q.f; Q.vel = 0; lt = e.timeStamp; });
  cv.addEventListener('pointermove', e => { if (!Q.held) return; Q.f = f0 - (e.clientX - x0) * px(); const dt = Math.max(8, e.timeStamp - lt); Q.vel = .6 * Q.vel - .4 * (e.clientX - lx) * px() / dt * 16; lx = e.clientX; lt = e.timeStamp; Q.ask(); });
  const up = () => { if (Q.held) { Q.held = false; Q.vel = clamp(Q.vel, -9, 9); Q.spin(); } }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.tabIndex = 0; cv.addEventListener('keydown', e => { const k = {ArrowLeft: 4, ArrowRight: -4}[e.key]; if (k && mode === 'look') { Q.touched = true; Q.calm = false; Q.f += k; Q.ask(); e.preventDefault(); } }); }

/* ---- the sand */
let sand = new Sand($('#sand'), {maxDpr: wide() ? 2 : 1.6, force2d: location.search === '?2d'}), moved = false, busy = false, since = 0, demo = 0;
const pics = id => ({dig: `img/${id}.webp?v=2`, height: `img/${id}.png`}), put = (id, poke) => sand.load({...pics(id), poke, ...(sand.src ? {} : {cover: 'img/cover.webp'})});
sand.onStroke(s => { const v = s.down && s.sand && mode === 'dig' ? clamp(.15 + s.speed * 1.1, 0, 1) : 0; S.to(S.brush, v, v ? .04 : .12); if (v && !moved && s.id !== 'demo') { moved = true; since = Date.now(); hint.classList.remove('on'); S.play('brush' + (1 + (Math.random() * 4 | 0)), .7); } });
sand.onProgress(p => { if (mode !== 'dig' || busy) return; if (p > .1 && moved) diary.classList.add('on'); if (p > .66 || (p > .42 && Date.now() - since > 15000)) found(); });
sand.canvas.addEventListener('keydown', e => { if (mode === 'dig' && !busy && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); moved = true; found(); } });
function showHint() { const my = ++demo; setTimeout(async () => { if (moved || my !== demo || mode !== 'dig') return; hint.classList.add('on'); await wait(700); if (calm) return;
  const W = stage.clientWidth, H = stage.clientHeight; for (let k = 0; k <= 44; k++) { if (moved || my !== demo) break; const t = k / 44; sand.touch('demo', W * (.24 + .5 * t), H * (.62 - .05 * Math.sin(t * 6)), k < 44, .35); await new Promise(requestAnimationFrame); } sand.touch('demo', 0, 0, false); }, 900); }

/* ---- one find after the other */
async function dig(i) { at = i; const F = FINDS[i]; mode = 'dig'; busy = moved = false; diary.classList.remove('on'); setTimeout(() => diary.textContent = F.diary, 500); sand.enabled = true; Q.load(F.id); if (i === 0) showHint(); if (S.ac) for (const n of i < 6 ? [F.id] : ['paper', 'pen', 'end']) S.get(n); }
async function found() { busy = true; const F = FINDS[at], last = at === FINDS.length - 1; sand.enabled = false; hint.classList.remove('on'); S.to(S.brush, 0, .1); S.play('gust', last ? .5 : .8); fill(F, last);
  await Promise.all([sand.clear(1500), Q.ready()]); Q.size(); cv.hidden = false; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', F.alt); Q.lean = 0; Q.draw(); sand.stop(); diary.classList.remove('on'); if (!last) S.play(F.id, .9, .5); else S.to(S.wind, .12, 1.5);
  setTimeout(() => { card.classList.add('on'); card.inert = false; }, 500); await Q.leanIn(last ? 2400 : LEAN); mode = 'look'; Q.touched = false; if (last) return register(); Q.sway();
  const n = FINDS[at + 1]; setTimeout(() => sand.prepare(pics(n.id)).catch(() => 0), 900); }
function fill(F, last) { card.replaceChildren(); card.append(el('p', 'n', `${T.no} ${at + 1}`), el('h2', '', F.name)); if (last) { const b = el('div'); b.id = 'reg'; card.append(b); T.reg.forEach(t => b.append(el('p', 't say', t))); return; }
  const c = el('p', 'con'); c.append(el('span', '', T.concl), el('b', 'ink', F.con)); const b = el('button', 'btn', at === FINDS.length - 2 ? T.last : T.next); b.type = 'button'; b.onclick = next; card.append(el('p', 'say', F.say), c, b); }
async function next() { if (mode !== 'look') return; mode = 'move'; card.classList.remove('on'); card.inert = true; const i = at + 1; S.play('gust', .55); sand.start(); await put(FINDS[i].id, FINDS[i].poke || 0); if (!wide()) await wait(250); if (!calm) await Q.wipe(1250); cv.hidden = true; dig(i); }

/* ---- the register: nobody jokes any more */
async function register() { const t = [...card.querySelectorAll('.t')]; await wait(500); t[0].classList.add('on'); await wait(4600); S.play('paper', .8);
  const pg = $('#page'), ph = $('#phrase'); pg.src = 'img/register_page.webp'; pg.alt = FINDS[6].alt; await pg.decode().catch(() => 0); const place = () => { const [w, h] = Q.room(), k = 1400 / 1800, H = Math.min(h - (wide() ? 70 : 20), (w - (wide() ? 90 : 24)) / k), W = H * k, x = (w - W) / 2, y = (h - H) / 2; Object.assign(pg.style, {left: x + 'px', top: y + 'px', width: W + 'px', height: H + 'px'}); Object.assign(ph.style, {left: x + W * .115 + 'px', top: y + H * .765 + 'px', width: W * .82 + 'px', fontSize: H * .05 + 'px'}); };
  pg.hidden = false; place(); register.place = place; if (PHRASE) { ph.textContent = PHRASE; ph.hidden = false; } stage.classList.add('names'); await wait(60); pg.classList.add('on'); await wait(1500); t[1].classList.add('on'); await wait(3600); t[2].classList.add('on'); await wait(3200); ph.classList.add('on'); if (PHRASE) await wait(2600);
  const b = $('#reg'), u = el('ul'); b.replaceChildren(el('p', 'n', T.concl), u); card.querySelector('h2').remove(); card.querySelector('.n').remove(); const li = T.struck.map(w => { const e = el('li', 'ink', w); e.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><path d="M1 7 Q30 1 55 5 T99 3"/></svg>'); u.append(e); return e; }); const tr = el('p', 'ink truth', T.truth); b.append(tr); const go = el('button', 'btn', T.wrong); go.type = 'button'; go.style.visibility = 'hidden'; b.append(go); place(); Q.draw();
  S.get('pen'); await wait(1700); for (const e of li) { S.play('pen', .5, 0); e.classList.add('off'); await wait(620); } await wait(900); S.play('pen', .9); tr.classList.add('on'); S.to(S.wind, .05, 2); music(); await wait(3400); go.style.visibility = ''; go.style.animation = 'in 1s'; go.onclick = after; }
async function music() { S.mu = await S.play('end', .7); }

/* ---- everything again, understood */
async function after() { if (mode === 'after') return; mode = 'after'; const A = $('#after'); A.append(el('h1', '', T.wrong));
  for (const F of FINDS.slice(0, 6)) { const f = el('article', 'f'), im = el('img', 'im'), d = el('div'), h = el('h2'), p = el('p', '', F.yes), a = el('a', '', `${T.site}: ${F.site}`); im.loading = 'lazy'; im.src = `img/${F.id}_near.webp?v=2`; im.alt = F.alt; h.append(el('s', '', F.name), ' ', el('b', 'ink', F.real)); if (F.sign) p.append(el('i', '', F.sign)); a.href = F.url; a.target = '_blank'; a.rel = 'noopener'; d.append(h, p, a); f.append(im, d); A.append(f); }
  const F = FINDS[6], l = el('p', 'all', T.all); A.append(l); const f = el('p'), a = el('a', '', `${T.site}: ${F.site}`); a.href = F.url; a.target = '_blank'; a.rel = 'noopener'; const box = el('div', 'f'); box.style.cssText = 'display:block;margin:18px auto 0'; box.append(a); A.append(box);
  const E = $('#end'), Ls = E.querySelector('.lines'); T.end.forEach(t => Ls.append(el('p', '', t))); const come = el('button', 'btn', T.come); come.type = 'button'; come.disabled = true; Ls.append(come); $('#boardtxt').textContent = '';
  A.hidden = E.hidden = false; document.querySelector('footer').hidden = false; document.body.className = ''; E.prepend(sand.canvas); sand.enabled = false; sand.canvas.style.touchAction = 'pan-y'; sand.canvas.tabIndex = -1; put('board', 0).then(() => sand.start());
  A.scrollIntoView({behavior: calm ? 'auto' : 'smooth'}); setTimeout(() => { const y = scrollY; stage.hidden = true; stage.classList.remove('names'); scrollTo(0, Math.max(0, y - innerHeight)); }, calm ? 60 : 1100); A.tabIndex = -1; A.focus({preventScroll: true});
  const o = new IntersectionObserver(async s => { if (!s[0].isIntersecting) return; o.disconnect(); S.to(S.wind, .4, 2); S.get('bell'); S.get('school'); for (const p of Ls.querySelectorAll('p')) { p.classList.add('on'); await wait(2300); } come.disabled = false; come.classList.add('on'); come.onclick = enter; }, {threshold: .6}); o.observe(E); }
async function enter() { const E = $('#end'); this.disabled = true; E.scrollIntoView({behavior: 'smooth'}); S.play('bell', 1); if (S.mu) S.to(S.mu, .25, 1); await wait(1500); E.classList.add('board'); S.play('gust', .9); S.play('school', .9, .8); S.play('end', .5, 7); S.to(S.wind, 0, 1.5); await sand.clear(3200); $('#boardtxt').textContent = T.board; await wait(6500); const b = el('button', 'btn', T.again); b.id = 'again'; b.type = 'button'; b.onclick = () => { scrollTo(0, 0); location.reload(); }; E.append(b); }

addEventListener('resize', () => { if (cv.hidden && mode !== 'dig') return; if (Q.id && Q.wide !== wide()) { const turned = Q.lean === 1; Q.load(Q.id); if (turned) { Q.lean = 1; Q.film.open0().then(() => { Q.film.leaned(); Q.ask(); }); } } if (!cv.hidden) { Q.size(); Q.draw(); } register.place && register.place(); });
/* ---- opening */
(async () => { history.scrollRestoration = 'manual'; scrollTo(0, 0); label(); hint.textContent = T.hint; const L = $('#open .lines'); T.open.forEach(t => L.append(el('p', '', t))); await Promise.all([put(FINDS[0].id, -.24), document.fonts.load('800 40px Piazzolla', '3027'), document.fonts.load('600 20px Caveat', 'қ')]);
  sand.enabled = false; sand.start(); await wait(700); await sand.drawText('3027', '800 1em Piazzolla', {ms: calm ? 0 : 1800, width: wide() ? .34 : .82, y: wide() ? .4 : .3, depth: .3}); for (const p of L.children) { p.classList.add('on'); await wait(1500); }
  const b = $('#begin'); b.textContent = T.begin; b.hidden = false; Q.load(FINDS[0].id); b.onclick = () => { b.disabled = true; S.start(); btn.hidden = false; $('#open').classList.add('off'); setTimeout(() => $('#open').hidden = true, 700); dig(0); }; })();
