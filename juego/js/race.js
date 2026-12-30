// Dirección de carrera: parrilla, IA, contactos, boxes, DRS, VSC, clima, sanciones y cronometraje.
import { clamp, lerp, mod, smooth, damp, rng, fmtTime } from './util.js';
import { TEAMS, DRIVERS, TYRES, LEVELS, wetGrip } from './data.js';
import { SPEC, CarBody, autopilot } from './physics.js';

const G = 9.81, RHO = 0.6, PITV = 22.1, HALF = 2.6;
const other = t => (t === 'S' ? 'M' : t === 'M' ? 'H' : 'M');

class Ai {
  constructor(o) {
    Object.assign(this, {
      x: 0, y: 0, z: 0, psi: 0, pitch: 0, roll: 0, heave: 0, roadPitch: 0, roadRoll: 0, v: 0, s: 0, d: 0, dv: 0, delta: 0, spin: 0, thr: 0, brk: 0, drs: false, rpm: 4500, gear: 1,
      tyre: 'M', wearA: 0, dmg: 0, lane: null, laneT: 0, upset: 0, slipA: 0, surfA: 0, ax: 0, profT: 0, reactT: 0, errT: 20, errN: 0, tow: 0, dirty: 0, deploying: 0, brakeT: 300, bump: 0,
    }, o);
  }
}

export class Race {
  constructor(track, o) {
    this.track = track; this.o = o; this.t = 0; this.events = []; this.rnd = rng(o.seed || (Math.random() * 1e9) | 0);
    this.level = LEVELS[o.level]; this.mode = o.mode; this.laps = o.laps; this.state = 'grid'; this.stateT = 0; this.lights = 0;
    const w = o.weather; // dry | cloud | rain | dyn
    this.env = { wet: w === 'rain' ? 0.62 : 0, rain: w === 'rain' ? 0.7 : 0, cloud: w === 'dry' ? 0.15 : w === 'cloud' ? 0.65 : w === 'rain' ? 1 : 0.5, air: track.def.theme === 'desert' ? 27 : track.def.theme === 'forest' ? 16 : 24 };
    this.front = w === 'dyn' ? { t: 45 + this.rnd() * 90, on: 0.35 + this.rnd() * 0.6, len: 100 + this.rnd() * 160 } : null;
    this.ck = 64; this.cars = []; this.best = null; this.bestSec = [null, null, null]; this.vsc = 0; this.vscT = 0; this.yellow = null; this.over = false; this.accProf = 0;
    this.wearLap = o.laps < 5 || o.mode !== 'race' ? 1 / 7 : 1 / (o.laps * 0.74);
    this.baseProf = track.profile({ ...SPEC, m: SPEC.m + 40 }, 0.95);
    const ref = track.lapTime(this.baseProf); this.refLap = ref;
    const list = o.grid || DRIVERS.map((_, i) => i);
    list.forEach((di, pos) => {
      const D = DRIVERS[di], mine = di === o.player; if (o.solo && !mine) return;
      const base = { id: di, name: mine ? o.name || D[0] : D[0], code: mine ? o.code || D[1] : D[1], num: D[2], team: D[3], pace: D[4] + TEAMS[D[3]].pace, agg: D[5], me: mine, grid: pos };
      const c = mine ? Object.assign(new CarBody(), base) : new Ai(base);
      Object.assign(c, { lap: -1, prog: 0, lapStart: 0, lastLap: null, bestLap: null, secs: [null, null, null], curSec: 0, secT: 0, cp: new Float64Array(this.ck * (Math.max(o.laps, 1) + 3)).fill(-1), cpN: -1, pit: null, pitReq: false, stops: 0, used: new Set(), pos: pos + 1, gap: 0, intv: 0, fin: null, out: false, pen: 0, warn: 0, invalid: false, drsOk: false, hist: [] });
      const wetStart = this.env.wet > 0.3, t0 = wetStart ? (this.env.wet > 0.7 ? 'W' : 'I') : mine ? o.tyre || 'M' : this.rnd() < 0.45 ? 'S' : this.rnd() < 0.8 ? 'M' : 'H';
      this.fit(c, mine && o.tyre ? o.tyre : t0);
      if (mine) { this.me = c; c.wearLap = this.wearLap; c.fuel = o.solo ? 14 : 12 + o.laps * 2; c.fuelLap = 1.8; c.damageK = o.damage ?? 1; }
      else {
        c.form = (this.rnd() - 0.5) * 0.012; c.errT = 15 + this.rnd() * 120;
        c.plan = o.laps >= 5 ? clamp(Math.round(o.laps * (c.tyre === 'S' ? 0.36 : c.tyre === 'M' ? 0.5 : 0.62) + (this.rnd() - 0.5) * 2), 1, o.laps - 1) : 99;
        c.failAt = o.mode === 'race' && this.rnd() < 0.045 ? (0.25 + this.rnd() * 0.6) * o.laps * track.L : 1e12;
      }
      this.cars.push(c);
    });
    if (o.mode === 'race') this.cars.forEach((c, i) => { const s = -(9 + i * 8.5), d = i % 2 ? 3.1 : -3.1; this.put(c, s, d, 0); c.prog = s; });
    else {
      const s = -Math.min(900, track.L * 0.2); this.put(this.me, s, track.at(s, 0) && track.off[track.at(s, 0).i], 45); this.me.prog = s;
      this.state = 'race'; this.vscT = 0;
      if (o.mode === 'quali') this.simQuali();
    }
    this.order = [...this.cars];
  }
  emit(type, d = {}) { this.events.push({ type, ...d }); }
  fit(c, t) { if (c.fit) c.fit(t); c.tyre = t; c.wearA = 0; c.used.add(t); }
  put(c, s, d, v) {
    s = mod(s, this.track.L);
    if (c.me) c.place(this.track, s, d, v); else { c.s = s; c.d = d; c.v = v; this.pose(c, 0.016); }
  }
  sOf(c) { return c.me && !c.pit ? c.p.s : c.s; }
  dOf(c) { return c.me && !c.pit ? c.p.d : c.d; }

  simQuali() {
    this.qt = [];
    DRIVERS.forEach((D, i) => {
      if (i === this.o.player) return;
      const t = this.aiLap(D[4] + TEAMS[D[3]].pace) * (1 + this.rnd() * 0.009);
      this.qt.push({ id: i, name: D[0], code: D[1], team: D[3], at: 15 + this.rnd() * 150, t });
    });
  }
  aiLap(p) { const g = this.level.k * (1 + p) * 1.06 * wetGrip(this.env.wet > 0.3 ? 1 : 0, this.env.wet); return this.track.lapTime(this.track.profile({ ...SPEC, m: SPEC.m + 15, pw: SPEC.pw * this.level.p }, g)); }

  // ---------------------------------------------------------------- bucle
  step(dt, inp) {
    const T = this.track; this.t += dt; this.stateT += dt; this.weather(dt);
    if (this.state === 'grid') this.startSeq(dt, inp);
    const go = this.state !== 'grid';
    // reparto escalonado del cálculo de ritmo de la IA
    this.accProf += dt; const ais = this.cars;
    while (this.accProf > 0.12) { this.accProf -= 0.12; this.pi = ((this.pi || 0) + 1) % ais.length; const c = ais[this.pi]; if (!c.me) this.pace(c); }
    this.near();
    for (const c of this.cars) {
      const s0 = this.sOf(c);
      if (c.me) this.stepMe(c, dt, inp, go); else if (go || c.v > 0) this.stepAi(c, dt); else this.pose(c, dt);
      const ds = T.rel(this.sOf(c) - s0);
      if (go) this.timing(c, ds, dt);
    }
    if (this.me) this.contacts(dt);
    this.aiContacts(dt);
    this.rank(); this.control(dt);
  }

  startSeq(dt, inp) {
    const t = this.stateT, n = clamp(Math.floor((t - 2.6) / 1.0) + 1, 0, 5);
    if (n > this.lights) { this.lights = n; this.emit('light', { n }); if (n === 5) this.hold = 7 + 0.4 + this.rnd() * 2.2; }
    const me = this.me; if (this.lights >= 4 && inp.throttle > 0.5) me.early = true; else if (inp.throttle < 0.2) me.early = false;
    if (this.lights === 5 && t > this.hold) {
      this.lights = 0; this.state = 'race'; this.stateT = 0; this.t = 0; this.emit('go');
      for (const c of this.cars) { c.lapStart = 0; if (!c.me) c.reactT = 0.16 + this.rnd() * 0.22; }
      if (me.early) { me.launch = 1.1; this.emit('radio', { m: 'Demasiadas revoluciones antes de tiempo: las ruedas patinan.', c: 'Patinaste en la largada' }); }
    }
  }

  weather(dt) {
    const e = this.env, f = this.front; let target = this.o.weather === 'rain' ? 0.55 + 0.35 * Math.sin(this.t * 0.013 + 1) : 0;
    if (f) {
      const k = this.t - f.t; target = k > 0 && k < f.len ? f.on : 0;
      e.cloud = damp(e.cloud, k > -40 && k < f.len ? 1 : 0.45, 0.05, dt);
      if (k > -35 && !f.warned) { f.warned = 1; this.emit('radio', { m: 'Llega lluvia en menos de un minuto. Pensá en los intermedios.', c: 'Llueve en menos de un minuto' }); }
      if (k > f.len && !f.dry) { f.dry = 1; this.emit('radio', { m: 'Deja de llover. La pista se irá secando por la trazada.', c: 'Dejó de llover' }); }
    }
    e.rain = damp(e.rain, target, 0.12, dt); e.wet = clamp(e.wet + dt * (e.rain * 0.022 - (e.rain < 0.08 ? 0.0065 : 0.004)), 0, 1);
  }

  // ---------------------------------------------------------------- jugador
  stepMe(c, dt, inp, go) {
    const T = this.track, e = this.env;
    if (!go) { c.v = c.vx = c.vy = 0; c.thr = damp(c.thr, inp.throttle, 20, dt); c.steer = damp(c.steer, inp.steer, 10, dt); c.delta = -c.steer * 0.25; c.wheelspin = 0; c.rpm = damp(c.rpm, 4500 + c.thr * 6500 + Math.sin(this.t * 40) * 90 * c.thr, 12, dt); return; }
    const sr = T.rel(c.pit ? c.s : c.p.s), P = T.pit;
    if (!c.pit && !c.fin && this.mode === 'race' && sr > P.in - 70 && sr < P.in + 40 && c.pitReq) { c.pit = { ph: 'in' }; c.s = c.p.s; c.d = c.p.d; c.dv = 0; this.emit('pitin', {}); }
    if (c.pit) { this.pitStep(c, dt); const q = this.railPose(c); c.x = q.x; c.z = q.z; c.y = q.y; c.psi = q.psi; c.vx = c.v; c.vy = c.r = 0; T.project(c.x, c.z, q.i, c.p); c.after(dt, T, e); c.rpm = damp(c.rpm, 4500 + c.v * 120, 8, dt); c.delta = damp(c.delta, 0, 6, dt); if (!c.pit) { c.place(T, c.s, c.d, c.v); } return; }
    // rebufo y aire sucio
    c.tow = damp(c.tow, c.towT || 0, 5, dt); c.dirty = damp(c.dirty, c.dirtyT || 0, 5, dt);
    let I = inp;
    if (c.fin || inp.auto) { I = { ...inp, wet: e.wet, abs: 1, tc: 1, assist: 1, autoGear: true, boost: false }; if (c.fin) { this.cool = this.cool || (this.env.wet > 0.05 ? this.wetProf(c) : this.baseProf).map(v => Math.min(v * 0.72, 62)); autopilot(c, T, this.cool, I); } else autopilot(c, T, this.vsc ? (this.slow = this.slow || this.baseProf.map(v => v * 0.6)) : this.env.wet > 0.05 ? this.wetProf(c) : this.baseProf, I); }
    // DRS del jugador
    const can = this.drsState(c); if (!can || c.brk > 0.1 || e.wet > 0.15) c.drs = false; else if (I.drs || I.autoDrs || inp.auto) { if (!c.drs) this.emit('drs'); c.drs = true; }
    c.step(dt, I, T, e);
    if (c.wall > 3) this.emit('crash', { v: c.wall });
    if (c.susp > 0.85 && !c.out && this.mode === 'race' && this.o.damage > 0) { c.out = true; c.stall = true; c.fin = null; this.close(); this.emit('dnf'); }
    this.limitsCheck(c, dt);
    // adelantar por boxes manualmente
    if (this.mode === 'race' && !c.pitReq && sr > P.in && sr < P.in + 90 && c.p.d > T.hw[c.p.i] + 2) c.pitReq = true;
    if (this.vsc && c.v > Math.max(16, this.baseProf[c.p.i] * 0.72 + 5)) { c.vscOver = (c.vscOver || 0) + dt; if (c.vscOver > 3.5) { c.vscOver = -4; this.penalty(c, 5, 'Exceso de velocidad bajo VSC'); } } else c.vscOver = Math.max(0, (c.vscOver || 0) - dt);
  }
  limitsCheck(c, dt) {
    const T = this.track, out = Math.abs(c.p.d) - 0.95 > T.hw[c.p.i] + 0.35 && !(T.pitOn[c.p.i] > 0.3 && c.p.d > 0);
    c.offT = out ? (c.offT || 0) + dt : 0;
    if (c.offT > 0.35 && !c.offMark && c.v > 24 && !(this.t - (c.hitT || -9) < 3)) {
      c.offMark = true; c.invalid = true;
      if (this.mode === 'race') { c.warn++; if (c.warn % 4 === 0) this.penalty(c, 5, 'Límites de pista'); else this.emit('warn', { n: c.warn % 4 }); }
      else this.emit('invalid');
    }
    if (!out) c.offMark = false;
  }
  penalty(c, s, m) { c.pen += s; if (c.me) this.emit('pen', { s, m }); }
  drsState(c) {
    if (this.env.wet > 0.15) return false; const s = this.sOf(c), T = this.track;
    for (const z of T.drs) { const l = mod(z.off - z.on, T.L), k = mod(s - z.on, T.L); if (k < l) return this.mode !== 'race' || (c.drsOk === z && !this.vsc); }
    return false;
  }

  // ---------------------------------------------------------------- IA
  pace(c) {
    const e = this.env, Y = TYRES[c.tyre];
    const g = this.level.k * (1 + c.pace + c.form) * Y.mu * wetGrip(Y.wet, e.wet) * (1 - 0.045 * c.wearA - 0.12 * smooth(0.7, 1.05, c.wearA)) * (1 - 0.1 * c.dmg);
    c.grip = g; c.prof = this.track.profile({ ...SPEC, m: SPEC.m + 35, cl: SPEC.cl * (1 - 0.2 * c.dirty) }, g, c.prof, true);
  }
  near() {
    // Vecinos por orden de posición en pista
    const L = this.track.L, a = this.cars.filter(c => !c.gone).sort((p, q) => this.sOf(p) - this.sOf(q)), n = a.length; this.ring = a;
    for (let i = 0; i < n; i++) {
      const c = a[i], s = this.sOf(c), d = this.dOf(c); c.ringI = i; let tow = 0, dirty = 0;
      for (let k = 1; k < Math.min(4, n); k++) { const o = a[(i + k) % n], g = mod(this.sOf(o) - s, L); if (g > 70) break; if (o.pit || g < 5) continue; const w = smooth(3, 0.8, Math.abs(this.dOf(o) - d)); tow = Math.max(tow, w * (1 - g / 70) * smooth(30, 60, o.v)); dirty = Math.max(dirty, w * (1 - g / 45)); }
      c.towT = clamp(tow * 1.1); c.dirtyT = clamp(dirty);
    }
  }
  wetProf(c) { const g = 0.86 * c.tyreGrip(0, this.env.wet); if (!this.wetP || Math.abs(g - this.wetG) > 0.02) { this.wetG = g; this.wetP = this.track.profile({ ...SPEC, m: SPEC.m + 30 }, g, this.wetP); } return this.wetP; }
  stepAi(c, dt) {
    const T = this.track, L = T.L; c.tow = damp(c.tow, c.towT, 4, dt); c.dirty = damp(c.dirty, c.dirtyT, 3, dt);
    if (c.reactT > 0) { c.reactT -= dt; this.pose(c, dt); return; }
    if (!c.prof) this.pace(c);
    const sr = T.rel(c.s), P = T.pit;
    if (c.pit) { this.pitStep(c, dt); this.pose(c, dt); return; }
    if (c.pitReq && !c.fin && sr > P.in - 40 && sr < P.in + 30) { c.pit = { ph: 'in' }; }
    const i = Math.floor(c.s / T.ds) % T.N, la = (i + Math.round((c.v * 0.12) / T.ds)) % T.N;
    let vt = Math.min(c.prof[i], c.prof[la] + 2), dt_ = T.off[la];
    // --- táctica lateral
    c.laneT -= dt; if (c.laneT <= 0) { c.laneT = 0.12 + this.rnd() * 0.06; this.tactics(c, i); }
    if (c.lane != null) { dt_ = lerp(T.off[la], c.lane, 0.92); const k = Math.abs(T.lk[i]); vt *= 1 - Math.min(0.09, Math.abs(c.lane - T.off[la]) * 0.013) * smooth(0.003, 0.012, k); }
    if (c.vCap != null) vt = Math.min(vt, c.vCap);
    if (this.vsc) vt = Math.min(vt * 0.62, 60);
    if (c.fin) { vt = Math.min(vt * 0.75, 58); }
    if (c.pitReq && mod(P.in - 40 - c.s, L) < 260) { dt_ = T.hw[i] - 1.6; }
    // --- errores y averías
    c.errT -= dt; if (c.errT < 0 && !this.vsc) { c.errT = (50 + this.rnd() * 160) / this.level.err; if (Math.abs(T.lk[i]) < 0.003 && c.prof[(i + 40) % T.N] < c.v - 8) { c.errN = 1.3; c.slipA = 1; } }
    if (c.errN > 0) { c.errN -= dt; vt += 5; dt_ += Math.sign(-T.lk[(i + 20) % T.N] || 1) * 3.2; }
    if (c.prog > c.failAt && !c.out) { c.out = true; c.side = c.d > 0 ? 1 : -1; this.emit('retire', { c }); this.incident(c); }
    if (c.out) { vt = c.v > 6 ? c.v - 16 * dt * 8 : 0; dt_ = c.side * ((c.side > 0 ? T.wR : T.wL)[i] - 2.4); if (c.v < 1.5) { c.v = 0; c.outT = (c.outT || 0) + dt; if (c.outT > 28) c.gone = true; this.pose(c, dt); return; } }
    // --- longitudinal
    const drs = !c.out && !c.fin && this.drsState(c) && c.brk < 0.05; c.drs = drs && Math.abs(T.lk[i]) < 0.003;
    const m = SPEC.m + 35, q = RHO * c.v * c.v, mu = SPEC.mu * (c.grip || 1), Fz = m * G + q * SPEC.cl, lat = m * c.v * c.v * Math.abs(T.lk[i]);
    const tr = Math.sqrt(Math.max(0, (mu * Fz) ** 2 - lat * lat)) * 0.56, pw = SPEC.pw * this.level.p * (c.attack ? 1.05 : 1) * (this.stateT < 4 ? 0.9 + c.agg * 0.1 : 1);
    const dr = q * SPEC.cd * (c.drs ? 0.85 : 1) * (1 - 0.3 * c.tow) + 170;
    const aMax = (Math.min(pw / Math.max(c.v, 6), tr) - dr) / m - G * T.grade[i], aMin = -(mu * Fz * SPEC.brk + dr) / m;
    const a = clamp((vt - c.v) / 0.1, c.upset > 0 ? -6 : aMin, c.upset > 0 ? Math.min(2, aMax) : aMax);
    c.v = Math.max(0, c.v + a * dt); c.ax = damp(c.ax, a, 12, dt); c.brk = damp(c.brk, clamp(-a / 25), 18, dt); c.thr = damp(c.thr, a > -2 ? clamp(0.3 + a / 6) : 0, 14, dt); c.deploying = a > 1 ? 1 : 0;
    c.upset = Math.max(0, c.upset - dt); c.slipA = Math.max(0, c.slipA - dt * 1.2);
    // --- lateral
    const lim = T.hw[i] - 1.0; if (!c.out) dt_ = clamp(dt_, -lim - T.kerbL[i] * 0.6, lim + T.kerbR[i] * 0.6);
    const w = c.upset > 0 ? 1.4 : 2.6, maxR = 1.2 + Math.min(c.v, 60) * 0.1, want = clamp((dt_ - c.d) * w, -maxR, maxR);
    c.dv = damp(c.dv, want, c.upset > 0 ? 1.8 : 5.5, dt); c.d += c.dv * dt * Math.min(1, c.v / 8);
    const hi = T.wR[i] - 1.1, lo = -T.wL[i] + 1.1; if (c.d > hi || c.d < lo) { c.d = clamp(c.d, lo, hi); if (Math.abs(c.dv) > 3) { c.v *= 0.8; c.slipA = 1; } c.dv *= -0.2; }
    c.surfA = T.surface(i, c.d); if (c.surfA > 2) c.v -= c.v * 0.35 * dt;
    c.s = mod(c.s + (c.v * dt) / Math.max(0.5, 1 - T.k[i] * c.d * -1 * -1), L);
    c.wearA += ((c.v * dt) / L) * this.wearLap * TYRES[c.tyre].wear * 0.92 * (TYRES[c.tyre].wet && this.env.wet < 0.12 ? 2.4 : 1);
    this.pose(c, dt);
  }
  tactics(c, i) {
    const T = this.track, L = T.L, a = this.ring, n = a.length; c.vCap = null; c.attack = false;
    if (c.out) return; let lane = null; const hw = T.hw[i] - 1.25;
    // coche de delante en la misma franja
    for (let k = 1; k < Math.min(7, n); k++) {
      const o = a[(c.ringI + k) % n]; if (o === c || o.pit) continue; const g = mod(this.sOf(o) - c.s, L); if (g > 18 + c.v * 1.1) break;
      const od = this.dOf(o); if (Math.abs(od) > T.hw[i] + 4 && o.v < 25) continue; // fuera de pista: no estorba
      const lateral = Math.abs(od - c.d), close = c.v - o.v, slow = o.v < 10 || close > 7, wide = slow ? 3.3 : 2.75;
      if (g > 5.6) {
        const faster = close > 0.6 || c.tow > 0.35 || (c.prof[i] > o.v + 2 && g < 22), attack = g < 7 + c.v * (0.28 + 0.3 * c.agg) && faster && !this.vsc && this.stateT > 2.5;
        if ((attack || slow) && lateral < (slow ? 3.6 : 2.6)) {
          // lado con más sitio, con preferencia por el interior de la próxima curva
          const nx = T.lk[(i + Math.round(70 / T.ds)) % T.N], cand = [od - wide, od + wide].filter(q => Math.abs(q) < hw + (slow ? 1.6 : 0) && this.free(c, q)); c.attack = true;
          if (cand.length) lane = cand.sort((p, q) => Math.abs(p - c.d) * 0.6 - p * nx * 90 - (Math.abs(q - c.d) * 0.6 - q * nx * 90))[0];
        }
        const lt = lane != null ? lane : c.d; if (Math.abs(od - lt) < 2.15 && lateral < 2.25) { const cap = Math.min(o.v + (g - 7.5 - c.v * 0.05) * 1.3, Math.sqrt(o.v * o.v + 2 * 13 * clamp(c.grip || 1, 0.4, 1) * Math.max(0, g - 8))); c.vCap = Math.min(c.vCap ?? 999, Math.max(cap, 4)); }
        else if (lateral < (slow ? 2.9 : 2.0)) c.vCap = Math.min(c.vCap ?? 999, Math.min(o.v + (g - 6) * 1.6 + 2, Math.sqrt(o.v * o.v + 2 * 16 * clamp(c.grip || 1, 0.4, 1) * Math.max(0, g - 7)) + 2));
      } else { const side = Math.sign(c.d - od) || 1; lane = clamp(od + side * 2.7, -hw - 0.6, hw + 0.6); }
      break;
    }
    // obstáculo lento más adelante, aunque haya otros coches en medio: abrirse con tiempo
    let ob = null, og = 0; for (let k = 1; k < n; k++) { const o = a[(c.ringI + k) % n]; if (o === c || o.pit) continue; const g = mod(this.sOf(o) - c.s, L); if (g > 50 + c.v * 2.2) break; if (c.v - o.v > 7 && o.v < c.prof[Math.floor(this.sOf(o) / T.ds) % T.N] * 0.72 && Math.abs(this.dOf(o)) < T.hw[i] + 3) { ob = o; og = g; break; } }
    if (ob) {
      const od = this.dOf(ob), R = hw + 1.4, rr = R - od, rl = od + R, cur = c.d - od, side = Math.abs(cur) > 1 && (cur > 0 ? rr : rl) > 2.9 ? Math.sign(cur) : rr > rl ? 1 : -1, oi = Math.floor(this.sOf(ob) / T.ds) % T.N;
      if (Math.abs(cur) < 3.3 || Math.abs(T.off[oi] - od) < 3.3) lane = clamp(od + side * 3.4, -R, R);
      if (Math.abs(cur) < 2.7 && og > 4) c.vCap = Math.min(c.vCap ?? 999, Math.sqrt(ob.v * ob.v + 2 * 15 * clamp(c.grip || 1, 0.4, 1) * Math.max(0, og - 9)) + 1.5);
    }
    // coche en paralelo justo detrás: dejar espacio
    for (let k = 1; k < 3 && n > 2; k++) {
      const o = a[mod(c.ringI - k, n)]; if (o === c || o.pit) continue; const g = mod(c.s - this.sOf(o), L); if (g > 26) break; const od = this.dOf(o);
      if (g < 6.5) { const side = Math.sign(c.d - od) || 1, w = clamp(od + side * 2.7, -hw - 0.6, hw + 0.6); lane = lane == null ? (Math.abs(T.off[i] - od) < 2.7 || Math.sign(T.off[i] - od) !== side ? w : null) : lane; }
      else if (o.lap > c.lap && o.prog - c.prog > L * 0.7) lane = clamp((od > 0 ? -1 : 1) * hw * 0.8, -hw, hw); // bandera azul
      else if (c.agg > 0.65 && lane == null && o.v > c.v + 1.5 && !this.vsc && Math.abs(T.lk[i]) < 0.0015) { const nx = T.lk[(i + Math.round(90 / T.ds)) % T.N]; if (Math.abs(nx) > 0.004) lane = Math.sign(nx) * hw * 0.35; }
      break;
    }
    c.lane = lane;
  }
  free(c, q) { const L = this.track.L; for (const o of this.ring) { if (o === c || o.pit) continue; const g = this.track.rel(this.sOf(o) - c.s); if (g > -7.5 && g < 16 && Math.abs(this.dOf(o) - q) < 2.1) return false; } return true; }
  incident(c) { if (this.mode !== 'race') return; this.yellow = { s: c.s, t: 12 }; if (this.vsc || this.me.fin) return; this.vscQ = 2.5; }

  railPose(c) {
    const q = this.track.at(c.s, c.d, this._q || (this._q = {})), a = Math.atan2(c.dv || 0, Math.max(c.v, 6));
    q.psi = Math.atan2(q.tx, q.tz) - a; return q;
  }
  pose(c, dt) {
    const q = this.railPose(c), T = this.track, v = c.v, drift = clamp(q.k * v * v * 0.0011, -0.05, 0.05) + c.slipA * 0.05 * Math.sin(this.t * 9 + c.id);
    c.x = q.x; c.z = q.z; c.y = q.y; c.psi = q.psi - drift * 0.6; c.delta = damp(c.delta, clamp(-3.6 * q.k - drift, -0.35, 0.35), 12, dt);
    c.roadPitch = -Math.atan(q.grade); c.roadRoll = Math.atan(q.bank);
    const ay = -q.k * v * v, n = () => (Math.random() - 0.5), bump = c.surfA ? 1 : 0.1; c.bump = bump;
    c.pitch = damp(c.pitch, -c.ax * 0.00042 + n() * bump * 0.012, 14, dt); c.roll = damp(c.roll, ay * 0.0005 + n() * bump * 0.014, 12, dt); c.heave = damp(c.heave, -v * v * 2e-6 + n() * 0.004 * (bump + v * 0.01), 16, dt);
    c.spin = (c.spin + (v / 0.36) * dt) % (Math.PI * 2);
    let g = c.gear; while (g < 8 && v > SPEC.gears[g - 1] * 0.96) g++; while (g > 1 && v < SPEC.gears[g - 2] * 0.8) g--; c.gear = g; c.rpm = damp(c.rpm, clamp((v / SPEC.gears[g - 1]) * 12200, c.reactT > 0 || this.state === 'grid' ? 8500 + n() * 900 : 5000, 12500), 22, dt);
  }

  // ---------------------------------------------------------------- boxes
  pitStep(c, dt) {
    const T = this.track, P = T.pit, s = T.rel(c.s), box = T.boxS(c.team), p = c.pit; let vt = 95, dT = T.pitOffset(s);
    if (dT == null) dT = s < P.in ? T.hw[0] - 1.4 : 5;
    const limIn = P.inEnd - 25, limOut = P.outStart + 12;
    if (s < limIn) vt = Math.sqrt(PITV * PITV + 2 * 24 * (limIn - s)); else if (s < limOut) vt = PITV;
    if (p.ph === 'in') {
      const g = box - s; if (g < 26) dT += 3.9 * smooth(26, 7, g);
      const busy = this.cars.some(o => o !== c && o.team === c.team && o.pit && o.pit.ph === 'box'); const stop = busy ? box - 8 : box;
      vt = Math.min(vt, Math.sqrt(2 * 13 * Math.max(0, stop - s)) + 0.15);
      if (g < 0.35 && !busy) { p.ph = 'box'; p.t = 0; p.dur = 2.0 + this.rnd() * 0.75 + (c.me ? 0 : 0.1) + (c.dmg > 0.12 ? 5.5 : 0) + (this.rnd() < 0.06 ? 2.2 : 0); p.next = c.next || this.choose(c); c.v = 0; if (c.me) this.emit('box', { dur: p.dur }); }
    }
    if (p.ph === 'box') {
      dT += 3.9; vt = 0; c.v = 0; p.t += dt;
      if (p.t > p.dur) { this.fit(c, p.next); c.dmg = 0; if (c.me) { c.susp = 0; c.fuel += 0; this.emit('released', { dur: p.dur, tyre: p.next }); } p.ph = 'out'; c.stops++; c.pitReq = false; c.next = null; c.plan = 99; }
      else { c.d = damp(c.d, dT, 6, dt); c.dv = 0; c.thr = 0; c.brk = 1; return; }
    }
    if (p.ph === 'out') { const g = s - box; if (g < 22) dT += 3.9 * smooth(22, 5, g); if (g < 4) vt = Math.min(vt, 9 + g * 3); }
    // no embestir al de delante en el carril
    for (const o of this.cars) if (o !== c && o.pit && !(o.pit.ph === 'box')) { const g = T.rel(o.s) - s; if (g > 0 && g < 12 && Math.abs(o.d - c.d) < 2.2) vt = Math.min(vt, Math.max(0, o.v + (g - 7) * 2)); }
    const a = clamp((vt - c.v) / 0.08, -32, s > limOut ? 12 : 10); c.v = Math.max(0, c.v + a * dt); c.ax = a; c.brk = clamp(-a / 20); c.thr = clamp(a / 10);
    const rate = 3 + c.v * 0.22, w = clamp((dT - c.d) * 4, -rate, rate); c.dv = damp(c.dv || 0, w, 9, dt); c.d += c.dv * dt * Math.min(1, c.v / 4);
    c.s = mod(c.s + c.v * dt, T.L);
    if (s > P.out - 6 && p.ph !== 'box') { c.pit = null; c.lane = null; if (c.me) this.emit('pitout'); }
  }
  choose(c) { const w = this.env.wet; if (w > 0.72) return 'W'; if (w > 0.2 || (this.env.rain > 0.3 && w > 0.1)) return 'I'; const left = this.laps - c.lap; return c.used.has('S') && !c.used.has('M') ? 'M' : left < this.laps * 0.35 && c.used.has('M') ? 'S' : other(c.tyre); }
  strategy(c) {
    if (c.me || c.fin || c.out || c.pit || this.mode !== 'race') return; const left = this.laps - c.lap; if (left <= 1) return;
    const K = TYRES[c.tyre].wet, w = this.env.wet, r = this.env.rain; let go = c.lap + 1 >= c.plan;
    if (K === 0 && w > 0.24 + c.agg * 0.06) { go = true; c.next = w > 0.72 ? 'W' : 'I'; } else if (K > 0 && w < 0.1 && r < 0.1) { go = true; c.next = left < 6 ? 'S' : 'M'; } else if (K === 1 && w > 0.82) { go = true; c.next = 'W'; } else if (K === 2 && w < 0.45) { go = true; c.next = 'I'; }
    else if (K === 0 && c.wearA > 0.88 && left > 1) go = true; if (this.vsc && c.wearA > 0.4 && K === 0 && c.plan < 99) go = true;
    if (go && K && c.next == null) go = false; if (go) c.pitReq = true;
  }

  // ---------------------------------------------------------------- contactos
  contacts(dt) {
    const m = this.me; if (m.pit || this.o.solo) return; const f = [Math.sin(m.psi), Math.cos(m.psi)], C = [1.95, 0, -1.7], R = 0.98;
    for (const o of this.cars) {
      if (o.me || o.gone || o.pit) continue; const dx = o.x - m.x, dz = o.z - m.z; if (dx * dx + dz * dz > 42) continue;
      const g = [Math.sin(o.psi), Math.cos(o.psi)]; let best = 0, nx = 0, nz = 0, ax = 0, az = 0, tail = false;
      for (const a of C) for (const b of C) { const ux = dx + g[0] * b - f[0] * a, uz = dz + g[1] * b - f[1] * a, l = Math.hypot(ux, uz) || 1e-3, pen = 2 * R - l; if (pen > best) { best = pen; nx = ux / l; nz = uz / l; ax = f[0] * a; az = f[1] * a; tail = a < 0; } }
      if (!best) continue;
      const q = this.track.at(o.s, 0), mv = [m.vx * f[0] + m.vy * f[1], m.vx * f[1] - m.vy * f[0]], ov = [o.v * q.tx - o.dv * q.tz, o.v * q.tz + o.dv * q.tx], rel = (mv[0] - ov[0]) * nx + (mv[1] - ov[1]) * nz;
      m.x -= nx * best * 0.5; m.z -= nz * best * 0.5; const ld = -q.tz * nx + q.tx * nz; o.d += ld * best * 0.5;
      if (rel > 0) {
        const J = rel * 0.6; mv[0] -= nx * J; mv[1] -= nz * J; m.vx = mv[0] * f[0] + mv[1] * f[1]; m.vy = mv[0] * f[1] - mv[1] * f[0];
        m.r = clamp(m.r + ((az * -nx * J - ax * -nz * J) * m.mass * 0.35) / SPEC.Iz, -3.2, 3.2);
        o.v = Math.max(0, o.v + (nx * q.tx + nz * q.tz) * J); o.dv += ld * J * 1.1; o.upset = Math.max(o.upset, Math.min(1.4, rel * 0.12)); o.slipA = Math.min(1, rel * 0.1); if (rel > 6) o.dmg = clamp(o.dmg + (rel - 6) * 0.03);
        if (rel > 17 && !o.out && this.o.damage > 0) { o.out = true; o.side = o.d > 0 ? 1 : -1; this.emit('retire', { c: o }); this.incident(o); }
        m.hitT = this.t; if (rel > 3) { m.impact(rel * (tail ? 0.3 : 0.75)); // el golpe por detrás casi no daña el alerón delantero
          this.emit('contact', { v: rel, x: m.x + ax + nx, z: m.z + az + nz }); }
      }
    }
  }
  aiContacts(dt) {
    const a = this.ring, n = a.length;
    for (let i = 0; i < n; i++) for (let k = 1; k < 3 && k < n; k++) {
      const p = a[i], o = a[(i + k) % n]; if (p.me || o.me || p.pit || o.pit) continue; const g = mod(o.s - p.s, this.track.L); if (g > 5.4) continue; const dd = o.d - p.d, w = 2.05 - Math.abs(dd); if (w <= 0) continue;
      const sg = Math.sign(dd) || (p.id > o.id ? 1 : -1), push = w * 4 * dt; o.d += sg * push; p.d -= sg * push; if (g > 3.8) p.v = Math.min(p.v, Math.max(o.v - 0.3, p.v - 14 * dt));
    }
  }

  // ---------------------------------------------------------------- cronometraje
  timing(c, ds, dt) {
    if (c.gone) return; const T = this.track, L = T.L, p0 = c.prog; c.prog += ds; const p1 = c.prog; if (ds <= 0) return;
    const f = x => this.t - dt * (1 - clamp((x - p0) / (p1 - p0)));
    const ck = Math.floor((p1 / L) * this.ck); if (ck > c.cpN && ck >= 0) { c.cpN = ck; if (ck < c.cp.length) c.cp[ck] = f((ck * L) / this.ck); }
    // sectores
    const sec = Math.min(2, Math.floor(mod(p1, L) / (L / 3)));
    if (c.lap >= 0 && sec !== c.curSec && mod(sec - c.curSec, 3) === 1) { const at = f(Math.floor(p1 / L) * L + (sec * L) / 3), t = at - c.secT; this.sector(c, c.curSec, t); c.secT = at; c.curSec = sec; }
    // detección DRS
    for (const z of T.drs) { const a = Math.floor((p0 - z.det) / L), b = Math.floor((p1 - z.det) / L); if (b > a) { const ah = this.order[c.pos - 2]; c.drsOk = this.mode === 'race' && c.lap >= 1 && this.env.wet < 0.15 && this.ahead(c) < 1 ? z : false; } }
    const lp = Math.floor(p1 / L); if (lp <= c.lap) return;
    const at = f(lp * L); if (c.lap >= 0) this.lapDone(c, at - c.lapStart, at); c.lap = lp; c.lapStart = at; c.secT = at; c.curSec = 0; c.invalid = c.offMark || false; this.strategy(c);
    if (this.mode === 'race') {
      const lead = c.lap >= this.laps; if (!c.fin && !c.out && (lead || this.flag)) { c.fin = { t: at, laps: c.lap }; if (!this.flag) { this.flag = true; this.emit('flag', { c }); } if (c.me) { this.emit('finish'); this.close(); } }
      if (c.me && c.lap === this.laps - 1 && !c.fin) this.emit('last');
    } else if (this.mode === 'quali' && c.lap >= this.laps) { c.fin = { t: at, laps: c.lap }; this.emit('finish'); }
  }
  // Segundos hasta el coche que va físicamente delante
  ahead(c) { const a = this.ring; if (!a || a.length < 2) return 99; for (let k = 1; k < a.length; k++) { const o = a[(c.ringI + k) % a.length]; if (o.pit || o.out) continue; return mod(this.sOf(o) - this.sOf(c), this.track.L) / Math.max(c.v, 15); } return 99; }
  sector(c, i, t) { const pb = c.secs[i]; let col = 'y'; if (pb == null || t < pb) { c.secs[i] = t; col = 'g'; } if (this.bestSec[i] == null || t < this.bestSec[i]) { this.bestSec[i] = t; col = 'p'; } if (c.me) { (c.cur = c.cur || [])[i] = { t, col, diff: pb == null ? 0 : t - pb }; this.emit('sector', { i, t, col }); } }
  lapDone(c, t, at) {
    this.sector(c, 2, at - c.secT); c.lastLap = t; c.hist.push(t); const ok = !(c.me && c.invalid);
    const pb = ok && (c.bestLap == null || t < c.bestLap); if (pb) c.bestLap = t; const fl = ok && (this.best == null || t < this.best.t) && !c.pit; if (fl) this.best = { t, c };
    if (c.me) this.emit('lap', { t, ok, pb, fl }); else if (fl && c.lap > 1 && this.mode === 'race') this.emit('fl', { c, t });
  }
  rank() {
    this.order.sort((a, b) => { if (a.fin && b.fin) return b.fin.laps - a.fin.laps || a.fin.t - b.fin.t; if (!!a.fin !== !!b.fin) return a.fin ? -1 : 1; if (a.out !== b.out) return a.out ? 1 : -1; return b.prog - a.prog; });
    const L = this.track.L;
    this.order.forEach((c, i) => {
      if (c.me && i + 1 < c.pos && this.state === 'race' && this.t > 5) this.emit('gain', { p: i + 1 }); c.pos = i + 1; const f = this.order[0], a = this.order[i - 1]; if (!a) { c.gap = c.intv = 0; return; }
      const k = c.cpN, g = o => (k >= 0 && o.cpN >= k && o.cp[k] >= 0 ? c.cp[k] - o.cp[k] : (o.prog - c.prog) / Math.max(30, c.v)); c.gap = Math.max(0, g(f)); c.intv = Math.max(0, g(a)); c.lapped = Math.max(0, Math.floor((f.prog - c.prog) / L));
    });
  }
  control(dt) {
    if (this.vscQ > 0) { this.vscQ -= dt; if (this.vscQ <= 0) { this.vsc = 1; this.vscT = 24 + this.rnd() * 12; this.emit('vsc', { on: true }); } }
    if (this.vsc) { this.vscT -= dt; if (this.vscT <= 0) { this.vsc = 0; this.yellow = null; this.emit('vsc', { on: false }); } }
    if (this.yellow && !this.vsc) { this.yellow.t -= dt; if (this.yellow.t < 0) this.yellow = null; }
    const m = this.me, b = this.ring[mod(m.ringI - 1, this.ring.length)]; this.blue = this.mode === 'race' && b && b !== m && !b.pit && b.prog - m.prog > this.track.L * 0.6 && mod(this.sOf(m) - this.sOf(b), this.track.L) < 60;
  }
  // El jugador cruzó la meta: se estima la llegada del resto
  close() {
    const L = this.track.L;
    for (const c of this.cars) if (!c.fin && !c.out) { const lapsDone = this.flag ? Math.floor(c.prog / L) + 1 : this.laps, av = (c.prog + 1) / Math.max(this.t, 1); c.est = { t: this.t + (lapsDone * L - c.prog) / Math.max(av, 25), laps: Math.min(this.laps, lapsDone) }; }
  }
  results() {
    if (this.mode === 'quali') {
      const m = this.me, r = this.qt.map(q => ({ ...q })); r.push({ id: m.id, name: m.name, code: m.code, team: m.team, t: m.bestLap ?? Infinity, me: true }); r.sort((a, b) => a.t - b.t); return r.map((q, i) => ({ ...q, pos: i + 1 }));
    }
    const dry = this.cars.map(c => c), rule = this.laps >= 5;
    const r = dry.map(c => { const f = c.fin || c.est, wetUsed = [...c.used].some(t => TYRES[t].wet), miss = rule && !c.out && !wetUsed && c.used.size < 2; if (miss && c.me && !c.missed) { c.missed = true; c.pen += 30; } return { id: c.id, name: c.name, code: c.code, team: c.team, me: c.me, out: c.out || !f, laps: f ? f.laps : 0, t: f ? f.t + c.pen : 1e9, pen: c.pen, best: c.bestLap, stops: c.stops, grid: c.grid + 1, miss: c.me && miss, tyres: [...c.used].join('') }; });
    r.sort((a, b) => a.out - b.out || b.laps - a.laps || a.t - b.t); return r.map((q, i) => ({ ...q, pos: i + 1, gap: q.out ? 'Abandono' : i === 0 ? fmtTime(q.t) : q.laps < r[0].laps ? `+${r[0].laps - q.laps} v.` : '+' + (q.t - r[0].t).toFixed(3) }));
  }
}
