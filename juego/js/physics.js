// Dinámica del monoplaza del jugador: 4 ruedas con elipse de fricción, aerodinámica, transferencia de carga,
// unidad de potencia híbrida, temperaturas, desgaste y daños.
import { clamp, lerp, smooth, damp, wrapPi } from './util.js';
import { TYRES, wetGrip } from './data.js';
import { SURF } from './track.js';

export const SPEC = {
  m: 798, a: 1.96, b: 1.64, h: 0.3, tw: 0.79, Iz: 1180, cl: 4.75, cd: 1.3, balF: 0.44, mu: 1.70, R: 0.36,
  ice: 565e3, ers: 120e3, brk: 0.93, vmax: 100, pw: 655e3,
  gears: [92, 126, 160, 197, 236, 277, 320, 368].map(v => v / 3.6), rpmMax: 12500, rpmIdle: 4500, bat: 4e6,
};
const L = SPEC.a + SPEC.b, G = 9.81, RHO = 0.6; // RHO = ½ρ
const curve = r => (r < 0.45 ? lerp(0.42, 0.6, r / 0.45) : r < 0.84 ? lerp(0.6, 1, (r - 0.45) / 0.39) : r < 0.97 ? 1 : lerp(1, 0.55, (r - 0.97) / 0.05));

export class CarBody {
  constructor() {
    Object.assign(this, {
      x: 0, y: 0, z: 0, psi: 0, vx: 0, vy: 0, r: 0, v: 0, steer: 0, delta: 0, gear: 1, rpm: 4500, thr: 0, brk: 0, shiftT: 0,
      ax: 0, ay: 0, pitch: 0, roll: 0, heave: 0, pv: 0, rv: 0, hv: 0, roadPitch: 0, roadRoll: 0,
      bat: SPEC.bat, ersMode: 1, deploying: 0, drs: false, fuel: 40, tyre: 'M', wear: [0, 0, 0, 0], temp: [80, 80, 80, 80], brakeT: 300,
      dmg: 0, susp: 0, dirty: 0, tow: 0, slip: [0, 0, 0, 0], lock: [0, 0, 0, 0], surf: [0, 0, 0, 0], load: [0, 0, 0, 0], spin: 0, wheelspin: 0, wall: 0, hit: 0, bump: 0, launch: 0, stall: false, airT: 25, wearLap: 0.2, lapLen: 5000,
      p: { i: 0, s: 0, d: 0, y: 0, tx: 1, tz: 0, bank: 0, grade: 0 },
    });
  }
  place(track, s, d, v = 0) {
    const q = track.at(s, d); this.x = q.x; this.z = q.z; this.psi = Math.atan2(q.tx, q.tz); this.vx = v; this.vy = this.r = 0; this.v = v; this.y = q.y;
    track.project(this.x, this.z, q.i, this.p); this.lapLen = track.L;
    this.gear = 1; while (this.gear < 8 && v > SPEC.gears[this.gear - 1] * 0.93) this.gear++;
  }
  fit(t) { this.tyre = t; this.wear = [0, 0, 0, 0]; const T = TYRES[t].t0 - 14; this.temp = [T, T, T, T]; }
  get wearMax() { return Math.max(...this.wear); }
  tyreGrip(i, wet) {
    const T = TYRES[this.tyre], w = this.wear[i], dt = Math.max(0, Math.abs(this.temp[i] - T.t0) - 10) / 60;
    return T.mu * (1 - 0.045 * w - 0.13 * smooth(0.7, 1.05, w)) * (1 - Math.min(0.16, dt * dt)) * wetGrip(T.wet, wet);
  }

  step(dt, inp, track, env) {
    const n = Math.max(1, Math.ceil(dt * 260)), h = dt / n;
    this.wall = 0; this.hit = 0;
    this.gearbox(dt, inp);
    for (let k = 0; k < n; k++) this.sub(h, inp, track, env);
    this.after(dt, track, env);
  }

  gearbox(dt, inp) {
    const g = SPEC.gears, ratio = this.v / g[this.gear - 1];
    this.shiftT = Math.max(0, this.shiftT - dt); this.shiftGap = Math.max(0, (this.shiftGap || 0) - dt);
    let up = inp.up, dn = inp.down;
    if (inp.autoGear) {
      if (ratio > 0.965 && this.gear < 8 && !this.shiftGap) up = true;
      else if (this.gear > 1 && !this.shiftGap && this.v < g[this.gear - 2] * (inp.brake > 0.1 ? 0.88 : 0.76)) dn = true;
    }
    if (up && this.gear < 8 && this.v > 2) { this.gear++; this.shiftT = 0.045; this.shiftGap = 0.14; this.shifted = 1; }
    if (dn && this.gear > 1 && this.v < g[this.gear - 2] * 1.02) { this.gear--; this.shiftT = 0.03; this.shiftGap = 0.09; this.shifted = -1; }
    const r = clamp((this.v / g[this.gear - 1]) * SPEC.rpmMax * 0.98 + this.wheelspin * 1800, 0, SPEC.rpmMax + 150), idle = this.v < 12 ? lerp(SPEC.rpmIdle, 10500, this.thr) : SPEC.rpmIdle;
    this.rpm = damp(this.rpm, Math.max(r, idle), 28, dt);
  }

  latMax(v, wet = 0) { const mu = SPEC.mu * this.tyreGrip(0, wet); return (mu * (this.mass * G + RHO * SPEC.cl * v * v)) / this.mass; }
  get mass() { return SPEC.m + this.fuel; }

  sub(h, inp, track, env) {
    const m = this.mass, p = this.p, v = Math.hypot(this.vx, this.vy), av = Math.max(Math.abs(this.vx), 2.5);
    // --- Mandos
    this.thr = damp(this.thr, inp.throttle, 26, h); this.brk = damp(this.brk, inp.brake, 30, h);
    this.steer = damp(this.steer, inp.steer, inp.smooth || 14, h);
    const betaR = Math.atan2(this.vy - SPEC.b * this.r, av), slide = Math.abs(betaR);
    const kmax = this.latMax(v, env.wet) / Math.max(v * v, 60);
    let dl = Math.min(0.36, L * kmax + 0.032 + Math.max(0, slide - 0.05) * 1.1), delta = -this.steer * dl;
    if (inp.assist > 0) { // contravolante asistido + amortiguación de guiñada
      const ex = Math.sign(betaR) * Math.max(0, slide - 0.09); delta += ex * 0.75 * inp.assist;
    }
    this.delta = damp(this.delta, clamp(delta, -0.42, 0.42), 30, h);
    // --- Aerodinámica
    const q = RHO * v * v, drs = this.drs ? 1 : 0;
    const clF = SPEC.cl * SPEC.balF * (1 - 0.42 * this.dmg) * (1 - 0.3 * this.dirty), clR = SPEC.cl * (1 - SPEC.balF) * (1 - 0.3 * drs) * (1 - 0.12 * this.dirty);
    const drag = q * SPEC.cd * (1 - 0.15 * drs) * (1 - 0.3 * this.tow) * (1 + 0.08 * this.dmg) + 170 + 1.5 * v;
    // --- Cargas
    const grade = p.grade * (Math.sin(this.psi) * p.tx + Math.cos(this.psi) * p.tz), axl = this.ax * 0.9, ayl = this.ay;
    const W = m * (G + clamp(this.vert || 0, -8, 14)), lt = (m * axl * SPEC.h) / L, ltY = (m * ayl * SPEC.h) / (2 * SPEC.tw);
    const Ff = (W * SPEC.b) / L + q * clF - lt, Fr = (W * SPEC.a) / L + q * clR + lt;
    const lo = this.load; // FL FR RL RR; ay>0 hacia la izquierda carga la derecha
    lo[0] = Math.max(60, Ff / 2 - ltY * 0.55); lo[1] = Math.max(60, Ff / 2 + ltY * 0.55); lo[2] = Math.max(60, Fr / 2 - ltY * 0.45); lo[3] = Math.max(60, Fr / 2 + ltY * 0.45);
    // --- Propulsión
    let P = 0; const rr = this.rpm / SPEC.rpmMax;
    this.deploying = 0;
    if (this.shiftT <= 0 && this.thr > 0.02 && !this.stall) {
      P = SPEC.ice * curve(rr) * this.thr * (1 - 0.3 * this.susp);
      const want = inp.boost ? 1 : [0, 0.5, 1][this.ersMode];
      if (want && this.bat > 2e4 && this.thr > 0.6 && v > 22) { const e = SPEC.ers * want * (inp.boost ? 1.25 : 1); P += e; this.bat -= e * h * 0.55; this.deploying = want; }
      else this.bat += 26e3 * h;
    }
    const gv = SPEC.gears[this.gear - 1];
    let drive = P > 0 ? Math.min((P * 0.965) / Math.max(v, 4), (P / gv) * 3.2 + 2500) : 0;
    if (v > gv * 1.01 && this.gear < 9) drive = -900;
    if (this.thr < 0.05 && v > 3) drive = -(900 + 1500 * rr) * (this.gear < 4 ? 1.2 : 1);
    if (inp.limiter && v > inp.limiter) drive = Math.min(drive, -(v - inp.limiter) * 2500);
    if (this.launch > 0) { this.launch -= h; drive *= 0.52; this.wheelspin = 1; }
    const fade = 1 - 0.3 * smooth(950, 1250, this.brakeT), Bk = this.brk * m * 58 * fade * (0.42 + 0.58 * smooth(5, 75, v));
    if (this.brk > 0.05 && v > 8) this.bat = Math.min(SPEC.bat, this.bat + 150e3 * this.brk * h);
    this.bat = clamp(this.bat, 0, SPEC.bat);
    // --- Ruedas
    const sd = Math.sin(this.delta), cd = Math.cos(this.delta); let Fx = 0, Fy = 0, Mz = 0, spin = 0;
    const bb = 0.565;
    for (let i = 0; i < 4; i++) {
      const front = i < 2, px = front ? SPEC.a : -SPEC.b, py = i % 2 ? -SPEC.tw : SPEC.tw, uw = this.vx - this.r * py, vw = this.vy + this.r * px;
      const ul = front ? cd * uw + sd * vw : uw, vt = front ? -sd * uw + cd * vw : vw;
      const sf = this.surf[i], wet = env.wet;
      let g = [1, 0.95, 0.86, 0.5, 0.44][sf]; if (wet > 0.05) g *= sf === SURF.KERB ? 0.86 : sf === SURF.GRASS ? 0.75 : 1;
      const Fz = lo[i], mu = (front ? 0.985 : 1.085) * SPEC.mu * this.tyreGrip(i, wet) * g * (1.035 - 0.0000078 * Fz) * (1 - 0.25 * this.susp * (i === this.badWheel ? 1 : 0)), Fm = mu * Fz;
      const al = Math.atan2(vt, Math.max(Math.abs(ul), 2.5)), B = front ? 12.5 : 14.5, x = Math.sin(1.5 * Math.atan(B * al));
      let fy = -Fm * x, fx = 0;
      if (!front) fx += drive / 2;
      const bf = (Bk * (front ? bb : 1 - bb)) / 2; fx -= bf * Math.sign(ul || 1) * Math.min(1, Math.abs(ul) / 0.6);
      if (sf >= SURF.GRASS) fx -= Math.sign(ul) * Fz * (sf === SURF.GRAVEL ? 0.34 : 0.07) * Math.min(1, Math.abs(ul) / 2);
      let k = Math.abs(fx) / Fm, lock = 0;
      const latUse = Math.min(0.97, Math.abs(x)), room = Math.sqrt(1 - latUse * latUse * 0.97);
      if (fx < 0 && inp.abs > 0 && k > lerp(0.99, Math.max(0.35, room), inp.abs)) { fx = -Fm * lerp(0.99, Math.max(0.35, room), inp.abs); k = Math.abs(fx) / Fm; }
      if (fx > 0 && inp.tc > 0) { const lim = lerp(0.99, Math.max(0.12, room * 0.9), inp.tc); if (k > lim) { fx = Fm * lim; k = lim; } }
      if (k > 1) { lock = Math.min(1, (k - 1) * 3); fx = Math.sign(fx) * Fm * lerp(1, 0.84, lock); fy *= lerp(0.35, 0.18, lock); if (fx > 0) spin = Math.max(spin, lock); }
      else fy *= Math.sqrt(1 - k * k * 0.96);
      this.lock[i] = fx < 0 ? lock : 0;
      const sl = clamp((Math.abs(al) - 0.09) * 5, 0, 1) * Math.min(1, v / 10); this.slip[i] = Math.max(sl, lock * Math.min(1, v / 6 + (fx > 0 ? 1 : 0)));
      // Térmica y desgaste
      const use = (Math.hypot(fx, fy) / Fm) * (Fz / 3800), hv = v / 60;
      this.temp[i] += h * (((front ? 11.6 : 7.6) * use + 15 * this.slip[i]) * hv - (this.temp[i] - env.air + env.wet * 14) * (0.021 + 0.00075 * v + env.wet * 0.022));
      this.wear[i] = Math.min(1.25, this.wear[i] + (h * v / this.lapLen) * this.wearLap * TYRES[this.tyre].wear * (0.35 + 1.0 * use * use + 3.2 * this.slip[i]) * (TYRES[this.tyre].wet && env.wet < 0.12 ? 2.4 : 1));
      const bx = front ? fx * cd - fy * sd : fx, by = front ? fx * sd + fy * cd : fy;
      Fx += bx; Fy += by; Mz += px * by - py * bx;
    }
    this.wheelspin = damp(this.wheelspin, spin, 12, h);
    this.brakeT += h * (this.brk * v * 14 - (this.brakeT - 80) * (0.12 + v * 0.0065));
    // --- Rozamiento y gravedad en pendiente
    Fx -= drag * Math.sign(this.vx || 1) * Math.min(1, Math.abs(this.vx));
    const fx_ = Math.sin(this.psi), fz_ = Math.cos(this.psi), bk = Math.abs(p.d) < track.hw[p.i] + 4 ? p.bank : p.bank * 0.15;
    const gx = p.grade * p.tx - bk * -p.tz, gz = p.grade * p.tz - bk * p.tx; // gradiente de altura
    Fx -= m * G * (gx * fx_ + gz * fz_); Fy -= m * G * (gx * fz_ - gz * fx_);
    if (inp.assist > 0 && v > 6) { // control de guiñada: limita el giro al que la adherencia permite
      const lim = this.latMax(v, env.wet) / v, want = clamp((v * Math.tan(this.delta)) / L, -lim, lim), ex = this.r - want;
      if (ex * this.r > 0) Mz -= ex * 9500 * inp.assist;
    }
    const ax = Fx / m, ay = Fy / m;
    this.ax = damp(this.ax, ax, 18, h); this.ay = damp(this.ay, ay, 18, h);
    this.vx += (ax + this.r * this.vy) * h; this.vy += (ay - this.r * this.vx) * h; this.r += (Mz / SPEC.Iz) * h;
    if (v < 3) { const k = Math.exp(-9 * h); this.vy *= k; this.r = lerp(this.r, (this.vx * Math.tan(this.delta)) / L, 0.2); if (this.brk > 0.2 && this.thr < 0.1 && !inp.reverse) this.vx *= Math.exp(-14 * h); if (v < 0.35 && this.thr < 0.05) this.vx *= Math.exp(-20 * h); }
    if (inp.reverse && this.vx > -5 && this.vx < 1.5) this.vx -= 5 * h;
    this.psi = wrapPi(this.psi + this.r * h);
    this.x += (this.vx * Math.sin(this.psi) + this.vy * Math.cos(this.psi)) * h;
    this.z += (this.vx * Math.cos(this.psi) - this.vy * Math.sin(this.psi)) * h;
    track.project(this.x, this.z, p.i, p); this.walls(track);
  }

  walls(track) {
    const p = this.p, rel = wrapPi(this.psi - Math.atan2(p.tx, p.tz)), ext = Math.abs(Math.sin(rel)) * 2.5 + Math.abs(Math.cos(rel)) * 0.98;
    const P = track.pit, s = track.rel(p.s); let hi = track.wR[p.i], lo = -track.wL[p.i];
    if (s > P.wall0 && s < P.wall1) { if (p.d < P.wallD + 0.4) hi = P.wallD; else lo = P.wallD + 0.8; }
    let pen = 0, sg = 0;
    if (p.d + ext > hi) { pen = p.d + ext - hi; sg = 1; } else if (p.d - ext < lo) { pen = lo - p.d + ext; sg = -1; }
    if (!pen) return;
    const nx = -p.tz * sg, nz = p.tx * sg; // normal hacia el muro
    this.x -= nx * pen; this.z -= nz * pen;
    const f = [Math.sin(this.psi), Math.cos(this.psi)], w = [this.vx * f[0] + this.vy * f[1], this.vx * f[1] - this.vy * f[0]], vn = w[0] * nx + w[1] * nz;
    if (vn > 0) {
      const e = 0.18, vt = w[0] * p.tx + w[1] * p.tz, fr = Math.min(Math.abs(vt), vn * (1 + e) * 0.35 + 0.02) * Math.sign(vt);
      w[0] -= nx * vn * (1 + e) + p.tx * fr; w[1] -= nz * vn * (1 + e) + p.tz * fr;
      this.vx = w[0] * f[0] + w[1] * f[1]; this.vy = w[0] * f[1] - w[1] * f[0];
      const want = Math.abs(rel) < Math.PI / 2 ? 0 : Math.PI * Math.sign(rel); this.r = lerp(this.r, clamp(wrapPi(want - rel) * 2.2, -2.5, 2.5), Math.min(1, vn * 0.12 + 0.05));
      this.wall = Math.max(this.wall, vn); this.impact(vn, rel);
    }
    track.project(this.x, this.z, p.i, p);
  }
  impact(v, rel = 0) {
    if (this.damageK === 0 || v < 3) return;
    const k = this.damageK ?? 1; this.hit = Math.max(this.hit, v);
    this.dmg = clamp(this.dmg + k * (v - 3) * 0.05); if (v > 13) { this.susp = clamp(this.susp + k * (v - 13) * 0.06); this.badWheel = rel > 0 ? 0 : 1; }
  }

  after(dt, track, env) {
    const p = this.p; this.v = Math.hypot(this.vx, this.vy);
    this.fuel = Math.max(1, this.fuel - (this.v * this.thr * dt * (this.fuelLap || 1.7)) / (track.L * 0.62));
    // superficies y baches por rueda
    const f = [Math.sin(this.psi), Math.cos(this.psi)]; let bump = 0;
    for (let i = 0; i < 4; i++) {
      const px = i < 2 ? SPEC.a : -SPEC.b, py = i % 2 ? -SPEC.tw : SPEC.tw, dx = f[0] * px + f[1] * py, dz = f[1] * px - f[0] * py;
      const d = p.d + (-p.tz * dx + p.tx * dz); this.surf[i] = track.surface(p.i, d);
      const s = this.surf[i]; bump += [0.05, 1, 0.12, 0.55, 0.8][s] * Math.min(1, this.v / 25);
    }
    this.bump = damp(this.bump, bump / 4, 14, dt);
    // asiento del chasis
    const hp = track.at(p.s + 2, p.d), hq = track.at(p.s - 2, p.d), yaw = wrapPi(this.psi - Math.atan2(p.tx, p.tz));
    const gl = (hp.y - hq.y) / 4, gb = -p.bank * (Math.abs(p.d) < track.hw[p.i] + 4 ? 1 : 0.15);
    const vy = (p.y - this.y) / Math.max(dt, 1e-3); this.vert = damp(this.vert || 0, clamp((vy - (this.vyp || 0)) / Math.max(dt, 1e-3), -12, 20), 8, dt); this.vyp = damp(this.vyp || 0, clamp(vy, -30, 30), 20, dt);
    this.y = p.y; this.roadPitch = -Math.atan(gl * Math.cos(yaw) - gb * Math.sin(yaw)); this.roadRoll = Math.atan(gb * Math.cos(yaw) + gl * Math.sin(yaw)) * -1;
    const n = Math.random() - 0.5, k = 420, c = 26, sq = RHO * SPEC.cl * this.v * this.v;
    this.pv += (-k * (this.pitch + this.ax * 0.00042) - c * this.pv + n * this.bump * 9) * dt; this.pitch += this.pv * dt;
    this.rv += (-k * (this.roll - this.ay * 0.00055) - c * this.rv + (Math.random() - 0.5) * this.bump * 11) * dt; this.roll += this.rv * dt;
    this.hv += (-k * (this.heave + sq * 7e-7) - c * this.hv + (Math.random() - 0.5) * (this.bump * 7 + this.v * 0.006)) * dt; this.heave += this.hv * dt;
    this.spin = (this.spin + (this.v / SPEC.R) * dt) % (Math.PI * 2);
  }
}

// Piloto automático (boxes, vuelta de honor, demo y pruebas)
export function autopilot(car, track, prof, out, targetD) {
  const p = car.p, la = 6.5 + car.v * 0.3, s = p.s + la, q = track.at(s, 0), i = q.i, d = targetD != null ? targetD : track.off[i], t = track.at(s, d);
  const dx = t.x - car.x, dz = t.z - car.z, fy = dx * Math.cos(car.psi) - dz * Math.sin(car.psi), ld2 = dx * dx + dz * dz, k = (2 * fy) / ld2;
  const wet = out.wet || 0, km = car.latMax(car.v, wet) / Math.max(car.v * car.v, 60), dl = Math.min(0.36, L * km + 0.032), u = clamp(Math.abs(k) / km);
  out.steer = clamp(-(L * k + 0.024 * Math.sign(k) * u * u) / dl, -1, 1);
  const ahead = (p.i + Math.round((car.v * 0.06) / track.ds)) % track.N, vt = Math.min(prof[ahead], prof[p.i] + 4), e = vt - car.v;
  out.throttle = clamp(e * 0.6 + 0.25); out.brake = clamp(-e * 0.45 - 0.05); if (out.brake > 0) out.throttle = 0;
  return out;
}
