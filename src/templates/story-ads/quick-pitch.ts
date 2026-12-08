import type { AdTemplate } from '../schema';

/**
 * Quick Pitch — five beats, seventeen seconds.
 *
 * Short on purpose: it was sized to the free tier's old 15-second cap (§1.2),
 * and since D-183 it gives its photos the calmer pace and still sits well
 * inside the 30-second cap, so a free user exports it whole at any pace.
 *
 * Every sub-template here supports all five aspects, which is what lets this be
 * the one ad that survives the aspect switcher untouched.
 *
 * Total: 17,000ms after overlaps.
 */
const template: AdTemplate = {
  kind: 'ad',
  id: 'quick-pitch',
  name: 'Quick Pitch',
  category: 'Story Ads',
  mode: 'motionAd',
  tier: 'free',
  isNew: true,
  supportedAspects: ['9:16', '4:5', '1:1', '4:3', '16:9'],
  defaultDurationMs: 17_000,
  minDurationMs: 5_000,
  maxDurationMs: 60_000,
  paletteId: 'tide',
  blurb: 'Five beats in seventeen seconds: the hook, the proof and the ask.',
  scenes: [
    {
      templateId: 'kinetic-statement',
      durationMs: 3_200,
      transitionIn: null,
      texts: { headline: 'You have fifteen seconds', footer: 'so does everyone else' },
      photoCount: 1,
    },
    {
      templateId: 'angle-fan',
      durationMs: 6_000,
      transitionIn: { kind: 'crossFade', durationMs: 700 },
      texts: { headline: 'Show the work, not the pitch' },
      photoCount: 5,
    },
    {
      templateId: 'kinetic-statement',
      durationMs: 3_000,
      transitionIn: { kind: 'push', durationMs: 700, direction: 'left' },
      texts: { headline: 'One idea per beat', footer: 'that is the whole trick' },
      photoCount: 1,
    },
    {
      templateId: 'depth-parallax',
      durationMs: 4_000,
      transitionIn: { kind: 'whiteFlash', durationMs: 600 },
      texts: { headline: 'Then get out of the way', caption: 'before they scroll' },
      photoCount: 3,
    },
    {
      templateId: 'kinetic-statement',
      durationMs: 3_500,
      transitionIn: { kind: 'crossFade', durationMs: 700 },
      texts: { headline: 'Your turn', footer: 'yourname.com' },
      photoCount: 1,
    },
  ],
};

export default template;
