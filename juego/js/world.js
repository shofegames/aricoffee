// Construcción del circuito en 3D a partir de la geometría lógica.
import * as THREE from '../vendor/three.module.min.js';
import { mergeGeometries } from '../vendor/BufferGeometryUtils.js';
import { clamp, lerp, mod, smooth, rng, fbm, vnoise } from './util.js';
import { TEAMS } from './data.js';
import { U, patch } from './gfx.js';
import { canvas, fit, adsTex, ADS, fenceTex, leafTex, tuftTex, glowTex, FONT } from './textures.js';

export const THEMES = {
  coast: { ga: [0.085, 0.125, 0.03], gb: [0.14, 0.15, 0.05], trap: [0.50, 0.43, 0.31], kerb: ['#d8231f', '#f3f3f0'], paint: [0.06, 0.22, 0.36], hill: 16, rock: [0.34, 0.29, 0.22] },
  desert: { ga: [0.40, 0.28, 0.165], gb: [0.50, 0.36, 0.22], trap: [0.55, 0.43, 0.28], kerb: ['#1746c7', '#f3f3f0'], paint: [0.02, 0.16, 0.22], hill: 22, rock: [0.36, 0.22, 0.13] },
  forest: { ga: [0.045, 0.095, 0.022], gb: [0.085, 0.13, 0.035], trap: [0.42, 0.38, 0.32], kerb: ['#d8231f', '#f3f3f0'], paint: [0.10, 0.25, 0.12], hill: 75, rock: [0.22, 0.21, 0.19] },
};
const GRASS = /* glsl */`
vec3 vgpGrass( vec3 p ) { vec4 a = texture2D( uNoise, p.xz * 0.021 ), b = texture2D( uNoise, p.xz * 0.0043 ), c = texture2D( uNoise, p.xz * 0.31 ); vec3 g = mix( uGrassA, uGrassB, clamp( a.r * 0.75 + b.g * 0.7 - 0.35, 0.0, 1.0 ) ); float f = exp( -distance( p, cameraPosition ) * 0.02 ); return g * ( 0.72 + 0.32 * a.g + 0.42 * ( c.r - 0.3 ) * f + 0.12 * b.b ); }
`;
const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
const M4 = (x, y, z, ry = 0, s = 1) => new THREE.Matrix4().compose(v3(x, y, z), new THREE.Quaternion().setFromAxisAngle(v3(0, 1, 0), ry), typeof s === 'number' ? v3(s, s, s) : v3(...s));
const box = (w, h, d, x = 0, y = 0, z = 0, ry = 0) => new THREE.BoxGeometry(w, h, d).applyMatrix4(M4(x, y, z, ry));
const paint = (g, c) => { const k = new THREE.Color(c), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) a.set([k.r, k.g, k.b], i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
const strip = g => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k); return g.index ? g.toNonIndexed() : g; };

export class World {
  constructor(track, q, tod, renderer) {
    this.track = track; this.q = q; this.g = new THREE.Group(); this.static = new THREE.Group(); this.g.add(this.static); this.th = THEMES[track.def.theme]; this.night = tod === 'night'; this.R = rng(track.def.seed); this.lamps = []; this.anim = [];
    U.uGrassA.value.setRGB(...this.th.ga); U.uGrassB.value.setRGB(...this.th.gb); this.ads = adsTex();
  }
  *build() {
    yield ['Trazando el asfalto', 0.12]; this.heights(); this.corridor();
    yield ['Colocando pianos y muros', 0.24]; this.kerbs(); this.walls();
    yield ['Modelando el terreno', 0.36]; this.terrain();
    yield ['Levantando boxes y gradas', 0.5]; this.pitlane(); this.stands(); this.gantries();
    yield ['Plantando vegetación', 0.64]; this.trees(); if (this.q.grass) this.grass();
    yield ['Encendiendo las luces', 0.72]; this.masts();
  }
  add(m, shadow = true, recv = true) { m.castShadow = shadow; m.receiveShadow = recv; m.matrixAutoUpdate = false; m.updateMatrix(); this.static.add(m); return m; }
  std(o, fn, key) { return patch(new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, ...o }), fn, key); }

  // Altura del terreno: sigue al circuito cerca de él y se vuelve colina al alejarse
  heights() {
    const T = this.track, th = track => track, s = T.def.seed, B = T.box, pad = this.pad = 760, c = this.cell = 10, nx = this.nx = Math.ceil((B.x1 - B.x0 + 2 * pad) / c), nz = this.nz = Math.ceil((B.z1 - B.z0 + 2 * pad) / c), H = this.H = new Float32Array((nx + 1) * (nz + 1)), D = this.D = new Float32Array(H.length); this.ox = B.x0 - pad; this.oz = B.z0 - pad;
    const pts = []; for (let i = 0; i < T.N; i += 12) pts.push([T.x[i], T.z[i], T.y[i]]);
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const x = this.ox + i * c, z = this.oz + j * c, k = j * (nx + 1) + i; let w = 0, y = 0, m = 1e9;
      for (const p of pts) { const d = (p[0] - x) ** 2 + (p[1] - z) ** 2; if (d < m) m = d; const q = 1 / (d * d + 2000); w += q; y += q * p[2]; }
      y /= w; let near = Math.sqrt(m), side = 0, wall = 20;
      if (near < 130) { const [ii] = T.nearest(x, z, 160); if (ii >= 0) { const rx = x - T.x[ii], rz = z - T.z[ii], d = -T.tz[ii] * rx + T.tx[ii] * rz; near = Math.hypot(rx, rz); wall = d > 0 ? T.wR[ii] : T.wL[ii]; y = lerp(y, T.y[ii], smooth(110, 45, near)); } }
      const out = near - wall, far = smooth(22, 330, out), n = fbm(x * 0.0024 + s, z * 0.0024, 5), n2 = fbm(x * 0.011 + s * 3, z * 0.011, 4); let hill = this.th.hill;
      let h = y - lerp(1.15, 0, smooth(6, 26, out)) + smooth(10, 60, out) * (n2 - 0.45) * 5 + far * (n - 0.36) * hill * 2.2;
      if (T.def.theme === 'coast') { const sea = smooth(-75, -190, z); h = lerp(h, -7, sea) + (1 - sea) * smooth(-40, -80, z) * n2 * 3; }
      if (T.def.theme === 'desert') h += far * Math.pow(1 - Math.abs(2 * fbm(x * 0.004, z * 0.0065 + 5, 3) - 1), 3) * 16;
      H[k] = h; D[k] = out;
    }
    // Campo de distancia → iluminación de focos, con un charco de luz bajo cada torre
    this.mastP = []; if (this.night) for (let s = 0, i = 0; s < T.L; s += 52, i++) { let side = i % 2 ? 1 : -1; const k = Math.round(s / T.ds) % T.N; if (T.pitOn[k] > 0) side = -1; const w = side > 0 ? T.wR[k] : T.wL[k], d = side * (w + (side < 0 && Math.abs(T.rel(s)) < 440 ? 26 : 4)), p = T.at(s, d), [ii] = T.nearest(p.x, p.z, 60); if (ii >= 0) { const rx = p.x - T.x[ii], rz = p.z - T.z[ii], dd = -T.tz[ii] * rx + T.tx[ii] * rz; if (Math.abs(dd) < (dd > 0 ? T.wR : T.wL)[ii] + 1.5) continue; } const aim = T.at(s, side * T.hw[k] * 0.3); this.mastP.push({ s, d: Math.abs(d), side, x: aim.x, z: aim.z }); }
    const n = 512, f = new Uint8Array(n * n), bx = this.ox, bz = this.oz, W = nx * c, Z = nz * c; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const d = this.sample(this.D, bx + ((i + 0.5) / n) * W, bz + ((j + 0.5) / n) * Z); const X_ = bx + ((i + 0.5) / n) * W, Z_ = bz + ((j + 0.5) / n) * Z; let e = 1; if (this.night && d < 60) { e = 0; for (const m of this.mastP) { const q = (m.x - X_) ** 2 + (m.z - Z_) ** 2; if (q < 8000) e += Math.exp(-q / 620); } e = 0.52 + 0.48 * Math.min(1, e); } f[j * n + i] = 255 * Math.exp(-Math.max(0, d - 2) / 26) * e; }
    const t = new THREE.DataTexture(f, n, n, THREE.RedFormat); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; U.uField.value?.dispose?.(); U.uField.value = t; U.uFieldBox.value.set(bx, bz, 1 / W, 1 / Z);
  }
  sample(A, x, z) { const u = clamp((x - this.ox) / this.cell, 0, this.nx - 1e-3), v = clamp((z - this.oz) / this.cell, 0, this.nz - 1e-3), i = u | 0, j = v | 0, p = u - i, q = v - j, w = this.nx + 1, k = j * w + i; return p + q < 1 ? A[k] + (A[k + 1] - A[k]) * p + (A[k + w] - A[k]) * q : A[k + w + 1] + (A[k + w] - A[k + w + 1]) * (1 - p) + (A[k + 1] - A[k + w + 1]) * (1 - q); }
  hAt(x, z) { return this.sample(this.H, x, z); }

  // Malla genérica en cinta: prof(i) → [[d, h], …] con el mismo número de puntos en cada muestra
  ribbon(prof, step, i0, i1, extra) {
    const T = this.track, pos = [], idx = [], ex = {}; let row = 0, m = 0; const q = {};
    for (let i = i0; ; i = Math.min(i + step, i1)) { const k = mod(i, T.N), P = prof(k, i); m = P.length; for (let j = 0; j < m; j++) { const d = P[j][0], b = T.bank[k]; pos.push(T.x[k] - T.tz[k] * d, T.y[k] - b * T.flat(k, d) + P[j][1], T.z[k] + T.tx[k] * d); if (extra) { const e = extra(k, i, d, j, P[j]); for (const n in e) (ex[n] = ex[n] || []).push(...e[n]); } } if (row) for (let j = 0; j < m - 1; j++) { const a = (row - 1) * m + j, c = row * m + j; idx.push(a, c, a + 1, a + 1, c, c + 1); } row++; if (i >= i1) break; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); for (const n in ex) g.setAttribute(n, new THREE.Float32BufferAttribute(ex[n], ex[n].length / (pos.length / 3))); g.setIndex(idx); g.computeVertexNormals(); return g;
  }

  corridor() {
    const T = this.track, th = this.th, P = T.pit;
    const mat = this.mRoad = this.std({ roughness: 0.9 }, sh => {
      sh.uniforms.uTrap = { value: new THREE.Color(...th.trap) }; sh.uniforms.uPaint = { value: new THREE.Color(...th.paint) }; sh.uniforms.uL = { value: T.L }; sh.uniforms.uPit = { value: new THREE.Vector4(P.box0, P.boxGap, P.D, P.hw) }; sh.uniforms.uGr = { value: T.gravel ? 1 : 0 };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 a0, a1, a2; varying vec4 v0, v1, v2;').replace('#include <begin_vertex>', '#include <begin_vertex>\nv0 = a0; v1 = a1; v2 = a2;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec4 v0, v1, v2; uniform vec3 uTrap, uPaint; uniform float uL, uGr; uniform vec4 uPit; float vgpRefl = 0.0, vgpRo = 0.9; vec3 vgpN = vec3( 0.0 );
${GRASS}
float band( float x, float c, float w, float a ) { return smoothstep( w + a, w - a * 0.2, abs( x - c ) ); }`)
        .replace('#include <map_fragment>', /* glsl */`
{ float d = v0.x, s = v0.y > uL * 0.5 ? v0.y - uL : v0.y, hw = v0.z, off = v0.w, ad = abs( d ), R = step( 0.0, d ), pit = v2.y * R; vec3 p = vAW; float cd = distance( p, cameraPosition ), near = exp( -cd * 0.045 );
  float aw = max( fwidth( d ), 0.004 ), as_ = max( fwidth( v0.y ), 0.004 ); as_ = min( as_, 4.0 );
  vec4 n0 = texture2D( uNoise, p.xz * 0.9 ), n1 = texture2D( uNoise, p.xz * 0.12 ), n2 = texture2D( uNoise, p.xz * 0.013 ), n3 = texture2D( uNoise, vec2( s * 0.011, d * 0.23 ) ), n4 = texture2D( uNoise, p.xz * 3.1 );
  // asfalto
  float ag = mix( 0.5, n4.r * 0.6 + n0.g * 0.4, near ); vec3 asp = vec3( 0.108, 0.107, 0.108 ) * ( 0.72 + 0.36 * ag + 0.30 * n1.r * n2.g + 0.16 * ( n2.r - 0.5 ) );
  float seam = band( mod( s + n1.g * 0.3, 63.0 ), 31.0, 0.03, as_ ) * step( cd, 120.0 ); asp *= 1.0 - 0.35 * seam;
  float lane = d - off, rub = exp( -lane * lane / 6.5 ) * 0.62 + 0.5 * ( exp( -pow( ( lane - 0.8 ) / 0.42, 2.0 ) ) + exp( -pow( ( lane + 0.8 ) / 0.42, 2.0 ) ) ) * ( 0.55 + 0.45 * n3.r ); rub *= 0.5 + 0.5 * v2.z; asp *= 1.0 - 0.74 * clamp( rub, 0.0, 1.0 );
  float marb = smoothstep( 2.6, 4.2, abs( lane ) ) * smoothstep( 0.70, 0.86, n0.r ) * near * 0.5; asp *= 1.0 - marb * 0.6;
  float ro = 0.86 - 0.16 * clamp( rub, 0.0, 1.0 );
  // parrilla y meta
  float ln = 0.0; if ( s < 4.0 && s > -182.0 ) {
    float k = mod( -s - 5.7, 17.0 ), k2 = mod( -s - 14.2, 17.0 ); float inR = step( -181.0, s ) * step( s, -4.0 ); float aa = min( as_, 1.0 );
    float a = max( band( k, 0.3, 0.09, aa ) * step( abs( d + 3.1 ), 1.25 ), step( 0.2, k ) * step( k, 1.3 ) * band( abs( d + 3.1 ), 1.2, 0.07, aw ) ), b = max( band( k2, 0.3, 0.09, aa ) * step( abs( d - 3.1 ), 1.25 ), step( 0.2, k2 ) * step( k2, 1.3 ) * band( abs( d - 3.1 ), 1.2, 0.07, aw ) ); ln = max( a, b ) * inR; ln = max( ln, band( s, 0.0, 0.32, aa ) * step( ad, hw ) ); }
  float edge = band( ad, hw - 0.17, 0.085, aw ); if ( pit > 0.35 && R > 0.5 ) edge *= mix( 1.0, step( fract( s * 0.25 ), 0.5 ), step( 0.02, 1.0 - step( 0.98, pit ) ) ); ln = max( ln, edge * smoothstep( hw + 0.1, hw, ad ) );
  // exterior
  float ker = mix( v1.x, v1.y, R ), trp = mix( v1.z, v1.w, R ), e = ad - hw; vec3 gr = vgpGrass( p ); float wear = smoothstep( 1.8, 0.0, e + n1.r * 1.4 - 0.5 ); gr = mix( gr, vec3( 0.13, 0.10, 0.065 ), wear * 0.55 );
  vec3 trap = uTrap * ( 0.62 + 0.55 * mix( 0.5, n4.g * 0.6 + n0.b * 0.4, near ) + 0.18 * n1.b ); float rake = 0.5 + 0.5 * sin( e * 9.0 + n1.r * 3.0 ); trap *= 1.0 - 0.16 * rake * near;
  vec3 pav = vec3( 0.105, 0.105, 0.108 ) * ( 0.8 + 0.3 * n1.g + 0.2 * n4.r * near ); float st = smoothstep( 0.0, 0.06, abs( fract( ( v0.y * 0.5 + ad ) / 7.0 ) - 0.5 ) - 0.25 ); pav = mix( pav, uPaint * ( 0.8 + 0.3 * n1.r ), st * smoothstep( 2.2, 2.35, e ) * 0.85 ); pav = mix( pav, vec3( 0.55 ), band( e, 2.25, 0.09, aw ) );
  float tr = smoothstep( 0.45, 0.55, trp + ( n1.r - 0.5 ) * 0.25 ) * smoothstep( 3.0, 3.6, e + ( n1.g - 0.5 ) * uGr ); float strp = smoothstep( 0.45, 0.55, trp ); vec3 ext; float er; if ( uGr > 0.5 ) { ext = mix( gr, trap, tr ); er = 0.97; } else { ext = mix( gr, pav, strp ); er = mix( 0.97, 0.84, strp ); } vec3 kb = asp * 1.15; ext = mix( ext, kb, step( e, 1.5 ) * smoothstep( 0.3, 0.6, ker ) );
  float inR2 = smoothstep( aw, -aw, e + ( n0.r - 0.5 ) * 0.10 ); vec3 c = mix( ext, asp, inR2 ); float rr = mix( er, ro, inR2 ), hard = max( inR2, uGr > 0.5 ? 0.0 : strp );
  // boxes
  if ( pit > 0.01 && R > 0.5 ) { float pd = d - v2.x, pm = smoothstep( 0.35, 0.5, pit ); vec3 pa = asp * 1.18; float w = band( abs( pd ), uPit.w, 0.07, aw ); float full = smoothstep( 0.93, 1.0, pit ) * step( hw + 3.0, d ); float in_ = smoothstep( uPit.w + aw, uPit.w - aw, abs( pd ) ); vec3 cc = mix( mix( asp * 1.25, uPaint * 1.2, step( d, uPit.z - uPit.w - 0.6 ) * 0.8 ), vec3( 0.20, 0.20, 0.205 ) * ( 0.85 + 0.25 * n1.r ), step( uPit.z - 4.0, d ) );
    vec3 z = mix( ext, pa, in_ ); z = mix( z, mix( cc, pa, in_ ), full ); float bx = mod( s - uPit.x + 4.0, uPit.y ); float bo = step( uPit.x - 4.0, s ) * step( s, uPit.x + uPit.y * 9.0 + 4.0 ) * step( bx, 8.0 ); float bd = d - uPit.z - 3.9; float bl = bo * step( abs( bd ), 1.5 ) * max( band( abs( bd ), 1.4, 0.06, aw ), band( abs( bx - 4.0 ), 3.9, 0.06, as_ ) ); z = mix( z, vec3( 0.12 ), bo * step( abs( bd ), 1.4 ) * 0.8 ); z = mix( z, vec3( 0.75 ), max( w * step( 0.45, pit ), bl ) ); c = mix( c, z, step( hw, d ) * pm ); rr = mix( rr, 0.7, step( hw, d ) * pm * max( in_, full ) ); hard = max( hard, step( hw, d ) * pm * max( in_, full ) ); }
  c = mix( c, vec3( 0.72, 0.72, 0.70 ) * ( 0.8 + 0.2 * n0.r ) * ( 1.0 - 0.35 * clamp( rub, 0., 1. ) ), clamp( ln, 0.0, 1.0 ) * inR2 );
  // agua
  float dryL = exp( -lane * lane / 6.0 ) * 0.42, wl = clamp( uWet * 1.25 - dryL * ( 1.0 - uRain ), 0.0, 1.0 ) * mix( 0.35, 1.0, hard ), pud = smoothstep( 0.60 - 0.30 * wl, 0.80 - 0.26 * wl, n1.r * 0.45 + n2.g * 0.65 ) * wl; c *= 1.0 - 0.52 * wl; rr = mix( rr, mix( 0.30, 0.045, pud ), wl * mix( 0.4, 1.0, hard ) ); vgpRefl = wl * hard * mix( 0.42, 1.0, pud ); vgpRo = rr;
  vgpN = vec3( n0.r - 0.5, 0.0, n0.g - 0.5 ) * ( mix( 0.55, 0.16, hard ) + tr * uGr * 0.6 ) * near * ( 1.0 - pud ); if ( uRain > 0.02 && cd < 60.0 ) { vec2 g = p.xz * 6.5; vec2 id = floor( g ); vec4 h = texture2D( uNoise, ( id + 0.5 ) / 97.0 ); float ph = fract( uTime * 1.6 + h.r * 9.0 ); vec2 f = fract( g ) - 0.5 - ( h.gb - 0.5 ) * 0.5; float l = length( f ); vgpN.xz += normalize( f + 1e-4 ) * sin( ( l - ph * 0.5 ) * 42.0 ) * smoothstep( 0.09, 0.0, abs( l - ph * 0.45 ) ) * ( 1.0 - ph ) * wl * uRain * 0.42 * smoothstep( 26.0, 8.0, cd ); }
  diffuseColor.rgb = c; }`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vgpRo;').replace('#include <normal_fragment_maps>', 'normal = normalize( normal + ( viewMatrix * vec4( vgpN, 0.0 ) ).xyz );');
    }, 'road');
    mat.defines.VGP_ROAD = '';
    // rubber: más oscuro donde se frena y se tracciona
    const v = T.baseV || (T.baseV = T.profile({ m: 840, mu: 1.7, cl: 4.7, cd: 1.3, pw: 655e3, vmax: 98, brk: 0.93 }, 0.95)), rub = new Float32Array(T.N); for (let i = 0; i < T.N; i++) { const a = v[i], b = v[(i + 8) % T.N], k = Math.abs(T.lk[i]); rub[i] = clamp((a - b) * 0.09, 0, 1) * 0.8 + smooth(0.002, 0.012, k) * 0.7 + 0.16; } for (let p = 0; p < 6; p++) for (let i = 0; i < T.N; i++) rub[i] = (rub[mod(i - 6, T.N)] + rub[i] * 2 + rub[(i + 6) % T.N]) / 4;
    const chunk = 90; for (let a = 0; a < T.N; a += chunk) { const b = Math.min(T.N, a + chunk);
      const g = this.ribbon(k => { const h = T.hw[k], L = T.wL[k] + 0.4, R = T.wR[k] + 0.4; const l = lerp(h + 1.5, L, 0.5), r1 = lerp(h + 1.5, R, 0.33), r2 = lerp(h + 1.5, R, 0.66); return [[R, 0], [r2, 0], [r1, 0], [h + 1.5, 0], [h, 0], [h * 0.5, 0], [0, 0], [-h * 0.5, 0], [-h, 0], [-h - 1.5, 0], [-l, 0], [-L, 0]]; }, 2, a, b,
        (k, i, d) => ({ a0: [d, i * T.ds, T.hw[k], T.off[k]], a1: [T.kerbL[k], T.kerbR[k], T.trapL[k], T.trapR[k]], a2: [T.pitD[k], T.pitOn[k], clamp(rub[k]), 0] })); this.add(new THREE.Mesh(g, mat), false); }
    // talud entre muro y terreno
    const gm = this.mGround = this.std({ roughness: 1 }, sh => { sh.uniforms.uRock = { value: new THREE.Color(...th.rock) }; sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uRock;' + GRASS).replace('#include <map_fragment>', `{ vec3 g = vgpGrass( vAW ); vec3 fn = normalize( cross( dFdx( vAW ), dFdy( vAW ) ) ); float sl = 1.0 - abs( fn.y ); vec4 n = texture2D( uNoise, vAW.xz * 0.05 ); g = mix( g, uRock * ( 0.6 + 0.7 * n.r ), smoothstep( 0.10, 0.26, sl + ( n.g - 0.5 ) * 0.12 ) ); ${T.def.theme === 'coast' ? 'g = mix( g, vec3( 0.52, 0.43, 0.29 ) * ( 0.75 + 0.35 * n.r ), smoothstep( 3.6, 1.2, vAW.y + n.b * 1.4 ) );' : ''}${T.def.theme === 'desert' ? 'g *= 0.94 + 0.09 * sin( vAW.x * 1.9 + vAW.z * 0.7 + n.r * 7.0 );' : ''} diffuseColor.rgb = g * ( 1.0 - 0.35 * uWet ); }`); }, 'ground' + T.def.theme);
    for (const s of [1, -1]) for (let a = 0; a < T.N; a += 180) { const g = this.ribbon(k => { const w = (s > 0 ? T.wR : T.wL)[k]; const p = [[s * (w + 0.3), 0], [s * (w + 5), -0.15], [s * (w + 15), -2.6]]; return s > 0 ? p.reverse() : p; }, 4, a, Math.min(T.N, a + 180)); this.add(new THREE.Mesh(g, gm), false); }
  }

  kerbs() {
    const T = this.track, th = this.th, mat = this.std({ roughness: 0.62, side: THREE.DoubleSide }, sh => {
      sh.uniforms.uK1 = { value: new THREE.Color(th.kerb[0]) }; sh.uniforms.uK2 = { value: new THREE.Color(th.kerb[1]) }; sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 a0; varying vec2 v0;').replace('#include <begin_vertex>', '#include <begin_vertex>\nv0 = a0;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 v0; uniform vec3 uK1, uK2;').replace('#include <map_fragment>', '{ float w = fwidth( v0.x ) / 1.5, f = abs( fract( v0.x / 3.0 ) - 0.5 ) * 2.0; float k = mix( smoothstep( 0.5 - w, 0.5 + w, f ), 0.5, clamp( w - 0.5, 0., 1. ) ); vec4 n = texture2D( uNoise, vAW.xz * 0.4 ); diffuseColor.rgb = mix( uK1, uK2, k ) * ( 0.62 + 0.38 * n.r ) * mix( 1.0, 0.5, smoothstep( 0.5, 0.05, v0.y ) * n.g ); float saw = fract( v0.x / 0.5 ); diffuseColor.rgb *= 0.9 + 0.16 * saw * exp( -distance( vAW, cameraPosition ) * 0.03 ); }').replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix( 0.62, 0.12, uWet );');
    }, 'kerb');
    for (const [arr, s] of [[T.kerbR, 1], [T.kerbL, -1]]) { let i = 0; while (i < T.N) { if (arr[i] < 0.5) { i++; continue; } let j = i; while (j < T.N && arr[j] >= 0.5) j++; if (j - i > 3) { const a = i, b = Math.min(j, T.N); const g = this.ribbon((k, q) => { const e = Math.min(1, (q - a) / 4, (b - q) / 4), h = T.hw[k]; const p = [[s * (h - 0.06), 0.002], [s * (h + 0.12), 0.022 * e + 0.004], [s * (h + 1.05), 0.075 * e + 0.004], [s * (h + 1.35), 0.055 * e + 0.004], [s * (h + 1.5), -0.03]]; return s > 0 ? p.reverse() : p; }, 1, a, b, (k, q, d) => ({ a0: [q * T.ds, Math.abs(d) - T.hw[k]] })); this.add(new THREE.Mesh(g, mat), false); } i = j; } }
  }

  walls() {
    const T = this.track, ads = this.ads, P = T.pit, n = ADS.length;
    const wm = this.std({ roughness: 0.6, metalness: 0.0, map: ads, side: THREE.DoubleSide }, sh => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 a0; varying vec4 v0;').replace('#include <begin_vertex>', '#include <begin_vertex>\nv0 = a0;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 v0;').replace('#include <map_fragment>', /* glsl */`{ float s = v0.x, h = v0.y, id = floor( s / 9.0 ); vec4 r = texture2D( uNoise, vec2( id * 0.37, id * 0.113 ) + 0.01 ), n = texture2D( uNoise, vec2( s * 0.13, h * 0.4 ) );
  float fx = fract( s / 9.0 ); if ( v0.z > 0.0 ) fx = 1.0 - fx; vec2 uv = vec2( fx, ( ${n}.0 - 1.0 - mod( id * 3.0 + floor( id / 7.0 ), ${n}.0 ) + clamp( ( h - 0.10 ) / 0.84, 0.0, 1.0 ) ) / ${n}.0 ); vec3 ad = textureGrad( map, uv, vec2( dFdx( s ) / 9.0, 0. ), vec2( dFdy( h ) / ${n}.0, 0. ).yx ).rgb;
  float rail = abs( fract( h * 3.0 ) - 0.5 ) * 2.0; vec3 arm = vec3( 0.42, 0.44, 0.46 ) * ( 0.45 + 0.55 * rail ) * ( 0.8 + 0.3 * n.r ); float post = step( fract( s / 2.0 ), 0.05 ); arm *= 1.0 - 0.35 * post; float isAd = step( 0.5, v0.w ); vec3 c = mix( arm, ad * ( 0.82 + 0.2 * n.r ), isAd ); c = mix( c, vec3( 0.5 ), step( 0.985, h ) ); c *= 0.75 + 0.25 * smoothstep( 0.0, 0.25, h ); diffuseColor.rgb = c; }`);
    }, 'wall');
    const adOn = (k, s) => { const w = s > 0 ? T.wR[k] - T.hw[k] : T.wL[k] - T.hw[k]; const near = T.turns.some(t => Math.abs(T.rel((k - t.pk) * T.ds)) < 90); return near || Math.abs(T.rel(k * T.ds)) < 500 ? 1 : 0; };
    const mk = (dF, s, a, b, h = 1.0, always) => { const g = this.ribbon(k => { const d = dF(k), t = s * 0.28; const p = [[d, 0, 1], [d, h * 0.98, 1], [d + t, h, 0], [d + t, -0.4, 0]]; return s > 0 ? p.reverse() : p; }, 2, a, b, (k, i, d, j, p) => ({ a0: [i * T.ds, Math.max(0, p[1]) / h, s, p[2] * (always ?? adOn(k, s))] })); this.add(new THREE.Mesh(g, wm)); };
    for (let a = 0; a < T.N; a += 120) { const b = Math.min(T.N, a + 120); mk(k => T.wR[k], 1, a, b); mk(k => -T.wL[k], -1, a, b); }
    const w0 = Math.round(P.wall0 / T.ds), w1 = Math.round(P.wall1 / T.ds); mk(() => P.wallD + 0.02, 1, w0, w1, 1.05, 1); mk(() => P.wallD + 0.78, -1, w0, w1, 1.05, 0);
    // Barreras absorbentes en las curvas: bloques de colores
    const blocks = [], cols = this.track.def.theme === 'desert' ? ['#1746c7', '#f2f2f2'] : ['#c4221d', '#f2f2f2']; for (const t of T.turns) { const s = t.k > 0 ? -1 : 1; for (let i = t.i0 - 6; i < t.i1 + 26; i += 1) { const k = mod(i, T.N), w = s > 0 ? T.wR[k] : T.wL[k]; if (T.pitOn[k] > 0.01 && s > 0) continue; if (w - T.hw[k] < 12) continue; const q = T.at(i * T.ds, s * (w - 0.55)); blocks.push([M4(q.x, q.y + 0.5, q.z, Math.atan2(q.tx, q.tz)), cols[(i >> 1) & 1]]); } }
    if (blocks.length) { const im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.9, 1.0, 1.96), this.std({ roughness: 0.55 }), blocks.length); blocks.forEach(([m, c], i) => { im.setMatrixAt(i, m); im.setColorAt(i, new THREE.Color(c)); }); im.computeBoundingSphere(); this.add(im); }
    // Vallado de protección
    const ft = fenceTex(), fm = this.std({ map: ft, transparent: true, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.4, depthWrite: false }), posts = [];
    const fence = (s, a, b) => { const g = this.ribbon(k => { const d = s * ((s > 0 ? T.wR : T.wL)[k] + 0.35); return [[d, 0.9], [d, 3.1], [d - s * 0.7, 3.8]]; }, 2, a, b, (k, i, d, j, p) => ({ uv: [i * T.ds / 0.9, p[1] / 0.9] })); this.add(new THREE.Mesh(g, fm), false); for (let i = a; i < b; i += 3) { const k = mod(i, T.N), q = T.at(i * T.ds, s * ((s > 0 ? T.wR : T.wL)[k] + 0.4)); posts.push(M4(q.x, q.y + 1.9, q.z, 0)); } };
    for (let a = 0; a < T.N; a += 60) { const b = Math.min(T.N, a + 60), m = (a + b) >> 1; for (const s of [1, -1]) { if (s > 0 && T.pitOn[m % T.N] > 0.01) continue; const near = Math.abs(T.rel(m * T.ds)) < 560 || T.turns.some(t => Math.abs(T.rel((m - t.pk) * T.ds)) < 110 && Math.sign(t.k) !== s); if (near) fence(s, a, b); } }
    if (posts.length) { const im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.09, 3.6, 0.09), this.std({ color: 0x8d9296, metalness: 0.6, roughness: 0.45 }), posts.length); posts.forEach((m, i) => im.setMatrixAt(i, m)); im.computeBoundingSphere(); this.add(im); }
  }

  terrain() {
    const { nx, nz, H, ox, oz, cell: c } = this, B = 36, gm = this.mGround;
    for (let bj = 0; bj < nz; bj += B) for (let bi = 0; bi < nx; bi += B) {
      const w = Math.min(B, nx - bi), h = Math.min(B, nz - bj), pos = [], nor = [], idx = [];
      for (let j = 0; j <= h; j++) for (let i = 0; i <= w; i++) { const a = bi + i, b = bj + j, k = b * (nx + 1) + a, l = H[b * (nx + 1) + Math.max(0, a - 1)], r = H[b * (nx + 1) + Math.min(nx, a + 1)], u = H[Math.max(0, b - 1) * (nx + 1) + a], d = H[Math.min(nz, b + 1) * (nx + 1) + a], q = Math.hypot(l - r, 2 * c, u - d); pos.push(ox + a * c, H[k], oz + b * c); nor.push((l - r) / q, (2 * c) / q, (u - d) / q); }
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const a = j * (w + 1) + i, e = a + w + 1; idx.push(a, e, a + 1, a + 1, e, e + 1); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx); this.add(new THREE.Mesh(g, gm), this.track.def.theme !== 'coast');
    }
    const X = ox + (nx * c) / 2, Z = oz + (nz * c) / 2, S = Math.max(nx, nz) * c;
    if (this.track.def.theme === 'coast') {
      const m = this.std({ color: 0x0a2c38, roughness: 0.12, metalness: 0.0 }, sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `{ vec2 p = vAW.xz; float cd = distance( vAW, cameraPosition ), f = 1.0 / ( 1.0 + cd * 0.0025 ); vec3 a = texture2D( uNoise, p * 0.021 + uTime * vec2( 0.011, 0.007 ) ).rgb, b = texture2D( uNoise, p * 0.057 - uTime * vec2( 0.013, 0.019 ) ).gbr, e = texture2D( uNoise, p * 0.0051 + uTime * 0.0023 ).rgb; vec3 n = ( a + b * 0.7 + e - 1.35 ) * 0.34 * f; normal = normalize( normal + ( viewMatrix * vec4( n.x, 0.0, n.y, 0.0 ) ).xyz ); float foam = smoothstep( 0.74, 0.92, a.r * 0.6 + b.g * 0.5 ); diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.7 ), foam * 0.35 * f ); }`); }, 'sea');
      const g = new THREE.PlaneGeometry(14000, 7000).rotateX(-Math.PI / 2); g.translate(0, 0, -3500 - 70); this.add(new THREE.Mesh(g, m), false);
    }
    // Horizonte: cordones montañosos en capas y llanura
    const th = this.track.def.theme, col_ = { coast: [[0.10, 0.15, 0.09], 130], desert: [[0.30, 0.19, 0.12], 230], forest: [[0.06, 0.10, 0.065], 560] }[th], seed = this.track.def.seed; const hm = this.std({ vertexColors: true, roughness: 1 });
    for (const [r, k] of [[S * 0.72, 0.55], [S * 1.15, 1]]) { const pos = [], cl = [], idx = [], n = 260; for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2, u = Math.cos(a) * 3 + seed, v = Math.sin(a) * 3; let h = col_[1] * k * (0.18 + 1.15 * Math.pow(fbm(u * 1.6, v * 1.6 + k * 9, 6), 1.5)); if (th === 'coast') h *= smooth(-0.25, 0.25, Math.sin(a)); for (let j = 0; j < 5; j++) { const t = j / 4, rr = r * (0.80 + 0.2 * t) + (fbm(u * 9, v * 9 + j, 3) - 0.5) * 160 * t, y = -24 + h * Math.pow(t, 1.2) * (0.86 + 0.3 * fbm(u * 14, v * 14 + j * 3, 3)); pos.push(X + Math.cos(a) * rr, y, Z + Math.sin(a) * rr); const sn = th === 'forest' && y > 250 ? smooth(250, 340, y + (vnoise(u * 40, j) - 0.5) * 60) : 0, w = 0.75 + 0.5 * vnoise(u * 30, v * 30 + j); cl.push(lerp(col_[0][0] * w, 0.75, sn), lerp(col_[0][1] * w, 0.78, sn), lerp(col_[0][2] * w, 0.84, sn)); } } for (let i = 0; i < n; i++) for (let j = 0; j < 4; j++) { const a = i * 5 + j, b = a + 5; idx.push(a, a + 1, b, b, a + 1, b + 1); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(cl, 3)); g.setIndex(idx); g.computeVertexNormals(); const mm = hm; mm.side = THREE.DoubleSide; this.add(new THREE.Mesh(g, mm), false); }
    if (th !== 'coast') { const g = new THREE.RingGeometry(S * 0.45, S * 1.2, 48, 2).rotateX(-Math.PI / 2).translate(X, -22, Z); this.add(new THREE.Mesh(g, gm), false); }
  }

  // Coloca geometría local (z a lo largo de la pista, x hacia fuera del lado s) en el circuito
  frame(s, d, side = 1) { const q = this.track.at(s, d); const m = new THREE.Matrix4(); const r = v3(-q.tz * side, 0, q.tx * side), f = v3(q.tx, 0, q.tz); m.makeBasis(r, v3(0, 1, 0), f.multiplyScalar(side > 0 ? 1 : 1)); if (m.determinant() < 0) { m.makeBasis(r, v3(0, 1, 0), v3(-q.tx, 0, -q.tz)); } m.setPosition(q.x, q.y, q.z); return m; }
  solid(parts, o = {}) { const g = mergeGeometries(parts.map(strip)); return this.add(new THREE.Mesh(g, this.mSolid || (this.mSolid = this.std({ vertexColors: true, roughness: 0.62, metalness: 0.05, ...o })))); }

  pitlane() {
    const T = this.track, P = T.pit, len = P.boxGap * 9 + 22, c = P.box0 + P.boxGap * 4.5, F = this.frame(c, P.D + 11.4, 1), y0 = 0, out = [], glass = [], lit = [], G = P.boxGap;
    const at = (g, col_) => out.push(paint(g, col_)); const W = 15, cr = '#cfc8bd', dk = '#2a2421';
    // cuerpo: garajes abiertos con interior
    at(box(W, 0.5, len, W / 2, 4.35, 0), cr); at(box(0.6, 4.4, len, W, 2.2, 0), dk); at(box(W, 0.12, len, W / 2, 0.03, 0), '#77736e'); at(box(W - 2, 3.6, len - 4, W / 2 + 1, 6.4, 0), dk); glass.push(box(0.1, 3.0, len - 5, 1.95, 6.5, 0)); at(box(W + 5, 0.45, len + 3, W / 2 - 1.4, 8.6, 0), '#efe9df'); at(box(0.12, 1.0, len, 0.1, 5.1, 0), '#9aa0a4');
    const z0 = -G * 4.5; TEAMS.forEach((t, i) => { const z = -(z0 + i * G); at(box(W, 4.2, 0.35, W / 2, 2.1, z - G / 2), cr); at(box(0.16, 4.0, 7.6, W - 0.4, 2.1, z), t.c[0]); at(box(4.5, 2.1, 0.4, W - 4, 1.05, z - G / 2 + 0.6), t.c[2]); at(box(4.5, 1.1, 0.9, W - 4, 0.55, z + G / 2 - 1), t.c[1]); at(box(1.4, 0.72, 0.62, W - 8, 0.36, z - G / 2 + 0.9), t.c[0]); lit.push(box(0.25, 0.08, 5.2, 4, 4.02, z - 2.2), box(0.25, 0.08, 5.2, 4, 4.02, z + 2.2), box(0.25, 0.08, 5.2, 9, 4.02, z)); }); at(box(W, 4.2, 0.35, W / 2, 2.1, z0 + 9 * G + G / 2), cr);
    // torre de control y muro de boxes
    at(box(10, 17, 13, W / 2 + 1, 8.5, -len / 2 - 9), cr); glass.push(box(10.3, 3.2, 13.3, W / 2 + 1, 14, -len / 2 - 9), box(10.2, 1.8, 13.2, W / 2 + 1, 9, -len / 2 - 9)); at(box(12, 0.5, 15, W / 2 + 1, 17.2, -len / 2 - 9), dk);
    TEAMS.forEach((t, i) => { const z = -(z0 + i * G), x = -(P.D + 11.4 - P.wallD - 2.2); at(box(1.6, 0.14, 4.6, x, 0.75, z), '#3a3a3c'); at(box(1.9, 0.12, 5.0, x, 3.0, z), t.c[0]); for (const q of [-2.2, 2.2]) at(box(0.12, 2.9, 0.12, x + 0.7, 1.5, z + q), '#55585a'); at(box(0.3, 0.7, 4.0, x - 0.5, 1.5, z), '#111'); lit.push(box(0.04, 0.42, 3.6, x - 0.33, 1.55, z)); });
    out.forEach(g => g.applyMatrix4(F)); this.solid(out); const gl = mergeGeometries(glass.map(strip)).applyMatrix4(F); this.add(new THREE.Mesh(gl, this.std({ color: 0x0b1418, roughness: 0.06, metalness: 0.85, envMapIntensity: 1.2 }, null)));
    const lm = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 4.8, 4.4).multiplyScalar(this.night ? 1 : 0.5) }); this.add(new THREE.Mesh(mergeGeometries(lit.map(strip)).applyMatrix4(F), lm), false, false);
    // rótulos
    const sg = canvas(1024, 1280, (g, w, h) => TEAMS.forEach((t, i) => { const H = h / 10; g.fillStyle = t.c[0]; g.fillRect(0, i * H, w, H); g.fillStyle = t.c[2]; g.fillRect(0, i * H + H - 10, w, 10); g.fillStyle = t.c[1]; fit(g, t.name.toUpperCase(), w / 2, (i + 0.47) * H, w * 0.9, H * 0.62); })); const signs = TEAMS.map((t, i) => { const g = new THREE.PlaneGeometry(G * 0.86, 1.05).rotateY(-Math.PI / 2).translate(-0.06, 4.45, -(z0 + i * G)), u = g.attributes.uv; for (let k = 0; k < 4; k++) u.setY(k, (9 - i + u.getY(k)) / 10); return g; }); const sm = this.std({ map: sg, roughness: 0.5, emissive: 0xffffff, emissiveMap: sg, emissiveIntensity: this.night ? 0.9 : 0.12 }); this.add(new THREE.Mesh(mergeGeometries(signs).applyMatrix4(F), sm), false);
    this.pitF = F;
  }

  person() { const p = [box(0.42, 0.62, 0.26, 0, 0.95, 0), new THREE.SphereGeometry(0.13, 6, 5).translate(0, 1.42, 0), box(0.4, 0.5, 0.24, 0, 0.42, 0.05)]; p[0] = paint(p[0], '#ffffff'); p[1] = paint(p[1], '#c98f6b'); p[2] = paint(p[2], '#2a2f3a'); return mergeGeometries(p.map(strip)); }
  stands() {
    const T = this.track, S = [], people = [], R = this.R, G = []; const mk = (s, side, len, rows, off = 5) => S.push({ s, side, len, rows, off }); const P = T.pit;
    for (let s = -190; s < Math.min(420, T.straight[1] - 180); s += 78) mk(s, -1, 72, s > -120 && s < 220 ? 20 : 14);
    T.turns.forEach((t, n) => { if (Math.abs(t.k) < 0.012) return; const side = t.k > 0 ? -1 : 1, s = t.i1 * T.ds + 24; if (n % 2 === 0 || Math.abs(t.k) > 0.028) mk(s, side, 54, 13, 9); });
    const ok = q => { for (const e of [-0.5, 0, 0.5]) { const k = mod(Math.round((q.s + e * q.len) / T.ds), T.N), w = (q.side > 0 ? T.wR : T.wL)[k]; for (const o of [2, 16]) { const p = T.at(q.s + e * q.len, q.side * (w + q.off + o)); const [i, d] = T.nearest(p.x, p.z, 90); if (i >= 0) { const rx = p.x - T.x[i], rz = p.z - T.z[i], dd = -T.tz[i] * rx + T.tx[i] * rz; if (d < (dd > 0 ? T.wR : T.wL)[i] + 2.5) return false; } } } return !(q.side > 0 && Math.abs(T.rel(q.s)) < 1 && 0); };
    const parts = [], roofC = this.track.def.theme === 'desert' ? '#e8dfd0' : '#f4efe6';
    for (const q of S) { if (!ok(q)) continue; let w = 0; for (let e = -0.5; e <= 0.5; e += 0.25) w = Math.max(w, (q.side > 0 ? T.wR : T.wL)[mod(Math.round((q.s + e * q.len) / T.ds), T.N)]); const F = this.frame(q.s, q.side * (w + q.off), q.side), loc = [], sg = 0.92, D = q.rows * sg; G.push({ ...q, d: w + q.off });
      for (let r = 0; r < q.rows; r++) loc.push(paint(box(sg, 0.5 + r * 0.46, q.len, r * sg + sg / 2, (0.5 + r * 0.46) / 2 + 0.9, 0), r % 2 ? '#8b8f94' : '#9a9ea2')); loc.push(paint(box(0.25, 1.9, q.len, -0.1, 0.95, 0), '#22354a'), paint(box(0.3, q.rows * 0.46 + 7.6, q.len, D + 0.3, (q.rows * 0.46 + 7.6) / 2, 0), '#4b4f55')); const top = q.rows * 0.46 + 6.4; loc.push(paint(new THREE.BoxGeometry(D + 3, 0.28, q.len + 1.5).applyMatrix4(new THREE.Matrix4().makeRotationZ(-0.09)).translate(D / 2 - 0.6, top + 0.9, 0), roofC)); for (let z = -q.len / 2; z <= q.len / 2 + 0.1; z += q.len / 6) { loc.push(paint(box(0.3, top + 0.4, 0.3, D * 0.72, top / 2, z), '#d9dde0')); loc.push(paint(box(D + 2, 0.22, 0.18, D / 2 - 0.4, top + 0.55, z), '#c5cace')); }
      loc.forEach(g => g.applyMatrix4(F)); parts.push(...loc);
      const cw = 0.62, n = Math.floor(q.len / cw); for (let r = 0; r < q.rows; r++) for (let k = 0; k < n; k++) if (R() < 0.62 * this.q.crowd) people.push(new THREE.Matrix4().multiplyMatrices(F, M4(r * sg + 0.45, 1.05 + r * 0.46 + 0.4 - (R() < 0.7 ? 0.36 : 0), -q.len / 2 + (k + 0.5) * cw + (R() - 0.5) * 0.2, -Math.PI / 2 + (R() - 0.5) * 0.7, 0.95 + R() * 0.12)));
    }
    if (parts.length) this.solid(parts); this.standsList = G;
    // público animado
    const pg = this.person(), pm = this.std({ vertexColors: true, roughness: 0.95 }, sh => { sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
{ vec3 o = instanceMatrix[ 3 ].xyz; float h = fract( sin( dot( o.xz, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); float w = max( 0.0, sin( uTime * ( 3.0 + 4.0 * h ) + h * 40.0 ) ) * step( 0.55, h ); transformed.y += w * 0.10; transformed.x += sin( uTime * 1.4 + h * 30.0 ) * 0.03 * position.y; }
#endif`); }, 'crowd');
    const pal = [...TEAMS.map(t => t.c[0]), ...TEAMS.map(t => t.c[1]), ...TEAMS.map(t => t.c[2]), '#ff5226', '#eef3f6', '#ffffff', '#222222'], B = 1400; people.sort(() => R() - 0.5); const byS = people.map(m => [m, Math.floor(m.elements[12] / 130) * 1000 + Math.floor(m.elements[14] / 130)]).sort((a, b) => a[1] - b[1]); let i = 0; while (i < byS.length) { let j = i; while (j < byS.length && byS[j][1] === byS[i][1] && j - i < B) j++; const im = new THREE.InstancedMesh(pg, pm, j - i); for (let k = i; k < j; k++) { im.setMatrixAt(k - i, byS[k][0]); im.setColorAt(k - i, new THREE.Color(pal[(R() * pal.length) | 0])); } im.computeBoundingSphere(); this.add(im, false); i = j; }
  }

  gantries() {
    const T = this.track, parts = [], ads = this.ads, boards = [], n = ADS.length; const col_ = '#26211e';
    const span = (s, h) => { const k = mod(Math.round(s / T.ds), T.N), a = T.hw[k] + 2.2, L = T.hw[k] + 2.2, q = T.at(s, 0), F = this.frame(s, 0, 1), g = [box(0.5, h, 0.5, -L, h / 2, 0), box(0.5, h, 0.5, a, h / 2, 0), box(a + L + 0.5, 0.35, 0.35, (a - L) / 2, h, -0.5), box(a + L + 0.5, 0.35, 0.35, (a - L) / 2, h, 0.5), box(a + L + 0.5, 0.35, 0.35, (a - L) / 2, h + 1.6, 0)]; g.forEach(x => parts.push(paint(x, col_).applyMatrix4(F))); return { F, a, L }; };
    const adB = (F, w, h, x, y, z, i, back) => { const g = new THREE.PlaneGeometry(w, h); if (back) g.rotateY(Math.PI); g.translate(x, y, z); const u = g.attributes.uv; for (let k = 0; k < 4; k++) u.setY(k, (n - 1 - (i % n) + u.getY(k)) / n); boards.push(g.applyMatrix4(F)); };
    const st = span(9, 6.2); adB(st.F, 13, 1.25, 0, 7.1, -0.75, 0, true); adB(st.F, 13, 1.25, 0, 7.1, 0.75, 8);
    // semáforos de salida
    this.lights = []; const hs = []; for (let i = 0; i < 5; i++) { const x = (i - 2) * 1.25; parts.push(paint(box(0.95, 2.0, 0.3, x, 4.9, 0.6), '#0c0c0d').applyMatrix4(st.F)); const g = []; for (const y of [4.5, 5.2]) g.push(new THREE.CircleGeometry(0.27, 20).translate(x, y, 0.78)); const m = new THREE.MeshBasicMaterial({ color: 0x140303 }); const me = new THREE.Mesh(mergeGeometries(g).applyMatrix4(st.F), m); this.add(me, false, false); this.lights.push(m); }
    T.turns.forEach((t, i) => { if (i % 4 === 1 && Math.abs(T.rel(t.i0 * T.ds - 160)) > 300) { const f = span(t.i0 * T.ds - 150, 6.0), k = i + 1; adB(f.F, 14, 1.4, 0, 6.8, -0.75, k, true); adB(f.F, 14, 1.4, 0, 6.8, 0.75, k + 2); } });
    // carteles de distancia y número de curva
    const L_ = [['150', '#f6f6f2', '#111'], ['100', '#f6f6f2', '#111'], ['50', '#f6f6f2', '#111'], ['DRS', '#0f7a3b', '#fff'], ...T.turns.map(t => [String(t.n), '#1b1b1d', '#ffd21f'])], C = 8, Rw = Math.ceil(L_.length / C), bt = canvas(C * 128, Rw * 128, g => L_.forEach(([t, a, b], i) => { const x = (i % C) * 128, y = Math.floor(i / C) * 128; g.fillStyle = a; g.fillRect(x, y, 128, 128); g.fillStyle = b; fit(g, t, x + 64, y + 64, 112, 112); })), bg = [];
    const bd = (i, s, side, d, y = 1.5) => { const k = mod(Math.round(s / T.ds), T.N), w = side > 0 ? T.wR[k] : T.wL[k]; const F = this.frame(s, 0, 1), g = new THREE.PlaneGeometry(1.15, 1.15).translate(0, y, 0), u = g.attributes.uv; for (let q = 0; q < 4; q++) u.setXY(q, ((i % C) + u.getX(q)) / C, 1 - (Math.floor(i / C) + 1 - u.getY(q)) / Rw); const m = new THREE.Matrix4().makeTranslation(side * (Math.min(w - 0.7, T.hw[k] + (d || 5))), 0, 0); bg.push(g.applyMatrix4(m).applyMatrix4(F)); parts.push(paint(box(0.08, y, 0.08, side * Math.min(w - 0.7, T.hw[k] + (d || 5)), y / 2, -0.06), '#666').applyMatrix4(F)); };
    const v = T.baseV; for (const t of T.turns) { let i = t.i0, m = 0; for (let j = 0; j < 90; j++) m = Math.max(m, v[mod(t.i0 - j, T.N)]); const side = t.k > 0 ? -1 : 1; if (m - v[t.pk] > 18) [150, 100, 50].forEach((d, k) => bd(k, t.i0 * T.ds - d, side, 3.4)); bd(4 + t.n - 1, t.i0 * T.ds + 4, side, 7, 2.2); } for (const z of T.drs) bd(3, z.on, -1, 3.4, 1.9);
    this.add(new THREE.Mesh(mergeGeometries(bg), this.std({ map: bt, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: bt, emissiveIntensity: this.night ? 0.35 : 0 })), false); this.add(new THREE.Mesh(mergeGeometries(boards), this.std({ map: ads, roughness: 0.5, emissive: 0xffffff, emissiveMap: ads, emissiveIntensity: this.night ? 0.8 : 0.1 })));
    // paneles luminosos de comisarios
    this.flagMat = new THREE.MeshBasicMaterial({ color: 0x062008 }); const fp = []; for (let s = 60; s < T.L; s += 260) { const k = Math.round(s / T.ds) % T.N, w = T.wL[k], F = this.frame(s, -(w + 0.8), 1); fp.push(box(1.3, 0.95, 0.12, 0, 2.6, 0.1).applyMatrix4(F)); parts.push(paint(box(1.5, 1.15, 0.12, 0, 2.6, -0.02), '#0d0d0e').applyMatrix4(F), paint(box(0.12, 2.2, 0.12, 0, 1.1, 0), '#777').applyMatrix4(F)); } this.add(new THREE.Mesh(mergeGeometries(fp.map(strip)), this.flagMat), false, false);
    this.solid(parts);
  }
  setFlag(k) { if (k === this._f) return; this._f = k; this.flagMat.color.setRGB(...({ g: [0.02, 0.35, 0.06], y: [7, 5, 0.1], v: [7, 4.6, 0.1], c: [5, 5, 5], n: [0.015, 0.02, 0.015], r: [7, 0.2, 0.1] }[k] || [0, 0, 0])); }
  setLights(n) { this.lights.forEach((m, i) => m.color.setRGB(...(i < n ? [16, 0.35, 0.15] : [0.03, 0.006, 0.005]))); }

  masts() {
    const T = this.track, R = this.R; if (!this.night) return; const heads = [], parts = []; for (const { s, d, side } of this.mastP) { const F = this.frame(s, side * d, side); parts.push(paint(new THREE.CylinderGeometry(0.16, 0.3, 19, 7).translate(0, 9, 0), '#7b8084').applyMatrix4(F), paint(box(0.4, 1.5, 4.4, -0.3, 18.6, 0), '#303335').applyMatrix4(F)); for (const y of [18.2, 18.95]) for (const z of [-1.7, -0.85, 0, 0.85, 1.7]) heads.push(box(0.1, 0.5, 0.62, -0.56, y, z).applyMatrix4(F)); const h = v3(-0.8, 18.6, 0).applyMatrix4(F); this.lamps.push(h); }
    this.solid(parts); this.add(new THREE.Mesh(mergeGeometries(heads.map(strip)), new THREE.MeshBasicMaterial({ color: new THREE.Color(20, 21, 22) })), false, false);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.lamps.flatMap(p => [p.x, p.y, p.z]), 3)); const pt = new THREE.Points(g, new THREE.PointsMaterial({ map: glowTex(), color: new THREE.Color(0.9, 0.95, 1.05), size: 17, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })); pt.frustumCulled = false; this.g.add(pt);
    // ciudad lejana
    const cp = [], cc = []; for (let i = 0; i < 900; i++) { const a = R() * 6.28, r = 2200 + R() * 1500, h = R() < 0.25 ? R() * 120 : R() * 18, b = 0.4 + R(); cp.push(Math.cos(a) * r, h + 5, 400 + Math.sin(a) * r); cc.push(b * 1.6, b * (0.9 + R() * 0.5), b * (0.4 + R() * 0.7)); } const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.Float32BufferAttribute(cp, 3)); cg.setAttribute('color', new THREE.Float32BufferAttribute(cc, 3)); const cm = new THREE.Points(cg, new THREE.PointsMaterial({ size: 5, vertexColors: true, fog: false, map: glowTex(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); this.g.add(cm);
  }

  // ---------------------------------------------------------------- vegetación
  treeGeo(kind) {
    const R = rng(kind.length * 31), wood = [], leaf = [], card = (w, h, m, c) => { const g = new THREE.PlaneGeometry(w, h); g.applyMatrix4(m); leaf.push([g, c]); }; const E = (x, y, z, rx, ry, rz) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')).setPosition(x, y, z);
    if (kind === 'pine') { wood.push(new THREE.CylinderGeometry(0.08, 0.28, 9, 6).translate(0, 4.5, 0)); for (let i = 0; i < 4; i++) card(5.4, 11.5, E(0, 6.6, 0, 0, (i / 4) * Math.PI, 0), v3(0, 5, 0)); for (let k = 0; k < 6; k++) { const y = 2.2 + k * 1.6, s = 5.2 - k * 0.72; for (let a = 0; a < 3; a++) card(s, s, E(0, y, 0, -Math.PI / 2 + 0.2, (a / 3) * 6.28 + k, 0), v3(0, y - 1.5, 0)); } }
    else if (kind === 'palm') { let x = 0; for (let k = 0; k < 7; k++) { wood.push(new THREE.CylinderGeometry(0.17 - k * 0.008, 0.21 - k * 0.008, 1.3, 7).translate(x, 0.6 + k * 1.2, 0)); x += 0.03 * k; } const y = 8.7; for (let i = 0; i < 17; i++) { const a = (i / 17) * 6.28 + R() * 0.2, up = 0.55 - (i % 3) * 0.55; for (let j = 0; j < 3; j++) { const g = new THREE.PlaneGeometry(1.5, 1.25, 1, 2), p = g.attributes.position; const u = g.attributes.uv; for (let q = 0; q < p.count; q++) { const t = (j + p.getX(q) / 1.5 + 0.5) / 3, r = t * 3.9, yy = up * r - 0.19 * r * r, w = p.getY(q); u.setX(q, t); const dy = -Math.abs(w) * 0.55; p.setXYZ(q, x + Math.cos(a) * r - Math.sin(a) * w, y + yy + dy, Math.sin(a) * r + Math.cos(a) * w); } leaf.push([g, v3(x, y - 2, 0)]); } } }
    else if (kind === 'bush') { for (let i = 0; i < 9; i++) card(1.5, 1.2, E((R() - 0.5) * 0.9, 0.5 + R() * 0.3, (R() - 0.5) * 0.9, (R() - 0.5) * 0.5, R() * 6.28, 0), v3(0, -0.4, 0)); wood.push(new THREE.CylinderGeometry(0.03, 0.05, 0.4, 4)); }
    else { wood.push(new THREE.CylinderGeometry(0.16, 0.34, 4.4, 7).translate(0, 2.2, 0)); for (let i = 0; i < 4; i++) { const a = i * 1.57 + R(); wood.push(new THREE.CylinderGeometry(0.06, 0.13, 3, 5).translate(0, 1.5, 0).applyMatrix4(new THREE.Matrix4().makeRotationZ(0.75)).applyMatrix4(new THREE.Matrix4().makeRotationY(a)).translate(0, 3.6, 0)); } for (let i = 0; i < 46; i++) { const a = R() * 6.28, u = R() * 2 - 1, r = 2.9 * Math.cbrt(0.35 + R() * 0.65), q = Math.sqrt(1 - u * u); card(2.6, 2.6, E(Math.cos(a) * q * r, 6.3 + u * r * 0.82, Math.sin(a) * q * r, (R() - 0.5) * 2, R() * 6.28, R() * 6), v3(0, 5.6, 0)); } }
    const lg = leaf.map(([g, c]) => { const p = g.attributes.position, n = g.attributes.normal, w = v3(); for (let i = 0; i < p.count; i++) { w.fromBufferAttribute(p, i).sub(c).normalize(); n.setXYZ(i, w.x, w.y * 0.8 + 0.3, w.z); } return g.index ? g.toNonIndexed() : g; }); return { leaf: mergeGeometries(lg), wood: mergeGeometries(wood.map(g => { g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; })) };
  }
  trees() {
    const T = this.track, th = T.def.theme, R = this.R, q = this.q, B = T.box, plan = { coast: [['palm', 0.36], ['oak', 0.2], ['bush', 0.44]], desert: [['palm', 0.3], ['bush', 0.7]], forest: [['pine', 0.66], ['oak', 0.24], ['bush', 0.1]] }[th], total = { coast: 1500, desert: 650, forest: 3400 }[th] * q.trees, put = Object.fromEntries(plan.map(p => [p[0], []]));
    let n = 0, guard = 0; while (n < total && guard++ < total * 12) {
      let x, z; if (R() < 0.62) { const s = R() * T.L, sd = R() < 0.5 ? -1 : 1, k = Math.floor(s / T.ds) % T.N, d = (sd > 0 ? T.wR : T.wL)[k] + 7 + Math.pow(R(), 1.7) * 90, p = T.at(s, sd * d); x = p.x; z = p.z; } else { x = lerp(B.x0 - 420, B.x1 + 420, R()); z = lerp(B.z0 - 380, B.z1 + 420, R()); }
      const out = this.sample(this.D, x, z), dens = fbm(x * 0.012, z * 0.012, 3); if (out < 7 || (dens < (th === 'forest' ? 0.36 : 0.47) && R() < 0.85)) continue; const h = this.hAt(x, z); if (th === 'coast' && (h < 1.7 || z < -120)) continue;
      const [ii] = T.nearest(x, z, 70); if (ii >= 0) { const s = T.rel(ii * T.ds), rx = x - T.x[ii], rz = z - T.z[ii], d = -T.tz[ii] * rx + T.tx[ii] * rz; if (d > 0 && s > T.pit.in && s < T.pit.out && d < 62) continue; if (this.standsList.some(g => Math.sign(d) === g.side && Math.abs(T.rel(g.s - ii * T.ds)) < g.len / 2 + 8 && Math.abs(d) < g.d + 26)) continue; }
      let r = R(), kind = plan[0][0]; for (const [k, w] of plan) { if (r < w) { kind = k; break; } r -= w; } const sc = kind === 'bush' ? 0.7 + R() * 1.1 : kind === 'pine' ? 0.75 + R() * 0.85 : 0.8 + R() * 0.5; put[kind].push([x, h - 0.15, z, R() * 6.28, sc, R()]); n++;
    }
    const wm = this.std({ color: th === 'forest' ? 0x3a2b20 : 0x6b5844, roughness: 1 });
    for (const [kind, list] of Object.entries(put)) { if (!list.length) continue; const { leaf, wood } = this.treeGeo(kind), tex = leafTex(kind === 'bush' ? 'oak' : kind); const sway = kind === 'bush' ? 0.02 : 0.012;
      const lm = this.std({ map: tex, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.92, color: th === 'desert' ? 0xc9b48a : 0xffffff }, sh => { sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
{ float ph = dot( instanceMatrix[ 3 ].xz, vec2( 0.13, 0.17 ) ); transformed.xz += sin( uTime * 1.3 + ph + position.y * 0.4 ) * ${sway} * max( position.y, 0.0 ) * vec2( 1.0, 0.6 ); }
#endif`); sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize( vNormal );').replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular *= 0.25; reflectedLight.directDiffuse += diffuseColor.rgb * uSunCol * 0.035 * pow( max( dot( normalize( vAW - cameraPosition ), uSunDir ), 0.0 ), 3.0 );'); }, 'leaf' + sway);
      const dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tex, alphaTest: 0.42, side: THREE.DoubleSide });
      const cells = new Map(); for (const t of list) { const k = Math.floor(t[0] / 220) + ',' + Math.floor(t[2] / 220); (cells.get(k) || cells.set(k, []).get(k)).push(t); }
      for (const c of cells.values()) { const a = new THREE.InstancedMesh(leaf, lm, c.length), b = kind === 'bush' ? null : new THREE.InstancedMesh(wood, wm, c.length); c.forEach((t, i) => { const m = M4(t[0], t[1], t[2], t[3], [t[4], t[4] * (0.9 + t[5] * 0.25), t[4]]); a.setMatrixAt(i, m); b?.setMatrixAt(i, m); const v = 0.72 + t[5] * 0.5; a.setColorAt(i, new THREE.Color(v * (0.9 + 0.25 * R()), v, v * 0.9)); }); a.computeBoundingSphere(); a.customDepthMaterial = dm; this.add(a); if (b) { b.computeBoundingSphere(); this.add(b); } }
    }
    if (th !== 'desert') { // masa forestal lejana: tarjetas cruzadas
      const pine = th === 'forest', w = pine ? 5.4 : 6.5, h = pine ? 11.5 : 7.5, g0 = mergeGeometries([0, 1].map(i => { const g = new THREE.PlaneGeometry(w, h).translate(0, h * 0.47, 0).rotateY(i * 1.57), n = g.attributes.normal, p = g.attributes.position; for (let k = 0; k < 4; k++) { const v = v3(p.getX(k), 1.5 + p.getY(k) * 0.3, p.getZ(k)).normalize(); n.setXYZ(k, v.x, v.y, v.z); } return g; })), tx = leafTex(pine ? 'pine' : 'oak'), m = this.std({ map: tx, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 1 }), cells = new Map(), want = (pine ? 11000 : 1500) * q.trees; let c = 0;
      for (let k = 0; k < want * 4 && c < want; k++) { const x = lerp(B.x0 - 640, B.x1 + 640, R()), z = lerp(B.z0 - 600, B.z1 + 640, R()), out = this.sample(this.D, x, z); if (out < 45 || fbm(x * 0.0065, z * 0.0065, 3) < (pine ? 0.4 : 0.55)) continue; const y = this.hAt(x, z); if (!pine && (y < 2.5 || z < -100)) continue; const key = Math.floor(x / 400) + ',' + Math.floor(z / 400); (cells.get(key) || cells.set(key, []).get(key)).push([x, y - 0.3, z, R() * 6, 0.8 + R() * 0.9]); c++; }
      for (const l of cells.values()) { const im = new THREE.InstancedMesh(g0, m, l.length); l.forEach((t, i) => { im.setMatrixAt(i, M4(...t)); const v = 0.6 + R() * 0.4; im.setColorAt(i, new THREE.Color(v, v, v * 0.92)); }); im.computeBoundingSphere(); this.add(im); }
    }
    // rocas
    const rg = new THREE.IcosahedronGeometry(1, 1), rp = rg.attributes.position; for (let i = 0; i < rp.count; i++) { const k = 0.75 + 0.5 * vnoise(rp.getX(i) * 2 + 9, rp.getY(i) * 2 + rp.getZ(i) * 3); rp.setXYZ(i, rp.getX(i) * k, rp.getY(i) * k * 0.7, rp.getZ(i) * k); } rg.computeVertexNormals(); const rk = []; for (let i = 0; i < 420; i++) { const x = lerp(B.x0 - 300, B.x1 + 300, R()), z = lerp(B.z0 - 200, B.z1 + 300, R()); if (this.sample(this.D, x, z) < 16) continue; const s = 0.4 + Math.pow(R(), 3) * 3.4; rk.push(M4(x, this.hAt(x, z), z, R() * 6, s)); } const im = new THREE.InstancedMesh(rg, this.std({ color: new THREE.Color(...this.th.rock), roughness: 1, flatShading: true }), rk.length); rk.forEach((m, i) => im.setMatrixAt(i, m)); im.computeBoundingSphere(); this.add(im);
  }
  grass() {
    const T = this.track, R = rng(77), q = this.q, desert = T.def.theme === 'desert', dens = q.grass * (desert ? 0.12 : 1), base = new THREE.BufferGeometry(), pos = [], uv = [], idx = []; for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI, c = Math.cos(a) * 0.24, s = Math.sin(a) * 0.24, o = k * 4; pos.push(-c, 0, -s, c, 0, s, c, 0.2, s, -c, 0.2, -s); uv.push(0, 0, 1, 0, 1, 1, 0, 1); idx.push(o, o + 1, o + 2, o, o + 2, o + 3); } base.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); base.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); base.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: 12 }, () => [0, 1, 0]).flat(), 3)); base.setIndex(idx);
    const m = this.std({ map: tuftTex(), alphaTest: 0.35, side: THREE.DoubleSide, roughness: 1 }, sh => { sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aI; varying float vH;').replace('#include <begin_vertex>', `vec3 transformed = position; { float r = aI.w * 61.7, c = cos( r ), s = sin( r ), k = 0.6 + fract( aI.w * 7.3 ) * 0.8; float dc = distance( aI.xyz, cameraPosition ); k *= smoothstep( 95.0, 62.0, dc ); transformed = vec3( c * position.x - s * position.z, position.y * k, s * position.x + c * position.z ) + aI.xyz; transformed.xz += vec2( 0.05, 0.03 ) * sin( uTime * 2.3 + aI.x * 0.4 + aI.z * 0.3 ) * uv.y; vH = uv.y; }`); sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vH;' + GRASS).replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= vgpGrass( vAW ) * ( 0.75 + 0.95 * vH );').replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize( vNormal );'); }, 'tuft');
    this.tufts = []; const ch = 40, N = T.N; for (let a = 0; a < N; a += ch) { const list = [], b = Math.min(N, a + ch); for (const sd of [1, -1]) { const w = sd > 0 ? T.wR : T.wL, tr = sd > 0 ? T.trapR : T.trapL, ke = sd > 0 ? T.kerbR : T.kerbL; const cnt = Math.floor((b - a) * T.ds * 7.5 * dens); for (let k = 0; k < cnt; k++) { const s = (a + R() * (b - a)) * T.ds, i = Math.floor(s / T.ds) % N; if (sd > 0 && T.pitOn[i] > 0.01) continue; const lo = T.hw[i] + (ke[i] > 0.4 ? 1.7 : 0.35), hi = w[i] - 0.1; const d = lo + R() * Math.min(14, hi - lo); if (tr[i] > 0.4 && (!T.gravel || d > T.hw[i] + 3.2)) continue; const p = T.at(s, sd * d); list.push(p.x, p.y - 0.01, p.z, R()); } } if (!list.length) continue; const g = new THREE.InstancedBufferGeometry(); g.index = base.index; for (const k in base.attributes) g.setAttribute(k, base.attributes[k]); g.setAttribute('aI', new THREE.InstancedBufferAttribute(new Float32Array(list), 4)); g.instanceCount = list.length / 4; const c = T.at((a + ch / 2) * T.ds, 0); g.boundingSphere = new THREE.Sphere(v3(c.x, c.y, c.z), 75); const me = this.add(new THREE.Mesh(g, m), false); me.userData.c = g.boundingSphere.center; this.tufts.push(me); }
  }
  update(cam) { if (this.tufts) for (const t of this.tufts) t.visible = t.userData.c.distanceTo(cam.position) < 165 * (this.lod || 1); }
  bounds() { const B = this.track.box; return new THREE.Box3(v3(B.x0 - 160, -8, B.z0 - 130), v3(B.x1 + 160, Math.max(...this.track.y) + 26, B.z1 + 160)); }
  dispose() { this.g.traverse(o => { o.geometry?.dispose?.(); const m = o.material; if (m) { for (const k of ['map', 'emissiveMap']) m[k]?.dispose?.(); m.dispose(); } if (o.isInstancedMesh) o.dispose(); }); this.g.removeFromParent(); }
}
