import type { Transition } from '@/document/types';
import type { AdTemplate, SceneTemplateRef } from '../schema';

/**
 * Corporate Ads films (D-119): whole stories, scene after scene, for what
 * organisations actually announce — news, a mission, a hire, an event, a
 * year's results, a customer's story, a launch, a sale, a thank-you — told
 * in words alone, or with the product, or with the business's own screens,
 * people and clients.
 *
 * Each beat is one of the library's own scenes with its copy written in, so
 * every word is editable on the canvas and every scene can be swapped.
 */

type Beat = {
  readonly scene: string;
  readonly ms: number;
  readonly texts: Readonly<Record<string, string>>;
  readonly photos?: number;
  /** How this beat arrives; ignored on the first (D-004). */
  readonly via?: Transition;
};

/*
 * Scene to scene in about 0.7s (D-183): long enough to see one scene become
 * the next, short enough not to hold the story up. A white flash is a little
 * quicker, as a flash that lingers reads as a fault.
 */
const FADE: Transition = { kind: 'crossFade', durationMs: 700 };
const PUSH: Transition = { kind: 'push', durationMs: 700, direction: 'left' };
const UP: Transition = { kind: 'push', durationMs: 700, direction: 'up' };
const WIPE: Transition = { kind: 'wipe', durationMs: 700, direction: 'right' };
const ZOOM: Transition = { kind: 'zoomBlur', durationMs: 700 };
const FLASH: Transition = { kind: 'whiteFlash', durationMs: 600 };
const SCALE: Transition = { kind: 'scale', durationMs: 700 };

function film(
  id: string,
  name: string,
  category: 'Text Stories' | 'Product Films' | 'Business Promos' | 'Social Stories' | 'News Films',
  paletteId: string,
  blurb: string,
  beats: readonly Beat[],
): AdTemplate {
  const scenes: SceneTemplateRef[] = beats.map((beat, i) => ({
    templateId: beat.scene,
    durationMs: beat.ms,
    transitionIn: i === 0 ? null : beat.via ?? FADE,
    texts: beat.texts,
    photoCount: beat.photos ?? 0,
  }));
  // Its length as the timeline will play it: each transition overlaps the beat before (D-004).
  const length = scenes.reduce((total, ref, i) => {
    const overlap = i === 0 || ref.transitionIn === null || ref.transitionIn.kind === 'cut' ? 0 : ref.transitionIn.durationMs;
    return total + ref.durationMs - overlap;
  }, 0);
  return {
    kind: 'ad',
    id,
    name,
    category,
    mode: 'motionAd',
    tier: 'free',
    isNew: true,
    supportedAspects: ['9:16', '4:5', '1:1', '4:3', '16:9'],
    defaultDurationMs: length,
    minDurationMs: 5_000,
    maxDurationMs: 60_000,
    paletteId,
    blurb,
    scenes,
  };
}

const END = (headline: string, brand: string, button: string, site: string): Beat => ({
  scene: 'el-end-card', ms: 3_600, via: ZOOM, texts: { headline, brand, button, site },
});

/*
 * Words-only films (D-183): each beat 0.4s longer than before, so the 0.7s
 * transitions (which overlap the beats) leave the words their reading time.
 */
const TEXT_STORIES: readonly AdTemplate[] = [
  film('story-big-news', 'Big Announcement', 'Text Stories', 'navy',
    'News, told in four beats: the tease, the news, the number, where to find you.', [
      { scene: 'type-mask-wipe', ms: 3_400, texts: { headline: 'We have news', subline: 'And we could not wait to tell you' } },
      { scene: 'type-stack-drop', ms: 3_200, via: PUSH, texts: { headline: 'We are opening in Lagos' } },
      { scene: 'type-big-number', ms: 3_400, texts: { headline: '3 new cities', subline: 'this year alone' } },
      END('Come and see us', 'Your Brand', 'Find us', 'yourbrand.com'),
    ]),
  film('story-mission', 'Our Mission', 'Text Stories', 'cream',
    'Why you exist and what you stand for, in words that arrive one by one.', [
      { scene: 'type-soft-focus', ms: 3_600, texts: { headline: 'We believe work should feel good', subline: 'That is why we started' } },
      { scene: 'type-cascade-rise', ms: 3_600, via: UP, texts: { headline: 'So we build tools people love', subline: 'Simple. Honest. Fast.' } },
      { scene: 'el-checklist', ms: 4_000, via: WIPE, texts: { headline: 'What we stand for', item1: 'People first', item2: 'Do it right', item3: 'Keep it simple' } },
      { scene: 'type-underline-draw', ms: 3_400, texts: { headline: 'Join us', subline: 'yourbrand.com' } },
    ]),
  film('story-hiring', 'We Are Hiring', 'Text Stories', 'sunshine',
    'A job ad that moves: the hook, the roles, the reasons, the button.', [
      { scene: 'type-punch-swap', ms: 3_400, texts: { headline: 'Love your work?', alt: 'Come do it here.' } },
      { scene: 'el-chips', ms: 3_600, via: SCALE, texts: { headline: 'Open roles', chips: 'Designer, Engineer, Sales, Support, Marketing' } },
      { scene: 'el-checklist', ms: 3_800, via: PUSH, texts: { headline: 'Why join us', item1: 'Remote friendly', item2: 'Learning budget', item3: 'Great people' } },
      { scene: 'el-cta-button', ms: 3_600, via: ZOOM, texts: { headline: 'Apply today', subline: 'It takes five minutes', button: 'See roles' } },
    ]),
  film('story-event', 'Event Invite', 'Text Stories', 'lilac',
    'An invitation: the event, the date, the push to register, the details.', [
      { scene: 'el-eyebrow-title', ms: 3_600, texts: { eyebrow: 'YOU ARE INVITED', headline: 'The Growth Summit', subline: 'A day of ideas for small businesses' } },
      { scene: 'el-date-card', ms: 3_600, via: UP, texts: { headline: 'Save the date', day: '24', month: 'OCT', subline: 'Lagos · 10am' } },
      { scene: 'el-countdown', ms: 3_400, via: FLASH, texts: { headline: 'Seats are going fast', subline: 'Register free today' } },
      END('See you there', 'Growth Summit', 'Register', 'growthsummit.com'),
    ]),
  film('story-impact', 'Impact Report', 'Text Stories', 'emerald',
    'A year in numbers for a charity, a school or a team: counted up, then thanked.', [
      { scene: 'type-tracking-in', ms: 3_400, texts: { headline: 'Our year in numbers', subline: '2026 impact report' } },
      { scene: 'el-metric-cards', ms: 4_200, via: WIPE, texts: { headline: 'What you helped us do', stat1: '12,000', label1: 'meals shared', stat2: '48', label2: 'schools', stat3: '300+', label3: 'volunteers' } },
      { scene: 'type-big-number', ms: 3_400, via: SCALE, texts: { headline: '1,000,000', subline: 'people reached' } },
      { scene: 'type-cross-dissolve', ms: 3_400, texts: { headline: 'Thank you', alt: 'We could not do it without you' } },
    ]),
  film('story-customer', 'Customer Story', 'Text Stories', 'linen',
    'A customer\'s problem, their words, their rating, and your invitation.', [
      { scene: 'type-question-answer', ms: 3_800, texts: { headline: 'Losing hours to paperwork?', alt: 'So was Amaka.' } },
      { scene: 'type-quote', ms: 4_200, via: FADE, texts: { headline: 'We got our evenings back.', subline: '— Amaka O., Retail owner' } },
      { scene: 'el-review-card', ms: 3_800, via: UP, texts: { headline: 'Rated by real customers', name: 'Amaka O., Retail owner', stars: '★★★★★' } },
      { scene: 'el-cta-button', ms: 3_400, via: ZOOM, texts: { headline: 'Your turn', subline: 'Start free today', button: 'Try it free' } },
    ]),
  film('story-new-service', 'New Service', 'Text Stories', 'cobalt',
    'Launch a service without a single photo: the reveal, what it is, the price.', [
      { scene: 'type-zoom-title', ms: 3_200, texts: { headline: 'Introducing', subline: 'something new from us' } },
      { scene: 'type-split-slide', ms: 3_600, via: PUSH, texts: { headline: 'Same-day delivery', subline: 'Across the whole city' } },
      { scene: 'el-price-tag', ms: 3_600, via: SCALE, texts: { headline: 'From only', price: '$5', was: '$12' } },
      END('Order today', 'Your Brand', 'Book now', 'yourbrand.com'),
    ]),
  film('story-sale', 'Flash Sale', 'Text Stories', 'coral',
    'A weekend sale: loud, short, and ending in a button.', [
      { scene: 'type-scale-pop', ms: 3_200, texts: { headline: 'Flash sale', subline: 'This weekend only' } },
      { scene: 'el-price-tag', ms: 3_400, via: FLASH, texts: { headline: 'Everything in store', price: '$29', was: '$49' } },
      { scene: 'el-countdown', ms: 3_400, via: PUSH, texts: { headline: 'Ends Sunday', subline: 'Do not miss it' } },
      { scene: 'el-cta-button', ms: 3_400, via: ZOOM, texts: { headline: 'Shop now', subline: 'Online and in store', button: 'Shop the sale' } },
    ]),
  film('story-webinar', 'Webinar Invite', 'Text Stories', 'sky',
    'Fill a webinar: the topic, the date, what they will learn, the seat.', [
      { scene: 'el-eyebrow-title', ms: 3_400, texts: { eyebrow: 'FREE WEBINAR', headline: 'Grow your sales online', subline: 'Live with our experts' } },
      { scene: 'el-date-card', ms: 3_400, via: UP, texts: { headline: 'Join us live', day: '14', month: 'NOV', subline: 'Thursday · 2pm GMT' } },
      { scene: 'el-checklist', ms: 3_800, via: WIPE, texts: { headline: 'You will learn', item1: 'Where to find customers', item2: 'How to price with confidence', item3: 'How to sell on social' } },
      { scene: 'el-cta-button', ms: 3_400, via: ZOOM, texts: { headline: 'Save your seat', subline: 'It is free', button: 'Register' } },
    ]),
  film('story-thank-you', 'Thank You', 'Text Stories', 'blush',
    'A year-end thank-you to customers, partners and the team.', [
      { scene: 'type-wave', ms: 3_400, texts: { headline: 'Thank you', subline: 'for an amazing year' } },
      { scene: 'type-rotate-settle', ms: 3_800, via: FADE, texts: { headline: 'To our customers, partners and team', subline: 'You made it happen' } },
      { scene: 'el-stamp-seal', ms: 3_800, via: SCALE, texts: { headline: 'Here is to the next one', ring: 'THANK YOU · 2026 ·' } },
    ]),
];

const PRODUCT_FILMS: readonly AdTemplate[] = [
  film('film-product-launch', 'Product Launch', 'Product Films', 'midnight',
    'Unbox it, point out what matters, show every finish, reveal the price.', [
      { scene: 'pd-unbox', ms: 3_600, photos: 1, texts: { headline: 'Something new is here', subline: 'Unbox yours today' } },
      { scene: 'pd-callouts', ms: 4_000, via: FADE, photos: 1, texts: { headline: 'Built to last', point1: 'All-day battery', point2: 'Water resistant', point3: 'Recycled materials' } },
      { scene: 'pd-finishes', ms: 7_000, via: PUSH, photos: 4, texts: { headline: 'Pick your colour', subline: 'Four finishes, one design' } },
      { scene: 'pd-price-reveal', ms: 3_600, via: FLASH, photos: 1, texts: { headline: 'Now at a better price', price: '$129', was: '$159' } },
      END('Get yours today', 'Your Brand', 'Shop now', 'yourbrand.com'),
    ]),
  film('film-feature-spotlight', 'Feature Spotlight', 'Product Films', 'sky',
    'One product, closer and closer: the spotlight, the specs, the detail, the promise.', [
      { scene: 'pd-spotlight', ms: 3_600, photos: 1, texts: { headline: 'Meet the new standard', subline: 'Designed for everyday life' } },
      { scene: 'pd-spec-sheet', ms: 4_000, via: WIPE, photos: 1, texts: { headline: 'Everything you need', spec1: '12-hour battery', spec2: 'Weighs only 240 g', spec3: 'Two-year warranty' } },
      { scene: 'pd-detail-lens', ms: 4_000, via: ZOOM, photos: 1, texts: { headline: 'Look closer', subline: 'Every stitch, by hand' } },
      { scene: 'el-claim-pill', ms: 3_000, via: SCALE, texts: { headline: 'Made to last a lifetime', promise: 'Guaranteed' } },
      END('Find yours', 'Your Brand', 'Shop now', 'yourbrand.com'),
    ]),
  film('film-lookbook', 'Lookbook Drop', 'Product Films', 'cream',
    'A collection drop: the range gliding past, the line-up, the names, the link.', [
      { scene: 'type-letter-scatter', ms: 2_800, texts: { headline: 'The new collection', subline: 'Autumn 2026' } },
      { scene: 'flow-coverflow', ms: 6_000, via: FADE, photos: 6, texts: { headline: 'Browse the range' } },
      { scene: 'pd-range', ms: 7_000, via: PUSH, photos: 3, texts: { headline: 'Choose your fit', name1: 'Classic', name2: 'Sport', name3: 'Pro' } },
      END('Out now', 'Your Brand', 'Shop the drop', 'yourbrand.com'),
    ]),
  film('film-product-tour', 'Product Tour', 'Product Films', 'bone',
    'Turn it round, list what it does, show the price — a full tour of one product.', [
      { scene: 'pd-turntable', ms: 4_000, photos: 1, texts: { headline: 'From every angle', subline: 'Precision in every detail' } },
      { scene: 'pd-spec-sheet', ms: 4_000, via: PUSH, photos: 1, texts: { headline: 'Everything you need', spec1: '12-hour battery', spec2: 'Weighs only 240 g', spec3: 'Two-year warranty' } },
      { scene: 'el-checklist', ms: 3_400, via: WIPE, texts: { headline: 'In the box', item1: 'The product', item2: 'Fast charger', item3: 'Travel case' } },
      { scene: 'pd-price-reveal', ms: 3_600, via: FLASH, photos: 1, texts: { headline: 'Yours for less', price: '$129', was: '$159' } },
      END('Order today', 'Your Brand', 'Shop now', 'yourbrand.com'),
    ]),
  film('film-product-range', 'Collection Film', 'Product Films', 'linen',
    'Everything you make, on a shelf, side by side, and before and after.', [
      { scene: 'pd-lineup', ms: 7_000, photos: 5, texts: { headline: 'The full collection', subline: 'Something for everyone' } },
      { scene: 'pd-compare', ms: 6_000, via: WIPE, photos: 2, texts: { before: 'Before', after: 'After' } },
      { scene: 'pd-new-arrival', ms: 3_400, via: FLASH, photos: 1, texts: { headline: 'Just landed', badge: 'NEW', subline: 'Available in store and online' } },
      END('Visit the shop', 'Your Brand', 'Shop now', 'yourbrand.com'),
    ]),
];

const BUSINESS_PROMOS: readonly AdTemplate[] = [
  film('promo-saas', 'Software Promo', 'Business Promos', 'navy',
    'For software: the problem, the product on screen and on phones, the price.', [
      { scene: 'type-question-answer', ms: 3_200, texts: { headline: 'Still running on spreadsheets?', alt: 'There is a better way.' } },
      { scene: 'biz-dashboard-parade', ms: 6_000, via: ZOOM, photos: 4, texts: { headline: 'See it all at a glance' } },
      { scene: 'biz-app-showcase', ms: 6_000, via: PUSH, photos: 5, texts: { headline: 'And in your pocket' } },
      { scene: 'biz-pricing', ms: 4_400, via: UP, texts: { headline: 'Simple, honest pricing' } },
      END('Start free today', 'Your Brand', 'Try it free', 'yourbrand.com'),
    ]),
  film('promo-agency', 'Agency Reel', 'Business Promos', 'linen',
    'For a studio or agency: who you are, the work, the clients, what they say.', [
      { scene: 'type-cascade-rise', ms: 3_000, texts: { headline: 'We make brands people remember', subline: 'Strategy, design and film' } },
      { scene: 'biz-case-studies', ms: 6_000, via: FADE, photos: 4, texts: { headline: 'Work we are proud of' } },
      { scene: 'biz-logo-wall', ms: 7_000, via: WIPE, photos: 8, texts: { headline: 'Trusted by teams everywhere' } },
      { scene: 'biz-testimonials', ms: 6_000, via: PUSH, photos: 3, texts: { headline: 'What our clients say' } },
      END('Let us talk', 'Your Studio', 'Book a call', 'yourstudio.com'),
    ]),
  film('promo-company-intro', 'Company Intro', 'Business Promos', 'mint',
    'Introduce the organisation: the people, how you work, the numbers.', [
      { scene: 'type-soft-focus', ms: 3_000, texts: { headline: 'Hello, we are Your Brand', subline: 'Nice to meet you' } },
      { scene: 'biz-team', ms: 7_000, via: UP, photos: 6, texts: { headline: 'Meet the team' } },
      { scene: 'biz-how-it-works', ms: 4_400, via: PUSH, texts: { headline: 'How we work' } },
      { scene: 'el-metric-cards', ms: 3_800, via: SCALE, texts: { headline: 'So far', stat1: '10 years', label1: 'in business', stat2: '2,400+', label2: 'clients', stat3: '24/7', label3: 'support' } },
      END('Work with us', 'Your Brand', 'Get in touch', 'yourbrand.com'),
    ]),
  film('promo-webinar', 'Webinar Promo', 'Business Promos', 'lilac',
    'Fill a webinar or panel: the session, the date, the speakers, the seat.', [
      { scene: 'biz-webinar', ms: 6_000, photos: 2, texts: { headline: 'Join our free webinar' } },
      { scene: 'el-date-card', ms: 3_200, via: UP, texts: { headline: 'Save the date', day: '14', month: 'NOV', subline: 'Thursday · 2pm GMT' } },
      { scene: 'biz-speakers', ms: 7_000, via: PUSH, photos: 4, texts: { headline: 'Meet our speakers' } },
      { scene: 'el-cta-button', ms: 3_000, via: ZOOM, texts: { headline: 'Save your seat', subline: 'It is free', button: 'Register' } },
    ]),
  film('promo-hiring', 'Hiring Campaign', 'Business Promos', 'sunshine',
    'Recruit with faces: the team, the roles, the way you work, the button.', [
      { scene: 'type-stack-drop', ms: 2_800, texts: { headline: 'We are hiring' } },
      { scene: 'biz-hiring', ms: 7_000, via: SCALE, photos: 6, texts: { headline: 'Join this team' } },
      { scene: 'biz-process-photos', ms: 6_000, via: PUSH, photos: 5, texts: { headline: 'How we work' } },
      { scene: 'el-cta-button', ms: 3_000, via: ZOOM, texts: { headline: 'Apply today', subline: 'It takes five minutes', button: 'See roles' } },
    ]),
];

/*
 * Social Stories (D-182): "the templates on Video are not much. I need more
 * templates." Films for people rather than organisations — a weekend, a trip,
 * a birthday, a glow-up, a recipe — told mostly in their own photographs, so
 * the photo scenes that show photographs best carry the story and words only
 * open and close it.
 */
const SOCIAL_STORIES: readonly AdTemplate[] = [
  film('social-weekend-recap', 'Weekend Recap', 'Social Stories', 'sunshine',
    'A photo dump with a story: the weekend dropped in, Saturday, Sunday, and a nudge to tag a friend.', [
      { scene: 'hero-polaroid-drop', ms: 6_000, photos: 5, texts: { headline: 'The weekend, in photos' } },
      { scene: 'mq-film-strip', ms: 6_000, via: PUSH, photos: 8, texts: { headline: 'Saturday: markets and long lunches' } },
      { scene: 'pop-scatter', ms: 7_400, via: FADE, photos: 4, texts: { headline: 'Sunday, slower', caption: 'Sea air and second coffees' } },
      { scene: 'type-wave', ms: 2_800, via: ZOOM, texts: { headline: 'Same again next week?', subline: 'Tag who you were with' } },
    ]),
  film('social-travel-diary', 'Travel Diary', 'Social Stories', 'tide',
    'A trip, day by day: where you went, the best bits, and a goodbye to the city.', [
      { scene: 'reveal-ken-burns', ms: 6_000, photos: 4, texts: { headline: 'Five days in Lisbon' } },
      { scene: 'tl-clothesline', ms: 6_000, via: WIPE, photos: 5, texts: { headline: 'Where the days went', milestones: 'Day 1, Day 2, Day 3, Day 4, Day 5' } },
      { scene: 'kinetic-list', ms: 4_000, via: UP, photos: 1, texts: { title: 'The best bits', item1: 'Custard tarts at 8am', item2: 'Sunset at the miradouro', item3: 'Tram 28, twice', item4: 'Getting lost in Alfama' } },
      { scene: 'type-soft-focus', ms: 3_000, via: FADE, texts: { headline: 'Obrigada, Lisbon', subline: 'Already planning the next trip' } },
    ]),
  film('social-year-review', 'Year in Review', 'Social Stories', 'midnight',
    'Your year: the title, the big moments month by month, the numbers, a wall of photos, a toast to the next.', [
      { scene: 'kinetic-statement', ms: 3_000, photos: 1, texts: { headline: '2026, my year in review', footer: '@yourname' } },
      { scene: 'tl-spine', ms: 6_000, via: UP, photos: 6, texts: { headline: 'Twelve months, six moments', milestones: 'Jan, Mar, May, Jul, Sep, Dec' } },
      { scene: 'el-metric-cards', ms: 3_600, via: WIPE, texts: { headline: 'By the numbers', stat1: '14', label1: 'new cities', stat2: '2,315', label2: 'photos taken', stat3: '1', label3: 'half marathon' } },
      { scene: 'mq-photo-wall', ms: 6_000, via: ZOOM, photos: 10, texts: { headline: 'Thank you for all of it' } },
      { scene: 'type-cross-dissolve', ms: 3_000, via: FADE, texts: { headline: 'Here is to 2027', alt: 'Bring it on' } },
    ]),
  film('social-birthday', 'Birthday Wishes', 'Social Stories', 'blush',
    'A birthday shout-out: the wish in photos, a scrapbook of years, a note from everyone, the party time.', [
      { scene: 'pop-flip', ms: 7_800, photos: 4, texts: { headline: 'Happy birthday, Tolu!', caption: 'Thirty looks good on you' } },
      { scene: 'deck-scrapbook', ms: 6_000, via: SCALE, photos: 6, texts: { headline: 'Thirty years of you' } },
      { scene: 'kinetic-quote', ms: 3_800, via: FADE, photos: 1, texts: { quote: 'You make every room louder, kinder and more fun. Never change.', attribution: '— with love, from all of us' } },
      { scene: 'el-stamp-seal', ms: 3_200, via: ZOOM, texts: { headline: 'Cake at seven. Don’t be late.', ring: 'HAPPY BIRTHDAY · TOLU ·' } },
    ]),
  film('social-wedding', 'Wedding Day', 'Social Stories', 'cream',
    'A wedding, softly: the couple, the date, the day in a ring of photos, and a thank-you to the guests.', [
      { scene: 'hero-soft-crossfade', ms: 6_000, photos: 4, texts: { headline: 'Ife & Daniel' } },
      { scene: 'el-date-card', ms: 3_000, via: FADE, texts: { headline: 'Married at last', day: '14', month: 'JUN', subline: 'St Mary’s, Oxford' } },
      { scene: 'ring-soft-orbit', ms: 6_000, via: SCALE, photos: 6, texts: { headline: 'The best day of our lives' } },
      { scene: 'type-cross-dissolve', ms: 3_200, via: FADE, texts: { headline: 'Thank you', alt: 'for dancing with us' } },
    ]),
  film('social-before-after', 'Makeover Reveal', 'Social Stories', 'terracotta',
    'A makeover reveal: the tease, the wipe from before to after, what changed, what it took.', [
      { scene: 'type-question-answer', ms: 3_000, texts: { headline: 'Remember the garden in March?', alt: 'Wait for it…' } },
      { scene: 'pd-compare', ms: 6_000, via: WIPE, photos: 2, texts: { headline: 'The garden makeover', before: 'March', after: 'May' } },
      { scene: 'split-panels', ms: 7_000, via: PUSH, photos: 3, texts: { headline: 'What made the difference', caption: 'Paint, plants and a lot of patience' } },
      { scene: 'el-checklist', ms: 3_400, via: UP, texts: { headline: 'What it took', item1: 'Six weekends', item2: '£240 of plants', item3: 'One very sore back' } },
      { scene: 'type-scale-pop', ms: 2_800, via: ZOOM, texts: { headline: 'Your turn', subline: 'Show me your before and after' } },
    ]),
  film('social-day-in-life', 'Daily Vlog', 'Social Stories', 'sky',
    'A vlog in a minute: the cover, the day hour by hour, the bits nobody sees, and see you tomorrow.', [
      { scene: 'tn-day-in-life', ms: 3_800, photos: 1, texts: { headline: 'A Day in the Life of a Baker', eyebrow: 'NEW VLOG', subline: 'From 4am dough to the last loaf', brand: 'Crumb & Co.', mark: 'C', footer: 'New video every Sunday' } },
      { scene: 'tl-metro', ms: 6_000, via: PUSH, photos: 5, texts: { headline: 'How the day goes', milestones: '4am, 7am, 10am, 1pm, 4pm' } },
      { scene: 'flow-vertical-gallery', ms: 6_000, via: UP, photos: 6, texts: { headline: 'The bits nobody sees' } },
      { scene: 'type-underline-draw', ms: 3_000, via: FADE, texts: { headline: 'Back tomorrow at four', subline: 'Follow for the next one' } },
    ]),
  film('social-recipe', 'Recipe Steps', 'Social Stories', 'ember',
    'A recipe people save: the dish, what you need, four steps in photos, and the finished plate.', [
      { scene: 'reveal-close-up', ms: 6_000, photos: 4, texts: { headline: 'Jollof rice in 30 minutes' } },
      { scene: 'el-checklist', ms: 3_400, via: WIPE, texts: { headline: 'You will need', item1: 'Long-grain rice', item2: 'Tomatoes, peppers, onion', item3: 'Stock, thyme and bay' } },
      { scene: 'biz-process-photos', ms: 6_000, via: PUSH, photos: 4, texts: { headline: 'Four easy steps', steps: 'Blend, Fry, Simmer, Steam', stepNumbers: '1' } },
      { scene: 'pd-spotlight', ms: 3_600, via: ZOOM, photos: 1, texts: { headline: 'Smoky, rich and gone in minutes', subline: 'Save this for Sunday' } },
    ]),
  film('social-fitness', 'Fitness Journey', 'Social Stories', 'emerald',
    'Progress worth sharing: where you started, the weeks, the goal hit, then and now.', [
      { scene: 'kinetic-statement', ms: 3_600, photos: 1, texts: { headline: 'Day one, I could not run a mile', footer: '@runwithrae' } },
      { scene: 'tl-zigzag', ms: 6_000, via: PUSH, photos: 4, texts: { headline: 'Twelve weeks later', milestones: 'Week 1, Week 4, Week 8, Week 12' } },
      { scene: 'el-progress-bar', ms: 3_200, via: UP, texts: { headline: 'Goal: my first 10K', value: '100%', subline: 'Finished in 58 minutes' } },
      { scene: 'split-pair', ms: 6_000, via: WIPE, photos: 2, texts: { headline: 'Then and now', caption: 'Twelve weeks apart' } },
      { scene: 'type-stack-drop', ms: 2_800, via: ZOOM, texts: { headline: 'Start where you are' } },
    ]),
  film('social-outfit-carousel', 'Outfit Carousel', 'Social Stories', 'lilac',
    'A week of outfits: the looks together, one a day, the three to pick from, and a question for comments.', [
      { scene: 'hero-with-flanks', ms: 6_000, photos: 5, texts: { headline: 'Five looks, one week' } },
      { scene: 'flow-coverflow-snap', ms: 6_000, via: PUSH, photos: 6, texts: { headline: 'Monday to Friday' } },
      { scene: 'pd-range', ms: 7_000, via: SCALE, photos: 3, texts: { headline: 'Pick a favourite', name1: 'Office', name2: 'Weekend', name3: 'Evening' } },
      { scene: 'type-punch-swap', ms: 2_800, via: FLASH, texts: { headline: 'Which day wins?', alt: 'Tell me below.' } },
    ]),
  film('social-quick-tips', 'Quick Tips', 'Social Stories', 'mint',
    'Three tips in sixteen seconds: the cover, the first tip in photos, the rules, a follow.', [
      { scene: 'tn-how-to', ms: 3_800, photos: 1, texts: { headline: 'Keep Houseplants Alive', eyebrow: 'QUICK TIPS', steps: 'Light, Water, Feed', stepNumbers: '1', brand: 'Green Corner', mark: 'G', footer: 'Save this for later' } },
      { scene: 'split-panels', ms: 7_000, via: PUSH, photos: 3, texts: { headline: 'Light comes first', caption: 'Bright, but out of direct sun' } },
      { scene: 'kinetic-list', ms: 4_000, via: WIPE, photos: 1, texts: { title: 'The rules', item1: 'Water when the top inch is dry', item2: 'Turn the pot every week', item3: 'Feed monthly in spring', item4: 'Repot every two years' } },
      { scene: 'type-cascade-rise', ms: 3_000, via: FADE, texts: { headline: 'Your plants will thank you', subline: 'Follow for more tips' } },
    ]),
];

/*
 * Business films with photographs (D-182): what a shop, a restaurant, an
 * agent or an app has to show — the place, the plate, the new stock, the
 * customers — with the price or the booking at the end.
 */
const BUSINESS_FILMS: readonly AdTemplate[] = [
  film('promo-new-in', 'New In, With Price', 'Product Films', 'coral',
    'New stock: it lands, every colour, the launch price, then the shop.', [
      { scene: 'pd-new-arrival', ms: 3_600, photos: 1, texts: { headline: 'Just landed', badge: 'NEW', subline: 'The linen shirt, in four colours' } },
      { scene: 'pd-finishes', ms: 7_000, via: PUSH, photos: 4, texts: { headline: 'Pick your colour', subline: 'Sand, sage, sky and stone' } },
      { scene: 'pd-price-reveal', ms: 3_400, via: FLASH, photos: 1, texts: { headline: 'Introductory price', price: '£35', was: '£45' } },
      END('Launch price ends Sunday', 'Your Brand', 'Shop now', 'yourbrand.com'),
    ]),
  film('promo-menu-special', 'Menu Special', 'Business Promos', 'ember',
    'A restaurant special: the dish, what is on the plate, the price, the booking.', [
      { scene: 'pd-spotlight', ms: 3_800, photos: 1, texts: { headline: 'This week’s special', subline: 'Slow-roasted lamb, from Friday' } },
      { scene: 'pd-callouts', ms: 4_000, via: FADE, photos: 1, texts: { headline: 'On the plate', point1: 'Seven-hour lamb', point2: 'Charred spring greens', point3: 'Mint and pomegranate' } },
      { scene: 'el-price-tag', ms: 3_000, via: FLASH, texts: { headline: 'Two courses', price: '£22', was: '£28' } },
      END('Book your table', 'Your Restaurant', 'Reserve', 'yourrestaurant.com'),
    ]),
  film('promo-property', 'Property Listing', 'Business Promos', 'bone',
    'A home for sale or to let: the rooms, the facts, every space, the price and a viewing.', [
      { scene: 'hero-rack-focus', ms: 6_000, photos: 5, texts: { headline: 'Just listed in Surbiton' } },
      { scene: 'pd-spec-sheet', ms: 3_600, via: WIPE, photos: 1, texts: { headline: 'Room to grow', spec1: '3 bedrooms, 2 bathrooms', spec2: 'South-facing garden', spec3: '8 minutes to the station' } },
      { scene: 'split-grid', ms: 7_000, via: PUSH, photos: 4, texts: { headline: 'Light in every room', caption: 'Viewings this week' } },
      END('Offers over £495,000', 'Your Agency', 'Book a viewing', 'youragency.co.uk'),
    ]),
  film('promo-grand-opening', 'Grand Opening', 'Business Promos', 'sunshine',
    'A shop or café opening: a first look inside, what you will find, the date, the directions.', [
      { scene: 'hero-lightbox', ms: 6_000, photos: 6, texts: { headline: 'Grand opening: a first look inside' } },
      { scene: 'el-chips', ms: 3_000, via: SCALE, texts: { headline: 'What you will find', chips: 'Fresh bread, Good coffee, Flowers, Local honey' } },
      { scene: 'el-date-card', ms: 3_000, via: UP, texts: { headline: 'Doors open', day: '12', month: 'DEC', subline: 'Saturday · 9am · Free coffee all day' } },
      END('Come and say hello', 'Your Shop', 'Get directions', 'yourshop.co.uk'),
    ]),
  film('promo-review-reel', 'Review Reel', 'Business Promos', 'linen',
    'Customers selling for you: the rating, their words and faces, one stand-out review, the shop.', [
      { scene: 'el-review-card', ms: 3_200, texts: { headline: '4.9 out of 5, from 2,000 reviews', name: 'Verified customers', stars: '★★★★★' } },
      { scene: 'biz-testimonials', ms: 6_000, via: PUSH, photos: 3, texts: { headline: 'In their words', quotes: 'Arrived the next day, beautifully wrapped. | I have ordered three more since. | Friendly, fast and worth every penny.', names: 'Chloe R., Leeds | Femi A., Lagos | Hannah P., Bristol' } },
      { scene: 'kinetic-quote', ms: 3_800, via: FADE, photos: 1, texts: { quote: 'The best thing I have bought all year, and I have told everyone.', attribution: '— Priya S., verified buyer' } },
      END('Join 2,000 happy customers', 'Your Brand', 'Shop now', 'yourbrand.com'),
    ]),
  film('promo-app-tour', 'App Feature Tour', 'Business Promos', 'cobalt',
    'An app in four beats: the problem, the screens, how it works, everything else it does.', [
      { scene: 'type-question-answer', ms: 2_800, texts: { headline: 'Splitting the bill is awkward', alt: 'Not any more.' } },
      { scene: 'biz-app-showcase', ms: 6_000, via: ZOOM, photos: 5, texts: { headline: 'Meet Halves' } },
      { scene: 'biz-how-it-works', ms: 4_400, via: PUSH, texts: { headline: 'Three taps', steps: 'Snap the receipt, Pick who owes, Get paid back', stepNumbers: '1' } },
      { scene: 'el-chips', ms: 3_000, via: SCALE, texts: { headline: 'Also handy for', chips: 'Group trips, Rent, Shared bills, Reminders' } },
      END('Download free today', 'Halves', 'Get the app', 'yourapp.com'),
    ]),
  film('promo-event-recap', 'Event Recap', 'Business Promos', 'navy',
    'After the event: the headcount, the day in photos, the speakers, a guest’s words, next year’s date.', [
      { scene: 'kinetic-counter', ms: 3_400, photos: 1, texts: { figure: '600', label: 'founders in one room', source: 'Growth Summit 2026, Lagos' } },
      { scene: 'mq-photo-wall', ms: 6_000, via: ZOOM, photos: 10, texts: { headline: 'What a day' } },
      { scene: 'biz-speakers', ms: 7_000, via: PUSH, photos: 4, texts: { headline: 'Thank you to our speakers', names: 'Amaka Obi, James Park, Laura King, Musa Bello' } },
      { scene: 'type-quote', ms: 3_400, via: FADE, texts: { headline: 'The most useful day I have spent all year.', subline: '— a summit guest' } },
      END('See you next year', 'Growth Summit', 'Early tickets', 'growthsummit.com'),
    ]),
];

/*
 * News Films (D-182): for whoever keeps people up to date — a company, a
 * school, a club, a council — the update, the week, the milestone.
 */
const NEWS_FILMS: readonly AdTemplate[] = [
  film('news-breaking', 'Breaking Update', 'News Films', 'midnight',
    'An update that cannot wait: the flag, the news with its photo, what it means, where to read more.', [
      { scene: 'el-ribbon-banner', ms: 2_800, texts: { headline: 'Just in', subline: 'An update for our customers' } },
      { scene: 'bp-corporate-update', ms: 4_400, via: WIPE, photos: 1, texts: { headline: 'Our Leeds office opens Monday', eyebrow: 'UPDATE · 7 DEC', subline: 'Forty new jobs and a home for our northern team', brand: 'Your Company', mark: 'Y', footer: 'yourcompany.com/news' } },
      { scene: 'el-checklist', ms: 3_400, via: UP, texts: { headline: 'What it means for you', item1: 'Faster delivery in the north', item2: 'Same-day support', item3: 'Nothing changes on your account' } },
      { scene: 'el-cta-button', ms: 3_000, via: ZOOM, texts: { headline: 'Read the full story', subline: 'On our news page', button: 'Read more' } },
    ]),
  film('news-weekly-roundup', 'Weekly Round-up', 'News Films', 'paper',
    'The week in one film: what happened when, five things you missed, the best photos, subscribe.', [
      { scene: 'bp-weekly-agenda', ms: 4_400, photos: 1, texts: { headline: 'This Week at Your Company', eyebrow: 'WEEK 49', day1: 'MON', item1: 'New website goes live', day2: 'WED', item2: 'Team volunteering day', day3: 'THU', item3: 'Results call at 2pm', day4: 'FRI', item4: 'Winter party', brand: 'Your Company', mark: 'Y', footer: 'yourcompany.com' } },
      { scene: 'tn-top-five', ms: 4_200, via: PUSH, photos: 1, texts: { headline: 'Five Things You Missed', eyebrow: 'ROUND-UP', item1: 'We planted 500 trees', item2: 'Two new starters', item3: 'Faster checkout', item4: 'An award for our app', item5: 'Cake on Friday', numbers: '1', brand: 'Your Company', mark: 'Y', footer: 'yourcompany.com' } },
      { scene: 'split-panels', ms: 7_000, via: FADE, photos: 3, texts: { headline: 'Best of the week', caption: 'From our teams across the country' } },
      { scene: 'el-cta-button', ms: 3_000, via: ZOOM, texts: { headline: 'Never miss a week', subline: 'The round-up, every Friday', button: 'Subscribe' } },
    ]),
  film('news-milestone', 'Milestone Reached', 'News Films', 'emerald',
    'A milestone: the number, the road to it, the people behind it, and thanks.', [
      { scene: 'bp-milestone', ms: 4_200, photos: 1, texts: { headline: 'We Reached 10,000 Members', eyebrow: 'MILESTONE', figure: '10,000', figureNote: 'members since we opened in 2021', brand: 'Your Club', mark: 'Y', footer: 'yourclub.org' } },
      { scene: 'tl-track', ms: 6_000, via: PUSH, photos: 5, texts: { headline: 'How we got here', milestones: '2021, 2022, 2023, 2024, 2026' } },
      { scene: 'biz-team', ms: 7_000, via: UP, photos: 6, texts: { headline: 'The people behind it', names: 'Ngozi, Tom, Aisha, Ben, Kemi, Sam' } },
      { scene: 'type-cross-dissolve', ms: 3_000, via: FADE, texts: { headline: 'Thank you', alt: 'Here is to the next 10,000' } },
    ]),
  film('news-results', 'Results in Brief', 'News Films', 'navy',
    'Results people will read: the headline figure, the year in three numbers, what customers said, the report.', [
      { scene: 'bp-quarter-results', ms: 4_200, photos: 1, texts: { headline: 'Our Year-End Results', eyebrow: '2026 RESULTS', figure: '+38%', figureNote: 'growth in sales on last year', brand: 'Your Company', mark: 'Y', footer: 'yourcompany.com/results' } },
      { scene: 'el-metric-cards', ms: 3_600, via: WIPE, texts: { headline: 'The year in three numbers', stat1: '£4.2m', label1: 'in sales', stat2: '61', label2: 'people on the team', stat3: '9', label3: 'new markets' } },
      { scene: 'kinetic-counter', ms: 3_400, via: UP, photos: 1, texts: { figure: '96%', label: 'of customers would recommend us', source: 'Customer survey, November 2026' } },
      { scene: 'el-cta-button', ms: 3_000, via: ZOOM, texts: { headline: 'Read the full report', subline: 'Out now on our website', button: 'Download' } },
    ]),
  film('news-welcome', 'Welcome Aboard', 'News Films', 'sky',
    'A new face to announce: who they are, where they come from, their words, and when to say hello.', [
      { scene: 'type-lower-third', ms: 3_600, photos: 1, texts: { headline: 'Kemi Adeyemi', subline: 'Our new Head of Partnerships' } },
      { scene: 'type-cascade-rise', ms: 3_000, via: UP, texts: { headline: 'Please welcome Kemi', subline: 'Ten years in retail, and now with us' } },
      { scene: 'kinetic-quote', ms: 3_800, via: FADE, photos: 1, texts: { quote: 'I could not be happier to join a team that cares this much about its customers.', attribution: '— Kemi Adeyemi' } },
      { scene: 'el-cta-button', ms: 3_000, via: ZOOM, texts: { headline: 'Say hello', subline: 'Kemi starts on Monday', button: 'Meet the team' } },
    ]),
];

export const AD_FILMS: readonly AdTemplate[] = [
  ...TEXT_STORIES, ...PRODUCT_FILMS, ...BUSINESS_PROMOS, ...SOCIAL_STORIES, ...BUSINESS_FILMS, ...NEWS_FILMS,
];
