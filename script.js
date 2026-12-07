'use strict';
/* ============================================================
   ALMAS // VISUAL LAB
   Чистый Canvas2D + Web Audio API. Никаких библиотек.
   requestAnimationFrame + Delta Time. Cross-fade переходы.
   ============================================================ */

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);

/* ============================================================
   1. PERLIN NOISE (2D / 3D) — классическая реализация
   ============================================================ */
const Noise = (() => {
  const perm = new Uint8Array(512);
  const base = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    const t = base[i]; base[i] = base[j]; base[j] = t;
  }
  for (let i = 0; i < 512; i++) perm[i] = base[i & 255];

  const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
  const grad = (h, x, y, z) => {
    h &= 15;
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
    return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
  };

  function noise3(x, y, z) {
    const X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
    x -= Math.floor(x); y -= Math.floor(y); z -= Math.floor(z);
    const u = fade(x), v = fade(y), w = fade(z);
    const A = perm[X] + Y, AA = perm[A] + Z, AB = perm[A + 1] + Z;
    const B = perm[X + 1] + Y, BA = perm[B] + Z, BB = perm[B + 1] + Z;
    return lerp(
      lerp(
        lerp(grad(perm[AA], x, y, z), grad(perm[BA], x - 1, y, z), u),
        lerp(grad(perm[AB], x, y - 1, z), grad(perm[BB], x - 1, y - 1, z), u), v),
      lerp(
        lerp(grad(perm[AA + 1], x, y, z - 1), grad(perm[BA + 1], x - 1, y, z - 1), u),
        lerp(grad(perm[AB + 1], x, y - 1, z - 1), grad(perm[BB + 1], x - 1, y - 1, z - 1), u), v),
      w);
  }
  return { noise3, noise2: (x, y) => noise3(x, y, 0.371) };
})();

/* ============================================================
   2. AUDIO ENGINE — эмбиент-бас из математики
   ============================================================ */
class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.enabled = false;
    this.level = 0;
    this.targetFreq = 55;
    this.bins = null;
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();

    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyser.smoothingTimeConstant = 0.82;
    this.bins = new Uint8Array(this.analyser.frequencyBinCount);
    this.master.connect(this.analyser);

    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 420;
    this.filter.Q.value = 7;
    this.filter.connect(this.master);

    const mk = (type, freq, gain) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g).connect(this.filter);
      o.start();
      return o;
    };

    this.sub = mk('sine', 55, 0.55);
    this.saw = mk('sawtooth', 55, 0.16);
    this.saw2 = mk('sawtooth', 55 * 1.006, 0.11);

    // LFO на фильтр — вибрация
    this.lfo = ctx.createOscillator();
    this.lfo.type = 'sine';
    this.lfo.frequency.value = 0.17;
    this.lfoGain = ctx.createGain();
    this.lfoGain.gain.value = 280;
    this.lfo.connect(this.lfoGain).connect(this.filter.frequency);
    this.lfo.start();

    // шумовой слой
    const len = Math.floor(ctx.sampleRate * 2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.5;
    this.noise = ctx.createBufferSource();
    this.noise.buffer = buf;
    this.noise.loop = true;
    this.noiseGain = ctx.createGain();
    this.noiseGain.gain.value = 0.045;
    this.noise.connect(this.noiseGain).connect(this.filter);
    this.noise.start();

    this.ready = true;
  }

  toggle() {
    this.init();
    if (!this.ctx) return false;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.enabled = !this.enabled;
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.linearRampToValueAtTime(this.enabled ? 0.32 : 0, t + 0.6);
    return this.enabled;
  }

  /* norm 0..1 (низ экрана = низкая нота) */
  setTone(norm) {
    if (!this.ready) return;
    this.targetFreq = 40 + Math.pow(clamp(norm, 0, 1), 1.6) * 210;
  }

  thump() {
    if (!this.ready || !this.enabled) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(190, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.35);
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + 0.46);
  }

  update(dt) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const cur = this.sub.frequency.value;
    const nf = lerp(cur, this.targetFreq, clamp(dt * 6, 0, 1));
    this.sub.frequency.setTargetAtTime(nf, t, 0.03);
    this.saw.frequency.setTargetAtTime(nf, t, 0.03);
    this.saw2.frequency.setTargetAtTime(nf * 1.006, t, 0.03);
    this.filter.frequency.setTargetAtTime(clamp(nf * 7, 200, 1900), t, 0.05);

    this.analyser.getByteFrequencyData(this.bins);
    let s = 0;
    for (let i = 0; i < this.bins.length; i++) s += this.bins[i];
    const avg = s / this.bins.length / 255;
    this.level = lerp(this.level, avg, clamp(dt * 8, 0, 1));
  }
}

/* ============================================================
   3. БАЗОВЫЙ ЭФФЕКТ
   ============================================================ */
class Effect {
  constructor(app) { this.app = app; this.w = 1; this.h = 1; }
  resize(w, h) { this.w = w; this.h = h; }
  update(dt, t) {}
  draw(ctx) {}
  pointer(x, y, dx, dy, down) {}
}

/* ============================================================
   4. ЭФФЕКТ 01 — ЖИДКИЙ ХРОМ / ГОЛОГРАФИЯ
   ============================================================ */
class LiquidChrome extends Effect {
  constructor(app) {
    super(app);
    this.small = document.createElement('canvas');
    this.sctx = this.small.getContext('2d');
    this.img = null;
    this.px = 0.5; this.py = 0.5;
    this.pvx = 0; this.pvy = 0;
    this.warp = 0;
    this.time = 0;
  }

  resize(w, h) {
    super.resize(w, h);
    const MAX = 150;
    if (w >= h) { this.sw = MAX; this.sh = Math.max(56, Math.round(MAX * h / w)); }
    else { this.sh = MAX; this.sw = Math.max(56, Math.round(MAX * w / h)); }
    this.small.width = this.sw;
    this.small.height = this.sh;
    this.img = this.sctx.createImageData(this.sw, this.sh);
  }

  pointer(x, y, dx, dy, down) {
    this.px = x / this.w;
    this.py = y / this.h;
    this.pvx = dx / this.w;
    this.pvy = dy / this.h;
    this.warp = Math.min(1.4, this.warp + Math.hypot(dx, dy) / 260);
  }

  update(dt, t) {
    this.time += dt;
    this.warp *= Math.pow(0.02, dt);
    const d = this.img.data;
    const lvl = this.app.audio.level;
    const scale = 3.1;
    const tt = this.time * 0.55;
    const warp = this.warp, px = this.px, py = this.py;
    const pvx = this.pvx, pvy = this.pvy;
    let i = 0;

    for (let y = 0; y < this.sh; y++) {
      const ny = y / this.sh;
      for (let x = 0; x < this.sw; x++) {
        const nx = x / this.sw;
        const dxp = nx - px, dyp = ny - py;
        const dist = Math.sqrt(dxp * dxp + dyp * dyp);
        const push = warp * 0.5 * Math.exp(-dist * 6);
        const wx = nx + dxp * push * 3 + pvx * 2.5;
        const wy = ny + dyp * push * 3 + pvy * 2.5;

        let v = Noise.noise3(wx * scale, wy * scale, tt);
        v += 0.5 * Noise.noise3(wx * scale * 2.3, wy * scale * 2.3, tt * 1.7);
        v = v * 0.66 + 0.5;
        v += lvl * 0.3 * Math.sin(tt * 4 + dist * 12);

        const r = 0.5 + 0.5 * Math.sin(TAU * (v * 1.6));
        const g = 0.5 + 0.5 * Math.sin(TAU * (v * 1.6 + 0.28));
        const b = 0.5 + 0.5 * Math.sin(TAU * (v * 1.6 + 0.58));

        d[i++] = clamp(Math.pow(r, 1.6) * 340, 0, 255);
        d[i++] = clamp(Math.pow(g, 1.6) * 340, 0, 255);
        d[i++] = clamp(Math.pow(b, 1.6) * 340, 0, 255);
        d[i++] = 255;
      }
    }
    this.sctx.putImageData(this.img, 0, 0);
  }

  draw(ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.small, 0, 0, this.w, this.h);
    // металлический блик
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = 0.3;
    ctx.drawImage(this.small, 0, 0, this.w, this.h);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
}

/* ============================================================
   5. ЭФФЕКТ 02 — НЕЙРОСЕТЬ / КИНЕТИЧЕСКАЯ ПЛАЗМА
   ============================================================ */
class NeuralPlasma extends Effect {
  constructor(app) {
    super(app);
    this.cv = document.createElement('canvas');
    this.c = this.cv.getContext('2d');
    this.pts = [];
    this.N = 230;
    this.seeded = false;
  }

  resize(w, h) {
    super.resize(w, h);
    this.cv.width = w;
    this.cv.height = h;
    if (!this.seeded) { this.seed(); this.seeded = true; }
  }

  seed() {
    this.pts = [];
    for (let i = 0; i < this.N; i++) {
      this.pts.push({
        x: Math.random() * this.w,
        y: Math.random() * this.h,
        vx: rand(-30, 30), vy: rand(-30, 30),
        r: rand(1.1, 3.2),
        ph: Math.random() * TAU
      });
    }
  }

  pointer(x, y, dx, dy, down) {
    if (!down) return;
    const R = Math.max(this.w, this.h) * 0.5;
    for (const p of this.pts) {
      const ddx = p.x - x, ddy = p.y - y;
      const d = Math.sqrt(ddx * ddx + ddy * ddy) + 0.001;
      const f = (1 - clamp(d / R, 0, 1)) * 2800;
      p.vx += (ddx / d) * f;
      p.vy += (ddy / d) * f;
    }
  }

  update(dt, t) {
    const c = this.c, W = this.w, H = this.h;
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = 'rgba(3,0,10,0.16)';
    c.fillRect(0, 0, W, H);

    const lvl = this.app.audio.level;
    const cx = W / 2, cy = H / 2;
    const pts = this.pts;
    const damp = Math.pow(0.36, dt);

    for (const p of pts) {
      const dx = cx - p.x, dy = cy - p.y;
      const d = Math.sqrt(dx * dx + dy * dy) + 0.001;
      p.vx += (dx / d) * 26 * dt;
      p.vy += (dy / d) * 26 * dt;
      p.vx += (-dy / d) * 42 * dt;
      p.vy += (dx / d) * 42 * dt;
      p.vx *= damp; p.vy *= damp;
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.x < -20) p.x = W + 20; else if (p.x > W + 20) p.x = -20;
      if (p.y < -20) p.y = H + 20; else if (p.y > H + 20) p.y = -20;
    }

    c.globalCompositeOperation = 'lighter';
    const MAXD = 132, MAXD2 = MAXD * MAXD;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      for (let j = i + 1; j < pts.length; j++) {
        const b = pts[j];
        const dx = a.x - b.x, dy = a.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 > MAXD2) continue;
        const al = (1 - Math.sqrt(d2) / MAXD) * (0.3 + lvl * 0.7);
        c.strokeStyle = 'rgba(0,255,200,' + al.toFixed(3) + ')';
        c.lineWidth = 0.7;
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.lineTo(b.x, b.y);
        c.stroke();
      }
    }

    for (const p of pts) {
      const pulse = 0.6 + 0.4 * Math.sin(t * 3 + p.ph) + lvl;
      const r = p.r * (1 + lvl * 1.8);
      const g = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 6);
      g.addColorStop(0, 'rgba(255,0,190,' + clamp(0.9 * pulse, 0, 1).toFixed(3) + ')');
      g.addColorStop(0.4, 'rgba(140,0,255,' + clamp(0.35 * pulse, 0, 1).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.beginPath(); c.arc(p.x, p.y, r * 6, 0, TAU); c.fill();
      c.fillStyle = '#fff';
      c.beginPath(); c.arc(p.x, p.y, r * 0.9, 0, TAU); c.fill();
    }
    c.globalCompositeOperation = 'source-over';
  }

  draw(ctx) { ctx.drawImage(this.cv, 0, 0, this.w, this.h); }
}

/* ============================================================
   6. ЭФФЕКТ 03 — ГЛИТЧ-КОСМОС / 3D ТОННЕЛЬ
   ============================================================ */
class GlitchTunnel extends Effect {
  constructor(app) {
    super(app);
    this.cv = document.createElement('canvas');
    this.c = this.cv.getContext('2d');
    this.rings = [];
    this.seeded = false;
    this.speed = 1.6;
    this.glitch = 0;
    this.nextGlitch = 1.4;
    this.rot = 0;
  }

  resize(w, h) {
    super.resize(w, h);
    this.cv.width = w;
    this.cv.height = h;
    if (!this.seeded) {
      for (let i = 0; i < 46; i++) this.rings.push(this.mkRing(i / 46));
      this.seeded = true;
    }
  }

  mkRing(z) {
    return {
      z: 0.6 + z * 26,
      rot: Math.random() * TAU,
      spin: rand(-0.55, 0.55),
      sides: [3, 4, 6, 8][(Math.random() * 4) | 0],
      rad: rand(0.55, 1.5)
    };
  }

  pointer(x, y, dx, dy, down) {
    this.speed = clamp(this.speed + dy * 0.02, 0.6, 6);
  }

  update(dt, t) {
    const c = this.c, W = this.w, H = this.h;
    const lvl = this.app.audio.level;

    this.rot += dt * 0.25;
    this.speed = lerp(this.speed, 1.6 + lvl * 4, clamp(dt * 2, 0, 1));

    this.nextGlitch -= dt;
    if (this.nextGlitch <= 0) {
      this.glitch = rand(0.06, 0.22);
      this.nextGlitch = rand(0.6, 2.4);
    }
    this.glitch = Math.max(0, this.glitch - dt);

    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = 'rgba(2,0,8,0.35)';
    c.fillRect(0, 0, W, H);

    const cx = W / 2, cy = H / 2;
    const focal = Math.min(W, H) * 0.9;
    const ab = 2 + lvl * 8 + this.glitch * 40;

    const shapes = [];
    for (const r of this.rings) {
      r.z -= this.speed * dt * 3.2;
      r.rot += r.spin * dt;
      if (r.z < 0.5) { Object.assign(r, this.mkRing(1)); r.z = 26; }
      const s = focal / r.z;
      const R = r.rad * s * 0.55;
      if (R < 2) continue;
      shapes.push({
        x: cx + Math.sin(r.rot) * R * 0.35,
        y: cy + Math.cos(r.rot * 0.7) * R * 0.35,
        r: R, sides: r.sides, rot: r.rot, z: r.z
      });
    }
    shapes.sort((a, b) => b.z - a.z);

    c.globalCompositeOperation = 'lighter';
    const CH = [
      ['rgba(255,40,90,', -ab],
      ['rgba(40,255,150,', 0],
      ['rgba(60,120,255,', ab]
    ];
    for (const sh of shapes) {
      const a = clamp(1 - sh.z / 26, 0.05, 1);
      const lw = clamp(60 / sh.z, 0.6, 6);
      for (let ci = 0; ci < 3; ci++) {
        c.strokeStyle = CH[ci][0] + a.toFixed(3) + ')';
        c.lineWidth = lw;
        c.beginPath();
        const n = sh.sides, off = CH[ci][1];
        for (let k = 0; k <= n; k++) {
          const ang = sh.rot + (k / n) * TAU;
          const px = sh.x + Math.cos(ang) * sh.r + off;
          const py = sh.y + Math.sin(ang) * sh.r;
          if (k === 0) c.moveTo(px, py); else c.lineTo(px, py);
        }
        c.stroke();
      }
    }
    c.globalCompositeOperation = 'source-over';

    if (this.glitch > 0) {
      const n = 6 + ((Math.random() * 8) | 0);
      for (let i = 0; i < n; i++) {
        const sy = Math.random() * H;
        const sh2 = rand(6, 40);
        const dx = rand(-60, 60) * this.glitch * 6;
        c.drawImage(this.cv, 0, sy, W, sh2, dx, sy, W, sh2);
      }
      if (Math.random() < 0.5) {
        c.globalCompositeOperation = 'lighter';
        c.fillStyle = 'rgba(255,0,120,' + (this.glitch * 0.5).toFixed(3) + ')';
        c.fillRect(0, 0, W, H);
        c.globalCompositeOperation = 'source-over';
      }
    }
  }

  draw(ctx) { ctx.drawImage(this.cv, 0, 0, this.w, this.h); }
}

/* ============================================================
   7. ПРИЛОЖЕНИЕ — цикл, переходы, bloom, тряска
   ============================================================ */
class App {
  constructor() {
    this.cv = document.getElementById('stage');
    this.ctx = this.cv.getContext('2d', { alpha: false });

    this.buf = document.createElement('canvas');
    this.bctx = this.buf.getContext('2d', { alpha: false });
    this.prev = document.createElement('canvas');
    this.pctx = this.prev.getContext('2d', { alpha: false });
    this.bloom = document.createElement('canvas');
    this.blctx = this.bloom.getContext('2d');

    this.audio = new AudioEngine();
    this.effects = [new LiquidChrome(this), new NeuralPlasma(this), new GlitchTunnel(this)];
    this.idx = 0;
    this.active = this.effects[0];

    this.trans = 1;
    this.transDur = 0.85;
    this.flash = 0;
    this.shake = 0;
    this.dpr = 1;
    this.t = 0;
    this.fps = 0;
    this._acc = 0; this._n = 0;

    this.pointer = { x: 0, y: 0, down: false };

    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.bindInput();
    this.bindUI();

    this.last = performance.now();
    requestAnimationFrame(this.loop);
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.round(w * this.dpr), H = Math.round(h * this.dpr);
    this.W = W; this.H = H;
    this.cv.width = W; this.cv.height = H;
    this.cv.style.width = w + 'px'; this.cv.style.height = h + 'px';
    this.buf.width = W; this.buf.height = H;
    this.prev.width = W; this.prev.height = H;
    this.bloom.width = Math.max(1, W >> 2);
    this.bloom.height = Math.max(1, H >> 2);
    for (const e of this.effects) e.resize(W, H);
  }

  bindInput() {
    const cv = this.cv;
    const pos = ev => {
      const r = cv.getBoundingClientRect();
      const p = ev.touches && ev.touches[0] ? ev.touches[0] : ev;
      return { x: (p.clientX - r.left) * this.dpr, y: (p.clientY - r.top) * this.dpr };
    };
    const down = ev => {
      const p = pos(ev);
      this.pointer.x = p.x; this.pointer.y = p.y; this.pointer.down = true;
      this.audio.setTone(1 - clamp(p.y / this.H, 0, 1));
      this.burst(p.x, p.y);
    };
    const move = ev => {
      const p = pos(ev);
      const dx = p.x - this.pointer.x, dy = p.y - this.pointer.y;
      this.pointer.x = p.x; this.pointer.y = p.y;
      this.audio.setTone(1 - clamp(p.y / this.H, 0, 1));
      this.active.pointer(p.x, p.y, dx, dy, this.pointer.down);
      if (ev.cancelable) ev.preventDefault();
    };
    const up = () => { this.pointer.down = false; };

    cv.addEventListener('mousedown', down);
    cv.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    cv.addEventListener('touchstart', e => { down(e); e.preventDefault(); }, { passive: false });
    cv.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('touchend', up);
  }

  bindUI() {
    document.querySelectorAll('.fx').forEach((b, i) =>
      b.addEventListener('click', () => this.setEffect(i)));

    const ab = document.getElementById('audioBtn');
    ab.addEventListener('click', () => {
      const on = this.audio.toggle();
      ab.classList.toggle('on', on);
      ab.querySelector('span').textContent = on ? 'ЗВУК ВКЛ' : 'ЗВУК ВЫКЛ';
    });

    setTimeout(() => {
      const h = document.getElementById('hint');
      if (h) h.classList.add('fade');
    }, 6500);
  }

  burst(x, y) {
    this.flash = 1;
    this.shake = 14 * this.dpr;
    this.active.pointer(x, y, 0, 0, true);
    this.audio.thump();
  }

  setEffect(i) {
    if (i === this.idx) return;
    this.pctx.setTransform(1, 0, 0, 1, 0, 0);
    this.pctx.drawImage(this.buf, 0, 0);
    this.idx = i;
    this.active = this.effects[i];
    this.trans = 0;
    this.flash = 0.7;
    this.shake = 8 * this.dpr;
    document.querySelectorAll('.fx').forEach((b, k) =>
      b.classList.toggle('active', k === i));
  }

  loop = now => {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.t += dt;

    this.audio.update(dt);
    this.active.update(dt, this.t);
    this.render(dt);

    this._acc += dt; this._n++;
    if (this._acc > 0.5) {
      this.fps = Math.round(this._n / this._acc);
      this._acc = 0; this._n = 0;
      document.getElementById('fps').textContent = this.fps;
      document.getElementById('lvl').textContent = Math.round(this.audio.level * 100);
    }
    requestAnimationFrame(this.loop);
  };

  render(dt) {
    const ctx = this.ctx, W = this.W, H = this.H;
    this.flash *= Math.pow(0.02, dt);
    this.shake *= Math.pow(0.0015, dt);

    // --- эффект в буфер ---
    const b = this.bctx;
    b.setTransform(1, 0, 0, 1, 0, 0);
    b.globalCompositeOperation = 'source-over';
    b.globalAlpha = 1;
    b.fillStyle = '#000';
    b.fillRect(0, 0, W, H);
    this.active.draw(b);

    // --- cross-fade + цифровой распад ---
    if (this.trans < 1) {
      this.trans = Math.min(1, this.trans + dt / this.transDur);
      const p = this.trans;
      b.globalAlpha = 1 - p;
      b.drawImage(this.prev, 0, 0);
      b.globalAlpha = 1;
      const bw = W / 8, bh = H / 14;
      for (let i = 0; i < 26; i++) {
        if (Math.random() > p) {
          const bx = ((Math.random() * 8) | 0) * bw;
          const by = ((Math.random() * 14) | 0) * bh;
          b.drawImage(this.prev, bx, by, bw, bh,
            bx + (Math.random() * 2 - 1) * 30, by, bw, bh);
        }
      }
    }

    // --- на экран + тряска ---
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    const s = this.shake;
    if (s > 0.1) ctx.translate((Math.random() * 2 - 1) * s, (Math.random() * 2 - 1) * s);
    ctx.drawImage(this.buf, 0, 0);

    // --- BLOOM ---
    const bl = this.blctx;
    bl.setTransform(1, 0, 0, 1, 0, 0);
    bl.globalCompositeOperation = 'source-over';
    bl.clearRect(0, 0, this.bloom.width, this.bloom.height);
    bl.filter = 'blur(12px)';
    bl.drawImage(this.buf, 0, 0, this.bloom.width, this.bloom.height);
    bl.filter = 'none';
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.5 + this.flash * 0.5;
    ctx.drawImage(this.bloom, 0, 0, W, H);
    ctx.globalAlpha = 1;

    // --- FLASH ---
    if (this.flash > 0.002) {
      const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.75);
      g.addColorStop(0, 'rgba(255,255,255,' + this.flash.toFixed(3) + ')');
      g.addColorStop(0.35, 'rgba(255,0,170,' + (this.flash * 0.55).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
  }
}

window.addEventListener('load', () => { window.LAB = new App(); });
