import { liveSample, sampleMediaId, type SampleName } from '@/media/sampleNames';
import { purposeOf, type Purpose } from './purpose';

/**
 * Which sample photographs a design opens on (D-184).
 *
 * The owner: "the images would work better if they are product images, or
 * human pictures … For socials, it would do well to have human pictures to
 * capture lifestyle." So every design takes its samples from the set that
 * fits what it is for — its purpose group (purpose.ts):
 *
 *   social     set A: the photo groups, thumbnails, timelines, before and
 *              after, headlines, and the social films
 *   products   set B: products, sales and prices, business posts, product
 *              and shop films
 *   people     set C's headshots, for portraits beside names: the team,
 *              speakers, hiring, org chart, testimonials
 *   news       set C's scenes, then set A: news, events, numbers, hiring
 *              and company films
 *
 * Each list is ordered: the first photograph is usually the one in focus, so
 * it leads with the most striking picture for that kind of design, and a
 * design can name its own lead (LEADS). Every list holds at least ten
 * different photographs, so a design never shows one twice in a scene of up
 * to ten spots. Headshots appear only in `people`, whose designs frame them as
 * portraits; the wide scenes (c05, c06, c08) sit after the portraits, so they
 * reach the frames that are wide or full-bleed rather than a narrow card.
 *
 * Names are written as the shot list names them, B included; `liveSample`
 * turns a name into its stand-in while a set is on its way (none is now).
 */

export type SampleSet = 'social' | 'products' | 'places' | 'people' | 'scenes' | 'news' | 'work';

const SOCIAL: readonly SampleName[] = [
  'a06-celebration-dance', 'a02-travel-old-town', 'a01-brunch-friends', 'a09-birthday-cake', 'a08-beach-friends',
  'a04-home-cooking', 'a03-street-style', 'a05-morning-run', 'a07-creator-desk', 'a10-happy-portrait',
];

/** Products first, places after, then two from set A for a design of eleven or twelve spots. */
const PRODUCTS: readonly SampleName[] = [
  'b02-sneaker', 'b01-skincare', 'b04-headphones', 'b03-latte', 'b08-wristwatch',
  'b05-leather-tote', 'b07-candle', 'b06-restaurant-dish', 'b10-boutique', 'b09-living-room',
  'a02-travel-old-town', 'a08-beach-friends',
];

/** A shop, a café, a home: the places first, then what is sold there. */
const PLACES: readonly SampleName[] = [
  'b10-boutique', 'b06-restaurant-dish', 'b09-living-room', 'b03-latte', 'b11-boutique-wide',
  'b07-candle', 'b05-leather-tote', 'b01-skincare', 'b02-sneaker', 'b04-headphones',
  'a01-brunch-friends', 'a08-beach-friends',
];

/** Portraits beside names: the four headshots, then people photographed alone. */
const PEOPLE: readonly SampleName[] = [
  'c01-headshot-woman', 'c02-headshot-man', 'c03-headshot-young', 'c04-headshot-senior',
  'a10-happy-portrait', 'c07-shop-owner', 'a03-street-style', 'a07-creator-desk', 'a04-home-cooking', 'a05-morning-run',
];

/** One person in a scene: a speaker, a shop owner, a creator — for a name over a picture. */
const SCENES: readonly SampleName[] = [
  'c06-conference-speaker', 'c07-shop-owner', 'c05-team-meeting', 'c08-networking-event',
  'a07-creator-desk', 'a10-happy-portrait', 'a04-home-cooking', 'a03-street-style', 'a01-brunch-friends', 'a06-celebration-dance',
];

/** News, events and announcements: set C's scenes, then people together from set A. */
const NEWS: readonly SampleName[] = [
  'c05-team-meeting', 'c08-networking-event', 'c06-conference-speaker', 'c07-shop-owner',
  'a01-brunch-friends', 'a06-celebration-dance', 'a09-birthday-cake', 'a08-beach-friends', 'a02-travel-old-town', 'a04-home-cooking',
];

/** A company at work: its people, then what it makes. */
const WORK: readonly SampleName[] = [
  'c05-team-meeting', 'c07-shop-owner', 'c08-networking-event', 'c06-conference-speaker',
  'b10-boutique', 'b03-latte', 'b02-sneaker', 'b01-skincare', 'b04-headphones', 'b06-restaurant-dish',
  'a01-brunch-friends', 'a07-creator-desk', 'a06-celebration-dance', 'a03-street-style',
];

const SETS: Readonly<Record<SampleSet, readonly SampleName[]>> = {
  social: SOCIAL,
  products: PRODUCTS,
  places: PLACES,
  people: PEOPLE,
  scenes: SCENES,
  news: NEWS,
  work: WORK,
};

/** Each purpose group's set (D-184). */
export const PURPOSE_SETS: Readonly<Record<Purpose, SampleSet>> = {
  // Designs (one scene)
  'Headlines & hooks': 'social',
  'Business posts': 'products',
  'Thumbnails & covers': 'social',
  Products: 'products',
  'Sales & prices': 'products',
  'Calls to action': 'social',
  'Numbers & results': 'news',
  'Quotes & reviews': 'people',
  'People & teams': 'people',
  'Events & dates': 'news',
  'Lists & how it works': 'work',
  'Business & apps': 'work',
  'Before & after': 'social',
  'Photo galleries': 'social',
  'Photo stacks': 'social',
  '3D & depth': 'social',
  'Hero photos': 'social',
  'Photo stories': 'social',
  Moodboards: 'social',
  'Timelines & journeys': 'social',
  // Films
  Announcements: 'news',
  'News & updates': 'news',
  'Product launches & offers': 'products',
  'Shops, food & places': 'places',
  'Brand & company': 'work',
  'Customer stories & results': 'news',
  Hiring: 'news',
  'Events & webinars': 'news',
  'Thanks & celebrations': 'social',
  'Recaps & memories': 'social',
  'Lifestyle & looks': 'social',
  'Tips & how-to': 'social',
};

/** Designs whose set is not their group's. */
const SET_BY_ID: Readonly<Record<string, SampleSet>> = {
  // A product design is about the product, whichever group it is listed in.
  'pd-compare': 'products',
  'pd-spec-sheet': 'products',
  'pd-price-reveal': 'products',
  // A name over one picture: a person in a scene, not a headshot stretched full-bleed.
  'type-lower-third': 'scenes',
  // A feed of posts is social, wherever it is listed.
  'biz-social-feed': 'social',
  // The speaker's round portrait, then the stage as the slides.
  'biz-webinar': 'people',
  'promo-event-recap': 'news',
  'promo-webinar': 'news',
  // "Back in stock": a product's story, though it is listed with the brand films.
  'social-post': 'products',
};

/**
 * The photograph a design opens on, where it is not its set's first. Films
 * lead with their subject; business posts take a different product each, so
 * the group is not eight cards of the same picture.
 */
const LEADS: Readonly<Record<string, readonly SampleName[]>> = {
  // Business posts
  'bp-brand-guidelines': ['b01-skincare'],
  'bp-corporate-update': ['b10-boutique'],
  'bp-marketing-strategy': ['b04-headphones'],
  'bp-milestone': ['b07-candle'],
  'bp-pitch-deck': ['b08-wristwatch'],
  'bp-product-launch': ['b02-sneaker'],
  'bp-quarter-results': ['b05-leather-tote'],
  'bp-weekly-agenda': ['b03-latte'],
  // Products
  'pd-new-arrival': ['b05-leather-tote'],
  'pd-spotlight': ['b02-sneaker'],
  'pd-detail-lens': ['b08-wristwatch'],
  'pd-unbox': ['b04-headphones'],
  'pd-turntable': ['b02-sneaker'],
  'pd-callouts': ['b01-skincare'],
  'pd-price-reveal': ['b07-candle'],
  'pd-spec-sheet': ['b04-headphones'],
  // Thumbnails and covers: what each one is about.
  'tn-day-in-life': ['a05-morning-run'],
  'tn-how-to': ['a07-creator-desk'],
  'tn-live-now': ['a10-happy-portrait'],
  'tn-podcast-episode': ['a07-creator-desk', 'a10-happy-portrait'],
  'tn-top-five': ['a02-travel-old-town'],
  'tn-versus': ['a05-morning-run', 'a03-street-style'],
  'tn-youtube-bold': ['a02-travel-old-town'],
  'tn-course-cover': ['a03-street-style'],
  // Words over a photograph
  'kinetic-statement': ['a06-celebration-dance'],
  // A quote under a round portrait: the customer who said it.
  'kinetic-quote': ['c03-headshot-young'],
  'biz-testimonials': ['c03-headshot-young', 'c02-headshot-man', 'c01-headshot-woman'],
  // People and their work, a different picture in front on each.
  'biz-webinar': ['c01-headshot-woman', 'c06-conference-speaker'],
  'biz-app-showcase': ['a07-creator-desk', 'c07-shop-owner'],
  'biz-case-studies': ['c05-team-meeting', 'c08-networking-event'],
  'biz-dashboard-parade': ['c08-networking-event', 'c05-team-meeting'],
  // Social films
  'social-weekend-recap': ['a01-brunch-friends'],
  'social-travel-diary': ['a02-travel-old-town', 'a08-beach-friends'],
  'social-year-review': ['a06-celebration-dance'],
  'social-birthday': ['a09-birthday-cake'],
  'social-wedding': ['a06-celebration-dance'],
  'social-before-after': ['a03-street-style'],
  'social-day-in-life': ['a07-creator-desk', 'a05-morning-run', 'a04-home-cooking'],
  'social-fitness': ['a05-morning-run'],
  'social-outfit-carousel': ['a03-street-style'],
  'social-recipe': ['a04-home-cooking'],
  'social-quick-tips': ['a07-creator-desk'],
  // Business films
  'promo-menu-special': ['b06-restaurant-dish', 'b03-latte'],
  'promo-property': ['b09-living-room'],
  'promo-grand-opening': ['b11-boutique-wide', 'b10-boutique'],
  'promo-new-in': ['b05-leather-tote'],
  // Product films each lead with a different product, not eleven of the same shoe.
  'film-feature-spotlight': ['b04-headphones'],
  'film-product-tour': ['b08-wristwatch'],
  'launch-story': ['b01-skincare'],
  'soft-showcase': ['b07-candle'],
  'social-post': ['b05-leather-tote'],
  'film-lookbook': ['b05-leather-tote', 'b08-wristwatch'],
  'promo-event-recap': ['c08-networking-event', 'c06-conference-speaker'],
  'promo-webinar': ['c06-conference-speaker'],
  'promo-hiring': ['c05-team-meeting', 'c07-shop-owner'],
  'promo-review-reel': ['c07-shop-owner'],
  'news-milestone': ['c08-networking-event'],
};

/**
 * The most striking photographs of the social set, which the photo groups
 * take turns to lead with: forty-odd galleries opening on one picture would
 * make the library a wall of the same party.
 */
const SOCIAL_LEADS = 5;

/** A small, stable number for a design's id, so its turn never changes between runs. */
function turnOf(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return hash;
}

/** The set a design's samples come from. */
export function sampleSetFor(templateId: string, kind: 'scene' | 'ad' = 'scene'): SampleSet {
  return SET_BY_ID[templateId] ?? PURPOSE_SETS[purposeOf({ id: templateId, kind })];
}

/** The photographs a set holds, as they are shown today (through any stand-ins), once each. */
export function sampleSetNames(set: SampleSet): readonly SampleName[] {
  return unique(SETS[set].map(liveSample));
}

function unique(names: readonly SampleName[]): SampleName[] {
  return [...new Set(names)];
}

/**
 * A design's sample photographs, in the order its spots take them: at least
 * ten different ones, as `sample:` ids. Never the landscapes of D-049.
 */
export function designSampleNames(templateId: string, kind: 'scene' | 'ad' = 'scene'): readonly SampleName[] {
  const set = sampleSetFor(templateId, kind);
  let base = SETS[set];
  const lead = LEADS[templateId];
  if (lead) {
    base = [...lead, ...base.filter((name) => !lead.includes(name))];
  } else if (set === 'social') {
    const turn = turnOf(templateId) % SOCIAL_LEADS;
    base = [...base.slice(turn, SOCIAL_LEADS), ...base.slice(0, turn), ...base.slice(SOCIAL_LEADS)];
  }
  return unique(base.map(liveSample));
}

/** The same, as media ids. */
export function designSamples(templateId: string, kind: 'scene' | 'ad' = 'scene'): readonly string[] {
  return designSampleNames(templateId, kind).map(sampleMediaId);
}

/**
 * A design's samples, with the spots of a set it was given first — for a
 * beat of a film, which takes the film's set except where the beat's own
 * design frames portraits beside names, and then takes headshots.
 */
export function beatSamples(filmId: string, beatTemplateId: string): readonly string[] {
  // One list for every portrait beat, so the headshots carry on from beat to beat rather than restarting.
  return sampleSetFor(beatTemplateId) === 'people' ? sampleSetNames('people').map(sampleMediaId) : designSamples(filmId, 'ad');
}
