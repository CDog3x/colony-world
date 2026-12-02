// v0.16-a quieter sound: procedural Web Audio, off by default. Work stays off the frame path.
const VOICE_CAP = 12;
const LS_MUTE = 'cw.audio.mute', LS_VOL = 'cw.audio.vol', LS_MUSIC = 'cw.audio.music', LS_REV = 'cw.audio.rev';
const AUDIO_REV = '16a';
const MASTER_ATTEN = 10 ** (-12 / 20); // about -12 dB versus v0.15


const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ls = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };

function surface(sim, x, y) {
  if (!sim || !sim.world) return 'grass';
  if ((sim.snowCover || 0) > 0.35) return 'snow';
  const w = sim.world, i = w.idx(Math.floor(x), Math.floor(y));
  if (i < 0) return 'grass';
  if (w.terrain && w.terrain[i] === 9) return 'floor'; // T.WOODFLOOR
  if (w.roof && w.roof[i]) return 'floor';
  const id = w.thingAt && w.thingAt[i];
  if (id >= 0 && w.things[id] && /floor|bed/i.test(String(w.things[id].kind || ''))) return 'floor';
  return 'grass';
}

export class GameAudio {
  constructor() {
    this.VOICE_CAP = VOICE_CAP;
    this.ctx = null;
    this.unlocked = false;
    this.migratePrefs();
    this.mute = ls(LS_MUTE, '1') === '1'; // off unless the player has turned it on after the v0.16 migrate
    this.vol = clamp(parseFloat(ls(LS_VOL, '0.7')), 0, 1);
    this.musicOn = ls(LS_MUSIC, '0') === '1'; // off by default
    this.hidden = typeof document !== 'undefined' && document.hidden;
    this.voices = [];
    this.q = [];
    this.beds = null;
    this.last = new Map();
    this.listener = { x: 0, y: 0 };
    this.sim = null;
    this.R = null;
    this.noise = null;
    this.master = null;
    this.comp = null;
    this.bus = null;
    this.musicGain = null;
    this.musicNext = 0;
    this.emberOn = false;
    this.emberT = 0;
    this.timer = null;
    this.stats = { voices: 0, stolen: 0, plays: 0, ui: 0, errors: 0 };
    this._armed = false;
    if (typeof window !== 'undefined') this.arm();
  }
  arm() {
    if (this._armed) return; this._armed = true;
    const go = () => this.unlock();
    for (const ev of ['pointerdown', 'touchend', 'click', 'keydown']) window.addEventListener(ev, go, { capture: true });
    this._unlockEv = go;
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
      this.hidden = document.hidden;
      this.applyGain();
      if (this.ctx) {
        if (this.hidden) this.ctx.suspend().catch(() => {});
        else if (!this.mute) this.ctx.resume().catch(() => {});
      }
    });
  }
  migratePrefs() {
    if (ls(LS_REV, '') === AUDIO_REV) return;
    lsSet(LS_MUTE, '1');
    lsSet(LS_MUSIC, '0');
    lsSet(LS_REV, AUDIO_REV);
  }
  unlock() {
    if (this.unlocked && this.ctx && this.ctx.state !== 'closed') {
      if (this.ctx.state === 'suspended' && !this.hidden && !this.mute) this.ctx.resume().catch(() => {});
      return this.ctx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    const ctx = new AC({ latencyHint: 'interactive' });
    this.ctx = ctx;
    const master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.knee.value = 12; comp.ratio.value = 3; comp.attack.value = 0.003; comp.release.value = 0.15;
    const bus = ctx.createGain();
    bus.connect(comp); comp.connect(master); master.connect(ctx.destination);
    this.master = master; this.comp = comp; this.bus = bus;
    this.musicGain = ctx.createGain(); this.musicGain.gain.value = 0; this.musicGain.connect(bus);
    this.noise = this.makeNoise(12);
    this.unlocked = true;
    this.applyGain();
    this.startBeds();
    if (!this.timer) this.timer = setInterval(() => this.pump(), 50);
    ctx.resume().catch(() => {});
    return ctx;
  }
  makeNoise(sec) {
    const ctx = this.ctx, n = Math.floor(ctx.sampleRate * sec), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) { last = last * 0.98 + (Math.random() * 2 - 1) * 0.02; d[i] = (Math.random() * 2 - 1) * 0.35 + last; }
    // seamless loop: crossfade the wrap so beds do not click or show a period
    const fade = Math.min(n >> 3, Math.floor(ctx.sampleRate * 0.35));
    for (let i = 0; i < fade; i++) {
      const w = i / fade, a = d[i], b = d[n - fade + i];
      d[n - fade + i] = b * (1 - w) + a * w;
    }
    return buf;
  }
  attach(sim, R) { this.sim = sim; this.R = R; this.hook(); }
  hook() {
    const s = this.sim; if (!s || s._audioHooked) return; s._audioHooked = true;
    const h = s.hearing, he = h.emit.bind(h);
    h.emit = (x, y, str, kind, src) => { he(x, y, str, kind, src); if (kind && kind !== 'scent') this.event(kind, x, y, str, src); };
    if (this.R && this.R.sound) {
      const se = this.R.sound.emit.bind(this.R.sound);
      this.R.sound.emit = (x, y, str, kind, src) => { se(x, y, str, kind, src); if (kind === 'fire') this.event('fire', x, y, str, src); };
    }
  }
  applyGain() {
    if (!this.master || !this.ctx) return;
    const v = (this.mute || this.hidden) ? 0 : this.vol * MASTER_ATTEN;
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(v, t, 0.06);
    if (this.musicGain) this.musicGain.gain.setTargetAtTime(this.musicOn && v > 0 ? 0.12 : 0, t, 0.3);
  }
  setMute(m) { this.mute = !!m; lsSet(LS_MUTE, this.mute ? '1' : '0'); this.applyGain(); if (this.ctx && !this.mute && !this.hidden) this.ctx.resume().catch(() => {}); }
  setVol(v) { this.vol = clamp(v, 0, 1); lsSet(LS_VOL, String(this.vol)); this.applyGain(); }
  setMusic(on) { this.musicOn = !!on; lsSet(LS_MUSIC, this.musicOn ? '1' : '0'); this.applyGain(); }
  live() { return this.unlocked && this.ctx && !this.mute && !this.hidden && this.vol > 0.001 && this.ctx.state !== 'suspended'; }
  listen() {
    if (this.R && this.R.cam) { this.listener.x = this.R.cam.x; this.listener.y = this.R.cam.y; return; }
    const p = this.sim && this.sim.pawns && this.sim.pawns[0];
    if (p) { this.listener.x = p.x; this.listener.y = p.y; }
  }
  atten(x, y) {
    if (x == null || y == null) return { g: 1, pan: 0 };
    const dx = x - this.listener.x, dy = y - this.listener.y, d = Math.hypot(dx, dy);
    const max = 18; if (d >= max) return { g: 0, pan: 0 };
    return { g: Math.pow(1 - d / max, 1.35), pan: clamp(dx / 12, -0.85, 0.85) };
  }
  prune() {
    const t = this.ctx ? this.ctx.currentTime : 0;
    this.voices = this.voices.filter(v => {
      if (v.until && t > v.until + 0.05) { try { v.stop(); } catch (e) {} return false; }
      return true;
    });
    this.stats.voices = this.voices.length;
  }
  steal(pri) {
    this.prune();
    while (this.voices.length >= VOICE_CAP) {
      let i = 0;
      for (let k = 1; k < this.voices.length; k++) {
        const a = this.voices[k], b = this.voices[i];
        if (a.pri < b.pri || (a.pri === b.pri && (a.amp || 0) < (b.amp || 0))) i = k;
      }
      const v = this.voices.splice(i, 1)[0];
      try { v.stop(); } catch (e) {}
      this.stats.stolen++;
    }
  }
  voice(nodes, dur, pri, amp) {
    const ctx = this.ctx, until = ctx.currentTime + dur;
    const stop = () => { for (const n of nodes) try { if (n.stop) n.stop(); if (n.disconnect) n.disconnect(); } catch (e) {} };
    const rec = { stop, until, pri, amp: amp || 0.2 };
    this.steal(pri);
    this.voices.push(rec);
    this.stats.voices = this.voices.length;
    this.stats.plays++;
    return rec;
  }
  out(g, pan) {
    const ctx = this.ctx, gn = ctx.createGain(); gn.gain.value = g;
    if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; gn.connect(p); p.connect(this.bus); }
    else gn.connect(this.bus);
    return gn;
  }
  srcNoise(loop = true) {
    const s = this.ctx.createBufferSource(); s.buffer = this.noise; s.loop = loop; return s;
  }
  filt(type, freq, q) {
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; if (q) f.Q.value = q; return f;
  }
  event(kind, x, y, str, src) {
    if (kind === 'scent') return;
    this.q.push({ kind, x, y, str: str || 0.5, src, ui: false });
    if (this.q.length > 40) this.q.shift();
  }
  ui(kind) { this.q.push({ kind, ui: true }); if (this.q.length > 40) this.q.shift(); this.stats.ui++; }
  eventOk(kind, src, minMs) {
    const key = kind + ':' + (src && (src.id != null ? src.id : src.kind) || '');
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const last = this.last.get(key) || 0;
    if (now - last < minMs) return false;
    this.last.set(key, now);
    return true;
  }
  pump() {
    try {
      if (this.ctx && this.ctx.state === 'suspended' && !this.hidden && !this.mute) this.ctx.resume().catch(() => {});
      if (!this.live()) { this.q.length = 0; this.updateBeds(0); return; }
      this.listen();
      this.scanField();
      this.updateBeds(1);
      this.tickMusic();
      this.tickEmber();
      const batch = this.q.splice(0, 16);
      for (const e of batch) {
        if (e.ui) this.playUi(e.kind);
        else this.playSpot(e.kind, e.x, e.y, e.str, e.src);
      }
    } catch (err) { this.stats.errors++; }
  }
  scanField() {
    const s = this.sim; if (!s || !s.hearing || !s.hearing.sounds) return;
    for (const q of s.hearing.sounds) {
      const k = q.kind;
      if (k === 'step') continue;
      else if (k === 'chop' || k === 'mine' || k === 'hammer' || k === 'hoe' || k === 'pick') {
        if (this.eventOk(k, q.src, 6000)) this.event(k, q.x, q.y, q.str, q.src);
      }
    }
    // growls for hunting wolves that aren't already emitting
    if (s.animals && s.animals.wolves) {
      for (const o of s.animals.wolves) {
        if (o.dead || (o.st !== 'hunt' && o.st !== 'circle')) continue;
        if (this.eventOk('growl', o, 2400)) this.event('growl', o.x, o.y, 0.55, o);
      }
    }
  }
  startBeds() {
    if (this.beds || !this.ctx) return;
    const bed = (type, freq, q, base, am) => {
      const src = this.srcNoise(true), f = this.filt(type, freq, q), g = this.ctx.createGain();
      g.gain.value = 0; src.connect(f);
      let last = f;
      if (am) {
        const amG = this.ctx.createGain(); amG.gain.value = 1;
        const lfo = this.ctx.createOscillator(), lg = this.ctx.createGain();
        lfo.frequency.value = am; lg.gain.value = 0.25;
        lfo.connect(lg); lg.connect(amG.gain); lfo.start();
        f.connect(amG); last = amG;
      }
      last.connect(g); g.connect(this.bus); src.start();
      return { src, f, g, base: base || 0 };
    };
    this.beds = {
      rain: bed('highpass', 1800, 0.7, 0.035),
      wind: bed('lowpass', 380, 0.6, 0.018),
      snow: bed('lowpass', 900, 0.5, 0.016),
      stream: bed('bandpass', 620, 0.9, 0.022),
      crickets: bed('bandpass', 4200, 4, 0.012, 8),
    };
    this.beds.birdNext = 0;
  }
  waterNear() {
    const s = this.sim, w = s && s.world; if (!w) return 0;
    const lx = this.listener.x, ly = this.listener.y;
    let best = 18;
    const x0 = Math.max(0, Math.floor(lx - 16)), y0 = Math.max(0, Math.floor(ly - 16));
    const x1 = Math.min(w.W - 1, Math.ceil(lx + 16)), y1 = Math.min(w.H - 1, Math.ceil(ly + 16));
    const T = { DEEP: 0, SHALLOW: 1 }; // world.js: T.DEEP is first water; fall back to numeric compare
    for (let y = y0; y <= y1; y += 2) for (let x = x0; x <= x1; x += 2) {
      const t = w.terrain[w.idx(x, y)];
      if (t <= 1) { const d = Math.hypot(x + 0.5 - lx, y + 0.5 - ly); if (d < best) best = d; }
    }
    return best >= 18 ? 0 : Math.pow(1 - best / 18, 1.2);
  }
  updateBeds(on) {
    if (!this.beds || !this.ctx) return;
    const t = this.ctx.currentTime, s = this.sim;
    const hour = s ? (s.hour ?? ((s.minute || 0) % 1440) / 60) : 12;
    const day = hour >= 6 && hour < 20;
    const rain = s && s.weather ? (s.weather.rain || 0) : 0;
    const season = s && s.seasonVals ? s.seasonVals().si : 0;
    const winter = season === 3;
    const snow = s ? Math.max(s.snowCover || 0, winter && rain < 0.15 ? 0.2 : 0) : 0;
    const mute = !on || !this.live() ? 0 : 1;
    const set = (b, v) => { b.g.gain.setTargetAtTime(Math.max(0, v) * mute, t, 0.8); };
    set(this.beds.rain, rain * this.beds.rain.base * 1.4);
    set(this.beds.wind, (0.25 + (winter ? 0.35 : 0.1) + rain * 0.3) * this.beds.wind.base);
    set(this.beds.snow, snow * (0.4 + (1 - rain)) * this.beds.snow.base);
    set(this.beds.stream, this.waterNear() * this.beds.stream.base * (1 - rain * 0.3));
    const cricket = (!day && !winter) ? (1 - rain * 0.7) * this.beds.crickets.base : (!day && winter ? 0.15 * this.beds.crickets.base : 0);
    set(this.beds.crickets, cricket);
    // sporadic daytime birds (spring/summer louder, winter nearly gone)
    if (mute && day && rain < 0.6 && this.ctx.currentTime >= this.beds.birdNext) {
      const wait = 10 + Math.random() * (winter ? 24 : 16);
      this.beds.birdNext = this.ctx.currentTime + wait;
      if (season !== 3 || Math.random() < 0.2) this.playBird();
    }
  }
  playBird() {
    if (!this.eventOk('bird', null, 400)) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const n = 1 + (Math.random() < 0.5 ? 1 : 0) + (Math.random() < 0.3 ? 1 : 0);
    const nodes = [];
    const dest = this.out(0.7, (Math.random() * 2 - 1) * 0.6);
    for (let i = 0; i < n; i++) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      const f0 = 1800 + Math.random() * 2200, f1 = f0 * (0.85 + Math.random() * 0.4);
      const t0 = t + i * 0.09, d = 0.07 + Math.random() * 0.08;
      o.type = 'sine'; o.frequency.setValueAtTime(f0, t0); o.frequency.exponentialRampToValueAtTime(Math.max(200, f1), t0 + d);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.02, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
      o.connect(g); g.connect(dest); o.start(t0); o.stop(t0 + d + 0.02);
      nodes.push(o, g);
    }
    this.voice(nodes, 0.5, 1, 0.04);
  }
  osc(type, freq, t0, dur, a, dest) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type;
    if (typeof freq === 'function') freq(o, t0); else o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, a), t0 + Math.min(0.02, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(dest); o.start(t0); o.stop(t0 + dur + 0.02);
    return [o, g];
  }
  burst(t0, dur, a, dest, type, freq, q) {
    const s = this.srcNoise(true), f = this.filt(type || 'bandpass', freq || 800, q || 1), g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, a), t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(f); f.connect(g); g.connect(dest); s.start(t0); s.stop(t0 + dur + 0.02);
    return [s, f, g];
  }
  playSpot(kind, x, y, str, src) {
    if (!this.live()) return;
    const at = this.atten(x, y); if (at.g <= 0.01 && kind !== 'howl') return;
    const min = { chop: 6000, mine: 6000, hammer: 6000, hoe: 8000, pick: 6000, cook: 5000, fire: 8000, yip: 4000, howl: 8000, growl: 8000, shout: 4000, fall: 2000, twang: 800, draw: 800, dig: 6000 };
    const k = kind === 'mine' && str && str < 0.4 ? 'dig' : kind;
    if (k === 'step' || k.startsWith('step:') || k === 'deer' || k === 'wolf' || k === 'raider' || k === 'drop') return;
    if (!this.eventOk('play:' + k, src, min[k] || 800)) return;
    const dest = this.out(at.g * (0.28 + 0.35 * (str || 0.5)), at.pan);
    const t0 = this.ctx.currentTime;
    let nodes = [], dur = 0.25, pri = 2, amp = 0.12;
    if (k === 'chop') {
      nodes = this.burst(t0, 0.12, 0.22, dest, 'bandpass', 500, 1).concat(this.osc('sine', 90, t0, 0.1, 0.12, dest));
      dur = 0.2; pri = 3; amp = 0.2;
    } else if (k === 'mine') {
      nodes = this.burst(t0, 0.14, 0.2, dest, 'bandpass', 1400, 2).concat(this.osc('triangle', 420, t0, 0.08, 0.07, dest));
      dur = 0.22; pri = 3; amp = 0.18;
    } else if (k === 'dig') {
      nodes = this.burst(t0, 0.18, 0.16, dest, 'lowpass', 500, 0.7);
      dur = 0.22; pri = 2; amp = 0.12;
    } else if (k === 'hammer') {
      nodes = this.burst(t0, 0.09, 0.18, dest, 'bandpass', 900, 1.4).concat(this.osc('sine', 180, t0, 0.07, 0.08, dest));
      dur = 0.16; pri = 3; amp = 0.16;
    } else if (k === 'hoe' || k === 'pick') {
      nodes = this.burst(t0, 0.1, 0.1, dest, 'bandpass', 700, 1);
      dur = 0.14; pri = 2;
    } else if (k === 'cook') {
      nodes = this.burst(t0, 0.5, 0.07, dest, 'highpass', 2000, 0.6);
      dur = 0.55; pri = 1; amp = 0.06;
    } else if (k === 'fire') {
      nodes = this.burst(t0, 0.35, 0.1, dest, 'bandpass', 800, 0.8);
      dur = 0.4; pri = 1; amp = 0.08;
    } else if (k === 'draw') {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = 'sawtooth'; o.frequency.setValueAtTime(80, t0); o.frequency.linearRampToValueAtTime(140, t0 + 0.35);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.05, t0 + 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.45);
      const f = this.filt('lowpass', 400, 0.7); o.connect(f); f.connect(g); g.connect(dest); o.start(t0); o.stop(t0 + 0.48);
      nodes = [o, f, g]; dur = 0.5; pri = 3; amp = 0.08;
    } else if (k === 'twang') {
      nodes = this.pluck(t0, 196, 0.5, 0.12, dest).concat(this.burst(t0, 0.08, 0.06, dest, 'bandpass', 1800, 1));
      dur = 0.55; pri = 4; amp = 0.14;
    } else if (k === 'fall' || k === 'deer' && src && src.st === 'flee') {
      nodes = this.burst(t0, 0.35, 0.16, dest, 'lowpass', 500, 0.8).concat(this.osc('sine', 70, t0, 0.2, 0.08, dest));
      dur = 0.4; pri = 3; amp = 0.14;
    } else if (k === 'deer') {
      nodes = this.burst(t0, 0.1, 0.05, dest, 'bandpass', 600, 0.8);
      dur = 0.12; pri = 1; amp = 0.05;
    } else if (k === 'yip') {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = 'triangle'; o.frequency.setValueAtTime(980, t0); o.frequency.exponentialRampToValueAtTime(1400, t0 + 0.06); o.frequency.exponentialRampToValueAtTime(700, t0 + 0.16);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.09, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
      o.connect(g); g.connect(dest); o.start(t0); o.stop(t0 + 0.2);
      nodes = [o, g]; dur = 0.22; pri = 3; amp = 0.1;
    } else if (k === 'howl') {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain(), f = this.filt('lowpass', 900, 0.8);
      o.type = 'sawtooth'; o.frequency.setValueAtTime(220, t0); o.frequency.linearRampToValueAtTime(340, t0 + 0.7); o.frequency.linearRampToValueAtTime(260, t0 + 1.6);
      g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(0.08, t0 + 0.3); g.gain.linearRampToValueAtTime(0.06, t0 + 1.1); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.8);
      const vib = this.ctx.createOscillator(), vg = this.ctx.createGain(); vib.frequency.value = 5; vg.gain.value = 8; vib.connect(vg); vg.connect(o.frequency);
      o.connect(f); f.connect(g); g.connect(dest); o.start(t0); o.stop(t0 + 1.85); vib.start(t0); vib.stop(t0 + 1.85);
      nodes = [o, g, f, vib, vg]; dur = 1.9; pri = 5; amp = 0.12;
    } else if (k === 'growl') {
      nodes = this.burst(t0, 0.4, 0.14, dest, 'lowpass', 220, 0.8).concat(this.osc('sawtooth', 70, t0, 0.35, 0.07, dest));
      dur = 0.45; pri = 3; amp = 0.12;
    } else if (k === 'wolf') {
      nodes = this.burst(t0, 0.1, 0.05, dest, 'lowpass', 400, 0.6);
      dur = 0.12; pri = 1; amp = 0.04;
    } else if (k === 'raider') {
      nodes = this.burst(t0, 0.1, 0.05, dest, 'lowpass', 350, 0.6); dur = 0.12; pri = 1; amp = 0.04;
    } else if (k === 'shout') {
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = 'sawtooth'; o.frequency.setValueAtTime(280, t0); o.frequency.linearRampToValueAtTime(220, t0 + 0.22);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.07, t0 + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.28);
      const f = this.filt('bandpass', 600, 2); o.connect(f); f.connect(g); g.connect(dest); o.start(t0); o.stop(t0 + 0.3);
      nodes = [o, g, f].concat(this.burst(t0, 0.18, 0.06, dest, 'bandpass', 900, 1));
      dur = 0.32; pri = 4; amp = 0.1;
    } else if (k === 'drop') {
      nodes = this.burst(t0, 0.12, 0.08, dest, 'lowpass', 300, 0.5).concat(this.osc('sine', 80, t0, 0.1, 0.05, dest));
      dur = 0.16; pri = 2;
    } else return;
    this.voice(nodes, dur, pri, amp);
  }
  pluck(t0, freq, dur, a, dest) {
    const ctx = this.ctx, n = Math.max(20, Math.floor(ctx.sampleRate / freq));
    const buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const f = this.filt('lowpass', freq * 3.5, 0.6), g = ctx.createGain();
    g.gain.setValueAtTime(a, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(dest); src.start(t0); src.stop(t0 + dur + 0.02);
    return [src, f, g];
  }
  playUi(kind) {
    if (!this.live() && kind !== 'ember') return;
    if (!this.ctx) return;
    const dest = this.out(1, 0), t0 = this.ctx.currentTime;
    let nodes = [], dur = 0.2, pri = 4, amp = 0.1;
    if (kind === 'tap' || kind === 'alert' || kind === 'level') return; // no chime for routine events
    else if (kind === 'danger') {
      if (!this.eventOk('chime', null, 60000)) return; // at most one gentle chime per real minute
      nodes = this.osc('sine', 330, t0, 0.28, 0.035, dest).concat(this.osc('sine', 247, t0 + 0.16, 0.32, 0.028, dest));
      dur = 0.5; pri = 5; amp = 0.04;
    } else if (kind === 'trade') {
      nodes = this.osc('sine', 784, t0, 0.12, 0.035, dest).concat(this.osc('sine', 1046, t0 + 0.08, 0.18, 0.04, dest));
      dur = 0.3; pri = 5; amp = 0.05;
    } else if (kind === 'toll') {
      const bell = (f, dt, a) => this.osc('sine', f, t0 + dt, 1.6, a, dest).concat(this.osc('sine', f * 2.01, t0 + dt, 0.8, a * 0.3, dest));
      nodes = bell(196, 0, 0.055).concat(bell(147, 0.55, 0.04));
      dur = 2.2; pri = 6; amp = 0.07;
    } else if (kind === 'ember') {
      this.emberOn = true; this.emberT = 0; return;
    } else if (kind === 'ember-off') {
      this.emberOn = false; return;
    } else return;
    this.voice(nodes, dur, pri, amp);
  }
  tickEmber() {
    if (!this.emberOn || !this.live()) return;
    if (!this.eventOk('ember', null, 1600)) return;
    const dest = this.out(0.35, 0), t0 = this.ctx.currentTime;
    const nodes = this.burst(t0, 0.5, 0.035, dest, 'bandpass', 700, 0.7);
    this.voice(nodes, 0.5, 1, 0.05);
  }
  tickMusic() {
    if (!this.musicOn || !this.live() || !this.musicGain) return;
    const t = this.ctx.currentTime;
    if (t < this.musicNext) return;
    this.musicNext = t + 18 + Math.random() * 28; // sparse
    // quiet banjo-like motif in G mixolydian, a few plucked notes
    const scale = [196, 220, 247, 294, 330, 392, 440]; // G3–A4
    const n = 3 + (Math.random() * 3 | 0);
    let t0 = t + 0.05, last = 2;
    const nodes = [];
    for (let i = 0; i < n; i++) {
      let idx = last + (Math.random() < 0.5 ? 1 : -1) * (1 + (Math.random() < 0.3 ? 1 : 0));
      idx = clamp(idx, 0, scale.length - 1); last = idx;
      const dur = 0.7 + Math.random() * 0.5;
      nodes.push(...this.pluck(t0, scale[idx], dur, 0.07, this.musicGain));
      if (Math.random() < 0.35) nodes.push(...this.pluck(t0 + 0.02, scale[idx] * 2, dur * 0.7, 0.025, this.musicGain));
      t0 += 0.28 + Math.random() * 0.35;
    }
    this.voice(nodes, t0 - t + 0.8, 1, 0.05);
  }
  ember(on) { if (on) this.ui('ember'); else this.ui('ember-off'); }
  // smoke: start n overlapping voices, ignoring throttle and distance, to prove the cap
  testBurst(n) {
    if (!this.unlock()) return { ok: false };
    this.setMute(false);
    const t0 = this.ctx.currentTime, dest = this.out(0.05, 0);
    for (let i = 0; i < n; i++) this.voice(this.osc('sine', 200 + i * 20, t0, 0.2, 0.01, dest), 0.2, 1, 0.01);
    this.prune();
    return { ok: true, voices: this.voices.length, cap: this.VOICE_CAP, stolen: this.stats.stolen, plays: this.stats.plays };
  }
}


export const audio = new GameAudio();

export function audioControlsHTML() {
  const mute = audio.mute, vol = Math.round(audio.vol * 100), music = audio.musicOn;
  return `<div class="mn-audio" data-audio="1">
    <button type="button" class="mn-btn" data-amute="1" aria-pressed="${mute}">${mute ? 'Sound off' : 'Sound on'}</button>
    <label class="mn-vol">Volume <input type="range" min="0" max="100" value="${vol}" data-avol="1" ${mute ? 'disabled' : ''}></label>
    <label class="mn-music"><input type="checkbox" data-amusic="1"${music ? ' checked' : ''}> Music</label>
  </div>`;
}

export function bindAudioControls(root) {
  if (!root) return;
  const sync = () => {
    const box = root.querySelector('[data-audio]'); if (!box) return;
    const b = box.querySelector('[data-amute]'), r = box.querySelector('[data-avol]'), m = box.querySelector('[data-amusic]');
    if (b) { b.setAttribute('aria-pressed', audio.mute); b.textContent = audio.mute ? 'Sound off' : 'Sound on'; }
    if (r) { r.value = Math.round(audio.vol * 100); r.disabled = audio.mute; }
    if (m) m.checked = audio.musicOn;
    const hud = document.getElementById('audio-btn');
    if (hud) { hud.classList.toggle('muted', audio.mute); hud.title = audio.mute ? 'Sound is off' : 'Sound'; hud.textContent = audio.mute ? '🔇\uFE0E' : '🔊\uFE0E'; }
  };
  root.addEventListener('click', ev => {
    const b = ev.target.closest('[data-amute]'); if (!b) return;
    ev.preventDefault(); ev.stopPropagation();
    audio.unlock(); audio.setMute(!audio.mute); sync();
  });
  root.addEventListener('input', ev => {
    const r = ev.target.closest('[data-avol]'); if (!r) return;
    audio.unlock(); audio.setVol(+r.value / 100); sync();
  });
  root.addEventListener('change', ev => {
    const m = ev.target.closest('[data-amusic]'); if (!m) return;
    audio.unlock(); audio.setMusic(m.checked); sync();
  });
  sync();
}
