// Controles táctiles: volante flotante o flechas a la izquierda, pedales a la derecha y botones según el momento.
import { clamp } from './util.js';
const $ = i => document.getElementById(i);
export class Touch {
  constructor(input) {
    this.input = input; this.mode = 'wheel'; const t = input.t, zone = $('steer'), stick = $('stick'), knob = $('knob'); let id = null, x0 = 0;
    const R = () => clamp(innerWidth * 0.1, 52, 84);
    const move = e => {
      if (this.mode === 'arrows') { const r = zone.getBoundingClientRect(), right = e.clientX > r.left + r.width / 2; t.steer = null; t.l = right ? 0 : 1; t.r = right ? 1 : 0; $('arL').classList.toggle('on', !right); $('arR').classList.toggle('on', right); return; }
      // El centro acompaña al dedo cuando se pasa del tope: al volver, responde enseguida
      const r = R(); let d = e.clientX - x0; if (Math.abs(d) > r * 1.15) { x0 = e.clientX - Math.sign(d) * r * 1.15; d = e.clientX - x0; this.place(x0); }
      const x = clamp(d / r, -1, 1), a = Math.max(0, Math.abs(x) - 0.04) / 0.96; t.steer = Math.sign(x) * Math.pow(a, 1.3); knob.style.transform = `translateX(${x * r}px)`;
    };
    this.place = x => { const z = zone.getBoundingClientRect(), w = stick.offsetWidth / 2; stick.style.left = clamp(x - z.left, w + 4, Math.max(w + 4, z.width - w * 0.6)) + 'px'; };
    zone.addEventListener('pointerdown', e => { if (id != null) return; id = e.pointerId; zone.setPointerCapture(id); x0 = e.clientX; if (this.mode === 'wheel') { this.place(x0); stick.classList.add('on'); } move(e); });
    zone.addEventListener('pointermove', e => { if (e.pointerId === id) move(e); });
    const end = e => { if (e && e.pointerId !== id) return; id = null; t.l = t.r = 0; if (this.mode === 'wheel') t.steer = 0; knob.style.transform = ''; stick.style.left = ''; stick.classList.remove('on'); $('arL').classList.remove('on'); $('arR').classList.remove('on'); };
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) zone.addEventListener(n, end);
    // Pedales: el pulgar puede pasar de uno a otro sin levantarse
    const peds = $('peds'), P = new Map(), els = { gas: $('tGas'), brk: $('tBrk') };
    const sync = () => { const v = [...P.values()]; for (const k of ['gas', 'brk']) { t[k] = v.includes(k) ? 1 : 0; els[k].classList.toggle('on', !!t[k]); } };
    const pick = e => { const g = els.gas.getBoundingClientRect(), b = els.brk.getBoundingClientRect(); P.set(e.pointerId, e.clientX > (b.right + g.left) / 2 ? 'gas' : 'brk'); sync(); };
    peds.addEventListener('pointerdown', e => { peds.setPointerCapture(e.pointerId); pick(e); }); peds.addEventListener('pointermove', e => { if (P.has(e.pointerId)) pick(e); });
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) peds.addEventListener(n, e => { P.delete(e.pointerId); sync(); });
    document.querySelectorAll('[data-h]').forEach(el => { const k = el.dataset.h; el.addEventListener('pointerdown', e => { el.setPointerCapture(e.pointerId); t[k] = 1; el.classList.add('on'); }); for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(n, () => { t[k] = 0; el.classList.remove('on'); }); });
    document.querySelectorAll('[data-a]').forEach(el => el.addEventListener('pointerdown', e => { e.preventDefault(); input.press(el.dataset.a); el.classList.add('on'); setTimeout(() => el.classList.remove('on'), 140); }));
    this.release = () => { P.clear(); sync(); id = null; end(); t.boost = 0; };
  }
  setMode(m) { this.mode = m; this.release(); this.input.t.steer = m === 'wheel' ? 0 : null; $('steer').classList.toggle('arrows', m === 'arrows'); }
  // Muestra solo los botones que sirven en este momento
  update(race, S) {
    const c = race.me, r = race.mode === 'race', stuck = race.state !== 'grid' && !c.pit && !c.fin && c.v < 6; this.stuck = stuck ? (this.stuck || 0) + 1 : 0; const show = (i, v) => { const e = $(i); if (e.hidden === !!v) e.hidden = !v; };
    show('tDrs', !S.autoDrs); show('tPit', r); show('tTyre', r && (c.pitReq || c.pit)); show('tReset', this.stuck > 9); show('tUp', !S.gear); show('tDn', !S.gear); $('tDrs').classList.toggle('can', !!race.drsState(c)); $('tPit').classList.toggle('sel', !!c.pitReq);
  }
}
