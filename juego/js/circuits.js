// Circuitos originales. p: vértices [x, z, altura, radio de curva]. Sentido horario; la recta de meta va de -x a +x sobre z=0.
export const CIRCUITS = [
  {
    id: 'sosiego', name: 'Costa del Sosiego', gp: 'Gran Premio del Atlántico', place: 'Costa atlántica', theme: 'coast', seed: 11, hw: 6.8, laps: 5,
    blurb: 'Rápido y ventoso, entre médanos, palmeras y el mar.', runoff: 'gravel', chance: 0.25,
    p: [[640, 0, 4, 24], [590, 200, 6, 62], [745, 345, 9, 85], [1090, 372, 11, 17], [930, 545, 9, 60], [660, 505, 11, 120], [480, 675, 15, 80], [262, 590, 15, 62], [105, 760, 11, 66], [-280, 800, 8, 130],
      [-470, 640, 7, 24], [-345, 480, 9, 34], [-520, 345, 9, 40], [-770, 350, 7, 62], [-800, 0, 4.4, 34]],
  },
  {
    id: 'zahir', name: 'Dunas de Zahir', gp: 'Gran Premio Nocturno', place: 'Desierto', theme: 'desert', seed: 23, hw: 7.4, laps: 5,
    blurb: 'De noche, bajo los focos: rectas eternas y frenadas brutales.', runoff: 'paved', chance: 0.04,
    p: [[760, 0, 6, 18], [668, 172, 8, 36], [935, 430, 11, 140], [960, 900, 13, 15], [805, 640, 11.5, 44], [600, 612, 12, 38], [480, 790, 11.5, 42], [255, 745, 10, 46], [205, 362, 9.5, 52], [-715, 448, 9, 24],
      [-730, 230, 7.6, 17], [-520, 218, 7.2, 21], [-545, 98, 6.8, 20], [-850, 92, 6.2, 38], [-845, 0, 6, 34]],
  },
  {
    id: 'roble', name: 'Bosque del Roble', gp: 'Gran Premio de la Montaña', place: 'Sierra alta', theme: 'forest', seed: 37, hw: 6.4, laps: 5,
    blurb: 'Desniveles, curvas ciegas y un clima que cambia sin avisar.', runoff: 'gravel', chance: 0.6,
    p: [[540, 0, 17, 40], [600, 185, 14, 58], [980, 262, 33, 190], [1240, 420, 48, 52], [1215, 672, 50, 17], [965, 622, 45, 40], [868, 850, 38, 46], [650, 895, 32, 62], [492, 640, 27, 66], [292, 640, 24, 56],
      [118, 860, 17, 82], [-300, 745, 20, 170], [-560, 800, 28, 42], [-755, 560, 31, 58], [-470, 440, 26, 22], [-560, 255, 23, 30], [-830, 238, 22, 58], [-790, 0, 20, 36]],
  },
];
