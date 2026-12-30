// Ajuste automático según lo que rinde el equipo. Primero recorta efectos y después resolución, siempre
// por encima de un piso nítido, y vuelve a subir cuando hay margen.
// Cada paso: [nivel de ahorro de efectos, fracción entre la resolución piso (0) y la completa (1)]
export const STEPS = [[0, 1], [1, 1], [1, 0.6], [2, 0.6], [2, 0.3], [2, 0]];
export class Adapt {
  constructor(apply) { this.apply = apply; this.step = 0; this.buf = []; this.sum = 0; this.skip = 1.5; this.t = 0; this.from = null; this.up = 0; this.downAt = 0; this.upAt = 6; this.back = 12; this.wait = 90; this.ms = 16; }
  set(i) { this.step = i; this.clear(0.7); this.apply(...STEPS[i]); }
  clear(skip) { this.buf.length = 0; this.sum = 0; this.skip = skip; }
  reset() { this.step = 0; this.from = null; this.up = 0; this.wait = 90; this.downAt = 0; this.clear(1.5); }
  // raw: duración del cuadro en segundos
  tick(raw) {
    this.t += raw; if (this.skip > 0) { this.skip -= raw; return; }
    this.buf.push(raw); this.sum += raw; if (this.sum < 1.5 || this.buf.length < 16) return;
    // Media sin el 10 % más lento: un tirón suelto (cargar un sonido, compilar un shader) no debe bajar la calidad
    const b = this.buf.slice().sort((p, q) => p - q), n = Math.ceil(b.length * 0.9), ms = (b.slice(0, n).reduce((p, q) => p + q, 0) / n) * 1000, now = this.t, end = STEPS.length - 1; this.ms = ms; this.clear(0);
    if (this.from) {
      if (ms < this.from.ms * 0.93) this.from = null;
      else if (this.step < Math.min(this.from.step + 3, end)) return this.set(this.step + 1);
      // Bajar no ayudó: el límite es otro (procesador, ahorro de batería a 30 cuadros). Se recupera la nitidez.
      else { const s = this.from.step; this.from = null; this.downAt = now + this.wait; this.wait *= 3; return this.set(s); }
    }
    if (this.up) { const was = this.up; this.up = 0; if (ms > 19.5 && ms > was * 1.1) { this.back = Math.min(120, this.back * 2); this.upAt = now + this.back; return this.set(this.step + 1); } }
    if (ms > 20.5 && now > this.downAt && this.step < end) { this.from = { step: this.step, ms }; this.set(this.step + 1); }
    else if (ms < 18 && this.step > 0 && now > this.upAt) { this.up = ms; this.set(this.step - 1); }
  }
}
