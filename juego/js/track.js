// Geometría lógica del circuito: muestreo, peralte, límites, trazada ideal, boxes y consultas para la física.
import { clamp, lerp, mod, smooth } from './util.js';

export const SURF = { ROAD: 0, KERB: 1, PAVED: 2, GRASS: 3, GRAVEL: 4 };
const DS = 2;

function blur(a, r, it = 1) {
  const n = a.length;
  for (; it--;) {
    const o = Float64Array.from(a); let s = 0;
    for (let i = -r; i <= r; i++) s += o[mod(i, n)];
    for (let i = 0; i < n; i++) { a[i] = s / (2 * r + 1); s += o[mod(i + r + 1, n)] - o[mod(i - r, n)]; }
  }
  return a;
}

export class Track {
  constructor(def) {
    this.def = def;
    this.sample(def.p);
    this.limits();
    this.pits();
    this.zones();
    this.line();
    this.corners();
  }

  sample(p) {
    // Polilínea con vértices redondeados por arcos → rectas limpias y curvas de radio definido
    const n = p.length, dense = [], hw = this.def.hw;
    const F = p.map((v, i) => {
      const a = p[mod(i - 1, n)], b = p[(i + 1) % n];
      let ux = v[0] - a[0], uz = v[1] - a[1], wx = b[0] - v[0], wz = b[1] - v[1]; const lu = Math.hypot(ux, uz), lw = Math.hypot(wx, wz);
      ux /= lu; uz /= lu; wx /= lw; wz /= lw;
      const cr = ux * wz - uz * wx, th = Math.atan2(cr, ux * wx + uz * wz), sg = Math.sign(cr), R = v[3], tl = R * Math.tan(Math.abs(th) / 2);
      return { ax: v[0] - ux * tl, az: v[1] - uz * tl, bx: v[0] + wx * tl, bz: v[1] + wz * tl, cx: v[0] - ux * tl - uz * R * sg, cz: v[1] - uz * tl + ux * R * sg, th, R, y: v[2] };
    });
    for (let i = 0; i < n; i++) {
      const f = F[i], g = F[(i + 1) % n], m = Math.max(4, Math.ceil((Math.abs(f.th) * f.R) / 1));
      for (let k = 0; k < m; k++) { const a = (f.th * k) / m, c = Math.cos(a), s = Math.sin(a), dx = f.ax - f.cx, dz = f.az - f.cz; dense.push([f.cx + dx * c - dz * s, f.cz + dx * s + dz * c, f.y, hw]); }
      const l = Math.hypot(g.ax - f.bx, g.az - f.bz), q = Math.max(2, Math.ceil(l / 4));
      for (let k = 0; k < q; k++) { const t = k / q; dense.push([lerp(f.bx, g.ax, t), lerp(f.bz, g.az, t), lerp(f.y, g.y, t), hw]); }
    }
    // remuestreo uniforme
    let L = 0; const cum = [0];
    for (let i = 0; i < dense.length; i++) { const q = dense[(i + 1) % dense.length]; L += Math.hypot(q[0] - dense[i][0], q[1] - dense[i][1]); cum.push(L); }
    const N = this.N = Math.round(L / DS);
    const X = new Float64Array(N), Z = new Float64Array(N), Y = new Float64Array(N), W = new Float64Array(N);
    let j = 0;
    for (let i = 0; i < N; i++) {
      const s = (i * L) / N;
      while (cum[j + 1] < s) j++;
      const a = dense[j], b = dense[(j + 1) % dense.length], t = (s - cum[j]) / (cum[j + 1] - cum[j]);
      X[i] = lerp(a[0], b[0], t); Z[i] = lerp(a[1], b[1], t); Y[i] = lerp(a[2], b[2], t); W[i] = lerp(a[3], b[3], t);
    }
    blur(X, 3, 3); blur(Z, 3, 3); blur(Y, 22, 3);
    this.x = X; this.y = Y; this.z = Z; this.hw = W;
    const T = this.tx = new Float64Array(N), U = this.tz = new Float64Array(N); this.k = new Float64Array(N); this.grade = new Float64Array(N);
    let len = 0;
    for (let i = 0; i < N; i++) {
      const a = mod(i - 1, N), b = (i + 1) % N, dx = X[b] - X[a], dz = Z[b] - Z[a], l = Math.hypot(dx, dz);
      T[i] = dx / l; U[i] = dz / l; len += Math.hypot(X[b] - X[i], Z[b] - Z[i]); this.grade[i] = (Y[b] - Y[a]) / l;
    }
    this.L = len; this.ds = len / N;
    for (let i = 0; i < N; i++) {
      const a = mod(i - 2, N), b = (i + 2) % N;
      this.k[i] = Math.asin(clamp(T[a] * U[b] - U[a] * T[b], -1, 1)) / (4 * this.ds); // + = derecha
    }
    blur(this.k, 3, 2);
    this.bank = blur(Float64Array.from(this.k, k => clamp(k * 3, -0.055, 0.055)), 14, 2);
    // rejilla espacial para consultas globales
    this.cell = 40; this.grid = new Map();
    for (let i = 0; i < N; i += 2) { const key = Math.floor(X[i] / this.cell) + ',' + Math.floor(Z[i] / this.cell); (this.grid.get(key) || this.grid.set(key, []).get(key)).push(i); }
    this.box = { x0: Math.min(...X), x1: Math.max(...X), z0: Math.min(...Z), z1: Math.max(...Z) };
  }

  // Muestra más cercana a (x,z); [índice, distancia] o [-1, max] si no hay ninguna a menos de max.
  nearest(x, z, max = 160) {
    const c = this.cell, cx = Math.floor(x / c), cz = Math.floor(z / c), R = Math.ceil(max / c);
    let best = max * max, bi = -1;
    for (let r = 0; r <= R; r++) {
      if (bi >= 0 && (r - 1) * c > Math.sqrt(best)) break;
      for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b += (Math.abs(a) === r || r === 0) ? 1 : 2 * r) {
        const l = this.grid.get((cx + a) + ',' + (cz + b)); if (!l) continue;
        for (const i of l) { const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2; if (d < best) { best = d; bi = i; } }
      }
    }
    return [bi, Math.sqrt(best)];
  }

  limits() {
    const { N, x, z, tx, tz, hw, k } = this;
    // curvatura "exterior" suavizada → escapatorias más anchas
    const mk = side => {
      const o = new Float64Array(N), lim = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        let m = 0; for (let j = -26; j <= 40; j += 3) m = Math.max(m, -side * k[mod(i - j, N)]);
        o[i] = hw[i] + 8 + 20 * smooth(0.004, 0.016, m);
        let L = 44;
        for (let d = hw[i] + 3; d < 44; d += 1.5) {
          const [, dist] = this.nearest(x[i] - tz[i] * side * d, z[i] + tx[i] * side * d, 60);
          if (dist < d - 1.2) { L = d - 2.2; break; }
        }
        lim[i] = L;
      }
      const l2 = Float64Array.from(lim, (_, i) => { let m = 99; for (let j = -5; j <= 5; j++) m = Math.min(m, lim[mod(i + j, N)]); return m; });
      blur(l2, 5, 2); blur(o, 18, 2);
      return Float64Array.from(o, (v, i) => Math.max(hw[i] + 1.8, Math.min(v, l2[i])));
    };
    this.wR = mk(1); this.wL = mk(-1);
  }

  pits() {
    const { N, L, ds } = this;
    // recta principal: tramo con |k| < umbral alrededor de z=0
    let a = this.nearest(0, 0)[0], b = a;
    while (Math.abs(this.k[mod(a - 1, N)]) < 0.0012) a--;
    while (Math.abs(this.k[mod(b + 1, N)]) < 0.0012) b++;
    const s0 = a * ds, s1 = b * ds, D = this.def.pitD || 21;
    this.straight = [s0, s1];
    const P = this.pit = { in: s0 + 10, inEnd: s0 + 120, outStart: s1 - 125, out: s1 - 12, D, hw: 3.4 };
    P.len = P.out - P.in;
    P.box0 = P.inEnd + 45; P.boxGap = Math.min(15.5, (P.outStart - 45 - P.box0) / 9);
    this.start = P.box0 + P.boxGap * 9 * 0.62; // línea de meta
    // Origen de s en la línea de meta: rotamos todas las series
    const r = Math.round(this.start / ds);
    for (const key of ['x', 'y', 'z', 'tx', 'tz', 'hw', 'k', 'bank', 'grade', 'wL', 'wR']) { const o = this[key]; this[key] = Float64Array.from(o, (_, i) => o[mod(i + r, N)]); }
    for (const [key, l] of this.grid) this.grid.set(key, l.map(i => mod(i - r, N)));
    const sh = r * ds;
    for (const q of ['in', 'inEnd', 'outStart', 'out', 'box0']) P[q] -= sh;
    this.straight = [s0 - sh, s1 - sh];
    this.pitD = new Float64Array(N); this.pitOn = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const s = this.rel(i * ds), d = this.pitOffset(s);
      this.pitD[i] = d || 0;
      const on = smooth(P.in - 6, P.in + 50, s) * (1 - smooth(P.out - 50, P.out + 6, s));
      this.pitOn[i] = on;
      if (s > P.in - 30 && s < P.out + 30) {
        const f = smooth(P.in - 30, P.inEnd, s) * (1 - smooth(P.outStart, P.out + 30, s));
        this.wR[i] = Math.max(this.wR[i], lerp(this.hw[i] + 8, D + 11, f));
        if (s > P.inEnd - 20 && s < P.outStart + 20) this.wR[i] = D + 11;
      }
    }
    P.wall0 = P.inEnd - 25; P.wall1 = P.outStart + 25; P.wallD = this.hw[0] + 3.2;
  }
  // s centrado en meta (-L/2 … L/2)
  rel(s) { s = mod(s, this.L); return s > this.L / 2 ? s - this.L : s; }
  pitOffset(s) {
    const P = this.pit; s = this.rel(s);
    if (s < P.in || s > P.out) return null;
    const e = 4.8;
    return lerp(e, P.D, smooth(P.in, P.inEnd, s) * (1 - smooth(P.outStart, P.out, s)));
  }
  boxS(team) { return this.pit.box0 + team * this.pit.boxGap; }
  idx(x, z) { return this.nearest(x, z, 400)[0]; }

  zones() {
    const { N, k, hw } = this;
    // Pianos: interior en el vértice, exterior en la salida
    this.kerbL = new Float64Array(N); this.kerbR = new Float64Array(N); this.trapL = new Float64Array(N); this.trapR = new Float64Array(N);
    const gravel = this.def.runoff === 'gravel';
    for (let i = 0; i < N; i++) {
      let inn = 0, outR = 0, outL = 0;
      const ka = k[i];
      for (let j = -8; j <= 8; j += 2) { const q = k[mod(i + j, N)]; if (Math.abs(q) > Math.abs(inn)) inn = q; }
      for (let j = 4; j <= 26; j += 2) { const q = k[mod(i - j, N)]; outR = Math.max(outR, -q); outL = Math.max(outL, q); }
      const on = v => (v > 0.0052 ? 1 : 0);
      this.kerbR[i] = Math.max(on(inn), on(outR)); this.kerbL[i] = Math.max(on(-inn), on(outL));
      this.trapR[i] = this.wR[i] - hw[i] > 13 ? 1 : 0; this.trapL[i] = this.wL[i] - hw[i] > 13 ? 1 : 0;
      if (this.pitOn[i] > 0.01) { this.kerbR[i] = 0; this.trapR[i] = 0; }
    }
    for (const a of [this.kerbL, this.kerbR]) blur(a, 3, 1);
    for (const a of [this.trapL, this.trapR]) blur(a, 9, 2);
    this.gravel = gravel;
  }

  surface(i, d) {
    const a = Math.abs(d), hw = this.hw[i], R = d > 0;
    if (a <= hw) return SURF.ROAD;
    if (R && this.pitOn[i] > 0.3) return SURF.PAVED;
    if ((R ? this.kerbR : this.kerbL)[i] > 0.5 && a < hw + 1.5) return SURF.KERB;
    const t = (R ? this.trapR : this.trapL)[i];
    if (t > 0.5 && a > hw + 3.5) return this.gravel ? SURF.GRAVEL : SURF.PAVED;
    if (t > 0.5 && !this.gravel) return SURF.PAVED;
    return SURF.GRASS;
  }

  // Proyección de un punto: usa el índice previo como pista. Devuelve {i, s, d, y, ...} en out
  project(x, z, hint, out) {
    const { N, ds } = this; let bi = hint, best = 1e18;
    if (hint < 0) bi = this.idx(x, z);
    for (let j = -14; j <= 14; j++) { const i = mod(hint + j, N), q = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2; if (q < best) { best = q; bi = i; } }
    if (best > 3600) { const n = this.idx(x, z); if (n >= 0) bi = n; }
    const rx = x - this.x[bi], rz = z - this.z[bi], tx = this.tx[bi], tz = this.tz[bi];
    const f = clamp(rx * tx + rz * tz, -ds, ds); out.i = bi; out.s = mod(bi * ds + f, this.L); out.d = -tz * rx + tx * rz;
    const nb = mod(bi + (f > 0 ? 1 : -1), N), t = Math.abs(f) / ds;
    out.tx = lerp(tx, this.tx[nb], t); out.tz = lerp(tz, this.tz[nb], t);
    out.bank = lerp(this.bank[bi], this.bank[nb], t); out.grade = lerp(this.grade[bi], this.grade[nb], t);
    out.y = lerp(this.y[bi], this.y[nb], t) - out.bank * this.flat(bi, out.d);
    return out;
  }
  // El peralte se amortigua fuera de pista
  flat(i, d) { const h = this.hw[i] + 4, a = Math.abs(d); return Math.sign(d) * (a < h ? a : h + (a - h) * 0.15); }
  at(s, d, o = {}) {
    const f = mod(s, this.L) / this.ds, i = Math.floor(f) % this.N, j = (i + 1) % this.N, t = f - Math.floor(f);
    const tx = lerp(this.tx[i], this.tx[j], t), tz = lerp(this.tz[i], this.tz[j], t), l = Math.hypot(tx, tz);
    o.i = i; o.tx = tx / l; o.tz = tz / l; o.bank = lerp(this.bank[i], this.bank[j], t); o.grade = lerp(this.grade[i], this.grade[j], t); o.k = lerp(this.k[i], this.k[j], t);
    o.x = lerp(this.x[i], this.x[j], t) - o.tz * d; o.z = lerp(this.z[i], this.z[j], t) + o.tx * d;
    o.y = lerp(this.y[i], this.y[j], t) - o.bank * this.flat(i, d);
    return o;
  }

  line() {
    // Trazada de mínima curvatura: relajación multirresolución acotada al ancho
    const { N } = this; const off = new Float64Array(N);
    for (const step of [16, 8, 4]) {
      const n = Math.floor(N / step), id = Array.from({ length: n }, (_, i) => Math.floor((i * N) / n));
      const o = Float64Array.from(id, i => off[i]), px = new Float64Array(n), pz = new Float64Array(n);
      const set = q => { const i = id[q]; px[q] = this.x[i] - this.tz[i] * o[q]; pz[q] = this.z[i] + this.tx[i] * o[q]; };
      for (let q = 0; q < n; q++) set(q);
      for (let it = 0; it < 2600; it++) for (let q = 0; q < n; q++) {
        const a = mod(q - 1, n), b = (q + 1) % n, a2 = mod(q - 2, n), b2 = (q + 2) % n, i = id[q];
        // mínimo de |Δ²p|² respecto de p_q, más un poco de tensión (camino corto)
        const gx = (4 * (px[a] + px[b]) - px[a2] - px[b2]) / 6, gz = (4 * (pz[a] + pz[b]) - pz[a2] - pz[b2]) / 6;
        const mx = (px[a] + px[b]) / 2, mz = (pz[a] + pz[b]) / 2, wx = lerp(gx, mx, 0.03) - this.x[i], wz = lerp(gz, mz, 0.03) - this.z[i];
        const lim = this.hw[i] - 1.15, kr = this.kerbR[i] * 0.45, kl = this.kerbL[i] * 0.45;
        o[q] = clamp(lerp(o[q], -this.tz[i] * wx + this.tx[i] * wz, 0.9), -lim - kl, lim + kr); set(q);
      }
      for (let q = 0; q < n; q++) { const i0 = id[q], i1 = q + 1 < n ? id[q + 1] : N; for (let i = i0; i < i1; i++) off[i] = lerp(o[q], o[(q + 1) % n], (i - i0) / (i1 - i0)); }
    }
    blur(off, 3, 2); this.off = off;
    const lx = this.lx = new Float64Array(N), lz = this.lz = new Float64Array(N);
    for (let i = 0; i < N; i++) { lx[i] = this.x[i] - this.tz[i] * off[i]; lz[i] = this.z[i] + this.tx[i] * off[i]; }
    this.lk = new Float64Array(N); this.lds = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const a = mod(i - 4, N), b = (i + 4) % N, ax = lx[i] - lx[a], az = lz[i] - lz[a], bx = lx[b] - lx[i], bz = lz[b] - lz[i], la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
      this.lk[i] = Math.asin(clamp((ax * bz - az * bx) / (la * lb), -1, 1)) / ((la + lb) / 2);
      const j = (i + 1) % N; this.lds[i] = Math.hypot(lx[j] - lx[i], lz[j] - lz[i]);
    }
    blur(this.lk, 2, 2);
  }

  // Perfil de velocidad sobre la trazada para un coche dado (parámetros del modelo físico)
  profile(c, grip = 1, out, cornersOnly) {
    const { N } = this, v = out || new Float32Array(N), g = 9.81, rho = 0.6;
    for (let i = 0; i < N; i++) {
      const k = Math.abs(this.lk[i]), mu = c.mu * grip, bk = Math.sign(this.lk[i]) * this.bank[i];
      // carga extra/menos en cambios de rasante
      const crest = (this.grade[(i + 5) % N] - this.grade[mod(i - 5, N)]) / (10 * this.ds);
      const den = c.m * k - mu * (rho * c.cl + c.m * crest) - 1e-9;
      v[i] = den <= 0 ? c.vmax : Math.min(c.vmax, Math.sqrt((c.m * g * (mu + bk)) / den));
    }
    for (let p = 0; p < 2; p++) for (let q = N - 1; q >= 0; q--) {
      const i = q, j = (q + 1) % N, u = v[j], N1 = c.m * g + rho * c.cl * u * u, F = c.mu * grip * N1, lat = c.m * u * u * Math.abs(this.lk[j]);
      const a = (Math.sqrt(Math.max(0, F * F - lat * lat)) * c.brk + rho * c.cd * u * u) / c.m + g * this.grade[i];
      v[i] = Math.min(v[i], Math.sqrt(u * u + 2 * Math.max(a, 2) * this.lds[i]));
    }
    if (cornersOnly) return v;
    for (let p = 0; p < 2; p++) for (let i = 0; i < N; i++) {
      const j = (i + 1) % N, u = Math.max(v[i], 8), N1 = c.m * g + rho * c.cl * u * u, F = c.mu * grip * N1, lat = c.m * u * u * Math.abs(this.lk[i]);
      const tr = Math.min(c.pw / u, Math.sqrt(Math.max(0, F * F - lat * lat)) * 0.6);
      const a = (tr - rho * c.cd * u * u - 180) / c.m - g * this.grade[i];
      v[j] = Math.min(v[j], Math.sqrt(Math.max(25, u * u + 2 * a * this.lds[i])));
    }
    return v;
  }
  lapTime(v) { let t = 0; for (let i = 0; i < this.N; i++) t += this.lds[i] / v[i]; return t; }

  corners() {
    // Numeración de curvas y zonas DRS (rectas largas)
    const { N, k, ds } = this, C = this.turns = []; let i = 0;
    while (i < N) {
      if (Math.abs(k[i]) > 0.0045) {
        const sg = Math.sign(k[i]); let j = i, pk = i;
        while (j < N && Math.sign(k[j]) === sg && Math.abs(k[j]) > 0.003) { if (Math.abs(k[j]) > Math.abs(k[pk])) pk = j; j++; }
        if ((j - i) * ds > 14) C.push({ i0: i, i1: j, pk, k: k[pk], n: C.length + 1 });
        i = j + 1;
      } else i++;
    }
    const run = [];
    for (let c = 0; c < C.length; c++) {
      const a = C[c], b = C[(c + 1) % C.length], gap = mod(b.i0 - a.i1, N) * ds;
      if (gap > 360) run.push({ gap, a: a.i1 * ds, b: b.i0 * ds });
    }
    run.sort((p, q) => q.gap - p.gap);
    this.drs = run.slice(0, 2).map(r => ({ det: mod(r.a - 90, this.L), on: mod(r.a + Math.min(110, r.gap * 0.18), this.L), off: mod(r.b - 20, this.L), len: r.gap }));
    this.sectors = [this.L / 3, (2 * this.L) / 3];
  }
}
