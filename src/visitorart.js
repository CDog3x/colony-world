// Visitor kits and marks (art/visitors.md). src/ copy of art/tools/visitors-data.mjs; art/ is not edited.
export const VISITOR = {
  trader:   { coat: '#C7862A', coat2: '#5A2E1E', motif: 'bands', motif2: '#EBDDB6', pants: '#5A4632', boots: '#2A1F18', mantle: '#B8742A', bolt: '#2E7F7A', prop: 'pack' },
  wanderer: { coat: '#86708E', coat2: '#4A3A2C', motif: 'patched', motif2: '#A89C80', pants: '#5E5660', boots: '#33251A', mantle: '#7E6688', bedroll: '#C9BC98', prop: 'staff' },
  raider:   { coat: '#2E2824', coat2: '#8E2B1F', motif: 'soot', motif2: '#8E2B1F', pants: '#2A2420', boots: '#16110E', mantle: '#3A322C', hood: '#2A2420', mask: '#D8CCB0', jag: '#D8CCB0', blade: '#A8A498', headgear: 'hood', prop: 'spear', cue: null },
};
export const MARK = {
  trader:   { ring: '#E0A646', dash: null, w: 0.05, glyph: 'diamond', label: 'name' },
  wanderer: { ring: '#7FB069', dash: [0.13, 0.09], w: 0.05, glyph: 'circle', label: 'name' },
  raider:   { ring: '#C8553D', dash: null, w: 0.075, glyph: 'chevron', label: 'Raider' },
};
export function visitorLook(RACES, race, kind, si = 0, hi = 0, style = 'short') {
  const R = RACES[race], b = R.body, K = VISITOR[kind];
  const L = { ...b, skin: R.skins[si], hair: R.hairs[hi], style: R.styles.length ? (R.styles.includes(style) ? style : R.styles[0]) : 'short', beard: false, build: R.builds.average, ...K };
  if (b.garb === 'bell') L.mantle = K.motif2;
  if (kind !== 'raider') L.cue = b.cue;
  return L;
}
