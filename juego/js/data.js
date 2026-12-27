// Equipos, pilotos, neumáticos y ajustes. Todo es ficticio.
export const TEAMS = [
  { id: 'ari', name: "Ari's Coffee Racing", short: 'ARI', c: ['#2b160b', '#f6e7d6', '#f26a2e'], sp: ["ARI'S COFFEE", 'ESPRESSO', 'TOSTADO'], style: 0, pace: 0.004 },
  { id: 'vol', name: 'Volcán Grand Prix', short: 'VOL', c: ['#8f0f2f', '#f4c542', '#ffffff'], sp: ['VOLCÁN', 'MAGMA OIL', 'CENIZA'], style: 1, pace: 0.006 },
  { id: 'nor', name: 'Nordwind Racing', short: 'NOR', c: ['#e9eef2', '#1746c7', '#0b1b45'], sp: ['NORDWIND', 'FJORD', 'KALT'], style: 2, pace: 0.0055 },
  { id: 'sel', name: 'Selva Motorsport', short: 'SEL', c: ['#0c4a2f', '#b9e234', '#ffffff'], sp: ['SELVA', 'YERBA', 'JAGUARETÉ'], style: 3, pace: 0.002 },
  { id: 'mer', name: 'Meridian Scuderia', short: 'MDN', c: ['#0e4f5c', '#ff8b76', '#f2f2ee'], sp: ['MERIDIAN', 'CORAL', 'LATITUD'], style: 0, pace: 0.003 },
  { id: 'kam', name: 'Kaminari Engineering', short: 'KAM', c: ['#4a1f9e', '#ffe14a', '#ffffff'], sp: ['KAMINARI', 'VOLT', 'RAIJU'], style: 2, pace: 0.001 },
  { id: 'atl', name: 'Atlas Corse', short: 'ATL', c: ['#14213d', '#ffffff', '#e5383b'], sp: ['ATLAS', 'GRANITO', 'TITÁN'], style: 1, pace: -0.001 },
  { id: 'pam', name: 'Pampa Racing', short: 'PAM', c: ['#74b9e8', '#ffffff', '#f2b632'], sp: ['PAMPA', 'CEIBO', 'BOLEADORA'], style: 3, pace: -0.002 },
  { id: 'obs', name: 'Obsidiana F.T.', short: 'OBS', c: ['#17171b', '#ff4fa0', '#d8d8de'], sp: ['OBSIDIANA', 'NEÓN', 'VIDRIO'], style: 0, pace: -0.003 },
  { id: 'sol', name: 'Solaris Racing', short: 'SOL', c: ['#f7c600', '#191919', '#e8590c'], sp: ['SOLARIS', 'ZENIT', 'HELIO'], style: 2, pace: -0.005 },
];
// [nombre, código, número, equipo, ritmo, agresividad]
export const DRIVERS = [
  ['Tomás Arrieta', 'ARR', 7, 0, 0.003, 0.7], ['Lena Vogt', 'VOG', 28, 0, 0.002, 0.5],
  ['Matteo Brancaleon', 'BRA', 9, 1, 0.005, 0.8], ['Inés Quiroga', 'QUI', 52, 1, 0.003, 0.6],
  ['Aksel Nyhaug', 'NYH', 3, 2, 0.006, 0.6], ['Freja Lindqvist', 'LIN', 71, 2, 0.002, 0.5],
  ['Caio Monteverde', 'MON', 12, 3, 0.002, 0.9], ['Ximena Tagle', 'TAG', 45, 3, 0.0, 0.6],
  ['Rory Pemberley', 'PEM', 19, 4, 0.004, 0.5], ['Oumar Diarra', 'DIA', 90, 4, 0.001, 0.7],
  ['Haruto Senzaki', 'HSZ', 8, 5, 0.002, 0.8], ['Yuna Baek', 'BAE', 64, 5, 0.001, 0.4],
  ['Luca Ferrante', 'FER', 31, 6, 0.0, 0.6], ['Emre Yalçın', 'YAL', 57, 6, -0.001, 0.7],
  ['Bautista Olmedo', 'OLM', 17, 7, 0.001, 0.8], ['Noor van Dalen', 'VDA', 83, 7, -0.001, 0.5],
  ['Dante Crowe', 'CRO', 66, 8, -0.001, 0.9], ['Zsófia Halmos', 'HAL', 38, 8, -0.002, 0.4],
  ['Kwame Boakye', 'BOA', 21, 9, 0.0, 0.7], ['Pía Ferrada', 'FDA', 95, 9, -0.003, 0.5],
];
export const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
// grip base, desgaste por km de carrera, ventana térmica (°C), comportamiento en agua
export const TYRES = {
  S: { name: 'Blando', col: '#e8302a', mu: 1.075, wear: 1.75, t0: 90, wet: 0 },
  M: { name: 'Medio', col: '#f5c518', mu: 1.045, wear: 1.0, t0: 98, wet: 0 },
  H: { name: 'Duro', col: '#f2f2f2', mu: 1.018, wear: 0.62, t0: 106, wet: 0 },
  I: { name: 'Intermedio', col: '#2fae4a', mu: 0.955, wear: 0.95, t0: 75, wet: 1 },
  W: { name: 'Lluvia', col: '#2a7de1', mu: 0.895, wear: 0.8, t0: 62, wet: 2 },
};
// Multiplicador de adherencia según agua en pista (0 seco … 1 inundado)
export function wetGrip(kind, w) {
  if (kind === 0) return 1 - 0.12 * Math.min(1, w / 0.12) - 0.46 * Math.max(0, Math.min(1, (w - 0.1) / 0.55));
  if (kind === 1) return 0.985 - 0.09 * Math.max(0, (w - 0.05) / 0.4) - 0.3 * Math.max(0, w - 0.55);
  return 0.99 - 0.13 * w;
}
// k: adherencia que explota la IA · p: potencia · err: frecuencia de errores
export const LEVELS = [
  { name: 'Novato', k: 0.7, p: 0.9, err: 2.2 }, { name: 'Amateur', k: 0.78, p: 0.94, err: 1.6 },
  { name: 'Profesional', k: 0.855, p: 0.97, err: 1 }, { name: 'Élite', k: 0.915, p: 0.99, err: 0.6 }, { name: 'Leyenda', k: 0.965, p: 1, err: 0.35 },
];
