import type { TemplateSummary } from './manifest';
import { purposeOf, type Purpose } from './purpose';

/**
 * Finding a design by what it is for (D-200).
 *
 * People search the library for the occasion in front of them: "birthday",
 * "wedding", "save the date", "sale". Names and categories describe how a
 * design moves, so those words found nothing. Every purpose now carries the
 * occasions it suits, and a design is found by its name, family, purpose,
 * line and those words.
 *
 * Tags sit on purposes, not on each of the 270-odd designs, so a new design
 * is searchable the moment it has a purpose, and the type below makes a new
 * purpose without words a build error. `TAGS_BY_ID` adds words for the few
 * designs whose subject is narrower than their group's.
 */

/** Days and moments a person shares photos of. */
const CELEBRATIONS = [
  'birthday', 'bday', 'party', 'celebration', 'celebrate', 'congratulations', 'congrats',
  'wedding', 'anniversary', 'engagement', 'proposal', 'valentine', 'love', 'couple', 'date night',
  'graduation', 'baby', 'newborn', 'baby shower', 'gender reveal', 'naming ceremony', 'christening', 'dedication',
  'retirement', 'reunion', 'housewarming', 'christmas', 'xmas', 'easter', 'eid', 'ramadan', 'diwali',
  'new year', 'holiday', 'festive', "mother's day", "father's day", 'family', 'friends', 'wishes', 'greeting',
] as const;

/** Looking back. */
const MEMORIES = [
  'memories', 'memory', 'recap', 'throwback', 'year in review', 'highlights', 'travel', 'trip', 'vacation',
  'holiday', 'journey', 'family', 'friends', 'kids', 'pets', 'photo dump', 'album', 'slideshow', 'tribute', 'memorial',
] as const;

/**
 * Things that happen on a day. A birthday or a wedding is left to the date
 * card and the countdown (`TAGS_BY_ID`): a webinar's speaker card is not one.
 */
const DATES = [
  'date', 'save the date', 'invitation', 'invite', 'rsvp', 'countdown', 'event', 'schedule', 'agenda',
  'concert', 'festival', 'conference', 'church', 'service', 'meetup',
  'opening', 'launch', 'deadline', 'coming soon', 'webinar', 'workshop', 'class',
] as const;

/** A short greeting over one photo. */
const GREETINGS = [
  'birthday', 'wedding', 'anniversary', 'congratulations', 'graduation', 'wishes', 'greeting', 'card',
  'shout out', 'thank you', 'christmas', 'new year', 'valentine',
] as const;

/** Where a film is posted. */
const PLATFORMS = ['reel', 'tiktok', 'instagram', 'story', 'shorts', 'youtube', 'facebook', 'video'] as const;

export const PURPOSE_TAGS: Readonly<Record<Purpose, readonly string[]>> = {
  // Image designs
  'Headlines & hooks': [
    'announcement', 'title', 'intro', 'hook', 'statement', 'typography', 'text', 'quote',
    'motivation', 'caption', 'flyer', 'poster', 'instagram', 'post', 'facebook',
  ],
  'Business posts': [
    'business', 'company', 'corporate', 'flyer', 'poster', 'promo', 'service', 'agency', 'small business',
    'linkedin', 'update', 'real estate', 'consultant', 'advert', 'ad', 'instagram', 'post', 'facebook',
  ],
  'Thumbnails & covers': [
    'youtube', 'thumbnail', 'cover', 'podcast', 'banner', 'header', 'channel', 'blog', 'episode', 'vlog', 'video',
  ],
  'Products': [
    'product', 'shop', 'store', 'ecommerce', 'catalogue', 'fashion', 'beauty', 'skincare', 'gadget', 'launch',
    'new arrival', 'showcase', 'menu', 'food', 'merch', 'sale', 'offer',
  ],
  'Sales & prices': [
    'sale', 'discount', 'offer', 'promo', 'price', 'pricing', 'deal', 'black friday', 'cyber monday', 'coupon',
    'clearance', 'christmas sale', 'shop',
  ],
  'Calls to action': [
    'call to action', 'cta', 'button', 'subscribe', 'follow', 'shop now', 'sign up', 'link in bio', 'book now',
    'order', 'contact', 'end card', 'outro',
  ],
  'Numbers & results': [
    'stats', 'statistics', 'numbers', 'metrics', 'results', 'report', 'growth', 'kpi', 'milestone', 'followers',
    'data', 'chart', 'progress', 'achievement',
  ],
  'Quotes & reviews': [
    'testimonial', 'review', 'quote', 'feedback', 'rating', 'stars', 'customer', 'motivation', 'inspiration',
    'verse', 'saying',
  ],
  'People & teams': [
    'team', 'staff', 'meet the team', 'employee', 'profile', 'introduction', 'speaker', 'hiring', 'welcome',
    'new hire', 'award', 'employee of the month', 'shout out', 'name', 'portrait', 'headshot',
  ],
  'Events & dates': [...DATES],
  'Lists & how it works': [
    'list', 'steps', 'how to', 'tips', 'tutorial', 'guide', 'checklist', 'agenda', 'menu', 'features', 'faq',
    'recipe', 'schedule', 'process',
  ],
  'Business & apps': [
    'app', 'software', 'saas', 'website', 'dashboard', 'tech', 'startup', 'demo', 'phone', 'mockup', 'launch',
    'pricing', 'webinar', 'team',
  ],
  'Before & after': [
    'before and after', 'transformation', 'makeover', 'renovation', 'glow up', 'fitness', 'weight loss',
    'comparison', 'compare', 'then and now', 'haircut', 'beauty', 'cleaning', 'construction',
  ],
  'Photo galleries': [...CELEBRATIONS, ...MEMORIES, 'gallery', 'collage', 'portfolio', 'photos'],
  'Photo stacks': [
    ...MEMORIES, 'birthday', 'wedding', 'anniversary', 'graduation', 'party', 'collage', 'scrapbook', 'polaroid',
    'photos', 'cards',
  ],
  '3D & depth': ['product', 'showcase', 'portfolio', 'travel', 'gallery', 'photos', 'real estate', 'architecture'],
  'Hero photos': [
    ...GREETINGS, 'portfolio', 'travel', 'fashion', 'real estate', 'property', 'cover', 'banner', 'portrait',
    'headshot', 'quote', 'photo',
  ],
  'Photo stories': [...CELEBRATIONS, ...MEMORIES, 'story', 'love story', 'photos'],
  'Moodboards': [
    'moodboard', 'mood board', 'fashion', 'style', 'inspiration', 'aesthetic', 'interior', 'design', 'brand',
    'wedding', 'beauty', 'outfit', 'portfolio', 'collage', 'lookbook',
  ],
  'Timelines & journeys': [
    'timeline', 'anniversary', 'wedding', 'love story', 'how we met', 'history', 'milestones', 'journey',
    'roadmap', 'growth', 'career', 'year in review', 'graduation', 'birthday', 'biography', 'company history',
    'then and now',
  ],
  // Video designs
  'Announcements': [
    'announcement', 'news', 'launch', 'reveal', 'coming soon', 'big news', 'engagement', 'pregnancy',
    'baby announcement', 'gender reveal', 'wedding', 'opening', 'grand opening', 'welcome',
  ],
  'News & updates': ['news', 'update', 'report', 'headline', 'breaking', 'newsletter', 'weekly', 'bulletin', 'roundup'],
  'Product launches & offers': [
    'launch', 'product', 'sale', 'offer', 'promo', 'discount', 'black friday', 'new arrival', 'ad', 'advert',
    'commercial', 'shop', 'app', ...PLATFORMS,
  ],
  'Shops, food & places': [
    'restaurant', 'cafe', 'food', 'menu', 'shop', 'store', 'salon', 'hotel', 'real estate', 'property', 'house',
    'gym', 'bakery', 'bar', 'venue', 'travel', 'location', 'opening',
  ],
  'Brand & company': [
    'brand', 'company', 'about us', 'mission', 'story', 'corporate', 'agency', 'values', 'startup', 'introduction',
    'business', 'ad', 'promo',
  ],
  'Customer stories & results': [
    'testimonial', 'review', 'case study', 'results', 'customer', 'success story', 'transformation', 'stats',
  ],
  'Hiring': ['hiring', 'job', 'vacancy', 'career', 'recruitment', "we're hiring", 'internship', 'join us', 'team'],
  'Events & webinars': [...DATES, 'seminar', 'summit', 'live'],
  'Thanks & celebrations': [...CELEBRATIONS, 'thank you', 'thanks', 'appreciation', 'milestone', 'award', 'followers'],
  'Recaps & memories': [...CELEBRATIONS, ...MEMORIES, ...PLATFORMS],
  'Lifestyle & looks': [
    'fashion', 'style', 'outfit', 'beauty', 'makeup', 'lookbook', 'fitness', 'travel', 'vlog', 'lifestyle', 'ootd',
    'hair', 'date night', 'wedding guest', 'day in the life', ...PLATFORMS,
  ],
  'Tips & how-to': ['tips', 'how to', 'tutorial', 'guide', 'steps', 'recipe', 'hack', 'advice', 'faq', 'explainer'],
};

/** Designs whose subject is narrower than their group's. */
const TAGS_BY_ID: Readonly<Record<string, readonly string[]>> = {
  'el-date-card': ['save the date', 'invitation', 'wedding', 'birthday', 'anniversary', 'party'],
  'el-countdown': ['countdown', 'new year', 'launch', 'wedding', 'birthday', 'party', 'coming soon'],
  'el-price-tag': ['sale', 'discount', 'black friday'],
  'el-review-card': ['testimonial', 'rating', 'stars'],
  'social-birthday': ['party', 'celebration', 'bday', 'wishes'],
  'social-wedding': ['anniversary', 'engagement', 'love', 'couple', 'save the date'],
  'social-travel-diary': ['holiday', 'vacation', 'trip'],
  'social-year-review': ['new year', 'anniversary', 'milestones'],
  'promo-property': ['real estate', 'house', 'apartment', 'home', 'listing'],
  'promo-menu-special': ['restaurant', 'food', 'dish', 'special'],
  'social-recipe': ['food', 'cooking', 'kitchen'],
  'social-fitness': ['gym', 'workout', 'training'],
};

/** Lower case, no apostrophes, and a plural `s` cut, so "weddings" meets "wedding". */
function stem(word: string): string {
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 0)
    .map(stem);
}

/** Small words that a person types but that find nothing on their own. */
const IGNORED = new Set(['a', 'an', 'the', 'and', 'for', 'of', 'my', 'our', 'to', 'with', 'in', 'on', 'or', 'your']);

const haystacks = new Map<string, readonly string[]>();

function haystackOf(template: TemplateSummary): readonly string[] {
  const cached = haystacks.get(template.id);
  if (cached) return cached;
  const purpose = purposeOf(template);
  const text = [
    template.name,
    template.category,
    purpose,
    template.blurb,
    ...PURPOSE_TAGS[purpose],
    ...(TAGS_BY_ID[template.id] ?? []),
  ].join(' ');
  const found = [...new Set(words(text))];
  haystacks.set(template.id, found);
  return found;
}

/** The words of a search that count. Empty means show everything. */
export function searchTerms(query: string): string[] {
  return words(query).filter((w) => !IGNORED.has(w));
}

/**
 * True when every word of the search starts a word the design is known by, so
 * "wed" finds weddings as it is typed and "date" does not find "update".
 */
export function matchesSearch(template: TemplateSummary, query: string): boolean {
  const terms = searchTerms(query);
  if (terms.length === 0) return true;
  const haystack = haystackOf(template);
  return terms.every((term) => haystack.some((word) => word.startsWith(term)));
}
