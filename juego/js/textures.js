// Texturas procedurales (canvas y datos). Nada se descarga.
import * as THREE from '../vendor/three.module.min.js';
import { rng, clamp } from './util.js';

export const FONT = '"Saira Extra Condensed","Arial Narrow",sans-serif';
export function noiseTex(n = 256) {
  // Ruido de valor periódico en 4 canales, con octavas
  const d = new Uint8Array(n * n * 4), R = rng(5), F = new Float32Array(n * n * 4);
  for (let c = 0; c < 4; c++) for (let o = 0, f = 8, a = 1; o < 5; o++, f *= 2, a *= 0.55) {
    const g = Array.from({ length: f * f }, R);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const u = (x / n) * f, v = (y / n) * f, i = u | 0, j = v | 0; let p = u - i, q = v - j; p = p * p * (3 - 2 * p); q = q * q * (3 - 2 * q); const A = g[j * f + i], B = g[j * f + ((i + 1) % f)], C = g[((j + 1) % f) * f + i], D = g[((j + 1) % f) * f + ((i + 1) % f)]; F[(y * n + x) * 4 + c] += a * (A + (B - A) * p + (C - A) * q + (A - B - C + D) * p * q); }
  }
  for (let c = 0; c < 4; c++) { let lo = 9, hi = -9; for (let i = c; i < F.length; i += 4) { lo = Math.min(lo, F[i]); hi = Math.max(hi, F[i]); } for (let i = c; i < F.length; i += 4) d[i] = ((F[i] - lo) / (hi - lo)) * 255; }
  const t = new THREE.DataTexture(d, n, n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
}
export function canvas(w, h, fn, o = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); fn(g, w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = o.data ? THREE.NoColorSpace : THREE.SRGBColorSpace; t.anisotropy = o.aniso || 8; if (o.wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
export function fit(g, txt, x, y, w, h, weight = 800, italic = false) {
  let s = h; g.font = `${italic ? 'italic ' : ''}${weight} ${s}px ${FONT}`; const m = g.measureText(txt).width; if (m > w) s *= w / m; g.font = `${italic ? 'italic ' : ''}${weight} ${s}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, x, y + s * 0.04);
}
export const ADS = [['VÉRTICE GP', '#142130', '#eef3f6'], ['GRIPA NEUMÁTICOS', '#f2f2f2', '#d0021b'], ['VOLT · KAMINARI', '#4a1f9e', '#ffe14a'], ['RÍO SUR SEGUROS', '#ff5226', '#ffffff'], ['FJORD RELOJES', '#0b1b45', '#e9eef2'], ['MAGMA OIL', '#8f0f2f', '#f4c542'], ['PAMPA AIR', '#74b9e8', '#0d2c44'], ['ZENIT SOLAR', '#f7c600', '#191919'], ['PUNA CABLES', '#eef3f6', '#142130'], ['LATITUD SEGUROS', '#0e4f5c', '#ff8b76']];
export const adsTex = () => canvas(1024, 1024, (g, w, h) => { const n = ADS.length, H = h / n; ADS.forEach(([t, a, b], i) => { g.fillStyle = a; g.fillRect(0, i * H, w, H); g.fillStyle = b; fit(g, t, w / 2, (i + 0.5) * H, w * 0.9, H * 0.86); }); });
export const fenceTex = () => { const t = canvas(128, 128, (g, w) => { g.clearRect(0, 0, w, w); g.strokeStyle = 'rgba(150,155,160,1)'; g.lineWidth = 3; for (let i = 0; i <= w; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, w); g.moveTo(0, i); g.lineTo(w, i); g.stroke(); } }, { wrap: true }); return t; };
export const puffTex = () => canvas(256, 256, (g, w) => { const R = rng(3); for (let i = 0; i < 90; i++) { const a = R() * 6.28, r = Math.sqrt(R()) * w * 0.27, x = w / 2 + Math.cos(a) * r, y = w / 2 + Math.sin(a) * r, s = w * (0.08 + R() * 0.15), q = g.createRadialGradient(x, y, 0, x, y, s); q.addColorStop(0, 'rgba(255,255,255,.12)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, w, w); } });
export const glowTex = () => canvas(128, 128, (g, w) => { const q = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); q.addColorStop(0, 'rgba(255,255,255,1)'); q.addColorStop(0.12, 'rgba(255,255,255,.5)'); q.addColorStop(0.4, 'rgba(255,255,255,.09)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, w, w); });
export const shadowTex = () => canvas(128, 256, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.filter = 'blur(9px)'; g.fillStyle = '#000'; g.fillRect(34, 26, 60, 204); g.fillRect(20, 44, 88, 34); g.fillRect(18, 186, 92, 36); }, { data: true });

// Atlas de hojas: ramas de follaje, pinocha y palma
export function leafTex(kind) {
  return canvas(256, 256, (g, w) => {
    const R = rng(kind.length * 7); g.clearRect(0, 0, w, w); g.translate(w / 2, w / 2);
    if (kind === 'pine') for (let k = 0; k < 9; k++) { const y0 = -w * 0.46 + k * w * 0.105, L = w * (0.1 + k * 0.047); for (let i = 0; i < 46; i++) { const s = i % 2 ? 1 : -1, x = R() * L * s, l = 60 + R() * 60; g.strokeStyle = `rgb(${l * 0.42},${l * 0.72},${l * 0.42})`; g.lineWidth = 2 + R() * 2.4; g.beginPath(); g.moveTo(x, y0 + Math.abs(x) * 0.45); g.lineTo(x + s * (6 + R() * 9), y0 + Math.abs(x) * 0.45 + 9 + R() * 14); g.stroke(); } }
    else if (kind === 'palm') { g.strokeStyle = '#6d7a35'; g.lineWidth = 4; g.beginPath(); g.moveTo(-w / 2, 0); g.quadraticCurveTo(0, -20, w / 2, 0); g.stroke(); for (let i = 0; i < 60; i++) { const t = i / 60, x = -w / 2 + t * w, y = -20 * 2 * t * (1 - t), l = 40 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.12)) + 10; const c = 75 + R() * 60; g.strokeStyle = `rgb(${c * 0.72},${c},${c * 0.36})`; g.lineWidth = 3.4; for (const s of [-1, 1]) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + 20, y + s * l); g.stroke(); } } }
    else for (let i = 0; i < 230; i++) { const a = R() * 6.28, r = Math.sqrt(R()) * w * 0.41, c = 70 + R() * 75; g.save(); g.translate(Math.cos(a) * r, Math.sin(a) * r); g.rotate(R() * 6.28); g.fillStyle = `rgb(${c * (0.6 + R() * 0.2)},${c},${c * 0.36})`; g.beginPath(); g.ellipse(0, 0, 13, 6, 0, 0, 7); g.fill(); g.restore(); }
  });
}
export function tuftTex() { return canvas(128, 128, (g, w) => { const R = rng(9); g.clearRect(0, 0, w, w); for (let i = 0; i < 34; i++) { const x = w * (0.12 + R() * 0.76), l = w * (0.45 + R() * 0.5), b = (R() - 0.5) * 46, c = 150 + R() * 105; g.fillStyle = `rgb(${c},${c},${c})`; g.beginPath(); g.moveTo(x - 3.5, w); g.quadraticCurveTo(x + b * 0.3, w - l * 0.5, x + b, w - l); g.quadraticCurveTo(x + b * 0.3 + 5, w - l * 0.5, x + 3.5, w); g.fill(); } }); }
export function tyreTex(col, name) {
  // Flanco: anillo con la banda del compuesto
  return canvas(512, 512, (g, w) => { g.fillStyle = '#121214'; g.fillRect(0, 0, w, w); g.translate(w / 2, w / 2); g.strokeStyle = '#0a0a0b'; g.lineWidth = 2; for (let r = 150; r < 256; r += 9) { g.beginPath(); g.arc(0, 0, r, 0, 7); g.stroke(); } g.strokeStyle = col; g.lineWidth = 9; for (const a of [0.5, Math.PI + 0.5]) { g.beginPath(); g.arc(0, 0, 214, a, a + 1.75); g.stroke(); } g.fillStyle = col; const T = (s, a0, sz) => { g.font = `800 ${sz}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; const st = sz * 0.0021; [...s].forEach((c, i) => { g.save(); g.rotate(a0 + (i - (s.length - 1) / 2) * st); g.fillText(c, 0, -211); g.restore(); }); }; T('GRIPA', -0.18 + Math.PI * 1.0, 66); T('GRIPA', -0.18, 66); });
}
// Flanco barrido por el giro: cada pasada promedia la imagen con una copia girada la mitad que en la anterior
export function spinTex(tex, a) {
  return canvas(256, 256, (g, w) => { const c = document.createElement('canvas'), q = c.getContext('2d'); c.width = c.height = w; g.drawImage(tex.image, 0, 0, w, w); for (let s = a / 2; s * w > 1.5; s /= 2) { q.globalCompositeOperation = 'copy'; q.drawImage(g.canvas, 0, 0); g.save(); g.globalAlpha = 0.5; g.translate(w / 2, w / 2); g.rotate(s); g.drawImage(c, -w / 2, -w / 2); g.restore(); } q.drawImage(g.canvas, 0, 0); g.globalCompositeOperation = 'lighter'; g.globalAlpha = Math.min(0.7, a * 0.25); g.drawImage(c, 0, 0); });
}
// Banda de rodamiento lisa: gomita pegada, vetas de desgaste a lo largo y hombros más oscuros. u: contorno · v: ancho
export function treadTex() {
  return canvas(512, 128, (g, w, h) => {
    const R = rng(31); g.fillStyle = '#29292b'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) { const y = h * (0.14 + R() * 0.72), k = R() < 0.5 ? 12 : 74; g.fillStyle = `rgba(${k},${k},${k + 2},${0.05 + R() * 0.13})`; g.fillRect(0, y, w, 1 + R() * 3); }
    for (let i = 0; i < 1500; i++) { const y = h * (0.12 + R() * 0.76), k = R() < 0.55 ? 14 : 84; g.fillStyle = `rgba(${k},${k},${k},${0.10 + R() * 0.2})`; g.fillRect(R() * w, y, 2 + R() * 9, 1 + R() * 1.6); }
    const d = g.createLinearGradient(0, 0, 0, h); for (const [p, a] of [[0, 0.75], [0.13, 0.6], [0.24, 0], [0.76, 0], [0.87, 0.6], [1, 0.75]]) d.addColorStop(p, `rgba(12,12,13,${a})`); g.fillStyle = d; g.fillRect(0, 0, w, h);
  }, { wrap: true, aniso: 8 });
}
