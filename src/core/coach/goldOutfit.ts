/**
 * Gold outfits: during a gold section (camera scoring, core/camera/gold.ts)
 * each dancer wears a gold piece or two that depend on the song's genre.
 *
 * Every gold section picks 1 or 2 pieces per dancer from its genre's set: at
 * most one on the head / face and one on the body (neck, torso, waist,
 * wrists, feet). The pick is seeded by song + section index + dancer, so a
 * replay dresses the same, two sections of one song can differ and in two-
 * player mode each dancer gets their own. Some pieces are for the female
 * (F) or male (M) dancer only.
 *
 * The genre is the home screen's genre heading (ui/homeGenre.ts): its ids,
 * a scene (K-pop, J-pop ...: all pop shelves) as pop, unknown as 'other'.
 *
 * Pure TypeScript (no DOM). Drawing: goldGear.ts.
 */

import type { CoachBuild } from './styles';

/** Where a piece is worn: one head piece and one body piece at most. */
export type GearSlot = 'head' | 'body';

/**
 * Every piece, once (a piece in several genres is the same piece). `hat`:
 * covers the crown, so headwear it replaces (the sticker's curly puff /
 * beanie) is left out under it.
 */
export const GEAR = {
  // --- head / face ---
  starShades: { slot: 'head', name: 'Star sunglasses' },
  heartShades: { slot: 'head', name: 'Heart sunglasses' },
  aviators: { slot: 'head', name: 'Aviator sunglasses' },
  squareShades: { slot: 'head', name: 'Square sunglasses' },
  tintedRound: { slot: 'head', name: 'Tinted round glasses' },
  discoGlasses: { slot: 'head', name: 'Round disco glasses' },
  roundGlasses: { slot: 'head', name: 'Round glasses' },
  roundShades: { slot: 'head', name: 'Round sunglasses' },
  visorGlasses: { slot: 'head', name: 'Visor glasses' },
  shades: { slot: 'head', name: 'Sunglasses' },
  hoops: { slot: 'head', name: 'Hoop earrings' },
  bigHoops: { slot: 'head', name: 'Big hoop earrings' },
  discEarrings: { slot: 'head', name: 'Big disc earrings' },
  hairBow: { slot: 'head', name: 'Hair bow' },
  headWrap: { slot: 'head', name: 'Head wrap', hat: true },
  bandanaBand: { slot: 'head', name: 'Bandana headband', hat: true },
  sequinBand: { slot: 'head', name: 'Sequin headband' },
  flowerEar: { slot: 'head', name: 'Flower behind the ear' },
  flowerCrown: { slot: 'head', name: 'Flower crown' },
  tiara: { slot: 'head', name: 'Tiara' },
  afroPick: { slot: 'head', name: 'Afro pick', hat: true },
  headphones: { slot: 'head', name: 'Headphones' },
  durag: { slot: 'head', name: 'Durag', hat: true },
  bucketHat: { slot: 'head', name: 'Bucket hat', hat: true },
  snapback: { slot: 'head', name: 'Snapback cap', hat: true },
  fedora: { slot: 'head', name: 'Fedora', hat: true },
  wideBrimHat: { slot: 'head', name: 'Brimmed hat', hat: true },
  beanie: { slot: 'head', name: 'Striped knit beanie', hat: true },
  cowboyHat: { slot: 'head', name: 'Cowboy hat', hat: true },
  flatCap: { slot: 'head', name: 'Flat cap', hat: true },
  trilby: { slot: 'head', name: 'Trilby hat', hat: true },
  kufi: { slot: 'head', name: 'Embroidered cap', hat: true },
  crown: { slot: 'head', name: 'Crown', hat: true },
  // --- neck ---
  pendantChain: { slot: 'body', name: 'Chain with a pendant' },
  boltNecklace: { slot: 'body', name: 'Lightning-bolt necklace' },
  layeredNecklaces: { slot: 'body', name: 'Layered necklaces' },
  beadNecklace: { slot: 'body', name: 'Beaded necklace' },
  glowNecklace: { slot: 'body', name: 'Glow necklace' },
  pearls: { slot: 'body', name: 'Pearl necklace' },
  pendant: { slot: 'body', name: 'Pendant necklace' },
  collarChain: { slot: 'body', name: 'Open-collar necklace' },
  discoCollar: { slot: 'body', name: 'Wide collar with medallion' },
  wideCollar: { slot: 'body', name: 'Wide collar' },
  choker: { slot: 'body', name: 'Choker' },
  neckBandana: { slot: 'body', name: 'Bandana at the neck' },
  scarf: { slot: 'body', name: 'Scarf' },
  boloTie: { slot: 'body', name: 'Bolo tie' },
  bowTie: { slot: 'body', name: 'Bow tie' },
  // --- torso ---
  sparkleJacket: { slot: 'body', name: 'Sparkly jacket' },
  leatherJacket: { slot: 'body', name: 'Leather jacket' },
  fringedVest: { slot: 'body', name: 'Fringed vest' },
  vestPocket: { slot: 'body', name: 'Vest with pocket square' },
  tailcoat: { slot: 'body', name: 'Tailcoat tails' },
  cape: { slot: 'body', name: 'Cape' },
  suspenders: { slot: 'body', name: 'Suspenders' },
  ruffleTrim: { slot: 'body', name: 'Ruffled shoulder trim' },
  choirStole: { slot: 'body', name: 'Choir stole' },
  shoulderSash: { slot: 'body', name: 'Sash' },
  starBadge: { slot: 'body', name: 'Sheriff star badge' },
  // --- waist ---
  studdedBelt: { slot: 'body', name: 'Studded belt' },
  starBelt: { slot: 'body', name: 'Star belt' },
  beltBuckle: { slot: 'body', name: 'Big belt buckle' },
  waistSash: { slot: 'body', name: 'Sash at the waist' },
  wovenSash: { slot: 'body', name: 'Woven sash' },
  // --- wrists ---
  cuffs: { slot: 'body', name: 'Wrist cuffs' },
  chainBracelet: { slot: 'body', name: 'Chain bracelet' },
  studBands: { slot: 'body', name: 'Studded wristbands' },
  watch: { slot: 'body', name: 'Chunky watch' },
  wideBracelet: { slot: 'body', name: 'Wide bracelet' },
  flaredCuffs: { slot: 'body', name: 'Flared cuffs' },
  glowBracelets: { slot: 'body', name: 'Glow bracelets' },
  fringedCuffs: { slot: 'body', name: 'Fringed cuffs' },
  beadBracelets: { slot: 'body', name: 'Beaded bracelets' },
  wristbands: { slot: 'body', name: 'Wristbands' },
  wovenBracelet: { slot: 'body', name: 'Woven bracelet' },
  longGloves: { slot: 'body', name: 'Long gloves' },
  cufflinks: { slot: 'body', name: 'Cuffs with cufflinks' },
  bangles: { slot: 'body', name: 'Wrist bangles' },
  // --- feet ---
  hiTops: { slot: 'body', name: 'High-top sneakers' },
  boots: { slot: 'body', name: 'Boots' },
  platforms: { slot: 'body', name: 'Platform shoes' },
  lightUpShoes: { slot: 'body', name: 'Light-up shoes' },
  sandals: { slot: 'body', name: 'Sandals' },
  cowboyBoots: { slot: 'body', name: 'Cowboy boots' },
  twoTones: { slot: 'body', name: 'Two-tone shoes' },
  sneakers: { slot: 'body', name: 'Gold sneakers' },
  ankleBangles: { slot: 'body', name: 'Ankle bangles' },
} as const satisfies Record<string, { slot: GearSlot; name: string; hat?: boolean }>;

export type GearId = keyof typeof GEAR;

/** Every piece id. */
export const GEAR_IDS = Object.keys(GEAR) as GearId[];

/** The piece covers the crown (hats, wraps): the look's puff / beanie is left out under it. */
export function gearIsHat(id: GearId): boolean {
  return 'hat' in GEAR[id] && GEAR[id].hat === true;
}

/** The genres with their own set: the home screen's genre headings (homeGenre.ts HEADINGS). */
export const GEAR_GENRES = ['pop', 'rock', 'hiphop', 'rnb', 'funk', 'electronic', 'latin', 'reggae', 'country', 'folk', 'jazz', 'classical', 'gospel', 'world', 'other'] as const;
export type GearGenre = (typeof GEAR_GENRES)[number];

/** '' = either dancer, 'F' = the female dancer only, 'M' = the male dancer only. */
type Mark = '' | 'F' | 'M';
type Entry = readonly [GearId, Mark];

/** Each genre's pieces. */
export const GENRE_GEAR: Readonly<Record<GearGenre, readonly Entry[]>> = {
  pop: [['starShades', ''], ['sparkleJacket', ''], ['heartShades', ''], ['cuffs', ''], ['hiTops', ''], ['hoops', 'F'], ['hairBow', 'F'], ['chainBracelet', 'M']],
  rock: [['aviators', ''], ['studBands', ''], ['leatherJacket', ''], ['boltNecklace', ''], ['boots', ''], ['choker', 'F'], ['studdedBelt', 'M'], ['bandanaBand', 'M']],
  hiphop: [['pendantChain', ''], ['watch', ''], ['squareShades', ''], ['hiTops', ''], ['bucketHat', ''], ['bigHoops', 'F'], ['snapback', 'M'], ['durag', 'M']],
  rnb: [['layeredNecklaces', ''], ['tintedRound', ''], ['scarf', ''], ['wideBracelet', ''], ['hoops', 'F'], ['headWrap', 'F'], ['fedora', 'M'], ['vestPocket', 'M']],
  funk: [['discoGlasses', ''], ['platforms', ''], ['flaredCuffs', ''], ['starBelt', ''], ['sequinBand', 'F'], ['discEarrings', 'F'], ['discoCollar', 'M'], ['afroPick', 'M']],
  electronic: [['headphones', ''], ['visorGlasses', ''], ['glowBracelets', ''], ['lightUpShoes', ''], ['glowNecklace', ''], ['neckBandana', '']],
  latin: [['waistSash', ''], ['fringedCuffs', ''], ['beadBracelets', ''], ['flowerEar', 'F'], ['ruffleTrim', 'F'], ['wideBrimHat', 'M'], ['collarChain', 'M']],
  reggae: [['roundShades', ''], ['beadNecklace', ''], ['wristbands', ''], ['sandals', ''], ['headWrap', 'F'], ['bigHoops', 'F'], ['beanie', 'M']],
  country: [['cowboyBoots', ''], ['beltBuckle', ''], ['cowboyHat', ''], ['boloTie', ''], ['fringedVest', ''], ['neckBandana', 'F'], ['starBadge', 'M']],
  folk: [['scarf', ''], ['wovenBracelet', ''], ['boots', ''], ['roundGlasses', ''], ['flowerCrown', 'F'], ['flatCap', 'M']],
  jazz: [['trilby', ''], ['roundShades', ''], ['suspenders', ''], ['twoTones', ''], ['pearls', 'F'], ['longGloves', 'F'], ['bowTie', 'M']],
  classical: [['shoulderSash', ''], ['cufflinks', ''], ['tiara', 'F'], ['pearls', 'F'], ['bowTie', 'M'], ['tailcoat', 'M']],
  gospel: [['choirStole', ''], ['wideCollar', ''], ['cuffs', ''], ['pendant', '']],
  world: [['beadNecklace', ''], ['bangles', ''], ['ankleBangles', ''], ['wovenSash', ''], ['headWrap', 'F'], ['kufi', 'M']],
  other: [['crown', ''], ['sneakers', ''], ['cape', ''], ['shades', ''], ['wristbands', '']],
};

/** A genre heading id (homeGenre.ts; a scene is 'scene-…') as a gear genre: scenes are pop shelves, unknown is 'other'. */
export function gearGenre(heading: string | null | undefined): GearGenre {
  if (!heading) return 'other';
  if (heading.startsWith('scene-')) return 'pop';
  return (GEAR_GENRES as readonly string[]).includes(heading) ? (heading as GearGenre) : 'other';
}

/** The pieces of a genre the given dancer can wear, by slot. */
export function genrePieces(genre: GearGenre, build: CoachBuild): { head: GearId[]; body: GearId[] } {
  const out = { head: [] as GearId[], body: [] as GearId[] };
  const mine: Mark = build === 'female' ? 'F' : 'M';
  for (const [id, mark] of GENRE_GEAR[genre]) {
    if (mark && mark !== mine) continue;
    out[GEAR[id].slot].push(id);
  }
  return out;
}

/** 32-bit FNV-1a of a string. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A small seeded generator (mulberry32): numbers in [0, 1). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The seed of one dancer's outfit in one gold section: the song, the section's index and the dancer (player and build). */
export function outfitSeed(song: string, section: number, player: number, build: CoachBuild): string {
  return `${song}#${section}#p${player}#${build}`;
}

/**
 * One dancer's gold outfit for a section: 1 or 2 pieces of the genre's set
 * they can wear, at most one head piece and one body piece (head first).
 * The same seed always gives the same outfit.
 */
export function pickOutfit(seed: string, genre: GearGenre, build: CoachBuild): GearId[] {
  const r = rng(hash(seed));
  const { head, body } = genrePieces(genre, build);
  const two = r() < 0.5;
  const pick = (a: GearId[]): GearId => a[Math.floor(r() * a.length) % a.length];
  const h = head.length ? pick(head) : null;
  const b = body.length ? pick(body) : null;
  if (two && h && b) return [h, b];
  // One piece: from the whole set, so a set with more body pieces shows more of them.
  const all = head.length + body.length;
  if (!all) return [];
  const i = Math.floor(r() * all) % all;
  return [i < head.length ? head[i] : body[i - head.length]];
}
