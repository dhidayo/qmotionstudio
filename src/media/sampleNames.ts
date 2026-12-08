/**
 * The bundled sample photographs, as data (D-184): their names, the sets they
 * come in, their shapes and what each one shows.
 *
 * Kept apart from samples.ts, which fetches and decodes them, so the document
 * layer and the design-to-set mapping (templates/samplePhotos.ts) can name a
 * photograph without pulling in the decoder.
 *
 * The owner generated three sets from assets/samples/SHOT-LIST.md, matched to
 * what people make (D-184):
 *
 *   A  social and lifestyle   friends, food, travel, style, fitness, parties
 *   B  products and places    what a small business sells or shows
 *   C  people at work         headshots for names, and the team, stage,
 *                             shop and event scenes for news and hiring
 *
 * The first eight — the dark landscapes of D-049 — stay on disk and resolve,
 * so a project saved with `sample:dune` still opens and draws. No design
 * chooses them any more.
 */

export const SET_A = [
  'a01-brunch-friends',
  'a02-travel-old-town',
  'a03-street-style',
  'a04-home-cooking',
  'a05-morning-run',
  'a06-celebration-dance',
  'a07-creator-desk',
  'a08-beach-friends',
  'a09-birthday-cake',
  'a10-happy-portrait',
] as const;

export const SET_B = [
  'b01-skincare',
  'b02-sneaker',
  'b03-latte',
  'b04-headphones',
  'b05-leather-tote',
  'b06-restaurant-dish',
  'b07-candle',
  'b08-wristwatch',
  'b09-living-room',
  'b10-boutique',
  'b11-boutique-wide',
] as const;

export const SET_C = [
  'c01-headshot-woman',
  'c02-headshot-man',
  'c03-headshot-young',
  'c04-headshot-senior',
  'c05-team-meeting',
  'c06-conference-speaker',
  'c07-shop-owner',
  'c08-networking-event',
] as const;

/** The landscapes of D-049: resolved for saved projects, chosen by nothing. */
export const LEGACY_SAMPLES = [
  'dune', 'tide', 'canopy', 'ember', 'slate', 'bloom', 'dusk', 'reef',
] as const;

export type SetAName = (typeof SET_A)[number];
export type SetBName = (typeof SET_B)[number];
export type SetCName = (typeof SET_C)[number];
export type LegacySampleName = (typeof LEGACY_SAMPLES)[number];

export const SAMPLE_NAMES = [...SET_A, ...SET_B, ...SET_C, ...LEGACY_SAMPLES] as const;

export type SampleName = (typeof SAMPLE_NAMES)[number];

/**
 * Stand-ins for set B while it was on its way (D-184): designs are written
 * against B's own names, and this was the one mapping that decided what they
 * showed — a picture from set A, or set C's shop and office where A had no
 * place or wide picture. Set B arrived the same week and the mapping is
 * empty, so every business design opens on its own products and places.
 *
 * Kept, empty, for the next set that arrives later than the designs that use
 * it: name a stand-in here, and `npm run samples` and the tests let its
 * photographs be missing until they come.
 */
export const B_STAND_INS: Readonly<Partial<Record<SetBName, SampleName>>> = {};

/** The photograph shown for a name: itself, or its stand-in while it is on its way. */
export function liveSample(name: SampleName): SampleName {
  return (B_STAND_INS as Partial<Record<string, SampleName>>)[name] ?? name;
}

/** True for a name the app fetches today — one with a stand-in only once the stand-in is gone. */
export function isLiveSample(name: SampleName): boolean {
  return liveSample(name) === name;
}

/** A photograph's shape as generated, width:height. */
export type SampleShape = '4:5' | '1:1' | '4:3' | '3:2' | '16:9';

export const SAMPLE_SHAPES: Readonly<Record<SampleName, SampleShape>> = {
  'a01-brunch-friends': '4:5',
  'a02-travel-old-town': '4:5',
  'a03-street-style': '4:5',
  'a04-home-cooking': '4:5',
  'a05-morning-run': '4:5',
  'a06-celebration-dance': '4:5',
  'a07-creator-desk': '4:5',
  'a08-beach-friends': '4:5',
  'a09-birthday-cake': '4:5',
  'a10-happy-portrait': '4:5',
  'b01-skincare': '4:5',
  'b02-sneaker': '4:5',
  'b03-latte': '4:5',
  'b04-headphones': '4:5',
  'b05-leather-tote': '4:5',
  'b06-restaurant-dish': '4:5',
  'b07-candle': '4:5',
  'b08-wristwatch': '1:1',
  'b09-living-room': '4:3',
  'b10-boutique': '4:5',
  'b11-boutique-wide': '4:3',
  'c01-headshot-woman': '1:1',
  'c02-headshot-man': '1:1',
  'c03-headshot-young': '1:1',
  'c04-headshot-senior': '1:1',
  'c05-team-meeting': '4:3',
  'c06-conference-speaker': '16:9',
  'c07-shop-owner': '4:5',
  'c08-networking-event': '4:3',
  dune: '4:5',
  tide: '4:3',
  canopy: '1:1',
  ember: '4:5',
  slate: '3:2',
  bloom: '4:5',
  dusk: '16:9',
  reef: '1:1',
};

/**
 * What each photograph shows, for "Try sample photos" and for anyone reading
 * a project file. All the people are fictional adults.
 */
export const SAMPLE_DESCRIPTIONS: Readonly<Record<SampleName, string>> = {
  'a01-brunch-friends': 'Three friends laughing over coffee and pastries at a sunny café table',
  'a02-travel-old-town': 'A traveller in a straw hat looking out over a coastal old town at golden hour',
  'a03-street-style': 'A man in a cream linen shirt walking down a bright stone street',
  'a04-home-cooking': 'A woman serving rice, grilled vegetables and plantain in a bright kitchen',
  'a05-morning-run': 'A woman running along a tree-lined park path at sunrise',
  'a06-celebration-dance': 'A couple dancing under string lights at an evening celebration',
  'a07-creator-desk': 'A young man recording a video of himself at a tidy wooden desk',
  'a08-beach-friends': 'Four friends walking barefoot along the edge of a turquoise sea',
  'a09-birthday-cake': 'A woman about to blow out the candles on her birthday cake, friends around her',
  'a10-happy-portrait': 'A smiling man with a grey beard in a leafy garden',
  'b01-skincare': 'An amber glass dropper bottle on a sandstone block, peach backdrop',
  'b02-sneaker': 'A white running shoe with terracotta details on a light-grey backdrop',
  'b03-latte': 'A latte with a leaf pattern in a handmade cup on an oak counter',
  'b04-headphones': 'Matte cream headphones on a sage-green surface',
  'b05-leather-tote': 'A tan leather tote on a wooden chair against a warm white wall',
  'b06-restaurant-dish': 'Grilled fish with herbs, lemon and roasted vegetables on a restaurant table',
  'b07-candle': 'A lit candle in a frosted jar beside linen and eucalyptus',
  'b08-wristwatch': 'A wristwatch with a leather strap on folded beige linen',
  'b09-living-room': 'A bright living room with a cream sofa, wooden floors and plants',
  'b10-boutique': 'A small clothing boutique with a rail of garments in warm neutrals',
  'b11-boutique-wide': 'A wide view of a small clothing boutique in soft daylight',
  'c01-headshot-woman': 'Headshot of a woman in a navy blazer on a beige background',
  'c02-headshot-man': 'Headshot of a man in a light-blue shirt on a grey background',
  'c03-headshot-young': 'Headshot of a young woman in a cream knit top on a sage background',
  'c04-headshot-senior': 'Headshot of a man in a charcoal suit on a terracotta background',
  'c05-team-meeting': 'Four colleagues laughing around a table in a bright office',
  'c06-conference-speaker': 'A woman speaking on a conference stage, the audience in the foreground',
  'c07-shop-owner': 'A bakery owner with folded arms in the doorway of her shop',
  'c08-networking-event': 'Guests chatting with drinks at an evening networking event',
  dune: 'Wind-carved dune ridge at low sun',
  tide: 'Seawater drawing back over dark sand',
  canopy: 'Light breaking through a dense forest canopy',
  ember: 'Embers and sparks in a dying fire',
  slate: 'Wet slate cliff face after rain',
  bloom: 'A magnolia blossom in deep shade',
  dusk: 'Layered ridgelines receding into violet haze',
  reef: 'Caustic light over a shallow coral shelf',
};

export function sampleMediaId(name: SampleName): string {
  return `sample:${name}`;
}

/** True for ids this module owns, so callers can tell a sample from an upload. */
export function isSampleId(mediaId: string): boolean {
  return mediaId.startsWith('sample:');
}

/** The sample name inside an id, or null if it is not one of ours. */
export function sampleNameOf(mediaId: string): SampleName | null {
  if (!isSampleId(mediaId)) return null;
  const name = mediaId.slice('sample:'.length);
  return (SAMPLE_NAMES as readonly string[]).includes(name) ? (name as SampleName) : null;
}
