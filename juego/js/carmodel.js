// Monoplaza procedural. Eje +Z hacia el morro, +X a la izquierda del piloto, origen en el suelo bajo el centro de masas.
import * as THREE from '../vendor/three.module.min.js';
import { mergeGeometries } from '../vendor/BufferGeometryUtils.js';
import { clamp, lerp } from './util.js';
import { TEAMS, TYRES } from './data.js';
import { U, patch } from './gfx.js';
import { canvas, fit, tyreTex, spinTex, treadTex, FONT, shadowTex } from './textures.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z), sp = (v, p) => Math.sign(v) * Math.pow(Math.abs(v), p);
const SMEAR = [0.5, 1.3, Math.PI * 2]; // barrido del flanco según la velocidad, en radianes
const FA = 1.96, RA = -1.64, TWF = 0.80, TWR = 0.77, WR = 0.36;
const cat = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

// Superficie por secciones [z, xc, semiancho, y0, y1, exponente, hueco]
function loft(S, m, sub, r, o = {}) {
  const pos = [], uv = [], idx = [], K = m + 1, rows = []; for (let i = 0; i < S.length - 1; i++) for (let k = 0; k < sub; k++) { const t = k / sub, a = S[Math.max(0, i - 1)], b = S[i], c = S[i + 1], d = S[Math.min(S.length - 1, i + 2)]; rows.push(b.map((_, j) => cat(a[j], b[j], c[j], d[j], t))); } rows.push(S[S.length - 1]);
  const z0 = S[0][0], z1 = S[S.length - 1][0], sx = o.mirror ? -1 : 1;
  rows.forEach(([z, xc, w, y0, y1, n, dip = 0]) => { const h = (y1 - y0) / 2, mid = (y0 + y1) / 2; for (let j = 0; j < K; j++) { const a = (j / m) * Math.PI * 2, x = Math.max(w, 0.001) * sp(Math.sin(a), 2 / n), top = -Math.cos(a); let y = mid + h * sp(top, 2 / n); if (dip > 0.01 && top > 0) { const q = clamp(1 - Math.abs(x / w) / 0.8); y -= dip * Math.min(1, q * 3.2); } if (o.under && x > 0) y += o.under * clamp((mid - y) / h) * clamp(x / w) * 0; pos.push(sx * (xc + x), y, z); const u = (z0 - z) / (z0 - z1), v = o.mirror ? j / m : 1 - j / m; uv.push(lerp(r[0], r[2], u), 1 - lerp(r[1], r[3], v)); } });
  for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < m; j++) { const a = i * K + j, b = a + K; o.mirror ? idx.push(a, a + 1, b, a + 1, b + 1, b) : idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const cap = (row, f) => { const c = pos.length / 3, q = rows[row]; pos.push(sx * q[1], (q[3] + q[4]) / 2, q[0]); uv.push(uv[row * K * 2], uv[row * K * 2 + 1]); for (let j = 0; j < m; j++) { const a = row * K + j; (f !== !!o.mirror) ? idx.push(c, a, a + 1) : idx.push(c, a + 1, a); } }; cap(0, true); if (o.cap) cap(rows.length - 1, false);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const N = g.attributes.normal; for (let i = 0; i < rows.length; i++) { const a = i * K, b = a + m, n = V(N.getX(a) + N.getX(b), N.getY(a) + N.getY(b), N.getZ(a) + N.getZ(b)).normalize(); N.setXYZ(a, n.x, n.y, n.z); N.setXYZ(b, n.x, n.y, n.z); } return g;
}
// Perfil alar extruido: f(t∈[-1,1]) → [x, y, z(borde de ataque), cuerda, incidencia]
function wing(f, seg, r, th = 0.09, arc = 0.09) {
  const P = [[0, 0], [0.04, 0.5], [0.2, 0.95], [0.45, 1], [0.75, 0.55], [1, 0.04], [0.75, -0.12], [0.45, -0.28], [0.2, -0.38], [0.04, -0.3]], m = P.length, pos = [], uv = [], idx = [];
  for (let i = 0; i <= seg; i++) { const t = (i / seg) * 2 - 1, [x, y, z, c, a] = f(t), ca = Math.cos(a), sa = Math.sin(a); for (let j = 0; j <= m; j++) { const [q, h] = P[j % m], cz = q * c, cy = h * th * c - arc * c * 4 * q * (1 - q); pos.push(x, y + cy * ca + cz * sa, z - cz * ca + cy * sa); uv.push(lerp(r[0], r[2], 1 - i / seg), 1 - lerp(r[1], r[3], j < 6 ? 1 - q : 1)); } }
  const K = m + 1; for (let i = 0; i < seg; i++) for (let j = 0; j < m; j++) { const a = i * K + j, b = a + K; idx.push(a, a + 1, b, a + 1, b + 1, b); } for (const [i, s] of [[0, 1], [seg, -1]]) for (let j = 1; j < m - 1; j++) { const a = i * K; s > 0 ? idx.push(a, a + j + 1, a + j) : idx.push(a, a + j, a + j + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
function plate(pts, x, th, r) { // placa en el plano ZY
  const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1]))), g = new THREE.ExtrudeGeometry(s, { depth: th, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.004, bevelSegments: 1, curveSegments: 8 }); const p = g.attributes.position, u = g.attributes.uv; let a = 9, b = -9, c = 9, d = -9; for (const q of pts) { a = Math.min(a, q[0]); b = Math.max(b, q[0]); c = Math.min(c, q[1]); d = Math.max(d, q[1]); }
  for (let i = 0; i < p.count; i++) { const z = p.getX(i), y = p.getY(i), w = p.getZ(i); const f = (z - a) / (b - a); u.setXY(i, lerp(r[0], r[2], x > 0 ? 1 - f : f), 1 - lerp(r[1], r[3], 1 - (y - c) / (d - c))); p.setXYZ(i, x + (w - th / 2), y, z); } const ix = []; for (let i = 0; i < p.count; i += 3) ix.push(i, i + 2, i + 1); g.setIndex(ix); g.computeVertexNormals(); const o = g.toNonIndexed(); o.computeVertexNormals(); return o;
}
function bar(a, b, w, t) { const d = b.clone().sub(a), l = d.length(), g = new THREE.CylinderGeometry(1, 1, l, 8, 1); g.scale(t, 1, w); const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize()); g.applyQuaternion(q).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); return g; }
function flat(g, i) { const u = g.attributes.uv, x = (i * 256 + 128) / 2048, y = 1 - 960 / 1024; for (let k = 0; k < u.count; k++) u.setXY(k, x, y); return g; }
const norm = g => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); return g.index ? g.toNonIndexed() : g; }, join = a => mergeGeometries(a.map(norm)), both = f => [f(1), f(-1)], bx = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

function build(hi) {
  const M = hi ? 36 : 14, S = hi ? 5 : 2, paint = [], carbon = [], dark = [], R = { body: [0, 0, 1, 0.5], pl: [0, 0.5, 0.5, 0.75], pr: [0.5, 0.5, 1, 0.75], fw: [0, 0.75, 0.5, 0.875], rw: [0.5, 0.75, 1, 0.875], el: [0.5, 0.875, 0.75, 1], er: [0.75, 0.875, 1, 1] };
  // Chasis: morro, cockpit y tapa motor en una sola piel
  paint.push(loft([[3.02, 0, 0.085, 0.175, 0.235, 2.4, 0], [2.92, 0, 0.12, 0.165, 0.275, 2.6, 0], [2.55, 0, 0.145, 0.175, 0.365, 2.8, 0], [2.05, 0, 0.175, 0.20, 0.475, 3, 0], [1.5, 0, 0.215, 0.19, 0.565, 3.4, 0], [1.0, 0, 0.255, 0.13, 0.615, 3.8, 0], [0.72, 0, 0.29, 0.10, 0.632, 3.8, 0.02], [0.5, 0, 0.325, 0.09, 0.645, 3.6, 0.30], [0.1, 0, 0.35, 0.08, 0.665, 3.4, 0.36], [-0.22, 0, 0.35, 0.08, 0.70, 3.2, 0.28], [-0.42, 0, 0.335, 0.08, 0.76, 2.9, 0.0], [-0.8, 0, 0.30, 0.09, 0.80, 2.5, 0], [-1.3, 0, 0.225, 0.12, 0.71, 2.2, 0], [-1.8, 0, 0.145, 0.17, 0.565, 2.1, 0], [-2.2, 0, 0.085, 0.24, 0.43, 2, 0], [-2.36, 0, 0.055, 0.28, 0.38, 2, 0]], M, S, R.body, { cap: 1 }));
  // Toma de aire y aleta
  paint.push(flat(loft([[-0.30, 0, 0.125, 0.70, 0.945, 2.6, 0], [-0.42, 0, 0.145, 0.66, 0.965, 2.6, 0], [-0.8, 0, 0.125, 0.62, 0.94, 2.4, 0], [-1.25, 0, 0.075, 0.55, 0.88, 2.2, 0], [-1.75, 0, 0.022, 0.45, 0.82, 2, 0], [-2.12, 0, 0.012, 0.36, 0.74, 2, 0]], hi ? 24 : 10, S, R.body, { cap: 1 }), 0)); dark.push(new THREE.CircleGeometry(0.1, 18).scale(0.92, 0.95, 1).translate(0, 0.835, -0.292)); if (hi) dark.push(bx(0.012, 0.19, 0.02, 0, 0.83, -0.285));
  // Pontones con entrada, socavado inferior y caída hacia atrás
  for (const s of [1, -1]) paint.push(loft([[0.44, 0.52, 0.205, 0.36, 0.625, 4, 0], [0.30, 0.535, 0.235, 0.315, 0.645, 4, 0], [0.0, 0.53, 0.262, 0.27, 0.65, 3.6, 0], [-0.45, 0.50, 0.262, 0.22, 0.625, 3.2, 0], [-0.95, 0.42, 0.225, 0.17, 0.53, 2.8, 0], [-1.4, 0.31, 0.16, 0.14, 0.40, 2.5, 0], [-1.85, 0.21, 0.085, 0.13, 0.29, 2.2, 0], [-2.15, 0.15, 0.035, 0.14, 0.23, 2, 0]], hi ? 28 : 12, S, s > 0 ? R.pl : R.pr, { mirror: s < 0 })), dark.push(new THREE.PlaneGeometry(0.33, 0.185).translate(s * 0.525, 0.495, 0.447));
  // Suelo con borde y difusor
  { const sh = new THREE.Shape(); const e = [[0.24, 1.18], [0.42, 1.12], [0.60, 0.90], [0.76, 0.62], [0.785, 0.2], [0.785, -0.9], [0.70, -1.06], [0.52, -1.16], [0.50, -2.1]]; sh.moveTo(-0.24, 1.18); e.forEach(p => sh.lineTo(p[0], p[1])); [...e].reverse().forEach(p => sh.lineTo(-p[0], p[1])); carbon.push(new THREE.ExtrudeGeometry(sh, { depth: 0.022, bevelEnabled: false }).rotateX(Math.PI / 2).scale(1, 1, 1).translate(0, 0.075, 0)); }
  for (const s of [1, -1]) { carbon.push(plate([[1.18, 0.06], [0.98, 0.24], [0.7, 0.26], [0.52, 0.17], [0.5, 0.06]], s * 0.68, 0.008, R.fw)); if (hi) { carbon.push(plate([[1.22, 0.06], [1.05, 0.22], [0.75, 0.22], [0.6, 0.06]], s * 0.52, 0.008, R.fw), plate([[1.24, 0.06], [1.1, 0.19], [0.8, 0.18], [0.7, 0.06]], s * 0.37, 0.008, R.fw), plate([[0.35, 0.07], [0.3, 0.115], [-0.8, 0.125], [-0.9, 0.07]], s * 0.79, 0.01, R.fw)); } }
  carbon.push(wing(t => [t * 0.49, 0.055, -1.62, 0.86, 0.30], 2, R.fw, 0.03, -0.02)); for (const x of hi ? [-0.49, -0.3, -0.12, 0.12, 0.3, 0.49] : [-0.49, 0.49]) carbon.push(plate([[-1.62, 0.05], [-2.44, 0.07], [-2.44, 0.33], [-1.7, 0.11]], x, 0.008, R.fw)); carbon.push(bx(0.3, 0.012, 2.6, 0, 0.032, -0.35));
  // Alerón delantero: cuatro elementos
  const nE = hi ? 22 : 8, fz = [[2.90, 0.105, 0.30, 0.03], [2.655, 0.128, 0.20, 0.22], [2.50, 0.172, 0.18, 0.36], [2.365, 0.232, 0.15, 0.50]]; fz.forEach(([z, y, c, a], k) => { const f = t => { const u = Math.abs(t), i = clamp((0.30 - u) / 0.2), o = clamp((u - 0.6) / 0.4); return [t * 0.965, y + 0.018 * i * k + 0.015 * o - 0.012 * k * o + (k ? 0 : 0.05 * i), z - 0.17 * u * u * 0.9 + 0.04 * i, c * (1 - 0.25 * i * (k ? 1 : 0)) * (1 - 0.3 * o * (k > 1 ? 1 : 0)), a * (1 - 0.35 * i)]; }; const g = wing(f, nE, R.fw, 0.09, 0.07); (k === 0 || k === 2 ? carbon : paint).push(g); });
  for (const s of [1, -1]) { paint.push(flat(plate([[2.80, 0.055], [2.74, 0.17], [2.52, 0.29], [2.24, 0.345], [2.16, 0.33], [2.16, 0.055]], s * 0.972, 0.012, R.fw), 2)); if (hi) carbon.push(wing(t => [s * (0.985 + 0.035 * (t + 1)), 0.17 + 0.04 * t, 2.62, 0.3, 0.16], 2, R.fw, 0.06), plate([[2.86, 0.16], [2.62, 0.30], [2.45, 0.30], [2.7, 0.15]], s * 0.115, 0.012, R.fw)); }
  // Alerón trasero: plano principal, soportes y derivas
  paint.push(wing(t => { const o = clamp((Math.abs(t) - 0.62) / 0.38); return [t * 0.495, 0.80 - 0.07 * o * o, -2.02, 0.30, 0.12]; }, hi ? 20 : 6, R.rw, 0.1, 0.1)); carbon.push(wing(t => [t * 0.42, 0.40 + 0.03 * t * t, -2.16, 0.17, 0.4], hi ? 8 : 2, R.fw, 0.1, 0.1), plate([[-1.95, 0.40], [-2.02, 0.66], [-2.05, 0.83], [-2.14, 0.83], [-2.2, 0.4]], 0, 0.018, R.fw)); if (hi) carbon.push(wing(t => [t * 0.44, 0.46 + 0.03 * t * t, -2.24, 0.11, 0.6], 8, R.fw, 0.1, 0.1));
  for (const s of [1, -1]) paint.push(plate([[-1.96, 0.62], [-1.93, 0.74], [-1.95, 0.87], [-2.02, 0.925], [-2.46, 0.935], [-2.5, 0.90], [-2.46, 0.62], [-2.36, 0.42], [-2.28, 0.16], [-2.18, 0.16], [-2.16, 0.42]], s * 0.505, 0.016, s > 0 ? R.el : R.er));
  // Suspensión
  const T_ = hi ? 0.012 : 0.02; for (const s of [1, -1]) { const h = V(s * 0.66, 0.36, FA), r = V(s * 0.6, 0.36, RA); const L = [[V(s * 0.19, 0.50, FA + 0.34), V(h.x, 0.50, FA)], [V(s * 0.21, 0.49, FA - 0.42), V(h.x, 0.50, FA)], [V(s * 0.18, 0.24, FA + 0.28), V(h.x, 0.21, FA)], [V(s * 0.2, 0.23, FA - 0.44), V(h.x, 0.21, FA)], [V(s * 0.19, 0.47, FA - 0.1), V(h.x, 0.24, FA + 0.03)], [V(s * 0.17, 0.33, FA + 0.2), V(h.x, 0.33, FA + 0.13)], [V(s * 0.2, 0.46, RA + 0.6), V(r.x, 0.50, RA)], [V(s * 0.13, 0.42, RA - 0.2), V(r.x, 0.50, RA)], [V(s * 0.2, 0.22, RA + 0.62), V(r.x, 0.2, RA)], [V(s * 0.12, 0.22, RA - 0.22), V(r.x, 0.2, RA)], [V(s * 0.1, 0.30, RA), V(r.x, 0.34, RA)]]; for (const [a, b] of hi ? L : L.filter((_, i) => i % 2 === 0)) carbon.push(bar(a, b, 0.032, T_)); }
  // Halo
  const hp = [V(0.30, 0.70, -0.42), V(0.315, 0.83, -0.22), V(0.29, 0.905, 0.06), V(0.19, 0.93, 0.36), V(0, 0.935, 0.50), V(-0.19, 0.93, 0.36), V(-0.29, 0.905, 0.06), V(-0.315, 0.83, -0.22), V(-0.30, 0.70, -0.42)]; const hc = new THREE.CatmullRomCurve3(hp); const halo = new THREE.TubeGeometry(hc, hi ? 44 : 14, 0.027, hi ? 10 : 5); carbon.push(halo, new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(0, 0.93, 0.49), V(0, 0.85, 0.57), V(0, 0.62, 0.74)]), hi ? 10 : 3, 0.019, hi ? 8 : 4));
  // Retrovisores, cámara, antena
  for (const s of [1, -1]) { paint.push(flat(new THREE.SphereGeometry(1, hi ? 14 : 6, hi ? 10 : 5).scale(0.105, 0.05, 0.05).translate(s * 0.565, 0.755, 0.52), 2)); carbon.push(bar(V(s * 0.33, 0.62, 0.52), V(s * 0.52, 0.735, 0.53), 0.02, 0.008), bar(V(s * 0.6, 0.62, 0.36), V(s * 0.6, 0.73, 0.5), 0.02, 0.006)); if (hi) dark.push(new THREE.PlaneGeometry(0.17, 0.066).rotateY(Math.PI).translate(s * 0.565, 0.755, 0.468)); }
  paint.push(flat(bx(0.2, 0.034, 0.07, 0, 1.0, -0.46), 1)); carbon.push(bx(0.03, 0.05, 0.05, 0, 0.975, -0.46)); if (hi) carbon.push(bar(V(0, 0.46, 1.55), V(0, 0.68, 1.5), 0.008, 0.003), new THREE.CylinderGeometry(0.06, 0.055, 0.2, 14, 1, true).rotateX(Math.PI / 2).translate(0, 0.40, -2.4), bx(0.52, 0.02, 0.6, 0, 0.36, 0.1), bx(0.46, 0.34, 0.05, 0, 0.52, -0.36)); else dark.push(bx(0.5, 0.02, 0.8, 0, 0.5, 0.1));
  dark.push(new THREE.CircleGeometry(0.052, 14).rotateY(Math.PI).translate(0, 0.40, -2.385));
  return { paint: join(paint), carbon: join(carbon), dark: join(dark), flap: join([wing(t => { const o = clamp((Math.abs(t) - 0.7) / 0.3); return [t * 0.488, -0.05 * o * o, 0.0, 0.20, 0.52]; }, hi ? 16 : 4, R.rw, 0.09, 0.08)]) };
}

// Rueda. Los perfiles van de adentro hacia afuera: al revés, las caras quedan dadas vuelta y se ve el interior.
// rim: llanta con rayos (quieta o despacio) · rimF: llanta con los rayos barridos por el giro
function wheel(w, hi) {
  const h = w / 2, n = hi ? 48 : 18, V = l => l.map(p => new THREE.Vector2(p[0], p[1]));
  const pr = [[0.225, -h + 0.02], [0.24, -h + 0.004], [0.30, -h], [0.335, -h + 0.012], [0.353, -h + 0.035], [WR, -h + 0.075], [WR + 0.001, 0], [WR, h - 0.075], [0.353, h - 0.035], [0.335, h - 0.012], [0.30, h], [0.24, h - 0.004], [0.225, h - 0.02]];
  const tread = new THREE.LatheGeometry(V(pr), n).rotateZ(Math.PI / 2);
  const side = both(s => { const g = new THREE.RingGeometry(0.236, 0.337, n, 2), p = g.attributes.position, u = g.attributes.uv; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), r = Math.hypot(x, y); u.setXY(i, 0.5 + x / 0.72, 0.5 + y / 0.72); p.setZ(i, r > 0.27 && r < 0.32 ? 0.0035 : r > 0.33 ? -0.007 : 0.0005); } g.computeVertexNormals(); return g.rotateY((s * Math.PI) / 2).translate(s * (h + 0.0015), 0, 0); });
  const lathe = (l, s, m = n) => new THREE.LatheGeometry(V(l.map(p => [p[0], h - 0.045 + p[1]]).reverse()), m).rotateZ(s > 0 ? -Math.PI / 2 : Math.PI / 2);
  const mk = fast => { const o = []; for (const s of [1, -1]) {
    o.push(lathe([[0.17, 0.004], [0.2, 0.012], [0.215, 0.034], [0.226, 0.043], [0.234, 0.04]], s)); // aro
    o.push(lathe([[0, 0.052], [0.022, 0.052], [0.026, 0.036], [0.058, 0.034], [0.064, 0.022]], s, hi ? 20 : 10)); // maza y tuerca
    o.push(lathe(fast || !hi ? [[0.06, 0.024], [0.12, 0.02], [0.172, 0.012]] : [[0.06, -0.012], [0.172, -0.012]], s)); // fondo, o disco barrido
    if (hi && !fast) for (let i = 0; i < 10; i++) { const g = new THREE.BoxGeometry(0.016, 0.15, 0.024), p = g.attributes.position; for (let k = 0; k < p.count; k++) if (p.getY(k) > 0) p.setZ(k, p.getZ(k) * 0.62); g.computeVertexNormals(); o.push(g.translate(0, 0.128, 0).rotateX((i / 10) * Math.PI * 2).translate(s * (h - 0.028), 0, 0)); }
  } return join(o); };
  return { tread, side: join(side), rim: mk(false), rimF: hi ? mk(true) : null };
}

// ------------------------------------------------------------------ decoración
function livery(t, size) {
  return canvas(size, size / 2, (g, W, H) => {
    g.scale(W / 2048, W / 2048); const [a, b, c] = t.c, w = 2048; g.fillStyle = a; g.fillRect(0, 0, w, 1024);
    const sides = f => { g.save(); g.beginPath(); g.rect(0, 256, w, 256); g.clip(); f(); g.restore(); g.save(); g.translate(0, 512); g.scale(1, -1); g.beginPath(); g.rect(0, 256, w, 256); g.clip(); f(); g.restore(); }, poly = (cl, ...p) => { g.fillStyle = cl; g.beginPath(); p.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.fill(); };
    const text = (s, x, y, ww, hh, cl) => { g.fillStyle = cl; fit(g, s, x, y, ww, hh); g.save(); g.translate(x, 512 - y); g.rotate(Math.PI); fit(g, s, 0, 0, ww, hh); g.restore(); };
    sides(() => { if (t.style === 0) { poly(b, [0, 256], [620, 256], [980, 512], [0, 512]); poly(c, [620, 256], [680, 256], [1040, 512], [980, 512]); poly(c, [1500, 512], [2048, 330], [2048, 390], [1680, 512]); } else if (t.style === 1) { poly(b, [0, 256], [300, 256], [180, 512], [0, 512]); poly(c, [1250, 512], [1700, 256], [2048, 256], [2048, 512]); poly(b, [1200, 512], [1650, 256], [1700, 256], [1250, 512]); } else if (t.style === 2) { for (let i = 0; i < 6; i++) poly(i % 2 ? c : b, [420 + i * 170, 512], [560 + i * 170, 256], [640 + i * 170 - i * 14, 256], [500 + i * 170 - i * 14, 512]); poly(b, [0, 256], [240, 256], [120, 512], [0, 512]); } else { poly(b, [0, 420], [900, 380], [2048, 256], [2048, 330], [900, 440], [0, 470]); poly(c, [0, 480], [900, 452], [2048, 345], [2048, 372], [900, 470], [0, 495]); } });
    const on = t.style === 0 ? b : t.style === 1 ? a : b; text(t.sp[0], 1330, 318, 430, 74, t.style === 1 ? b : on); text(t.sp[1], 820, 352, 230, 48, t.style === 0 ? a : c);
    // pontones
    for (const s of [0, 1]) { const x = s * 1024; g.save(); g.beginPath(); g.rect(x, 512, 1024, 256); g.clip(); g.fillStyle = a; g.fillRect(x, 512, 1024, 256); if (t.style === 0) poly(b, [x, 640], [x + 1024, 700], [x + 1024, 768], [x, 768]), poly(c, [x, 628], [x + 1024, 690], [x + 1024, 704], [x, 644]); if (t.style === 1) poly(b, [x + 620, 768], [x + 860, 512], [x + 1024, 512], [x + 1024, 768]); if (t.style === 2) poly(b, [x, 512], [x + 140, 512], [x + 40, 768], [x, 768]), poly(c, [x + 800, 768], [x + 930, 512], [x + 980, 512], [x + 850, 768]); if (t.style === 3) poly(b, [x, 720], [x + 1024, 600], [x + 1024, 650], [x, 752]); g.restore();
      // lado izquierdo: v crece hacia arriba; derecho espejado por la malla
      g.save(); g.translate(x + 400, 512 + 192); g.fillStyle = t.style === 0 ? a : b; if (s) { g.scale(-1, 1); } fit(g, t.sp[0], 0, -10, 560, 92); g.restore(); }
    // alerones
    g.fillStyle = t.style % 2 ? b : c; g.fillRect(0, 768, 1024, 128); g.fillStyle = a; g.fillRect(1024, 768, 1024, 128); g.fillStyle = t.style === 0 ? b : b; g.save(); g.translate(1536, 832); fit(g, t.sp[0], 0, 0, 820, 104); g.restore();[a, b, c, '#0e0e10'].forEach((q, i) => { g.fillStyle = q; g.fillRect(i * 256, 896, 256, 128); }); for (const i of [0, 1]) { g.fillStyle = a; g.fillRect(1024 + i * 512, 896, 512, 128); g.fillStyle = c; g.fillRect(1024 + i * 512, 896, 512, 16); g.fillStyle = b; fit(g, t.sp[2], 1280 + i * 512, 934, 400, 44); }
  });
}
export class CarFactory {
  constructor(q) {
    this.q = q; this.hi = build(true); this.lo = build(false); this.wf = wheel(0.305, true); this.wr = wheel(0.405, true); this.wfl = wheel(0.305, false); this.wrl = wheel(0.405, false); this.winglet = both(s => join([new THREE.CylinderGeometry(0.378, 0.378, 0.21, 20, 1, true, 0.38, 0.84).rotateZ(Math.PI / 2).rotateX(-0.75).translate(-s * 0.07, 0, 0), bx(0.01, 0.25, 0.1, -s * 0.172, 0.255, 0)])); this.q = q;
    this.carbon = patch(new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.38, metalness: 0.35 }), sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix( 0.40, 0.16, uWet );'); }, 'carbon'); this.dark = patch(new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.9 })); this.rubber = patch(new THREE.MeshStandardMaterial({ map: treadTex(), roughness: 0.82 }), sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix( 0.78, 0.3, uWet );'); }, 'rub'); this.rim = patch(new THREE.MeshStandardMaterial({ color: 0x74777d, roughness: 0.36, metalness: 0.75 }));
    this.side = {}; for (const k in TYRES) { const t = tyreTex(TYRES[k].col), m = x => patch(new THREE.MeshStandardMaterial({ map: x, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -1 })); this.side[k] = [m(t), ...SMEAR.map(a => m(spinTex(t, a)))]; } this.teams = {}; this.visor = patch(new THREE.MeshStandardMaterial({ color: 0x1a0d05, roughness: 0.08, metalness: 0.9 })); this.suit = patch(new THREE.MeshStandardMaterial({ color: 0x1c1512, roughness: 0.9 }));
    this.nums = {}; const st = this.shadowTex = shadowTex(); this.shadowMat = new THREE.MeshBasicMaterial({ map: st, blending: THREE.MultiplyBlending, transparent: true, depthWrite: false, premultipliedAlpha: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: false }); this.shadowGeo = new THREE.PlaneGeometry(2.55, 6.1).rotateX(-Math.PI / 2).translate(0, 0.012, 0.22);
  }
  paint(t) {
    if (this.teams[t]) return this.teams[t]; const tex = livery(TEAMS[t], this.q.tex); const m = new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.42, metalness: 0.22, clearcoat: this.q.live || this.q.ssr ? 1 : 0.6, clearcoatRoughness: 0.035, side: THREE.DoubleSide });
    return (this.teams[t] = patch(m, sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform samplerCube uLive;').replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
#if defined( USE_CLEARCOAT )
{ vec3 r = inverseTransformDirection( reflect( -geometryViewDir, geometryClearcoatNormal ), viewMatrix ); float w = uLiveOn * smoothstep( 40.0, 12.0, distance( vAW, cameraPosition ) ); if ( w > 0.01 ) { vec3 lv = textureLod( uLive, r, 0.6 ).rgb; clearcoatSpecularIndirect = mix( clearcoatSpecularIndirect, lv * EnvironmentBRDF( geometryClearcoatNormal, geometryViewDir, material.clearcoatF0, material.clearcoatF90, material.clearcoatRoughness ), w ); } 
float beads = texture2D( uNoise, vAW.xz * 3.0 + vAW.y * 2.0 ).r; diffuseColor.rgb *= 1.0; }
#endif`); }, 'paint'));
  }
  number(c) { const T = TEAMS[c.team]; const t = canvas(128, 128, g => { g.clearRect(0, 0, 128, 128); g.fillStyle = T.style === 0 ? T.c[0] : T.style === 1 ? T.c[0] : T.c[2]; g.strokeStyle = 'rgba(255,255,255,.0)'; fit(g, String(c.num), 64, 66, 118, 128); }); return patch(new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.35, polygonOffset: true, polygonOffsetFactor: -3, depthWrite: false })); }
  make(c) { return new CarView(this, c); }
}

export class CarView {
  constructor(f, c) {
    this.f = f; this.c = c; const g = this.g = new THREE.Group(), body = this.body = new THREE.Group(); g.add(body); const pm = f.paint(c.team), mk = (geo, m, p, sh = true) => { const o = new THREE.Mesh(geo, m); o.castShadow = sh; o.receiveShadow = true; p.add(o); return o; };
    const H = this.H = new THREE.Group(), L = this.L = new THREE.Group(); body.add(H, L); mk(f.hi.paint, pm, H); mk(f.hi.carbon, f.carbon, H); mk(f.hi.dark, f.dark, H, false); mk(f.lo.paint, pm, L); mk(f.lo.carbon, f.carbon, L); mk(f.lo.dark, f.dark, L, false);
    const T = TEAMS[c.team]; // DRS
    this.flap = new THREE.Group(); this.flap.position.set(0, 0.872, -2.265); body.add(this.flap); this.flapH = mk(f.hi.flap, pm, this.flap); 
    const nm = f.number(c); for (const s of [1, -1]) { const n = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), nm); n.position.set(s * 0.045, 0.80, -1.5); n.rotation.y = (s * Math.PI) / 2 + s * 0.06; H.add(n); } const nn = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), nm); nn.position.set(0, 0.405, 2.45); nn.rotation.set(-Math.PI / 2 + 0.215, 0, 0, 'XYZ'); H.add(nn);
    // piloto
    const D = this.driver = new THREE.Group(); H.add(D); const hc = canvas(256, 128, (q, w, h) => { q.fillStyle = T.c[1]; q.fillRect(0, 0, w, h); q.fillStyle = T.c[2]; q.fillRect(0, h * 0.62, w, 14); q.fillStyle = T.c[0]; for (let i = 0; i < 5; i++) { q.beginPath(); q.moveTo(i * 60 + c.id * 7, 0); q.lineTo(i * 60 + 34 + c.id * 7, 0); q.lineTo(i * 60 + 8 + c.id * 7, h * 0.5); q.fill(); } }); this.helm = mk(new THREE.SphereGeometry(0.135, 26, 18).scale(0.93, 1.02, 1.12), patch(new THREE.MeshPhysicalMaterial({ map: hc, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 })), D); this.helm.position.set(0, 0.735, -0.1); const vis = mk(new THREE.SphereGeometry(0.1375, 20, 8, -0.95 + Math.PI / 2, 1.9, 1.12, 0.52).rotateY(Math.PI).scale(0.94, 1.03, 1.125), f.visor, this.helm, false); vis.rotation.y = Math.PI; mk(new THREE.SphereGeometry(0.2, 16, 10).scale(1.18, 0.62, 0.8), f.suit, D, false).position.set(0, 0.52, -0.17);
    // volante
    const W = this.wheelG = new THREE.Group(); W.position.set(0, 0.615, 0.33); W.rotation.x = 0.32; D.add(W); mk(new THREE.BoxGeometry(0.2, 0.12, 0.022), f.carbon, W, false); for (const s of [1, -1]) { mk(new THREE.CapsuleGeometry(0.019, 0.095, 4, 8), f.suit, W, false).position.set(s * 0.128, 0, -0.004); const a = mk(new THREE.CapsuleGeometry(0.033, 0.055, 4, 10), patch(new THREE.MeshStandardMaterial({ color: T.c[2], roughness: 0.9 })), W, false); a.position.set(s * 0.135, 0, -0.025); const arm = mk(bar(V(s * 0.14, 0.60, 0.29), V(s * 0.235, 0.48, -0.08), 0.045, 0.045), f.suit, D, false); }
    if (c.me) { this.scr = document.createElement('canvas'); this.scr.width = 256; this.scr.height = 144; this.scrT = new THREE.CanvasTexture(this.scr); this.scrT.colorSpace = THREE.SRGBColorSpace; const s = new THREE.Mesh(new THREE.PlaneGeometry(0.118, 0.067).rotateY(Math.PI), new THREE.MeshBasicMaterial({ map: this.scrT, color: new THREE.Color(1.3, 1.3, 1.3) })); s.position.set(0, 0.012, -0.0125); W.add(s); this.leds = []; for (let i = 0; i < 12; i++) { const l = new THREE.Mesh(new THREE.CircleGeometry(0.0042, 8).rotateY(Math.PI), new THREE.MeshBasicMaterial({ color: 0x0a0a0a })); l.position.set(0.058 - i * 0.0105, 0.053, -0.0125); W.add(l); this.leds.push(l.material); } const cols = ['#d22', '#2a2', '#26d', '#ea2', '#eee', '#a3d']; for (let i = 0; i < 6; i++) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0065, 0.006, 10).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: cols[i], roughness: 0.4 })); b.position.set((i < 3 ? 1 : -1) * 0.082, 0.034 - (i % 3) * 0.032, -0.013); W.add(b); } }
    // luz trasera
    this.rain = new THREE.MeshBasicMaterial({ color: 0x200000 }); const rl = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.11, 0.02), this.rain); rl.position.set(0, 0.31, -2.47); body.add(rl); this.rainE = both(s => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.18, 0.012), this.rain); m.position.set(s * 0.505, 0.76, -2.505); body.add(m); return m; });
    // ruedas
    this.w = []; this.glow = new THREE.MeshBasicMaterial({ color: 0x000000 }); [[TWF, FA, 1], [-TWF, FA, 1], [TWR, RA, 0], [-TWR, RA, 0]].forEach(([x, z, fr]) => { let wl = null; const h = new THREE.Group(); h.position.set(x, WR, z); g.add(h); const sp_ = new THREE.Group(); h.add(sp_); const A = fr ? f.wf : f.wr, B = fr ? f.wfl : f.wrl; const hi = new THREE.Group(), lo = new THREE.Group(); sp_.add(hi, lo); mk(A.tread, f.rubber, hi); const s1 = mk(A.side, f.side.M[0], hi, false), rm = mk(A.rim, f.rim, hi, false); mk(B.tread, f.rubber, lo); const s2 = mk(B.side, f.side.M[0], lo, false); mk(B.rim, f.rim, lo, false); if (fr) { const d = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.012, 6, 28).rotateY(Math.PI / 2), this.glow); d.position.x = -Math.sign(x) * 0.12; hi.add(d); wl = new THREE.Mesh(f.winglet[x > 0 ? 0 : 1], f.carbon); h.add(wl); } this.w.push({ h, sp: sp_, hi, lo, s1, s2, x, z, rm, A, wl, lv: -1 }); });
    this.sh = new THREE.Mesh(f.shadowGeo, f.shadowMat); this.sh.renderOrder = 1; g.add(this.sh); this.tyre = null; this.drs = 0;
  }
  update(dt, cam, cockpit) {
    const c = this.c, g = this.g; g.visible = !c.gone; if (c.gone) return; g.position.set(c.x, c.y, c.z); g.rotation.set(c.roadPitch, c.psi, c.roadRoll, 'YXZ'); const b = this.body; b.position.y = 0.005 + clamp(c.heave, -0.035, 0.05); b.rotation.set(clamp(c.pitch, -0.03, 0.03), 0, clamp(c.roll, -0.04, 0.04));
    const d = cam.position.distanceTo(g.position), hi = d < (c.me ? 90 : 38); this.H.visible = hi; this.L.visible = !hi; for (const w of this.w) { w.hi.visible = hi; w.lo.visible = !hi; if (w.wl) w.wl.visible = hi; }
    // Giro: cuanto más rápido, más barrido el flanco. Sin esto las letras y los rayos parpadean o parecen girar al revés
    const lv = c.v < 5 ? 0 : c.v < 13 ? 1 : c.v < 28 ? 2 : 3; this.w.forEach((w, i) => { const l = c.lock && c.lock[i] > 0.6 ? 0 : lv; if (w.lv === l && this.tyre === c.tyre) return; w.lv = l; w.s1.material = w.s2.material = this.f.side[c.tyre][l]; w.rm.geometry = l > 1 ? w.A.rimF : w.A.rim; }); this.tyre = c.tyre;
    this.w.forEach((w, i) => { w.h.rotation.y = i < 2 ? c.delta : 0; w.sp.rotation.x = c.lock && c.lock[i] > 0.6 ? w.sp.rotation.x : c.spin; const k = c.bump * 0.02 * (Math.random() - 0.5); w.h.position.y = WR + k; });
    this.drs = lerp(this.drs, c.drs ? 1 : 0, Math.min(1, dt * 14)); this.flap.rotation.x = -this.drs * 0.62; this.flap.position.y = 0.872 + this.drs * 0.03;
    const on = (U.uWet.value > 0.15 || (c.brk > 0.3 && c.v > 10) || c.pit) && Math.sin(performance.now() * 0.022 + c.id) > (U.uWet.value > 0.15 ? -0.2 : 0.2); this.rain.color.setRGB(on ? 9 : 0.08, on ? 0.18 : 0.002, on ? 0.1 : 0.002);
    const br = c.brakeT != null && c.me ? clamp((c.brakeT - 480) / 600) : clamp(c.brk * 0.8 - 0.2) * (c.v > 20 ? 1 : 0); this.gl = lerp(this.gl || 0, br, Math.min(1, dt * 3)); this.glow.color.setRGB(this.gl * 9, this.gl * this.gl * 2.4, this.gl * this.gl * 0.3);
    this.wheelG.rotation.z = clamp(c.delta, -0.4, 0.4) * 6.2; this.helm.rotation.y = clamp(c.delta * 1.3, -0.4, 0.4); this.helm.rotation.z = clamp((c.ay || 0) * 0.004, -0.12, 0.12); this.helm.visible = !cockpit; this.driver.children[1].visible = !cockpit;
    this.sh.scale.setScalar(1);
  }
  screen(i) { // pantalla del volante
    const g = this.scr.getContext('2d'), c = this.c; g.fillStyle = '#07090c'; g.fillRect(0, 0, 256, 144); g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillStyle = '#eef3f6'; g.font = `800 86px ${FONT}`; g.fillText(i.gear, 128, 66); g.font = `800 34px ${FONT}`; g.fillText(i.speed, 50, 34); g.fillStyle = i.dcol; g.fillText(i.delta, 206, 34); g.fillStyle = '#c3d0da'; g.font = `600 22px ${FONT}`; g.fillText('P' + i.pos, 206, 76); g.fillText('V' + i.lap, 50, 76); g.fillStyle = '#22354a'; g.fillRect(12, 116, 232, 16); g.fillStyle = '#ff5226'; g.fillRect(12, 116, 232 * i.bat, 16); if (i.drs) { g.fillStyle = '#2fae4a'; g.fillRect(12, 96, 74, 16); } this.scrT.needsUpdate = true;
    const n = Math.round(clamp((i.rpm - 9200) / 3000) * 12), fl = i.rpm > 12050 && performance.now() % 120 < 60; this.leds.forEach((m, k) => { const o = (fl || k < n) ? 1 : 0; m.color.setRGB(...(!o ? [0.02, 0.02, 0.02] : k < 4 ? [0.2, 4, 0.4] : k < 8 ? [5, 0.3, 0.2] : [0.6, 0.6, 6])); });
  }
}
// Mecánico para el box
export function crewGeo(suit, trim) { // mecánico: mono del equipo, casco, visera, guantes y botas
  const part = (g, c) => { g = g.index ? g.toNonIndexed() : g; const n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k); return g; };
  const s = new THREE.Color(suit), t = new THREE.Color(trim), k = new THREE.Color(0.015, 0.015, 0.018), cap = (r, l, x, y, z, rx = 0, rz = 0) => new THREE.CapsuleGeometry(r, l, 4, 10).rotateX(rx).rotateZ(rz).translate(x, y, z), p = [];
  p.push(part(cap(0.185, 0.36, 0, 1.12, 0).scale(1.12, 1, 0.78), s), part(bx(0.36, 0.07, 0.27, 0, 0.86, 0), k), part(bx(0.30, 0.10, 0.02, 0, 1.26, 0.142), t));
  p.push(part(new THREE.SphereGeometry(0.145, 14, 10).scale(1, 1.08, 1.12).translate(0, 1.61, 0.01), t), part(new THREE.SphereGeometry(0.13, 12, 6, 0, Math.PI, 1.15, 0.7).scale(1.04, 1.1, 1.26).translate(0, 1.61, 0.012), k));
  for (const x of [1, -1]) p.push(part(cap(0.085, 0.58, 0.11 * x, 0.5, 0), s), part(bx(0.13, 0.1, 0.27, 0.11 * x, 0.05, 0.05), k), part(cap(0.06, 0.24, 0.255 * x, 1.2, 0.04, 0.35, 0.12 * x), s), part(cap(0.052, 0.22, 0.25 * x, 1.0, 0.2, 1.25, 0), s), part(new THREE.SphereGeometry(0.06, 8, 6).translate(0.24 * x, 0.96, 0.36), k));
  return mergeGeometries(p);
}
