// Teclado, mando y táctil → un único estado de mandos.
import { clamp, damp } from './util.js';
export const KEYS = { ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brk', KeyS: 'brk', ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r', Space: 'boost', ShiftLeft: 'boost', KeyF: 'drs', KeyE: 'up', KeyQ: 'dn', KeyC: 'cam', KeyP: 'pit', KeyT: 'tyre', KeyM: 'ers', KeyB: 'back', Escape: 'pause', KeyH: 'hud', KeyR: 'reset' };
export class Input {
  constructor() {
    this.k = {}; this.t = { l: 0, r: 0, gas: 0, brk: 0, boost: 0, steer: null, wheel: false }; this.once = new Set(); this.s = { steer: 0, throttle: 0, brake: 0 }; this.pad = false; this.touch = false;
    addEventListener('keydown', e => { const a = KEYS[e.code]; if (!a || !this.active || e.target.closest?.('input,select')) return; e.preventDefault(); if (!this.k[a]) this.once.add(a); this.k[a] = 1; this.touch = false; }); addEventListener('keyup', e => { const a = KEYS[e.code]; if (a) this.k[a] = 0; }); addEventListener('blur', () => { this.k = {}; });
  }
  hit(a) { const h = this.once.has(a); this.once.delete(a); return h; }
  press(a) { this.once.add(a); }
  read(dt, v) {
    const k = this.k, t = this.t, s = this.s, kb = k.l || k.r; let st = (k.r ? 1 : 0) - (k.l ? 1 : 0), gas = k.gas ? 1 : 0, brk = k.brk ? 1 : 0, boost = !!(k.boost || t.boost), analog = false;
    const g = navigator.getGamepads ? [...navigator.getGamepads()].find(p => p && p.connected && p.axes.length > 1) : null;
    if (g) { const dz = (x, d = 0.07) => (Math.abs(x) < d ? 0 : (x - Math.sign(x) * d) / (1 - d)), ax = dz(g.axes[0]), b = i => g.buttons[i]?.value || 0; if (Math.abs(ax) > 0.02 || b(6) > 0.05 || b(7) > 0.05) this.pad = true; if (this.pad) { if (ax && !kb) { st = Math.sign(ax) * Math.pow(Math.abs(ax), 1.35); analog = true; } gas = Math.max(gas, b(7)); brk = Math.max(brk, b(6)); boost = boost || b(1) > 0.5; } const P = this.pb || (this.pb = {}); for (const [i, a] of [[0, 'up'], [2, 'dn'], [3, 'drs'], [4, 'ers'], [5, 'cam'], [8, 'back'], [9, 'pause'], [12, 'pit'], [13, 'tyre']]) { const d = b(i) > 0.5; if (d && !P[i]) this.once.add(a); P[i] = d; } }
    // Dirección: el teclado siempre manda. El volante táctil solo cuenta con el dedo apoyado (steer es null si no)
    if (kb) analog = false; else if (t.steer != null) { st = t.steer; analog = true; } else if (t.l || t.r) st = t.r - t.l; else if (this.touch && t.wheel) analog = true;
    gas = Math.max(gas, t.gas); brk = Math.max(brk, t.brk);
    // Con teclado, el giro es progresivo y más suave a alta velocidad
    if (analog) s.steer = damp(s.steer, st, 22, dt); else { const up = 3.4 - clamp(v / 90) * 1.5, ret = 6.5, tgt = st, rate = (Math.sign(tgt) !== Math.sign(s.steer) || Math.abs(tgt) < Math.abs(s.steer) ? ret : up) * dt; s.steer += clamp(tgt - s.steer, -rate, rate); }
    s.throttle = this.pad ? gas : clamp(s.throttle + clamp(gas - s.throttle, -9 * dt, 5.5 * dt)); s.brake = this.pad ? brk : clamp(s.brake + clamp(brk - s.brake, -10 * dt, 6.5 * dt)); s.boost = boost; s.back = !!k.back || !!g?.buttons[8]?.pressed; return s;
  }
  rumble(a, b, ms = 60) { const g = navigator.getGamepads && [...navigator.getGamepads()].find(p => p?.vibrationActuator); if (g && this.pad) g.vibrationActuator.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: clamp(a), weakMagnitude: clamp(b) }).catch(() => {}); }
}
