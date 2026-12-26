# DECISIONS

Every architectural choice, its reason, and what was rejected (§17).

Decisions that amend BUILD-SPEC.md say so explicitly. The spec remains the
contract; this file records where it has been deliberately changed and why.

---

## D-001 — `renderFrame` takes a `Ctx2D` union and an explicit `RenderRig`
**Amends §3A.** Approved 2026-09-18.

```ts
renderFrame(ctx: Ctx2D, project: Project, globalTimeMs: number, rig: RenderRig): void
```

Two changes to decision A:

1. `Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D`. The
   export path renders into an OffscreenCanvas in a worker (§11.7, §6.4), whose
   context is a different interface. Under `strict` with no `any`, the original
   signature made decision A and decision D mutually exclusive.
2. A fourth parameter carrying the scene-buffer pool and the layer/text caches.

**Why the rig is a parameter, not a module singleton:** export runs while the
preview is still mounted — the user watches a progress bar over a live editor.
Module-scope scene buffers would be written by both renderers at once and tear.
One rig per renderer makes that impossible by construction.

`renderFrame` remains deterministic — same `(project, time, rig contents)` gives
the same pixels — and still reads no React state and touches no DOM.

**Rejected:** module-level buffers with a mutex (complexity, and it serialises
export behind preview); a second renderer for export (the exact drift decision A
exists to prevent).

**Enforced by:** an eslint import boundary — `src/core`, `src/document`,
`src/templates` and `src/media` may not import React, Zustand or `src/ui`, and
may not reference `document` or `window`.

---

## D-002 — Mediabunny drives the encoders; we do not hand-roll WebCodecs
Approved 2026-09-18. Lands at M4.

Current Mediabunny is not only a muxer: `VideoSampleSource`, `CanvasSource` and
`AudioBufferSource` take a `VideoEncodingConfig`/`AudioEncodingConfig` and own
the `VideoEncoder`/`AudioEncoder` themselves.

Three parts of §11 get simpler as a result:
- §11.4's manual `i % (fps * 2)` keyframe modulo becomes `keyFrameInterval: 2`.
- §11.5's `encodeQueueSize` polling becomes `await source.add(...)` — the
  promise stays pending while the encoders are saturated, which *is* the
  backpressure.
- §11.6's `frame.close()` discipline is handled inside the source.

Codec strings are derived by Mediabunny from `codec: 'avc' | 'vp9'` plus the
resolution, rather than hardcoded — see D-003.

**Rejected:** hand-rolling both encoders and feeding `EncodedVideoPacketSource`.
More control, considerably more code and bug surface, and no capability we
currently need. Still available per-track if something turns out to be
unreachable through the source API.

---

## D-003 — Codec strings are derived, not hardcoded
**Corrects §11.2.**

`vp09.00.10.08` is VP9 profile 0 **level 1.0** — 256×144@30. 1080p needs level
4.0 (`vp09.00.40.08`), 1080p60 needs 4.1. `avc1.640028` is High@4.0, correct for
1080p30 but short for the 60fps option (`avc1.64002a`).

Rather than maintain a table, Mediabunny derives the full codec string from the
resolution and frame rate. `fullCodecString` is available if we ever need to
pin one exactly.

---

## D-004 — Transitions overlap their neighbours
**Fills a gap in §6.4.** Approved 2026-09-18.

A transition consumes `durationMs` from the end of the outgoing scene and the
start of the incoming one. Scene N starts `durationMs` before scene N−1 ends.

```
total = sum(scene durations) − sum(transition durations)
```

**Why:** during the overlap both scenes are inside their own valid local time
range — scene A at local 2750 of 3000, scene B at local 250. The alternative
("a transition inserts extra time") requires one scene to render past its own
duration, where it has no defined content, or to freeze on its last frame.

An overlap is clamped to half the shorter neighbour so the timeline cannot fold
over itself. A `cut` has zero overlap by definition.

This determines total project duration, so it also determines the §12 free-tier
15-second cap and the M5 timeline ruler.

**Implemented in:** `src/document/select/timeline.ts`, with tests.

---

## D-005 — `Keyframe.t` is milliseconds relative to the layer's `startMs`
**Fills a gap in §6.1.** Approved 2026-09-18.

Not normalised 0–1, not global. Relative-to-layer composes correctly with the
staggered repeaters in §6.1: a repeater shifts a layer's start without having to
rewrite every keyframe inside it.

---

## D-006 — Layers carry palette *roles*; colours resolve at draw time
**Amends §3B.** Approved 2026-09-18.

§3B memoises `build()` on `(template, inputs, aspect)`, but `SceneInputs`
contains `look` and `styleOverrides`. Following that literally means dragging a
colour picker rebuilds the template every frame — precisely what §16 forbids,
reached by obeying §3B.

So a `Paint` is either a literal colour or `{ kind: 'role', role }`, and
`resolvePaint` resolves it against the palette on each frame. Cosmetic edits
repaint without invalidating the build.

The same reasoning applies to §8.4's global speed multiplier: it is a time
remap applied before layers are evaluated, never baked into keyframes.

**Still to settle at M2:** the exact split between structural inputs (photo
count, text content, aspect — rebuild) and cosmetic ones (colour, size %,
opacity — repaint only), expressed as a `structureVersion` on the document so
the memo key is cheap to compute.

---

## D-007 — M2 thumbnails ship a WebP poster and a VP9 WebM loop; MP4 defers to M8
**Amends §7.** Approved 2026-09-18.

§7 requires `npm run thumbs` to emit a 2s MP4 per template at M2 — two
milestones before the encoder exists (M4). Playwright's bundled Chromium also
ships without proprietary codecs, so `VideoEncoder` with `avc1` fails there;
MP4 thumbnails need `channel: 'chrome'` against a real Chrome install.

M2 therefore emits the poster plus a VP9 WebM loop, which headless Chromium
encodes natively. MP4 thumbnails become an optional M8 step.

Playwright screenshots are PNG/JPEG only, so WebP posters need a converter
(`sharp`) as a devDependency.

Generated thumbnails are gitignored — they are build output, and 25 templates ×
(poster + loop) is not something to carry in the repository.

---

## D-008 — MaxMotion is its own git repository
Approved 2026-09-18.

`git rev-parse --show-toplevel` previously returned `/Users/adedayo` — the home
directory is under version control and this project was an untracked folder
inside it. §17 requires a commit per milestone, so `git init` was run here.

---

## D-009 — No runtime server in v1; build the capability seam instead
Approved 2026-09-18. **This is the load-bearing one.**
**Partly superseded by D-207:** the capability seam was removed and a server now exists; the browser-only renderer and export still hold.

Every operation some browsers cannot perform is a *capability* with providers
resolving in a fixed order:

```
native  →  local-wasm  →  remote
```

v1 registers native and local-wasm providers only. The remote provider is a stub
that always reports unavailable, so nothing in v1 ever requires the network and
§9's "nothing is uploaded" claim stays literally true.

**Why no server:**
- **The renderer cannot be offloaded — it *is* the preview.** Decision A has one
  render function serving both paths, and the preview must run in the browser.
  Moving export to a server duplicates the render path rather than removing it,
  which is the drift decision A exists to prevent.
- Once the two WASM providers below are in place, the population that cannot
  export locally is roughly Firefox for Android and pre-2022 browsers — and they
  still get real-time WebM via MediaRecorder (§11.9).
- Uploading ~30MB of photos and audio would often be *slower* than the local
  export it replaces.
- An open render endpoint is a free compute farm; rate limiting and realistically
  auth follow, pulling in everything §16 prohibits.

**What keeps the option open:** the M2 thumbnail job is already a headless-Chrome
render of the real app (D-012). Turning it into a render service later is
packaging work, not architecture work.

**Revisit if:** more than ~5–10% of exports fall back to MediaRecorder; share
links are wanted (hosting exists anyway then); exports beyond 60s or 4K; mobile
becomes a primary target; collaboration features.

**Implemented in:** `src/capabilities/`.

---

## D-010 — Ship `@mediabunny/aac-encoder`
**Narrow amendment to §16.** Approved 2026-09-18. Lands at M4.

Firefox has no AAC encoding in WebCodecs on any platform, and Safari 16.4–18.7
has no `AudioEncoder` at all (video-only WebCodecs; full support arrives in
Safari 26). So §11.2's `mp4a.40.2` works on Chrome/Edge and Safari 26+ only.

`@mediabunny/aac-encoder` is a size-optimised WASM build of FFmpeg's AAC
encoder, registered through Mediabunny's custom-coder API:

```ts
if (!(await canEncodeAudio('aac'))) registerAacEncoder();
```

§16 prohibits `ffmpeg.wasm`. This is not that — it is one encoder, not the whole
toolchain — and the rule's intent is "do not build the video pipeline on
ffmpeg.wasm", which this does not.

**Note:** Firefox *does* support Opus encoding, so a Firefox user already gets a
complete working WebM export with audio today. This closes the MP4 gap
specifically, not an inability to export.

**To verify at M4:** the package's bundle size (npm blocked the lookup). If it
is heavy it loads lazily on the MP4 path in browsers that need it, so the §14
cold-load budget is unaffected either way.

---

## D-011 — Ship `libheif-js`; HEIC decodes rather than erroring
**Amends §9.** Approved 2026-09-18. Lands at M3.

§9 says detect HEIC and fail with a clear message. iPhone photos are HEIC by
default, so users will hit this constantly.

Native support is roughly 30–35% of sessions: Safari always, Chrome on macOS and
Android, never Firefox, unreliable on Chrome for Windows/Linux. WASM libheif
decodes a 12MP image in 200–500ms in a worker.

Lazy-loaded only when a HEIC is actually dropped, so it never touches the §14
cold-load budget.

---

## D-012 — `gen-thumbs.ts` gets a clean project-in / bytes-out boundary
Approved 2026-09-18. Lands at M2.

Costs nothing now and is what makes D-009 reversible cheaply: the thumbnail job
loads the real app in headless Chrome and drives the real renderer, so it is
already a server renderer in everything but packaging.

---

## D-013 — Template schema splits; ad templates expand once
**Amends §7.** Approved 2026-09-18. Lands at M2.

§7 gives `Template` both a `build()` and, for Motion Ads, a `scenes:
SceneTemplateRef[]`. A multi-scene ad template has no `build()` of its own, so
the type is two incompatible things. It becomes a discriminated union:
`SceneTemplate` (has `build`) and `AdTemplate` (has `scenes`).

Picking an ad template expands it **once** into `Project.scenes`, with
`sourceAdTemplateId` recorded on the project for provenance. Scenes stay a flat
array exactly as §5 specifies.

**Rejected:** retaining the parent template as a live container so the whole ad
could be swapped with content preserved. Materially more complex, and content
mapping between differently-shaped ad templates is ill-defined.

---

## D-014 — Naming: `AnimatedProp` and `PropValues`
**Corrects §5/§6.1.**

§6.1 defines `AnimatedProp` (a union of property names); §5's `Overlay.transform`
is typed `Partial<AnimatedProps>` (plural, an object type) which is never
defined. Two types one character apart is a bug waiting to happen, so the object
type is `PropValues`.

---

## D-015 — TypeScript strictness beyond `strict`
Also enabled: `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
`noImplicitOverride`, `noImplicitReturns`, `noUnusedLocals/Parameters`.

`noUncheckedIndexedAccess` in particular earns its friction in a renderer that
indexes keyframe arrays constantly. §17's "no `any`, no `@ts-ignore`" holds;
anything the standard libs are missing gets declared in `src/types/globals.d.ts`
instead of cast away.

---

## D-016 — Quality tiers name the *short* edge
1080p is 1920×1080 landscape and 1080×1920 portrait; 4:5 is 1080×1350. Sizing
from the long edge instead would make a 9:16 export 608px wide, which is not
what anyone means by 1080p. All five aspects produce even dimensions at every
tier, because H.264 4:2:0 requires it.

**Known and bounded:** at small preview sizes the even-rounding means design
units can land at e.g. 1920.6 rather than exactly 1920 — a sub-pixel difference
between preview and export layout, well inside the M4 comparison threshold.
Correcting it would introduce a visible 1px letterbox, which is worse.

---

## D-017 — `?frozen=<ms>` renders a deterministic frame
M4's exit criterion is "matches the preview frame-for-frame", which is not
literally testable: the preview samples arbitrary wall-clock times, the export
samples `t = n/fps`, and main-thread versus worker text rasterisation differs
slightly in some browsers.

The operational form is: *the same `globalTimeMs` rendered through both paths
differs by under a perceptual threshold*. `?frozen=<ms>` is the hook that makes
that assertable. It also gives the visual regression suite stable baselines.

---

## D-018 — Entitlements export a plain function as well as a hook
**Clarifies §12.** `useEntitlements()` is a React hook, but §6.4 step 5 draws the
free-tier watermark inside the renderer, which cannot call a hook without
breaking D-001. So `getLimits(tier, mode)` is exported alongside it, and the
resolved `watermark` flag is threaded into the render call.

---

## D-019 — `Layer` is a discriminated union
**Refines §6.1.** M1.

§6.1 gives every layer `props: StaticProps`. Modelling that as a union
discriminated on `type` — `ShapeLayer | TextLayer | ImageLayer | …` — is the
same idea with the compiler checking it, so a text layer cannot carry an
image's crop rect and `drawLayer`'s switch is exhaustive by construction.
`StaticProps` survives as `Layer['props']` for continuity with the spec.

`AnimatedProps` (§5) becomes `PropValues` for the reason given in D-014.

---

## D-020 — Blur is a mip chain, not `ctx.filter`
M1.

`ctx.filter = 'blur(Npx)'` is not Baseline — Safari is the gap — and where it
exists it is slow enough that one blurred layer on an eight-photo template
would miss the 30fps budget by itself.

Instead the layer is drawn offscreen, halved repeatedly to the target scale,
then doubled repeatedly back up. Each step is a bilinear resample, so a chain
approximates a Gaussian closely.

**Rejected:** a single large downscale followed by one upscale. Cheaper and
visibly wrong — it leaves stepped, faceted edges on exactly the soft gradients
blur is normally used for. This was caught by eye during M1 and is the reason
the chain exists rather than the one-shot version.

---

## D-021 — Text reveals run on local time, not on `clipProgress`
**Fills a gap in §6.3.** M1.

§6.1 lists `clipProgress` as an animated prop and §6.3 lists the reveal modes,
but not how they connect. Staggered modes (`perWord`, `perChar`) need a genuine
per-item *time* offset; expressing that as a fraction of a normalised progress
value forces the template to do the conversion backwards and makes `staggerMs`
mean something different for every layer duration.

So a `Reveal` carries `startMs`, `durationMs` and `staggerMs`, all relative to
the layer's own start, consistent with D-005. `clipProgress` stays available as
a general-purpose animated clip.

---

## D-022 — Text is laid out at build time into glyph runs
M1, foreshadowed in the M0 spec review.

§6.3 requires a measurement cache because per-frame `measureText` is too slow.
The stronger reason is correctness: per-character positions **cannot** be
obtained by summing cached glyph widths, because kerning and letter spacing
mean the sum of the parts is not the width of the whole. Each character's
position is measured from a prefix, once, and every later frame transforms the
cached run.

Two consequences:
- `BuildContext` needs text measurement, which §7 does not mention. It has it.
- `letterSpacing` is applied through the context, not by hand, so `measureText`
  accounts for it. §8.2's percentage resolves to px as `fontSize × pct / 100`.

`layoutText` depends on a narrow `TextMeasureContext`, not a full `Ctx2D`, so
wrapping and indexing are unit-tested in Node against known glyph widths and
only rasterisation needs a browser.

---

## D-023 — Font *files* are deferred to M2; the §3E pipeline is in place now
M1.

§3E requires self-hosted WOFF2 through explicit `FontFace` objects, with both
paths blocked until they resolve. That machinery exists in
`src/fonts/registry.ts`. What it does not have is typefaces — *which* fonts ship
is a design decision belonging with the template designs at M2, not with the
render core.

Until then both roles resolve to system stacks, which are present by definition,
so nothing is drawn in an unintended fallback and §3E is not violated. Adding a
real face is one registry entry with a `url`; the measurement cache simply
re-keys, so nothing architectural changes.

**Open question for you at M2:** which typefaces. Two roles are needed —
headline and body.

---

## D-024 — §16's "never call build() in the render loop" is asserted, not trusted
M1.

`RenderStats.buildCount` counts actual `build()` invocations, and the Playwright
suite asserts it stays flat across 90+ frames and increments by exactly one when
the aspect changes.

This is the spec's most consequential performance rule and the easiest to
regress silently — a memo key that accidentally includes a per-frame value costs
the whole 16ms build budget sixty times a second while still looking correct.
A convention would not have caught it; a counter does.

---

## D-025 — Module-level scratch is allowed; module-level frame state is not
M1, clarifying D-001.

D-001 puts the scene buffers in the rig because they hold frame content across
the composite step, where two concurrent renderers would tear.

Scratch used entirely within one synchronous call — the blur surfaces, the
per-depth prop objects, the 1×1 measurement canvas — is different, and stays at
module scope. Rendering is synchronous and never re-enters, and preview and
export run in separate realms with separate module instances. The distinction is
"does it survive the call", not "is it mutable".

---

## D-026 — Typefaces: Archivo (headline) and Inter (body), both variable
Resolves D-023. Chosen on your instruction to pick.

**Archivo** for headlines. A grotesque with real presence at heavy weights,
which is what the display type in these templates needs — "MOTION IN THE
BROWSER" at 800 has to hold a frame. Less ubiquitous than the obvious
alternatives, so the product does not look like every other tool built this year.

**Inter** for body. Drawn for screen text at small sizes, which is exactly the
job: the subhead renders at ~28 design units and below. Its ubiquity matters
less for body copy — the headline is what carries identity.

Both are SIL OFL 1.1. The licence text ships beside the fonts in `public/fonts`,
as OFL requires.

**Both are variable, and that is not a stylistic choice.** §8.2 needs five
weights per family. Ten static files would cost roughly 300KB against §14's
~500KB cold-load budget. Two variable files cost 83KB and cover the whole
100–900 axis. Canvas honours weights on multiples of 100, which is precisely
what the inspector exposes, so nothing is lost.

**Subsets.** `latin` loads eagerly and blocks the first frame per §3E.
`latin-ext` is deferred — Inter's alone is 85KB, and nothing needs it until the
user can type (M3). Latin-1 already covers Western European accents.
`needsExtendedSubset()` and `loadExtendedSubsets()` are in place for M3 to wire
to the text inspector.

Measured cold load after this change: **145KB on the wire, ~0.72s at fast 3G**,
against a 2.5s budget.

These are *defaults*. §8.2 gives the user a font picker, so the registry is
expected to grow to six or so families at M3 — under the same variable-font rule.

---

## D-027 — Animated tracking never reaches the measurement cache key
M1. Found while wiring the real fonts in.

`letterSpacing` is an animated prop (§6.1) and also a measurement input. Putting
the resolved value into the text cache key meant every frame of a tracking
animation was a cache miss that re-laid out the whole string — defeating §6.3's
cache at precisely the point it exists for — and re-wrapped the text mid-animation.

So the run is measured once at the *static* spacing and the animated boost is
applied as a per-character offset at paint time, from the cached character
boxes. A line with no boost still draws in a single `fillText`; only genuinely
animated tracking pays for per-character drawing.

**The authoring rule this implies**, which templates have to follow: because
tracking no longer re-wraps, wrap at the *widest* tracking the animation
reaches and animate up to it, not past it. Otherwise lines grow beyond the
width they were wrapped for and overrun the safe area. The demo scene does this
— static spacing is the settled value and the boost runs from negative to zero.

Guarded by a Playwright assertion that the text cache does not grow while the
subhead's tracking animates.

---

## D-028 — Templates measure their type; they do not assume block heights
M1.

The demo scene originally assumed the headline and subhead block heights from
font size. The moment the real typefaces landed, the subhead wrapped to three
lines instead of two and overran the safe area.

How many lines a string wraps to is a property of the face, so templates measure
through `BuildContext.measure` and lay out from real heights. This is one reason
`BuildContext` carries text measurement at all (D-022), and it is cheap: it
happens inside `build()`, which is memoised.

---

## D-029 — The template glob is lazy; metadata is eager
M2.

§7 says templates are "auto-registered by a glob import". Done eagerly, all 25
v1 templates land in the initial bundle and spend §14's whole cold-load budget
before the editor draws anything.

So `import.meta.glob` runs with `eager: false` and each template's code is
fetched when it is first used. The library grid cannot wait on 25 dynamic
imports to render a card, so names, categories, tiers and thumbnails live in a
separate eager manifest.

That creates two sources of truth, which is the cost. `npm run lint:templates`
pays it back by asserting the manifest and the files on disk agree on every
field — drift fails the build rather than shipping a card that opens something
else.

---

## D-030 — Sample photos are synthesised, not photographed
M2. Flagged to you before starting; no objection raised.

§7's thumbnail job and §8.1's "Try sample photos" both need stock images.
Licensed photography would mean a licence to track and attribute, for pictures
that only ever stand in for the user's own.

`npm run samples` draws eight abstract compositions instead — layered geometry,
a horizon, a light source, fine lines and grain, all from a seeded PRNG so they
are reproducible. Deliberately structured rather than soft: the first pass was
gradient meshes, which read as blurred colour and told you nothing about how a
template crops or frames a real picture.

**Still open for you:** whether "Try sample photos" eventually ships real
photography. These do the job for template thumbnails; they are visibly not
photographs, which may or may not matter for the user-facing button at M3.

---

## D-031 — Build scripts inject page code as source, not as functions
M2. Cost about an hour, so it is written down.

`tsx` compiles the build scripts with esbuild, which has `keepNames` enabled and
rewrites functions to call a `__name()` helper. Playwright serialises a function
passed to `page.evaluate` and runs it in the browser, where that helper does not
exist — so anything beyond a trivial arrow fails with `__name is not defined`.

Both `gen-samples.ts` and `gen-thumbs.ts` therefore keep their page-side code in
a string and inject it with `addScriptTag` / `addInitScript`. It costs
type-checking inside those blocks, which is an acceptable trade for build
scripts. Small inline arrows passed to `evaluate` are fine and still used.

Worth knowing before writing any new Playwright-driven script in this repo.

---

## D-032 — Generated thumbnails and samples are committed
**Amends D-007.** M2.

D-007 gitignored thumbnails as build output. That was right in principle and
wrong in practice: the library grid loads them at runtime, so a fresh clone
would show broken images until someone ran a two-minute job that needs a dev
server up.

They are committed instead — twelve files, about 1MB. The churn in binary diffs
when a template's look changes is a smaller problem than an app that looks
broken on checkout. Revisit if CI ever generates them on the way to a deploy.

---

## D-033 — Templates declare their own poster frame
M2.

`npm run thumbs` originally grabbed every poster at a fixed 3.2s. Templates that
cycle — Card Stack deals a new photo every few seconds — got caught mid-
transition, and a poster showing a card halfway out of frame sells nothing.

`TemplateSummary.posterAtMs` lets a template name its own best instant, falling
back to 3.2s. Cheap, and it is the kind of thing that only shows up once you are
looking at all six posters side by side — which is exactly what the thumbnail
pipeline is for.

---

## D-034 — Draw order is fixed at build time, so rotating depth needs slot layers
M3, found while fixing Card Stack.

The renderer draws layers in the order a template emits them. That order is
fixed when `build()` runs, which means a template whose **z-order changes over
time** cannot be expressed by emitting one layer per object.

Card Stack hit this directly: cards cycle, so the card on top this turn is at
the back two turns later. One layer per photo rendered correctly for one turn in
four and painted rear cards over the front one for the rest — a bug that looked
like a spacing problem and was not.

The fix is to invert the mapping: **layers are slots, photos cycle through
them.** Each slot has a fixed depth and therefore a fixed position in the draw
order; a photo appears in a slot only during the turn it occupies it, using the
layer's own time window. Cost is one layer per (slot, photo) pair — 64 at the
eight-photo maximum, and layers outside their window cost a comparison each.

**Rejected:** adding a `z` animated prop and sorting layers per frame. §6.4 does
mention z-ordering for overlays, so it is not foreign to the model, but sorting
every layer every frame to serve one template is the kind of renderer
special-casing §3B warns about. The slot formulation stays inside the existing
architecture and is the standard way carousels are built.

Worth knowing before writing any template with a carousel, a shuffle or
anything else where objects pass in front of each other.

---

## D-035 — The logo is a settings object, not a MediaRef
**Amends §5.** M3.

§5 types `SceneInputs.logo` as `MediaRef | null`, but §8.3 gives the inspector
size, placement, opacity and a lockup with its own text. None of that fits in a
bare reference.

`LogoSettings` carries them. The alternative was smuggling them into
`styleOverrides`, which is for *text* style and would have made the
structural/cosmetic split (D-006) incoherent — logo placement is structural,
logo opacity is not, and both would have sat in the same bag.

---

## D-036 — Undo coalescing is keyed, and sealed on blur rather than keyup
M3.

A slider drag fires an action per pointer move. One undo entry per frame makes
⌘Z useless, so actions carry a `coalesceKey` and consecutive commits sharing one
replace the previous entry rather than stacking. The key includes the target, so
dragging photo 2's size and then photo 3's gives two entries rather than one.

The run is sealed on **blur**, not on keyup. Sealing per keystroke gave keyboard
users ten undo steps for an adjustment that gives mouse users one — caught by a
test that pressed the arrow key ten times and then found a single undo did not
return to the start.

Selection, the open tab, the playhead and favourites are all excluded from the
history. Nobody wants ⌘Z to reopen a panel or un-favourite a template.

---

## D-037 — Background and logo are shared, not per-template
M3.

§8.4's background treatment and §8.3's logo are *user* controls, so they have to
behave identically in every template — "Blurred photo" doing something slightly
different in each one is the kind of inconsistency that makes an editor feel
unreliable. `_shared/chrome.ts` owns both; templates call
`backgroundLayer(inputs, ctx)` and spread `logoLayers(inputs, ctx)`.

Grain and vignette are different: they apply to the finished frame rather than
to a layer, so they live in the compositor as a post pass (`postFx.ts`) and no
template can opt out of them by forgetting.

The grain tile is generated once and repeated with a per-frame *offset*.
Generating noise per frame would mean writing a megapixel of random bytes sixty
times a second, which costs more than the rest of the renderer combined.

---

## D-038 — HEIC decodes in two stages: browser first, WASM only if it refuses
Implements D-011. M3.

`createImageBitmap` is tried first. Safari always decodes HEIC and Chrome does
on macOS and Android, because both delegate to the system codec — roughly a
third of sessions, for free. Only when that throws does the ~2MB libheif WASM
bundle load, behind a dynamic import.

So the module never touches §14's cold-load path and never loads at all for a
user who does not drop a HEIC on a browser that cannot read one. Measured: the
entry chunk grew 0.36KB gzipped, and libheif is its own 697KB chunk.

The decoded PNG replaces the original blob in the media store. A HEIC blob is
useless to everything downstream — including the export worker's re-decode
(§9) — so keeping it would just mean decoding twice.

**Testing note worth keeping.** The first end-to-end test passed on macOS
because Chromium handled HEIC natively, so the WASM path — the one that
actually matters, since the browsers needing it are Firefox and Chrome on
Windows and Linux — was never exercised. The suite now also runs with
`createImageBitmap` stubbed to refuse HEIC, and asserts that the libheif module
was genuinely fetched. A green test that silently skips the branch it claims to
cover is worse than no test.

---

## D-039 — Export confirmed against the M0 research; no API drift
M4, partial.

The M0 research predicted Mediabunny's current shape and it held exactly:

- `CanvasSource` accepts `OffscreenCanvas`, so the worker path works.
- `keyFrameInterval` defaults to 2 seconds — §11.4's manual
  `i % (fps * 2)` modulo is unnecessary.
- `add()` returns a promise that stays pending while the encoder is saturated,
  so awaiting it *is* §11.5's backpressure. There is no `encodeQueueSize` to
  poll and no `VideoFrame` to leak (§11.6), because the source owns and closes
  its own.

Measured on this machine: a 10-second 1080×1920 MP4 in **3.0 seconds**, 11.7MB.
§14 budgets 45s for 30s at 1080p30; extrapolating, that is roughly 9s. Verified
by decoding the result in a video element — `ftypisom…avc1`, 1080×1920, exactly
10.00s, and a frame seeked from 4.0s is 99.6% non-black. WebM likewise: valid
EBML, same dimensions and duration.

**Not yet done in M4:** the MediaRecorder fallback (§11.9) and the
frame-for-frame preview/export comparison that is the milestone's actual exit
criterion. Both are written up as outstanding rather than quietly skipped.

---

## D-040 — "Matches the preview frame-for-frame" is a perceptual threshold
M4. Resolves D-017's open question with a measurement.

§15's M4 criterion cannot be asserted literally. The preview samples arbitrary
wall-clock times while the export samples `t = n/fps`, and a lossy codec never
returns the bytes it was given. The operational form is: **the same
`globalTimeMs` rendered through both paths differs by under a perceptual
threshold.**

`?frozen=<ms>` parks the preview at an exact time and `?thumb=1080` pins its
backing store to the export resolution, so the two frames compare without an
intervening resample.

**Measured: mean absolute error 1.81/255 per channel — 0.7% — and the best
match is at offset 0ms**, meaning the export's frame at t=4000 *is* the
preview's frame at t=4000, not a neighbour. That residual is H.264 compression
plus the sampling downscale, and nothing else.

The threshold is set at 10/255: 5.5× headroom over the observed value, which is
loose enough to survive codec and bitrate variation and tight enough that a real
divergence — a missing layer, a fallback font, a wrong palette, all of which
cost tens of units — fails it.

---

## D-041 — The codec probe gates the offline path only
M4. A bug the fallback's first test caught immediately.

The export dialog disabled its own button when `canEncodeVideo` reported a
format unavailable. Correct for the offline path — and it made the
MediaRecorder fallback **unreachable**, because without WebCodecs the probe
reports *every* format unavailable, which is exactly the situation the fallback
exists for.

The probe now gates only when the offline path is actually in use. In fallback
mode the format selector is hidden too, since §11.9 is WebM regardless.

This is the second time in two milestones that forcing a fallback to run found a
bug that a green test suite had not (see D-038's HEIC note). Fallback paths are
by definition the ones the development machine never takes, so they have to be
forced deliberately or they are not tested at all.

---

## D-042 — Export tests run serially, in their own Playwright project
M4.

Each export test encodes a 1080p clip, which is genuinely CPU-bound. Run six
in parallel alongside the rest of the suite and the machine saturates — load
average hit 54 on this one — at which point unrelated timing assertions start
failing and the run took ten minutes.

The export spec is therefore its own project with `fullyParallel: false`, and
export tests get a 150s budget. Serial costs about ninety seconds and makes
every result mean something.

Worth remembering when adding the audio export tests at M6: they will be just
as expensive.

---

## D-043 — Transition functions take a fifth options argument
**Amends §6.4.** M5.

§6.4 specifies `(ctxOut, bufA, bufB, progress) => void`. Three of the seven
transitions cannot be written against that signature:

- `push` and `wipe` need a **direction**, which §5 already stores on the
  `Transition` and which is meaningless to the other five.
- `zoomBlur` needs a **scratch surface**. It accumulates several scaled copies
  of each buffer, and a composite that reads its own target mid-pass produces
  garbage on some drivers. `BufferPool` has held a third buffer since M1 for
  exactly this, anticipated in its own comment.

The extras arrive in a fifth argument — `{ size, direction, scratch }` — rather
than in module state, so the functions stay pure and the preview and the export
can run two different transitions at the same instant without interfering.

`size` is in **pixels**, not design units: a composite is a pixel operation, and
scaling it would resample an already-rendered frame for nothing.

**Rejected:** a factory per transition returning a four-argument closure (the
same data, one more indirection); module-level scratch (breaks D-001's
concurrency guarantee for the sake of one parameter).

---

## D-044 — An overlay's `transform` is normalised, and `wipeIn` uses `clipProgress`
M5. Fills in two things §5 leaves open.

**Placement.** §5 types an overlay's placement as `Partial<AnimatedProps>` —
a set of numbers with no units. Read literally, `x` would be design units, and
an overlay placed at 9:16 would hang off the edge of the same project at 16:9.
§1.3 requires switching aspect to *re-lay-out*, not to crop, so:

```
x, y            normalised 0–1 within the design box, default centre
scaleX, scaleY  multiply the overlay's nominal size, not the frame
rotation        degrees
opacity         0–1, multiplied into whatever the enter/exit preset does
```

A photo overlay's nominal size is 34% of the frame's short edge; a text
overlay's is 6.2%, scaled by its own `sizePct`.

**wipeIn.** Five of the six presets in §5 are transforms and compose by adding
keyframes. `wipeIn` is not: the content has to stay still while a window over it
opens. That is what §6.1 named `clipProgress` for, and until now nothing read
it. `MaskProps` gains `clipFrom: Direction`, and a mask with one clips to a
fraction of its box. The overlay wraps its content in that mask instead of
animating the content's own scale — which would be a squash, not a wipe.

**Overlay layers are memoised separately from scene layers.** The cache key
excludes `startMs`, so dragging a clip along the timeline moves *when* it draws
without rebuilding *what* it draws, and excludes the palette, because overlay
colours resolve at draw time through Paint roles like everything else (D-006).

---

## D-045 — Inspector edits carry an `ActionScope`
M5.

The four inspector tabs edit "the current scene". Showcase has one, so M0–M4
hard-coded index 0. A Motion Ad has eight, and *which* one is selected is
editor state: it must not be undoable, must not be saved, and cannot live in
the document.

Nor can it live in the action — `setGrain(0.4)` is created by a slider that has
no idea which scene is selected. So `Action.apply` takes a second argument:

```ts
apply(project: Project, scope: ActionScope): Project
```

The store supplies it at dispatch, which is the one place that knows both the
document and the selection. Every existing action kept its signature; only the
four plumbing helpers changed.

The dispatcher also suffixes the coalescing key with the scene index, so
dragging the same slider on two different scenes is two undo steps rather than
one merged one.

**Rejected:** a `selectedScene` field on the document (undo would step through
selection changes, and autosave would persist a cursor); an extra parameter on
every action factory (forty call sites, all passing the same value).

---

## D-046 — Ad templates expand asynchronously, and `?frozen` re-seeks
M5. Two halves of one problem.

An ad template has no `build()` (D-013), so its id must never reach a scene: the
renderer would throw rather than draw a blank frame. `setTemplate` therefore
loads the template *first* and only then dispatches — `applyAdTemplate` for an
ad, `setTemplate` for a scene template. There is no window in which the document
is invalid. `?template=<ad-id>` opens on the placeholder and expands on mount
for the same reason.

The consequence caught a real bug. A project's duration changes *after* the
first paint for every Motion Ad — ten seconds of placeholder, then thirty once
the ad expands — and `PreviewClock.seek` clamps to the current duration. So
`?frozen=10500` parked at 10,000 and rendered the wrong frame, silently. The
frozen hook now re-seeks whenever the duration changes.

That hook is what D-017 and D-040 rest on: `npm run thumbs` and every visual
test read frames through it. A silent clamp there would have made the thumbnail
job and the M5 suite agree with each other about the wrong picture.

---

## D-047 — `SceneTemplateRef` carries seed copy and a photo count
**Extends §7.** M5.

§7 gives a Motion Ad's scene refs three fields: template, duration, transition.
Expanded from those alone, an eight-beat ad is the same placeholder headline
eight times, which reads as a bug rather than as a template.

Two optional fields are added:

- `texts` — seed copy per beat, keyed by the sub-template's own slot ids.
- `photoCount` — how many photo slots this beat fills. A "hero shot" beat and a
  "grid of six" beat are frequently the same template at different counts.

`lint:templates` checks both against the referenced template: unknown slot ids
and out-of-range counts fail the build, as do durations outside the
sub-template's own bounds, aspects the sub-template does not support, and
transitions longer than half of their shorter neighbour — that last one being
the point at which D-004's overlap clamp would silently make the rendered
length disagree with the advertised one.

Photos are dealt from a moving cursor across the pool rather than restarting at
each beat, because consecutive beats showing the same photograph is the single
thing that makes an auto-filled ad look broken.

---

## D-048 — The export Playwright project depends on the app project
**Amends D-042.** M5.

D-042 gave the export spec its own project with `fullyParallel: false`. That
serialises tests *within* the project, but Playwright still schedules the two
projects into one worker pool — so a 1080p encode ran alongside five app
workers.

With 10-second clips that was survivable. M5's thirty-second eight-scene export
went from **20 seconds alone to over two minutes under that load**, and timed
out. Raising the budget would have hidden a real contention problem behind a
bigger number.

`dependencies: ['app']` makes the two phases disjoint. The full suite runs in
**2.7 minutes, down from 4.4** — serialising the phases is faster than letting
them fight, because neither half was getting the cores it needed.

---

## D-049 — The sample set is real photography
**Supersedes D-030.** Approved 2026-09-19.

D-030 chose synthesised abstract compositions for §8.1's "Try sample photos",
reasoning that stock photography meant a licence to track and attribute for
something that only ever stands in for the user's own pictures. The aesthetic
half of that argument did not survive contact with the product: template
posters made of gradients sell a template as a diagram, and a photo-to-motion
editor whose library contains no photographs is not making its own case.

The licensing half was real, and is settled a different way. The eight images
were generated by the project owner with their own tool, so there is no third
party to attribute and no licence to track. Provenance, the prompts and the
constraints a replacement has to meet are recorded in
`assets/samples/PROVENANCE.md`.

This does not touch §16's ban on generative AI, which is about features in the
product. Motion Studio generates nothing at runtime; an asset in the repository
has the same standing however it was made.

**Consequences worth recording:**

- **Sources live outside `public/`.** Everything under `public/` is served in
  dev *and* copied into the production bundle. 2.8MB of originals that nothing
  fetches would be a straight tax on §14's cold-load budget, so they sit in
  `assets/samples/` and `npm run samples` writes only the derived WebP.
- **`npm run samples` changed from a generator to an optimiser.** It still
  drives headless Chromium rather than taking an image library, for the reason
  §4 fixes the dependency list. It now fails if a name in `SAMPLE_NAMES` has no
  source file, or if the folder holds a file no name claims — the set and the
  code are not allowed to drift.
- **Quality is 0.75, not 0.82.** Checked against the two images that break
  first: `dune`, whose smooth sky gradient bands before anything else, and
  `slate`, which is fine fracture detail edge to edge. No visible difference,
  1.16MB across the set instead of 1.6MB.
- **The app now loads only the samples a document references.** Photographs are
  an order of magnitude heavier than the gradients they replace. A fresh
  Showcase project shows four of the eight, and fetching the other four against
  the chance someone presses "Try sample photos" is half a megabyte spent on a
  maybe. An ad expands to reference all eight and the effect runs again for the
  four that are new.

**What the set has to satisfy**, and why replacing one is not just a matter of
taste: a calm lower third (`kinetic-statement` puts a headline there), survival
of a centre crop to all five aspects (`fit: 'cover'` plus the frame-ratio
control), legibility at ~250px (`angle-fan` shows eight at once), and a low-key
grade (the default palette is `#0c0c11`).

---

## D-050 — The media store notifies; the inspector subscribes
M5, found while landing D-049.

`MediaStore` has carried a `revision` counter since M3, commented *"bumped on
every change, so callers can tell when a redraw is warranted"*. Nothing ever
read it. The mechanism was designed and never wired up.

The artboard did not need it — it repaints every animation frame and picks up
whatever is in the store. The **inspector** did: it renders once, decoded
bitmaps land in a `Map`, and React has no way to see that. Its photo tiles kept
whatever they had at first paint, which was nothing.

This was invisible for two milestones because the sample set was eight ~95KB
synthesised gradients fetched from a local dev server — the decode reliably won
the race. Real photographs at up to 312KB reliably lose it.

The store now keeps a listener set and notifies on every mutation;
`useMediaRevision()` wraps it in `useSyncExternalStore` for the three places
that read media during render (photo tiles, the logo preview, the overlay
source list). `subscribe` and `getRevision` are bound fields rather than
methods, because `useSyncExternalStore` compares the subscribe function by
identity and would resubscribe on every render otherwise. No React inside
`src/media` — D-001's eslint boundary still holds; the hook lives in the UI
layer.

**Worth recording about the test:** without the fix it fails at **three of four
tiles**, not zero. React re-renders for unrelated reasons and happens to pick up
whatever has decoded by then. A test that checked only the first tile would
have passed against the bug, which is presumably how it survived M3 and M4 —
so the assertion counts every tile.

---

## D-051 — Custom media: Mediabunny reads, a ring buffer bridges, export awaits
Completes §15's M5 row. Approved 2026-09-19.

M5 shipped with "add photo/text/custom media" two-thirds done. The overlay
kind, the `video` layer, `drawVideo` and a Pro-gated **+ Media** button all
existed; `MediaStore.getVideoFrame` returned `null` unconditionally and the
uploader accepted images only. A Pro user pressing the button got an overlay
that drew a grey rectangle forever. It was invisible because §12's dev toggle
did not exist either, so nobody could reach the Pro path at all — a gap hidden
behind a second gap.

**Mediabunny reads as well as writes.** §9 says "decode via `VideoDecoder`",
but feeding a decoder means demuxing the container first, §16 rules out
`ffmpeg.wasm`, and an MP4 demuxer is not code this project should own. The
symmetric decision to D-002: `Input` + `BlobSource` + `VideoSampleSink`.
`getSample(t)` is documented to return the last sample whose start timestamp is
≤ t — precisely §9's "frame nearest the requested timestamp". Verified against
the installed 1.58.1 typings, not from memory (§17).

**A ring buffer, because `renderFrame` cannot await.** §3A makes the render
synchronous and decoding is not, so the buffer is filled *ahead* of the draw by
whoever owns the clock. `videoDemands(project, t)` is a pure function from an
instant to the decode work it implies, which keeps the renderer free of side
effects while still never missing a frame. Twelve frames, ~0.4s at 30fps —
§9's "small ring buffer", and a cache miss draws the placeholder rather than
stalling the editor.

**The two clocks differ, deliberately.** Preview calls `prefetchVideo` and does
not wait: a stale frame for one animation frame after a seek is better than
dropping the whole editor to the decoder's pace. Export *awaits* it before
every frame, because a missing frame there is baked into the file, and an
export that quietly substitutes a placeholder is exactly the silent wrongness
§16 exists to prevent.

A frame more than 400ms behind the request is treated as a miss. Without that,
a large seek shows whatever the ring still holds — a frame from a completely
different part of the clip — until the fill lands, and the wrong picture is
worse than no picture.

**Looping.** A clip shorter than its overlay repeats. The common case is a
two-second texture under a ten-second beat, and holding the last frame for
eight seconds reads as a stall rather than as a decision.

**Two bugs fixed on the way in:**

- **+ Media** minted an overlay pointing at `media.ids()[0]`, which on any
  ordinary project is a *photograph*. It now opens a file picker and creates
  the overlay only once a clip has actually decoded — a video is not something
  the editor can invent a default for. The overlay panel's source list is
  likewise filtered to the overlay's own kind.
- The template glob `./*/*.ts` matched `_shared` and `_demo`, so
  `knownTemplateIds()` reported `chrome`, `look`, `photo`, `text` and
  `demoScene` as templates. Harmless — nothing looked them up — but it made
  every "unknown template" message misleading about what was available.

**§12's dev toggle exists now**, because the Pro paths cannot be tested without
it. That is the switch only; the inline upsell and the free-tier watermark
remain M7.

**On the test fixture.** `npm run fixtures` builds four one-second bands of
flat colour. The shape is the point: it lets the tests assert *which* frame is
on screen at a given instant, not merely that something drew. A ring buffer
serving whatever it decoded first passes the weak version of that test and
fails this one.

---

## D-052 — One audio graph, two contexts
M6. The audio counterpart of §3A.

§10 asks for two things that could easily have been written twice: a live
preview scheduling `AudioBufferSourceNode`s, and an export that "renders the
mixed audio offline into a single `AudioBuffer`". Two implementations of trim,
gain and fades is two chances for the exported mix to differ from the one the
editor played — the exact failure decision A exists to prevent on the video
side.

So `scheduleClips(ctx, destination, …)` takes a `BaseAudioContext`, which is
the shared supertype of `AudioContext` and `OfflineAudioContext`. Preview hands
it a live one; the export mixdown hands it an offline one. Neither knows which.

Underneath it, `envelope.ts` is pure arithmetic with no Web Audio at all —
`gainAt`, `resolvedFades`, `envelopeFrom` — so the rules can be pinned down in
unit tests that need no browser on either side.

Two details worth recording:

- **Overlapping fades are scaled, not truncated.** A two-second clip with a
  two-second fade in and a one-second fade out is something a user will drag
  into being. Truncating makes one of them vanish; splitting the available
  time in proportion keeps both audible, which is the only reading that
  respects what was asked for.
- **`envelopeFrom` carries the gain already in effect.** Playback rarely starts
  at a clip's beginning. A clip entered halfway through its fade-in has to
  resume at the level it had reached, or the fade audibly restarts.

---

## D-053 — The mix is rendered on the main thread and crosses as PCM
**Amends §10.** M6.

§10 says to render the mix offline and encode it; §11.7 puts the export in a
worker. Those two cannot both happen in the same place: **Web Audio does not
exist in a worker.** Measured, not assumed — inside a `DedicatedWorkerGlobalScope`,
`OfflineAudioContext` and `AudioContext` are both `undefined`, while
`AudioEncoder` and `AudioData` are present.

So the work is split along the line the platform draws:

- the **main thread** renders the mix through an `OfflineAudioContext`, using
  the same graph the preview plays (D-052);
- the resulting channels are **transferred** to the worker as `Float32Array`s,
  not copied — a three-minute stereo mix is about 70MB and structured-cloning
  it would briefly double that;
- the **worker** builds `AudioSample`s from raw `AudioSampleInit` and hands
  them to Mediabunny, which owns the encoder exactly as it owns the video one
  (D-002).

Audio source blobs are therefore *not* in the worker's media payload. It
receives a finished mix, not something to decode.

The mix is cut to the **video's** duration rather than the music's. Otherwise a
long track would silently change the file's length, and the muxer would be
holding two tracks that disagree about when the piece ends.

---

## D-054 — The audio clock is the clock
M6. How §10's drift budget is actually met.

§10: *"Preview playback uses `AudioBufferSourceNode` scheduled against the same
clock as the visual preview. Drift over a 60s preview must stay under one
frame."*

Accumulating `performance.now()` deltas cannot meet that. An audio device runs
on its own crystal and the two disagree by tens of milliseconds a minute —
every one of them visible as the picture sliding against the beat.

Rather than keeping two clocks in step, there is one. While audio is sounding,
`AudioEngine.currentProjectMs()` reports where the device has actually reached
and `PreviewClock` simply reads it; the visual frame is drawn for whatever time
the audio says it is. Drift is then not small, it is **structurally absent** —
there is nothing left to drift against. With no audio the clock falls straight
back to wall time, which is what Showcase mode and every silent project use.

`PreviewClock` gained a transport subscription for this. Web Audio cannot move
a source once it has started, so every play, pause and seek tears the graph
down and reschedules; polling for those at the readout's 12–20Hz would put a
visible stutter on every scrub.

**A bug this design did not prevent, and how it surfaced:** the first version
wrote the entire mix to the muxer before the video loop began. WebM accepted
it; **MP4 deadlocked** — an interleaved container will not let one track run
arbitrarily far ahead, so `add()` blocked waiting for video frames that had not
been produced yet. The export timed out at 140 seconds. Feeding the audio
alongside the video, two seconds ahead, brought it to 14.7. Worth remembering
that "it worked in one format" is not evidence about the other.

---

## D-055 — The timeline lane spans content; music gets move, trim and slip
M6, after the first version of the music track proved unusable on the ordinary
case: a track longer than the piece it scores.

**The lane was sized to the video.** Clip positions were percentages of
`totalDurationMs`, and `msToPct` clamps at 100%, so a four-minute track on a
fifteen-second ad drew as a full-width bar with its far edge *off the end of
the timeline*. It could not be trimmed, slipped or even seen. The only way to
shorten it was to not have imported it.

The lane now spans `timelineSpanMs` — the larger of the video and the audio —
with everything past the end of the video dimmed behind a dashed marker. That
also makes D-053 visible: the exported mix is cut to the video, and now the
part that will be cut is on screen rather than implied.

Two lengths, kept distinct, because conflating them was the bug:

| | |
|---|---|
| `totalDurationMs` | what renders and exports; what the playhead can reach |
| `timelineSpanMs` | what the lane has to *show* |

The scrub control reports the **video's** length as its `aria-valuemax`: the
lane may run on, but the playhead cannot, and promising reachable time that is
not would be a lie to anyone driving it from the keyboard.

**Three gestures, because trim alone cannot express the thing people want.**
Trim only shortens from the ends, so reaching a chorus ninety seconds into a
track means cutting away the ninety seconds before it — which also moves the
clip. The missing gesture is *slip*:

- **drag the body** → move on the timeline
- **drag an edge** → trim, holding the audio under the cursor still
- **⌥ + drag** → slip: change which section plays, clip stays put
- **⇧** → bypass snapping

Plus **Fit to video** and **Use all** in the inspector, because the common case
deserves one click, and a readout of the section in clock time — `0:12 – 0:27
of 3:40` — since the only other indication of where you are in a long track is
the shape of a waveform, which nobody can read.

A move is clamped against the **video**, not the lane. Clamping to the lane was
circular: the clip could never be dragged past an end that only moved because
the clip had.

**Two bugs found while building it**, both by tests written for something else:

- `trimAudioStart` computed a clamped window and wrote back only the *start*.
  Dragging the left edge far enough right left `trimStart` beyond `trimEnd` — a
  window whose duration computes to zero, so the music silently vanished
  instead of stopping at its minimum length. Both edges are written now.
- The first left-edge trim dispatched **two** actions, a trim and a move, with
  *different* coalesce keys. `commit` only merges with the entry immediately
  before it, so alternating keys meant every pointermove pushed its own undo
  entry: one drag could push a hundred and evict the user's real history off
  the end of `MAX_HISTORY`. Each gesture is one action carrying one key.

**On §12's Pro gate.** Custom media stays Pro, exactly as specified. What
changed is that `+ Media` no longer sits disabled doing nothing when clicked —
a control with no way to discover why it is inert reads as broken software. It
now carries a PRO badge, explains itself on click, and offers the dev switch
§12 already calls for. The inline upsell proper is still M7's.

---

## D-056 — Music is addressed absolutely, cut freely, and loops with the picture
M6, after the first cut of the music track was reported unusable. Three
separate faults, and the first was the serious one.

**The music did not loop.** Web Audio sources play once. The visual preview
loops, so the picture returned to zero while the track carried straight on —
and because the clock is *mastered* by the audio (D-054), the two did not
drift, they diverged by an entire loop: the frame showed 1s while the track was
31s in. The engine now re-arms a timer at the wrap and reschedules from zero.

Worth noting how this hid: `currentProjectMs` already wrapped its *reported*
position with a modulo, so the clock looked like it was looping correctly while
the graph underneath had nothing scheduled at all. The test that catches it
therefore asserts `audioMastered` remains true after the wrap, not merely that
the playhead came back round — the weaker assertion passes against the bug.

**A section deep in a long track was unreachable.** Slip is a drag, and a drag
maps pixels against the *lane*. On a fifteen-second lane the entire width is
fifteen seconds of slip, so "use the part at 1:30" in a three-minute track was
six full drags away. No amount of hint text fixes that; the gesture simply
cannot express it.

So the panel addresses the source **absolutely**: a *Start from* slider
spanning `0 … source − length`, and a *Length used* slider, both reading out in
clock time. Dragging stays for the small adjustments it is good at. The general
rule this is an instance of: a relative gesture scaled to the viewport cannot
reach a value larger than the viewport represents, and needs an absolute
control beside it rather than a bigger hint.

**There was no way to cut a passage out.** §10 says "one track for now" — one
*track*, not one clip, and `project.audio` has been an array since §5.
`scheduleClips` and `renderMixdown` both iterate it already, so the model cost
nothing: the music row now renders every clip, `addAudio` appends rather than
replaces, and `splitAudio` cuts one in two at the playhead. Split twice, delete
the middle. A split that would leave either side under the minimum is refused
rather than producing a sliver too small to grab.

Fades belong to the outer edges of a split: the left half keeps its fade in,
the right its fade out, and the new inner edges butt.

**Also fixed:** the split button first read the playhead from the
`__motionStudio` dev handle, which `AppShell` only installs under
`import.meta.env.DEV` — it would have been permanently disabled in a
production build. The timeline already samples the clock at 20Hz for its own
readout, so it publishes that to the store and the panel reads it there.

---

## D-057 — The transport spans the lane, and the artboard holds the last frame
M6, completing the music work.

The playhead stopped at the end of the video, so every second of overhanging
music was visible on the timeline, editable by slider — and impossible to
*hear*. Deciding where to cut a piece of music means auditioning the part you
are cutting, so the transport now runs to `timelineSpanMs`: the whole lane,
music included.

`totalDurationMs` still governs what renders and what exports. Only the
transport is longer, and with no audio the two are identical — nothing changes
for Showcase or for a silent project.

**The artboard holds the last frame past the end.** Left alone, the renderer
draws a scene whose layers have all ended: a bare background, which reads as
the preview having broken rather than as "past the end". The preview loop
clamps its render time to the video while the transport carries on, so there is
still a picture. The dimmed region of the lane and a `past end` marker on the
readout are what say where you actually are.

Clamped in the preview loop rather than in `renderFrame`, because it is a
property of *previewing*, not of rendering. The export never asks for a time
past the video, and D-001's one-render-function guarantee stays exactly as
strong: given the same time, both paths still draw the same pixels.

**`setPointerCapture` is now guarded.** It throws `NotFoundError` when the
pointer id is no longer active, and thrown from a React event handler with no
error boundary above it that unmounts the entire editor — a dropped drag would
take the application with it. Capture is an optimisation here: without it a
drag stops tracking once the pointer leaves the element, which is a small
degradation, and losing the editor is not.

## D-058 — changing the timeline's length must not change the transport

Found by a flaking test, and the flake was the smaller half of it.

`AppShell` applied its opening transport decision — autoplay, or the `?frozen`
park — from an effect keyed on the project's duration. D-046 added `duration`
to those deps on purpose, because a Motion Ad expands asynchronously and a
freeze applied once on mount parked every ad at the placeholder length. What
that missed is that the same effect also *decides whether the editor is
playing*, so every later duration change re-imposed that decision.

Under D-057 the duration now moves whenever the lane does, which is on every
music gesture that shifts the end of the track. So: pause the preview, add
music or drag a clip past the end of the video, and the transport silently
started playing again. The user's most recent instruction to the editor was
"stop", and the editor overrode it from an effect.

The mirror image is what flaked. With `?frozen` the same re-run does
`seek(frozen); pause()`, so an ad whose expansion landed *after* play had been
pressed re-parked the playhead mid-playback. The clock test measured that as
the audio clock advancing at a third of wall time and reported a stall — a true
symptom with the wrong cause attached, which is the expensive kind.

Split in two. Autoplay is now a mount-only decision about how the editor opens.
The re-seek keeps its duration dependency, because the reason for D-046 has not
gone away, but it only fires while the transport is still parked: pressing play
releases the freeze, and nothing re-imposes it.

Both halves are now asserted directly, on a paused preview and on a playing
one, rather than inferred from a timing ratio. Verified against the old
behaviour: both fail, each on its own assertion.

**`AudioEngine.play` is generation-guarded.** It can suspend at `ctx.resume()`,
and a seek arriving in that gap starts a second `play()`. The second calls
`stop()`, but the first has not scheduled anything yet, so there is nothing to
stop — and when it resumes it schedules sources that `#scheduled` holds no
reference to. Nothing can then stop them and they play over the top of the new
ones until the track ends. Only reachable around the first resume, since after
that `play()` never actually suspends, which is precisely why it would have
been diagnosed as unreproducible.

## D-059 — direct manipulation lives in the DOM, over the canvas

Placement was two sliders called "Across" and "Down". That is a way of typing
coordinates, not a way of putting something where you want it, and §8.3's own
logo panel had been promising "drag the logo on the artboard" since M3 without
anything behind it.

**The chrome is DOM, never pixels.** D-001 makes one `renderFrame` serve both
the preview and the export, so a handle painted into the canvas would be
encoded into the user's video and baked into every template thumbnail. Drawing
it as absolutely-positioned elements over the canvas also gets focus, cursors
and an accessible name for free, which a canvas cannot have.

**One coordinate space, in design units.** `bounds.ts` returns every box in the
project's design box — short edge 1080, the frame's aspect — and the view
converts to CSS pixels once, through the same uniform scale `makeViewport`
uses. Tracking CSS pixels instead would make rotation and resize depend on the
size of the user's window.

That one space turns out to cover scene content too, which was not obvious.
Every design box in play has the frame's aspect and differs from this one only
by a scalar, so anything expressed as a fraction of the short edge — which is
how templates are written, and how the logo's size and the safe inset are both
defined — lands in the same place in both. The logo therefore needed no second
coordinate pathway, and neither will a scene photo.

**Boxes come from the built layer, not from a second calculation.** `layerSize`
reads the props of the layer `overlayLayer` actually produced, and text is
measured with the spec the renderer measures. A selection box that is subtly
wrong is worse than none, because it teaches the user that the handles lie. The
one place the arithmetic genuinely is duplicated — the logo's placement, which
the template chrome computes as a layer and this computes as a rectangle — is
pinned by a test that builds the real layer and compares. Verified by
introducing the obvious drift: it fails on all five aspects.

**Handles are capped at a third of the box.** A one-line caption is about 20
CSS pixels tall; an unclamped 13px hit zone on the north edge and another on
the south met in the middle and swallowed the body, so pressing the centre of a
caption stretched it instead of picking it up. Grabbing the body has to keep
working at every size — it is the gesture people reach for first.

**Resize projects onto the handle's own direction** rather than taking the
distance from the anchor. The absolute version mirrored the object when an edge
was dragged past its opposite: pulling the top edge downwards made the box
taller *upwards*. Both of these are covered by tests that were checked against
the unfixed code.

Conventions chosen to match what people already know: corners keep the
proportions, sides stretch one axis, ⇧ turns snapping off everywhere (matching
the music track), rotation snaps to fifteens, arrows nudge and ⇧+arrows nudge
further. Selecting the logo opens the logo panel, because selecting something
and then having to go and find the panel that edits it is a step nobody should
have to be told about.

The drag and the Size slider share one set of bounds (20–600%). They did not at
first, and a corner drag produced 416% while the slider stopped at 300% — the
document then held a value the panel could not show, and the next touch of the
slider would have snapped the overlay down without being asked.

## D-060 — the measurements get a quiet phase

Three tests measure time: §14's frame and build budgets, and §10's drift
budget. Under five parallel browsers they measure the machine instead. The
60fps assertion passes six times out of six on its own and fails about one run
in two inside a saturated pool — and the number it prints is honest, in that
the frames really did not happen, because the CPU was busy running the rest of
the suite.

This is D-042's problem again, and gets D-042's remedy: `app` → `perf` →
`export`, three disjoint phases, each measuring what it claims to. The tests
are tagged `@perf` in their titles and selected by `grep`.

Worth recording what this is *not*. The suspicion was that the new selection
layer had slowed the render loop, and it took a proper baseline to rule out —
including one round where the diagnostic itself, an extra `AudioContext` opened
to tell a starved audio device from an app fault, was heavy enough to skew the
very numbers it was measuring. With the same 79 tests as before, the runtime
change is neutral: 1.1m against a 1.0–1.1m baseline, all passing.

## D-061 — the template's own elements move, by offset (B)

Choosing B over C. C would have let each template declare which of its
elements may be moved, which sounds safer and is worse: some things would drag
and some would not, with no way to tell which without trying. For an editor
whose whole claim is that it needs no training, unpredictable is worse than
either extreme — people would conclude it was broken rather than that the
headline was protected. So everything moves, and "Reset to template" is what
makes that safe.

**A nudge is an offset, never a position.** The template still decides where
things go; the document records how far the user pulled each one from there.
That is the difference between "you may adjust this layout" and "you have taken
this layout over", and it is what keeps §1.3 true: switching aspect still
re-lays-out, switching template still works, and a photo that moves because its
neighbours changed takes its nudge with it. Reset is then just forgetting the
entry — there is no original position to reconstruct, so there is nothing to
get wrong.

**Nothing in any template changed.** `photoProps` and `textFor` are the two
funnels every template's photos and text already pass through, and both are
handed the slot's identity anyway, so the tag is applied there. Templates not
written yet get it for free, and none of the nine had to be touched.

**Composed into the layer's own tracks, after the build.** Per keyframe, so a
photo that drifts across its scene keeps drifting — it just drifts somewhere
else. Replacing the track with a constant would have thrown the motion away,
which is the one thing a nudge must not do. Scale multiplies and rotation adds
for the same reason.

Applied *after* `structureKey` rather than folded into it: a drag changes these
values on every pointer move, and putting them in the build key would re-run
`build()`, with its text measurement, sixty times a second for the length of
the drag — §16's forbidden build-in-the-render-loop wearing a different hat.
With nothing nudged, `applySlotTransforms` returns the cached array by
reference, so a project that never uses this pays nothing at all.

**The editor reads what the renderer drew.** `rig.drawn` records the primary
scene's built layers, and the preview loop publishes it to React when its
identity changes — which is when the scene or its layers change, not once a
frame. The current time is deliberately not in that record: it changes every
frame, and the editor can work it out from the playhead. The first version put
it there and the boxes simply never appeared, because React read the scratch
once at mount and never looked again.

Slots get corners and rotation but not edge handles: one uniform scale is all a
nudge carries, and a template photo's proportions are the frame-ratio control's
business (§8.1).

## D-062 — text is aligned within its declared wrap width

Found while fitting selection boxes to text, and a real rendering bug rather
than a measuring one.

`drawLayer` anchors a text layer on `maxWidthPx`, deliberately, so that a
centred heading does not shift about as its content changes length. `drawText`
then aligned its lines within the *measured* width instead. The two disagreed,
so a centred caption with wrapping on was drawn half the slack to the left of
where its anchor said it was: "Across 50%" did not put it in the middle of the
frame, and the demo scene's own headline sat about twenty-six pixels left of
the artwork beneath it.

The block has to be the same width in both places or centring cannot mean
anything, so the paint now uses the declared width. The five demo-scene
baselines moved, and the new ones are visibly better centred.

The matching arithmetic in `bounds.ts` walks the alignment offset back out,
because the handles go round the glyphs rather than round the wrap column.

**And the write-back has to invert it.** A box is drawn at the centre of what
is painted, but a drag writes a *position*, and for an anchored layer those are
different points. Missing that made every overlay drag overshoot by a constant
— invisible horizontally, where the offset happens to be zero for centred text,
and exactly half a line vertically. `PlacedBox.anchorOffset` carries the gap so
both directions agree.

## D-063 — overlay keyframes, in the shape people already know

The render core has done keyframed motion since M1 — `Tracks`, easings and a
spring solver are the heart of it. What was missing was any way for a user to
say so. So this is almost entirely a translation problem, and the design
decisions are about what *not* to build.

**A pose, not a property track.** One keyframe holds position, size, rotation
and opacity together. Five separate lanes is how a compositor works and is
exactly the thing that makes compositors need explaining. People think "it is
here at the start and over there by the end"; a pose is that thought written
down.

**Auto-keyframe.** Move the playhead, drag the overlay, repeat. There is no
record button and no "add keyframe" step in the main path — the button in the
panel exists for the case where you want one without moving anything.

**One easing for the whole overlay**, named Smooth, Even and Springy. A curve
editor is the point where a motion tool starts needing to be taught.

**Off until asked for.** No `poses`, no behaviour change, no extra widget in
anyone's way. Turning it on seeds a single pose from wherever the overlay
already sits, so nothing moves — one keyframe is the same picture as none.

**Presets compose over the path rather than competing with it.** An entrance
and a motion path both want to control position. The entrance is transient, so
`composePath` lays it over the first `enter` milliseconds, samples the path at
the moment it settles and hands back. The exit does the same in reverse, which
is why an overlay that travelled across the frame leaves from the far side
rather than snapping home first.

That also avoids the group wrapper the obvious implementation wants, and means
there is one code path rather than two: an overlay with a single pose samples
the same value everywhere and every track collapses to exactly the keyframes
these functions produced before any of this existed. The nineteen existing
overlay tests passed unchanged through the refactor, which is the evidence for
that claim.

**A new keyframe is seeded from everything the overlay is already doing.**
Dropping one to move something sideways must not snap its size, rotation and
opacity to their defaults at the same instant — the commonest way a keyframe
editor surprises someone who only meant to nudge one thing. Verified against
the unfixed version.

The inspector's own placement sliders edit the pose under the playhead too.
They wrote `transform` at first, which is the resting placement and is ignored
while a path exists, so they showed a stale number and appeared to do nothing.

**Scene content deliberately does not get this.** A template's elements are the
template's, and animating them would fight the motion it was designed around.
They keep the static nudges of D-061.

## D-064 — a scrub publishes the playhead immediately

`scrubTo` moved the clock and updated the ruler's own readout, leaving the
store's `playheadMs` to the 20Hz sampler. Everything that *acts* on the
playhead was therefore working from where it had been up to fifty milliseconds
ago.

That was survivable when the playhead only decided whether a music clip could
be split. It is not survivable for keyframes: fifty milliseconds is inside the
sixty-millisecond tolerance that decides whether two keyframes are the same
one, so a drag straight after a scrub could land on the wrong keyframe, and
switching animation off could freeze an overlay at the wrong moment. It did,
and a test caught it.

A scrub is a deliberate move to an exact time, so it now says so at once.
Playback still publishes at 20Hz, which is all a readout needs.

## D-065 — stacking, as a nudge

Nothing let anyone say which element should be in front. Overlays had lanes,
which are stacking but do not read as it; the template's own elements had no
control at all.

**For scene elements, `z` joins the slot nudge.** Same shape as the rest of
D-061 — the template's stacking is the starting point and this records how far
the user has lifted something out of it — so it survives a template change and
"Reset to template" puts the order back along with everything else.

**Only the tagged elements are reordered, and only among the positions they
already occupied.** The first version sorted the whole layer list, which made
"Send to back" mean *behind the background*: the photo did go to the back, and
it vanished. Literally correct and not what anyone means. The background and
any decoration the template drew between the photos now stay exactly where they
were, and the content is permuted around them.

**Front and back, not forward and backward.** A single step needs to know what
the neighbours are, and the document holds nudges rather than the built layer
list, so it cannot see them. Front and back is also the question people
actually ask.

**For overlays, both halves move.** §6.4 draws by track and then by position in
the list, so bringing one to the front sets its track *and* puts it last.
Changing only the track would leave two overlays sharing a lane stuck in
whatever order they were added — which is exactly when someone reaches for
this. The lane control stays, relabelled, because the timeline shows lanes and
they are useful for organising clips in time.

## D-066 — keyframes had to be visible before they were useful

Reported as "I do not understand what it does as I do not see anything that
shows it on the app", and measuring the page bore that out exactly: the
controls sat **1102 pixels** down the inspector, under a heading called
"Movement" that was directly below another one called "Motion". Nothing on the
canvas or the timeline said the feature existed.

**A motion path on the artboard.** A dashed line through the poses with a dot
at each, and the one under the playhead filled. This is the fix that matters:
it answers the only question anyone has while placing keyframes — where is this
thing going — and it makes the feature discoverable to someone who never opens
the panel. Each dot comes from `overlayBox` at that pose's own time, so it sits
exactly where the handles would be if the playhead were there, rather than at
the raw stored position, which for anchored text is half a line away.

**Movement folded into Placement.** Where something is and where it is *over
time* are one question. Splitting them is what put the controls below the fold
in the first place, and "Motion" and "Movement" as adjacent headings was a
distinction nobody should be asked to hold.

**The diamonds got bigger.** Six pixels on a thin clip is not a signal.

**Escape now works from anywhere.** It was bound to the selection box, so it
only worked while that box had focus — touch any control in the inspector and
it silently stopped. It skips text fields and defers to an open dialog, both of
which have a better claim to the key.

## D-067 — persistence: documents and blobs are stored apart (M7, in progress)

Two IndexedDB stores, because the halves have nothing in common. A document is
a few kilobytes of ids and numbers rewritten on every edit; a photograph is
megabytes written once and never touched again. Together they would mean
rewriting the photographs every time someone dragged a slider. Media is keyed
by `mediaId` and shared across projects, exactly as §5's "the document holds
only ids" implies, so duplicating a project will copy a list of ids rather than
a pile of blobs.

**What is stored is the original blob, never the decoded form.** An
`ImageBitmap` cannot be written to IndexedDB, an `AudioBuffer` is many times
the size of the file it came from, and a `VideoClip` holds an open reader. A
restore therefore runs the same decoders the uploader runs, which is what makes
a reopened project behave identically to one just imported rather than nearly
identically.

**Autosave is debounced at 700ms and waits for the restore.** Writing before
reading would save the blank project the store starts with straight over the
one on disk, which is the worst thing a save can do. Blobs are written once
each and tracked, so an edit costs one small document write.

**A deep link wins over the last project.** `?template=` and `?scene=` mean
"show me this" — they are how `npm run thumbs` and the whole visual suite drive
the app — so a URL that names something always starts fresh, and only a plain
visit reopens previous work. It is also what a link is for: sending someone a
template and having it open their own half-finished ad would be worse than
useless.

**`migrate.ts` exists now that saves do.** One step per version, so adding a
version means adding a function. It refuses a document written by a newer build
rather than guessing, because forwards is not a migration. The v1 → v2 step is
kept even though no v1 document was ever written — persistence arrived with
v2 — so the chain stays honest and the mechanism has something real to be
tested against.

## D-068 — one IndexedDB database per store

`idb-keyval`'s `createStore(db, store)` opens the database at its default
version and creates only *its* object store in `onupgradeneeded`. Three calls
against one database name meant the first to open created it at version 1
holding a single store; the other two then found the database already at
version 1, their upgrade never ran, and every transaction against them threw
`NotFoundError`.

The save therefore failed on its first attempt and on every attempt after it.
The badge read "Not saved" for the whole session and a reload found nothing —
which is exactly how it was reported. Each store now has its own database,
which is the library's own convention.

Worth naming the shape of the mistake: the failure was total and immediate, and
it still shipped, because the work was committed on a green typecheck and a
green suite that had nothing to say about IndexedDB. The tests added here would
have caught it in the first minute.

## D-069 — undo has a floor at the document you opened

A project opens as a placeholder and only becomes an ad once its template has
been fetched and expanded (D-046) — and that expansion was dispatched through
the ordinary undoable pipeline. So enough presses of ⌘Z walked back *through*
it and left the editor showing the bare M0 test card, with one scene called
`__placeholder__`. Reported as "when I use undo, especially on the motion, I
get into blank page", and keyframing is exactly where it would surface first,
because it is the feature that has you making several small edits and then
reconsidering them.

Opening a document is not an edit to it. `setTemplate` now takes
`asBaseline`, and the initial expansion seals the history behind it, so the
earliest state undo can reach is the ad as it first appeared. Picking a
template from the library stays undoable, because that *is* an edit.

## D-070 — the debounce needed a flush

Autosave waits 700ms, which leaves a window where an edit made and a tab closed
in quick succession is lost. That is the exact promise §13 makes, so the window
had to be closed: the save now also runs on `visibilitychange` to hidden and on
`pagehide`.

It is a real fix for a closing tab and it is *not* a substitute for waiting,
which the tests here have to do explicitly. A programmatic reload tears the
page down faster than an IndexedDB transaction completes, so a test that edits
and reloads immediately is testing the teardown race rather than persistence.
The badge cannot help it decide: it reads "saved" from the previous write while
the newest change is still inside the debounce.

## D-071 — keyframes had to say "keyframe"

Reported as "nothing on the UI says keyframe, no place to add it or define
keyframe start and keyframe end". Both halves were true. The word appeared only
*after* flipping a switch called "Animate movement", so anyone hunting for
keyframes found nothing at all, and the only way to make one was the general
mechanism — move the playhead, drag — which is not what people ask for first.
They ask to say where a thing starts and where it ends.

So: a **Keyframes** section, named, above Placement, explaining what a keyframe
is before anything is turned on. **Set start** and **Set end** buttons that go
to that moment *and* key it, so the frame being defined is the one on screen. A
**list of keyframes with their times**, each one a button that jumps the
playhead to it and carries its own remove. The general mechanism still works
and is now the third way in rather than the only one.

"Set end" keys `span - 1`, not `span`. A layer's time range is half-open
(`timeMs < endMs`), so the exact end is the first instant the overlay is *gone*
— the keyframe was real and there was no object on screen to drag.

**Navigating publishes the playhead**, for the reason D-064 gave: everything
that acts on it reads the published value, which the readout only refreshes at
20Hz. Leaving that to catch up meant a drag straight after "Set end" wrote its
keyframe at the time the playhead used to be, so both ends of the motion
quietly became the same pose. It failed two runs in three before the fix.

## D-072 — the watermark is a property of the rig, not of the renderer

§12 gives the free tier a watermark and §6.4 draws it at step 5. The renderer
cannot ask a React hook (D-001) and must not read ambient state, or it stops
being a function of (project, time, rig).

So the rig carries an accessor. The preview's asks the entitlements module each
frame, which is what lets the dev toggle take effect without rebuilding the rig
and discarding every cache; the export worker's returns the flag the *request*
carried, so an export states its own tier rather than inheriting whatever the
main thread believed.

It is suppressed for `?thumb=` and `?scene=`. A thumbnail job photographing a
template for the library, and a render-core fixture, are not documents anybody
is making — and a watermarked template thumbnail would be advertising the
limitation rather than the template.

Shown on the preview, not only at export: finding out at export time that the
picture has a mark on it is the worst possible moment to learn it.

## D-073 — the duration cap offers both doors

§12 asks for the inline upsell to offer either upgrade or "remove this scene to
keep working with the first 15 seconds". Both, because offering only the
upgrade makes a cap feel like a hostage situation, and the trim is genuinely
what someone evaluating the app wants: a piece that exports, now, at the length
they are allowed.

Nothing is enforced behind the user's back — the project stays over the cap
until they choose. Silently deleting a scene on a tier change would be far
worse than an export that refuses.

`trimToLimit` keeps only the scenes that *fit*. The first version kept the one
straddling the cap, on the theory that cutting a beat in half is ruder; the
result was a project still over length with the banner still up, which makes
the button look broken. Whatever the spec's offer says it does, it has to
actually do.

## D-074 — the project list is a dialog, and reads from disk

§13 asks for a project list "on load, with rename, duplicate and delete". A
dialog rather than a gallery screen: the editor is the application, and sending
someone to a separate place to get back into their work adds a step to the
thing they do most — opening the project they were just in, which autosave
already does for them.

It reads the list from disk every time it opens rather than mirroring it in
React state. The list is small and looked at rarely, and a cached copy would be
one more thing that can disagree with what is actually saved.

**Switching projects flushes the one being left.** Autosave is debounced, so
anything done in the last fraction of a second — renaming it in this very
dialog, most obviously — has not reached disk. Without the flush, switching
away saved the *new* project over that intent and the rename was gone. A test
caught it as "Untitled project copy" where "Original copy" was expected.

**Duplicate copies what is on screen**, not what is on disk, for the same
reason. And it is genuinely cheap: the document holds only ids (§5), so a copy
refers to the same photographs rather than duplicating them — which is also why
deleting a project deliberately leaves its media alone. Blobs are shared, and
reclaiming them needs to ask every remaining project what it still refers to.

`writeProject` stamps `savedAt` itself. Asking callers for it put a clock
reading in every one of them, including inside React components, where reading
the clock during render is exactly the impurity that makes output depend on
when it ran.

## D-075 — offline is a requirement here, not a nicety

§9 says nothing ever leaves the device, so an editor that stops working without
a network would be failing at its own premise. Everything it needs is already
local: templates are bundled, media is in IndexedDB, the encoders are the
browser's.

`vite-plugin-pwa` in `generateSW` mode, precaching the wasm and the fonts as
well as the code — the HEIC decoder is what makes half the photo formats work,
and the default 2MB cap would have silently skipped it. Disabled in
development, because a service worker caching the dev server is a reliable way
to spend an afternoon debugging yesterday's code.

Icons are generated from `public/favicon.svg` by `npm run icons`, for the
reason §7 forbids hand-made thumbnails: two files meant to be the same picture
drift the moment one is edited.

## D-076 — below tablet, the side columns become sheets

§13's words. The test is not that things get narrower but that they change
kind: at 1100px an artboard with both columns open is down to about 520px,
which is the point the preview stops being the biggest thing on screen.

The sheets hold *the same components* — `LibraryRail` and `Inspector`
unchanged. Forking them into phone versions would be two of everything to keep
in step for the rest of the project's life, and the first thing to drift would
be exactly the controls a phone user has no other way to reach.

Measured from the window through `useSyncExternalStore` rather than written as
media queries, because the choice is structural rather than cosmetic, and
reading the width during the first render avoids showing a desktop layout to a
phone for a frame.

A sheet covers the toolbar, so two cannot be swapped without closing one. That
is how sheets behave everywhere else, and it is what makes tapping away the
obvious way out — which is now what the test asserts, having first asserted the
switching behaviour I had assumed and not built.

## D-077 — the template's own elements get keyframes too

Reported twice, the second time as "nothing on the UI says keyframe" from
someone with a photo selected. Keyframes existed only for overlays (D-063), so
selecting a template photo offered a Placement section containing nothing but
"Reset to template". Searching the page for the word found nothing, and the
reasonable conclusion was that the product did not have the feature.

The reasoning behind overlays-only was that animating a template's element
would fight the motion the template was designed around. That is a real
tension, and it is not a reason to withhold the control — it is a reason to
decide what the control *means*. What is keyframed is the **nudge**: how far
the user has pulled the element from where the template put it. So the two
motions compose rather than compete, the same way D-061's static nudge already
did, and an element with keyframes still drifts the way its template intended.

`KeyframeControls` is now one component serving both. An editor where some
things animate and some do not, with nothing saying which, is exactly the
confusion this set out to end.

**One pose is keyframes *on*, not motion.** Two questions live here and
conflating them cost three separate bugs in one sitting: the switch read "off"
after seeding its first pose, the constant path read the resting values and
ignored what that pose said, and `isIdentity` declared the element untouched
and skipped it. `hasNudgePoses` answers "has the user turned this on";
`animatedNudge` answers "does it move".

**The composite is sampled at the union of both sets of keyframe times.** Two
motions have to become one track and they do not share times, so the result is
pinned wherever either curve changes direction and interpolated between. That
is an approximation of "template easing plus user easing", and the right one —
but it is only used when the nudge actually moves. A constant nudge keeps the
exact path it had, because approximating something that needs no approximation
would quietly cost fidelity to every project that never asked for this.

## D-078 — M8 opens a fifth category: Split Frame

§15's M8 asks for 25 templates across at least five categories. The library had
nine across four, and the gap was not only a count — it had no *comparison*
layout at all, which is the thing people reach for most: before and after, two
products, two places.

`split-pair` is the first of the category. Two photographs meeting on a hard
seam, arriving from opposite edges, with the seam drawn in the accent colour
rather than implied — two photographs of similar tone read as one badly cropped
picture without it.

The split follows the frame: side by side where there is width to spare,
stacked where there is not. A 9:16 frame cut vertically gives two slivers
nobody can read, and §1.3 requires an aspect change to re-lay-out rather than
to letterbox.

Type sits over the join on a scrim of its own, because a caption legible on one
half and lost on the other is the usual way this layout fails. The scrim needed
an explicit position: a centre-anchored layer with no x/y draws at the origin,
which is the top-left corner, so the first version put it in the corner and
left the type with nothing behind it.

## D-079 — the playhead decides where a keyframe goes

"Set start" and "Set end" were wrong, and reported as wrong: they chose the
times themselves — start meant zero, end meant the end of the clip — wherever
the playhead actually was. Moving the scrubber *is* how someone says when
something happens, and a control that overrides the choice they just made
reads as the tool not listening.

One action now: **Add keyframe here**, at the playhead, with **Remove** for the
one under it. The hint below changes with the count, so the second keyframe —
the one that turns a pose into motion — is asked for rather than assumed.

**Keyframes show on the timeline.** An overlay's sit on its own clip, which is
where anyone would look. A template photo has no clip of its own, so its
keyframes now mark the scene track it belongs to. Without that the only
evidence anything was animated lived in a panel.

## D-080 — clicking the timeline moves the playhead

It used to be the ruler strip alone: a five-pixel target you have to know
about, with every other part of the timeline inert. Reported as "I keep looking
for ways to bring the playhead to current location", which is the right
complaint — every editor anyone has used scrubs when you click its timeline.

Clips stop the event themselves, so dragging a scene or a music clip is
unchanged; this catches the space around them.

## D-081 — the playhead is published by the shell, not by the timeline

Found while fixing the above, and worse than either. The published playhead was
sampled by the Timeline's own interval — and the Timeline only exists in Motion
Ads. In Showcase it therefore never moved off zero, so everything that *acts*
on the playhead was silently wrong there: a keyframe added at four seconds was
recorded at zero, and the canvas believed the element had not moved.

The playhead is a property of the application, not of one panel that happens to
draw it. The shell publishes it now, at the same 20Hz, and the timeline keeps
only its own readout. The artboard still reads the clock directly every frame
(§3A) and is unaffected.

## D-082 — motion is a span, and the span lives on the timeline

Reported three times, finally plainly: "can't I have them on the timeline like
other products have them". Every version before this asked the user to think in
points — add a keyframe, add another, hope the gap between them is what you
meant. That is the general case, and leading with the general case made the
simple job (move this from here to there over a couple of seconds) as much work
as the hard one.

Motion is now a **bar**: it starts here, it ends there, drag the body to move
it, drag an end to change how long it takes. Five seconds by default, clamped
to the element — a three-second overlay gets a three-second motion rather than
one that runs off the end.

**Both ends start as the pose the element already holds**, so adding a motion
changes nothing until you move the element at one end of it. That is what makes
the bar the thing you reach for first and the canvas the thing you reach for
second, instead of a keyframe silently teleporting something the moment it
appears.

Poses are still the model underneath, and three or more is still a path — the
panel says "a custom path with several points" and the bar moves the whole
thing. The general case did not go away; it stopped being the front door.

**Showcase gets the bar on its scrubber.** It has no track timeline (§1.1), so
a motion added there had nowhere to show and could only be edited through a
panel. The slider is that mode's time axis, so the same bar goes on it.

**The motion styles are named for what they look like**: Smooth, Soft bounce,
Steady. The spring was retuned — damping 17 rather than 20 — because a "soft
bounce" that does not visibly overshoot is just a slower move. Slots had no
choice at all before this; their easing was hardcoded, which is part of why
motion there felt like it dragged.

## D-083 — a nested drawable is measured in its parent's space, and on its parent's clock

Found while planning a template that wanted a rotating ring, and it turned out
to be a defect already shipped. A group or a mask is not a container: it is a
coordinate space *and* a clock. `drawLayer` draws children inside its own
transform and hands them its own local time, so a child's `x` of 0 means "at my
parent's centre", not "at the left edge of the frame".

`slotBoxes` carried neither. It walked into groups and masks to find tagged
drawables — correctly — and then read their positions as though they were
top-level layers. Phrase Swap puts its photographs inside a mask at the centre
of the frame that scales from 0.6 to 1.12, so **its photo's selection box sat in
the frame's top-left corner, at the wrong size, for the whole scene.** Selecting
that photograph put the handles nowhere near it.

The ancestry — position, scale, rotation and time — is now accumulated on the
way down and composed into the box. At the top level the composition is the
identity, so nothing about the common case changes.

Rejected: forbidding masks around tagged drawables. Masking is how a photograph
gets a shape that is not a rectangle, and three of the new templates want it.

## D-084 — a nudge is sampled on the element's own clock

The same bug from the other side, and worse because it affected templates with
no nesting at all. A nudge with poses becomes keyframes *inside the element's own
tracks*, so by the time anything is drawn its pose times are local times. The
boxes sampled it against the scene clock.

For a layer starting at zero the two are the same, which is why this survived —
most template layers do. But every template that cycles gives its elements a
start time of their own: Card Stack, Flip Cards, Spotlight. On those, a motion on
a photo put the handles somewhere the photo had never been.

Both halves are pinned by tests that fail without them. Five of them, and they
were watched failing against the reverted file before this was called fixed.

## D-085 — slot-tagged drawables are not put inside a transformed container

The constraint that falls out of D-083, and it binds template authors rather
than the renderer.

Composing the ancestry fixes where the *handles* are drawn. It does not fix
where a *drag* goes, because a nudge is applied inside the layer's own tracks and
is therefore scaled and rotated by every ancestor before it reaches the screen.
Dragging a photograph rightwards on a ring turned 30° would send it off at 30°.
In a feature whose entire promise is that things go where you put them, that is
indefensible.

So Pinwheel is not built as a rotating group, although a turning ring is exactly
what a group is for: the orbit is sampled into each photograph's own tracks
instead — twenty linear samples, because the turn is linear and a pinwheel that
eases looks like one winding down. Rotation needs no sampling at all, being two
keyframes, and the entrance is a spring on scale rather than a flight out from
the centre, which is what keeps the position tracks pure orbit.

Where a container is genuinely needed, it stays an **identity** transform and the
motion goes elsewhere: Panels, List Drop and Side Band slide the photograph
*inside* a static window, and Pull Quote scales the photograph inside a circle
that never scales. Identical to look at; exact to drag. `clipProgress` is the
one animation a container may have, because it moves the window and not the
child.

## D-086 — twenty-five templates, five in each of five categories

§15's M8 asks for 25 across at least five categories. Distributed evenly rather
than by filling the easiest category, because the category list is the top-level
navigation: a library of 5 / 2 / 2 / 2 / 14 teaches the user that four of the
five tabs are not worth opening.

What each new one is *for* drove the choice, not what was easy to draw. The
library could show a photograph beautifully and could not make a list, a
statistic, a testimonial, or a photograph beside a block of copy with a button in
it — which between them are most of what anybody actually posts. Hence Big
Number, List Drop, Pull Quote and Side Band, none of which are camera moves.

Three deliberate constraints came out of writing them:

- **An empty text slot is removed, not skipped.** List Drop has four item slots;
  a project using three has to read as a list of three. Reserving the space
  leaves a hole that looks like a bug in the export, so the items are measured
  before anything is placed.
- **Layers are stations, not photographs**, wherever photographs cycle through
  positions. Draw order is fixed at build time and a cycling arrangement's depth
  order is not, so the layer has to be the place and the photograph has to be
  the thing passing through it. Card Stack found this first; Depth Tunnel and
  Spotlight are built the same way.
- **Pull Focus is capped at four photographs**, and that is a render-cost
  decision rather than a design one: every photograph is alive for the whole
  scene and all but one is blurred, so each costs an offscreen pass per frame
  (§14).

## D-087 — a click on the timeline is selection *and* time

Reported after everything else about the timeline worked: "when I click an
element on the timeline, the playhead does not move to that click location… I
keep looking for ways to bring the playhead to current location."

Every editor moves the playhead when you click empty timeline, and none of them
move it when you click a clip — clicking a clip selects it, because a selection
you cannot make without also losing your place is not a selection. Both
conventions are right, and following only the second leaves no way at all to say
"take me to this moment in this thing".

So the rule is **the first click chooses the thing, and a second click on the
thing already chosen says which moment of it.** No modifier to learn, nothing to
discover, and the case that prompted it — wanting the playhead somewhere inside a
clip — takes two clicks in the place you were already pointing.

A drag is not a click. The press records where it started and whether the clip
was already selected, and the release decides: more than three pixels of travel
and it was a drag, so the clip moved and the playhead did not.

Rejected: seeking on *every* click, which the same report offered as its first
suggestion. It makes selecting something destroy where you were, and you cannot
open a clip's panel without losing your frame.

**The empty music row was a special case of the same complaint**, and a plainer
bug: its "No music" note sat over most of the row and swallowed the press, so the
one row with nothing in it was the one row where clicking did nothing. It is
`pointer-events-none` now.

## D-088 — motion is a lane, and its ends are diamonds

The span model (D-082) was right and the drawing of it was not. Two faults,
reported together.

**It was nested inside the clip.** The bar's positions are lane percentages, so
inside a four-second clip they were percentages of four seconds: a three-second
motion came out about eighteen pixels long, in the wrong place, tucked into a
corner of the clip it belonged to. "It is too tiny to know that I can move it"
was a generous reading of a bar that was also in the wrong place.

**And its ends had no shape.** A control that can be dragged has to look like
one, and for a keyframe that means a diamond — the shape every timeline has used
for this for thirty years and the one people arrive already knowing. Asked for
by name: "keyframes are represented by a diamond shape".

So motion has a lane of its own, on the same time axis as every other row, with
diamonds at the ends sitting in 24-pixel targets. A custom path shows a smaller
diamond at each point it passes through; a plain A-to-B does not, because there
the two ends are the whole story and a third diamond would be inventing one.

The lane also says something when there is nothing on it. The commonest report
about this feature was never that it worked badly — it was that nobody could find
it — so an element with no motion yet gets a **+ Motion** button on the lane,
next to a line saying what to do after pressing it.

## D-089 — the playhead is published every frame

"The image moved fast and the outline moves slowly as expected over the duration
of the frame."

Measured under scrubbing, the selection box and the element agree exactly. Under
*playback* they could not: the artboard draws at 60fps from the clock, and the
playhead everything else reads was published on a 50ms timer. The picture moved
smoothly and its outline stepped along a third as often.

20Hz was a defensible choice when the only things reading it displayed a number.
It stopped being one when the selection box started following a moving element.

Published on every animation frame now, and only when it has actually changed —
so a paused editor does no work and nothing re-renders while nothing is
happening.

## D-090 — a container may stand for an element

Until now only an image or a text block could carry a slot, so only an image
or a text block could be dragged. Soft Pop's exits break a photo into pieces —
twelve for Scatter, thirty-five for Blowout — and those pieces *are* the photo.
If someone has dragged the photo, the pieces have to come apart from where it
was dragged to.

Tagging each piece does not work: each piece is a window onto the photo, and
nudging what is inside a window slides the picture within it rather than moving
the window. So a group or a mask may now carry the slot itself. The nudge goes
on the container's tracks, once, in the scene's own space, and everything inside
moves together — which is exactly what a container is.

This sits beside D-085 rather than against it. D-085 forbids a tagged drawable
*inside* a scaled or rotated container, because the nudge would be applied
along the container's axes. Here the container is the tagged thing, and a
group scales and rotates about its own origin — so a Soft Pop card, whose group
sits at the photo's centre, scales and turns about its centre exactly as an
image does.

Two rules come with it, and the library test enforces both for every template
at every aspect:

- **Nothing tagged inside a tagged container.** The photo inside a card is
  untagged (`untagged()` in `_shared/photo.ts`), or a drag would move it twice.
- **A tagged group's handles come from its first child with a size**, at that
  child's resting place, since a group has no box of its own.

## D-091 — the handles are only on what is on screen

A layer outside its own time window draws nothing, and the selection boxes did
not know that. Every template that shows photographs one after another puts
them in the same place, so at any moment several boxes were stacked on the
spot the visible photo occupied — and a click picked whichever was on top,
which was often one you could not see.

Boxes now skip layers outside their window, and containers outside theirs take
their children with them. Skipped *before* the one-box-per-slot rule, so a
slot's visible layer still gets the handles when an invisible one came first.

Soft Pop needed it outright. Card Stack, Flip Cards and Spotlight had been
quietly wrong in the same way since they were written.

## D-092 — Soft Pop: what "soothing" means, in numbers

Asked for as "a soothing pop out… very soothing to the eyes and heart". A mood
cannot be tested, so the family is held to rules that can:

- **Nothing is quick.** Entrances take most of a second and exits well over
  one. The shortest motion anywhere in the family is longer than the longest in
  Kinetic Type.
- **Nothing jolts.** Every curve is a sine or a cubic ease. The one spring
  (`SOFT_POP`) has a damping ratio near 0.86: it overshoots by about one percent
  and settles once — felt, not seen.
- **Something is always moving, slowly.** Each photo eases back from 110% for
  the whole time it is on screen, so no frame is a still waiting for a cut.
- **Arrivals overlap departures.** The next photo is coming in before the last
  has gone, so there is never an empty beat between them.
- **Type arrives slowly too.** Words a beat apart, a caption that takes over a
  second to fade up. Type that snaps in breaks a calm reel faster than a cut.

The photo zooms *inside* a still frame rather than the card itself shrinking —
a masked window — because a picture settling within its frame is far calmer
than a frame changing size.

Each exit carries its own rule about direction and order, because that is where
calm is won or lost:

- **Scatter** — pieces leave from the edges inward, so the photo unravels
  rather than bursts and no piece crosses another. Some of each delay is left to
  chance, or the grid's rows hold together all the way out.
- **Blowout** — a breeze crosses left to right, so the photo is never gone at
  once. Every piece flies for the same time however late it sets off, and lifts
  as much as it drifts, so the pieces clear the part of the photo still whole.
- **Fizzle** — the photo is gone within most of the exit; its motes live on
  past it. The last thing on screen is a few points of light, still rising.
- **Flip Out** — the page leaves and nothing comes back. The next photo is
  already lying beneath, still, before the turn begins.
- **Float Away** — one direction only. Arrival and departure both travel
  upward, so they pass rather than cross. The departing card is drawn behind,
  because receding is further away.
- **Dream Fade** — the incoming photo fades in *over* the outgoing one, which
  stays fully opaque until covered. A two-way crossfade is half transparent at
  its middle, and the frame visibly dims there.

The card's shadow is a halo — a radial gradient stretched to the card's
proportions — rather than a filled box. A filled box shows its own colour
through every gap the moment a photo breaks apart or fades. A halo shows only
shade, which is what the eye expects under something lifting away.

`Soft Showcase` strings the family into a product ad, with every hand-over a
crossfade of the same length: the variety is in how each beat's photographs
leave, not in the cuts between them.

## D-093 — the tier switch does not ship

v1 has no payments (§12), so the only road to Pro was a switch: the FREE badge
in the top bar, "Go Pro" in the duration upsell, and "Switch to Pro" beside the
video-overlay note. The spec meant it as a developer's tool, and it shipped in
the production build exactly as written — anyone could make themselves Pro with
one click, which made every Pro limit decoration.

`TIER_SWITCHABLE` is on in development and off in a production build unless
that build is made with `VITE_TIER_TOGGLE=1` (a private staging copy). In the
public build the badge is a label, the upsells say Pro is coming, and a tier
left in storage by a dev session — or typed in by hand — is ignored.

When subscriptions arrive, `TIER_SWITCHABLE` and `setTier` are what they
replace, still inside `src/entitlements` as §12 requires.

## D-094 — host configuration is generated, and tested

`deploy/headers.ts` defines the security policy and caching rules once. The
build writes them as `_headers` (Cloudflare Pages) and `.htaccess` (Apache, and
so cPanel), and `vite preview` sends the same headers — so `npm run e2e:prod`
runs the whole suite under the policy users will actually get.

The Content Security Policy was reasoned from what the bundle does rather than
copied: WebAssembly for the HEIC decoder and AAC encoder (`'wasm-unsafe-eval'`,
not the broader `'unsafe-eval'`, since nothing uses eval), `blob:` workers for
Mediabunny's helpers, inline style attributes for React. No third-party origin
appears anywhere, which is §9's promise stated as policy. The theme script
moved out of `index.html` into `public/theme-boot.js` so inline scripts can be
forbidden outright.

The suite had only ever run against the dev server. The production build
bundles the export worker differently and is the only build with a service
worker — so until now the thing that ships had never been tested. Both runs now
exist: `npm run e2e` and `npm run e2e:prod`.

## D-095 — ask the browser to keep the user's work

Projects and photographs live only on the device. Without asking for
persistent storage, a browser short of space may clear a site's data, and
Safari clears that of sites not visited for a week — deleting every project
without warning. Autosave now asks once, after the first save succeeds. Most
browsers decide silently from usage (an installed app is usually granted it);
Firefox asks. Refusal is logged, not treated as an error.

## D-096 — arrow keys nudge what you clicked

The selection box's label says "Arrow keys move it", and they did not. Clicking
an element never gave its box keyboard focus, so the arrows went to the global
shortcuts and stepped the playhead while the element stayed put — and on an
element with motion, each press edited a pose at a different moment.

Two fixes, both needed. The box takes focus on pointer *up*: on pointer down,
the browser's own mousedown follows and moves focus to the non-focusable
overlay, so a focus set then is lost — it only appeared to work in the dev
build because React scheduled it later there. And the global shortcuts now step
back when something closer has already handled the key.

The first version of the test passed while the bug was plain to see, twice:
`?frozen` parks the transport, and on a drifting template stepping the playhead
moves the photo by itself. It now uses a still template without `?frozen`, and
fails against either fix reverted.

## D-097 — "+ Scene" asks what kind of scene

"When I click + Scene… one is basically forced on me." It was: the button
copied the selected scene's design. And in Motion Ads the library lists *ad*
templates — picking one replaces the whole ad — so there was no way at all to
put a Soft Pop beat after a Kinetic Type one, or to restyle one beat without
rebuilding it.

"+ Scene" and a new "Change design" open one picker: every scene design,
grouped as the library groups them, searchable, Pro badged (the gate stays at
export), with **Blank** first. Changing a scene's design keeps its photos, its
text where the new design's slots match, and its length within what the new
design allows — restyling a beat should not cost its content or its timing.

**Blank** is a real template — background and logo, no slots — so the Look tab,
transitions and export all work on it unchanged. It is unlisted
(`listed: false`): a blank card among thirty designed ones reads as a broken
thumbnail, so it is offered where starting from nothing is the question —
"+ Scene" and "New blank canvas". A blank canvas opens in Motion Ads, because
building from scratch uses the timeline's layers and their motion.

Scene clips on the timeline now show design names — "Float Away", not
"pop-float". An internal id reads as a bug.

## D-098 — your work carries on

"Ensure continuity in user work." Three places started over on the samples:

- **A new scene** now takes its photos from the project's own pool, beginning
  with ones the scene before it did not show, plus that scene's logo and look.
  Text starts fresh: slots differ between designs, and a headline in the wrong
  slot is worse than none. Speed resets, being a choice about one beat.
- **Applying an ad template** deals out the person's photos and puts their logo
  on every beat. `expandAdTemplate` could always take photos; the store never
  passed any. The ad's palette still applies — it is part of the design chosen.
- **Switching to Showcase** keeps one scene and sets the rest aside (§5). That
  was only in a tooltip; now a notice says so as it happens, with ⌘Z as the
  way back.

`userPhotoIds` is the single definition of "the person's own photos": not
samples, not empty stand-ins, once each, in order.

## D-099 — the project is named at the top

The name lived only inside the project list, which you had to open to learn
what you were working on. Now the top bar shows it: click to rename (Enter or
click away saves, Escape cancels), a menu beside it, and "Switch project" — the
list, renamed for what it is used for.

- **Save as** names a copy and opens it; the original is untouched.
- **Make a copy** saves "Name copy" alongside and leaves you where you are. The
  list's old Duplicate opened the copy, which is Save as's job; both buttons
  now mean the same thing wherever they are.
- **New project** and **New blank canvas** are in the menu and the list.
- **Delete asks first.** It sat one click from the copy button, it is permanent,
  and undo does not reach across projects.

Every one of these writes to disk before confirming, and the notice ("“Autumn
launch” saved.") appears only after the write has finished — a "saved" shown
before the save is a promise, not a confirmation. One hook,
`useProjectActions`, backs the menu and the list so they cannot drift again.

The menu is positioned against the window: the top bar scrolls sideways on
narrow screens, and a scrolling box clips anything hanging out of it, so the
first version opened and was cut off in the same instant.

## D-100 — an effects library, at three levels

"I had to output a video from this product then take to CapCut to add effects
to it." Asked for at three levels — the whole scene, one element as it enters
or leaves, and a chosen moment on the timeline — so there are three homes,
one library, and one renderer path:

- **Scene effects** (`SceneInputs.effects`) run in the scene's real time, so
  they move with the scene and snow falls at the same speed whatever its
  speed setting. In Lifestyle this is the whole video, with "Part of it" and
  the playhead for a moment.
- **Element effects** (`elementEffects` by slot key or `logo`, and
  `Overlay.effects`) are timed by *phase* — enter, during, exit — not by
  clock, so an exit stays on the element's exit when a scene is lengthened.
  For a template's own element the phase is measured from when it is
  actually visible (its opacity track), not from its layer window: a photo
  in a sequence is seen for a second of a ten-second layer.
- **Timeline effects** (`Project.effects`, Corporate Ads) cover everything,
  scenes and layers, on an FX lane, and stay put when scenes move.

Thirty-eight frame effects (atmosphere, light, camera, stylize) and forty
element effects (entrance, exit, emphasis, light). All procedural and pure:
every particle is computed from its index, the effect's seed (a hash of its
id, so deleting one effect does not reshuffle another's snow) and the time.
Nothing is simulated frame to frame, so the playhead can land anywhere and
the export is the preview. No `ctx.filter` — Safari's canvas lacks it — so
colour looks are blend-mode fills and pixel looks read the frame back through
grow-only scratch surfaces.

Camera moves wrap a scene's layers before they draw (so a shake is the
template re-rendered, not a resampled copy), plus just enough zoom to keep the
frame's edges covered. A timeline camera move has to move what is already
drawn, so it copies the frame once — only while one is active.

Element effects hang off a new optional `fx` on any layer and are applied in
`drawLayer`: motion folds into the resolved props; "onto" effects (a shine) are
drawn isolated and `source-atop` so they never spill off a logo's transparent
corners; glows are the element's own silhouette, tinted and blurred behind it.
None of it is in `build()` or the build key — templates never know effects
exist, and a slider drag never rebuilds anything.

0% intensity means none, fade included — tested for every effect. The
library's cards are live previews drawn by the same renderer on the scene's
own photo, still until hovered.

## D-101 — the logo is drawn by the renderer, with its lockup attached

Reported: dragging the logo in Free moved its outline and not the logo. Cause:
every template built the logo into its layers, and the build key held the
logo's placement *mode* but not its position, so the first drag (switching to
Free) rebuilt once and every later one did nothing. Adding the position to the
key would have re-run whole templates on every pointer move. Instead the
renderer draws the logo after the scene's layers, memoised on its own
settings; templates no longer call a logo builder at all.

The lockup is laid out against the logo *as it appears*: a wide wordmark drawn
"contain" into a square box used to leave the text a third of a box below the
visible mark. It sits a fixed gap from the visible edge — below (default),
above, right or left — at a chosen size and colour, inside one group with the
logo, so they move, fade and take effects together. Pinned to a corner, the
whole unit is pinned, so a lockup never hangs off the frame. In Free, `x`/`y`
still place the logo image's centre, so saved projects open unchanged. The
selection box is the unit, computed by the same `logoGeometry` the renderer
uses; the lockup is measured with one shared text spec.

Logo opacity was also baked into the build and did not update live; it does
now, as a side effect of the same change.

## D-102 — Motion properties, for every template

"I would like to have the properties right in the panel where I can modify
the behaviour of the animation." Templates are pure `build()`s with no
parameters, and giving thirty of them hand-made knobs would not reach designs
not yet written. So the tuning is generic and applied after the build, like
the slot nudges:

- **Strength** scales every movement away from its resting value — the value a
  track holds longest, counting before its first keyframe and after its last,
  which is right for things that arrive, rest and leave, only arrive, or only
  leave. 0% holds still; 200% doubles. Opacity is presence, not movement, and
  is left alone.
- **Feel** gives every move one easing character; a spring is never applied to
  opacity, which it would push past its bounds.

Scene-wide, and per element over it; a tuned container carries its tuning to
its pieces. Speed moved here from Look.

## D-103 — layers fill up before new ones open

Every new element used to get a layer of its own. Now it takes the *highest*
existing layer with room at the playhead (highest, so it lands in front of what
it shares the moment with — the alternative is a photo that appears to add
nothing), and a new layer only when none has room. Clicking a layer's name or
an empty stretch of it chooses that layer: new elements go there, at the
playhead or straight after the clip they would have hit.

Only an explicit choice counts. The first version also followed the selected
clip, which sent every new caption to the end of the last one instead of to the
playhead — the tests caught it.

Clips drag between layers. On release, one dropped on top of another goes back
to its own layer, or the nearest above with room, and a notice says so; emptied
layers close up. One undo step for the whole gesture.

## D-104 — delete, and a menu for everything on the timeline

Delete or Backspace removes what is selected — a layer, an effect, the music, a
scene picked on the timeline, the logo — with a notice that says how to undo.
Never while typing, never under a dialog; a template's own element explains
why it cannot be deleted rather than doing nothing.

Right-click, a long press (touch), or "⋯" on a selected clip opens the same
menu of what can be done to that thing: effects, entrance, exit, duplicate,
arrange, layers, change design, delete. One module (`ui/editing/commands`)
backs the key and every menu, on the timeline and on the canvas.

Lifting the finger after a long press makes the browser click whatever is now
under it — the menu, which had just opened there — and the first item ran by
itself. Pointer clicks in the first moments after a touch-opened menu are
ignored; mouse and keyboard use is untouched.

## D-105 — names: Q Motion Studio, Lifestyle, Corporate Ads; Logo into Look

The product is Q Motion Studio, its mark the owner's own Q, cut from their
artwork by `npm run brand` into the favicon, app icons and top-bar mark. The
modes are Lifestyle (was Showcase) and Corporate Ads (was Motion Ads); the
document keeps its ids, so saved projects need no migration, and the labels
live in one place. The Logo tab became a section of Look — "I do not see a
reason why they are apart" — in both modes, with "Use on every scene" for
ads; its tab went to Motion.

## D-106 — one effects lane, rows that line up, a timeline that grows

Reported together: scene effects "disappear into the scene"; effects could not
be resized or right-clicked; overlapping ones were hard to pick; and the row
labels did not line up with their rows.

- **Every effect is on the lane.** Timeline effects (solid border) and each
  scene's own effects (dashed, "· scene 2") share the FX rows, at their place
  on the project clock. A scene effect drags and trims within its scene; its
  menu can move it to the timeline to cross a cut, and a timeline effect can be
  attached to its scene to travel with it. Effect actions find their effect by
  id, so editing scene 3's effect does not need scene 3 selected.
- **Overlaps stack.** Effects are packed onto as many rows as keep them apart,
  so each has its own clip to grab. Lifestyle's strip under the scrubber is the
  same component, with the same rows.
- **Ends you can see.** Every clip's ends are ten-pixel grips with a dotted
  bar, always visible; right-click, long press and "⋯" open the clip's menu.
- **Rows, not columns.** Each row now holds its label and its lane, so they are
  the same height by construction — the ruler had been 20px beside a 28px
  label, putting every row below 8px off its name.
- **Clips live in one layer over their rows** and change row by position.
  Rendered inside the row, a clip moving between layers was rebuilt mid-drag
  and lost the pointer; the test for dropping onto a busy layer caught it.
- **The panel fits its rows**, up to half the window, and its top edge drags to
  any height (double-click fits again; the height is a per-viewer setting). It
  holds still while anything in it is pressed: a clip moved into the spare row
  adds a row, and a panel that grew mid-drag moved everything under the pointer.

## D-107 — editing on the canvas

"It is easier for users to edit on canvas once the item is clicked."

- **Type into text where it is.** Double-click, Enter, or "Edit text" opens an
  editor over the words, all selected so typing replaces them; the frame updates
  behind it. Enter keeps, ⇧Enter adds a line, Escape restores what was there.
  The editor keeps its place and the original words from the moment it opens —
  clearing the text removes its box from the frame, and the editor must not go
  with it.
- **Replace pictures where they are.** Double-click a photo, a photo layer or the
  logo for a chooser of the person's photos (then the samples) or a new upload.
  Replacing slot 4 of a two-photo scene grows the photo list the way the design
  already reuses, so only slot 4 changes.
- **Delete what makes sense.** Text is cleared (⌘Z or the Text panel brings it
  back); a photo leaves the scene unless the design is at its minimum, when it
  says to replace instead.
- **A toolbar beside the selection** — Edit text or Replace, Effects, Motion,
  Duplicate, Delete, and "⋯" for the full menu — every action of which is also
  in the right-click menu.
- **Shortcuts:** ⌘D duplicate, ] and [ front and back, Enter edit, and "?" (or
  the button in the top bar) lists them all.

## D-108 — a scene lasts its length at its speed

At 2× a ten-second design was over in five seconds and its scene ran on for five
more of nothing — "the timeline is longer than required" — and at 0.5× it was
cut off half way. Changing the design kept the speed, so the mismatch came with
it. A scene's place on the timeline is now its design length divided by its
speed (`sceneLengthMs`), everywhere a scene is placed: spans, transitions, the
free-tier trim, effect windows. Effects that ran to the scene's end, and the
logo, stretch to the new end. The Lifestyle scrubber reads its length from the
document: sampled from the clock, it stayed stale while paused.

## D-109 — a phone gets its own layout

"I am very disappointed with the view on mobile … separate design and UI/UX must
be utilized on mobile." The desktop layout squeezed to 390px scrolled its top bar
sideways (hiding Export), showed five aspect buttons in a row, hid everything
behind "Templates" and "Edit", and gave Corporate Ads a timeline taller than the
picture. Below 760px the editor is now laid out the way phone video editors are
(CapCut was the model asked for):

- **One-row top bar:** the project (its menu holds rename, Lifestyle/Corporate,
  copies, new, switch, theme), one frame-shape button that opens the five
  shapes, and Export. Nothing off the edge.
- **The picture as large as possible**, a transport line under it (time, play,
  undo, redo), then a bottom toolbar of labelled icons — Designs, (Add), Photos,
  Text, Effects, Style — that becomes the selected thing's own tools (Replace,
  Crop/Style, Effects, Motion, Copy, Delete, Done), as CapCut's does.
- **"Choose a design" and "Add your photos"** while the picture is still the
  samples. A new photo takes a sample's place, in order, so the design keeps
  its framing.
- **Every panel is a bottom sheet** over the picture — the same panel components
  as the desktop inspector — that closes by ✕, a tap above it, or a swipe down.
  The effect and scene pickers are sheets on a phone and windows on a computer.
- **Designs move by themselves** on screens without hover: the cards on screen
  play their loops, and a tap opens a large preview with "Use this design"
  before anything changes. Effect cards play while visible for the same reason.
- **Corporate Ads' timeline is folded** to a strip: the scenes to scale with
  their designs as thumbnails, the playhead, layer and effect counts. "Timeline"
  opens the whole thing in a sheet. A one-time note says detailed timing is
  easier on a larger screen — it is a recommendation, not a wall.
- **Replace photo offers the person's own photos and a large upload button**,
  never the samples, in a smaller window on a computer and a sheet on a phone.
- **Light is the default theme**; dark was lifted a step so its surfaces are
  distinguishable and its small print clears 4.5:1.

Tablet keeps the desktop structure with its sheets, but the two buttons now say
what they do: "Choose a design" and "Photos, text and style".

## D-110 — fingers select, then move; two fingers move the view

"To move an object, I would select the object first … click outside an active
object, hold and move should not be interpreted to object movement." On touch:

- A **tap** selects. A finger only **drags what is already selected**; a drag
  that starts on anything else moves nothing.
- A tap **anywhere else puts the selection down** — on another element too, so
  picking the next thing is a second tap, never an accident. Pressing the empty
  stage round the picture deselects on every device.
- **Tap a selected element again for its menu** (a double-tap edits it instead).
  With a mouse, clicking the selected element opens the menu after the
  double-click window, so a double-click still edits.
- **Pinch zooms and pans the view**, never the element; a drag on the empty
  picture pans while zoomed, a double-tap on it or "Fit" puts it back. Points
  are read against the box as drawn, so selection stays exact while zoomed.
- **Picking an element stops the preview** where it is — on the canvas or the
  timeline, by click, tap or menu, on every device — because you chose this
  element on this frame to edit it. Only where a person picks: adding music
  selects the new clip, and that must not stop a preview someone is listening
  to (§10).

## D-111 — photos are stored as bytes, saved on arrival, and never lost silently

"When I refresh the page on mobile, the pictures disappear." WebKit refuses to
store a Blob in IndexedDB in a private window, and Safari has been unreliable
with stored Blobs generally: every photo write failed, the document saved
anyway, and a reload opened a project pointing at photographs that were never
kept. Nobody was told — the restore's list of missing files went nowhere.

- Media is written as its bytes and type (an ArrayBuffer) and rebuilt into a
  Blob on reading. Anything saved the old way still reads.
- A new photograph is saved the moment it arrives, not after the 700ms
  debounce: "add a photo, reload to check" is exactly what people do, and a
  reload inside the debounce lost it. Saves are queued, never interleaved.
- The samples ship with the app and are no longer copied into storage.
- A photo that cannot be reopened is said, in a notice that stays up long
  enough to read; a failed save shows "Not saved" in the phone's top bar.
- The phone tests now run in WebKit as well as Chromium (`phone-webkit`).

## D-112 — a phone gets a picture it can play smoothly, and a first visit that arrives quickly

Played on a mid-range phone the preview managed under twenty frames a second
with hitches past 100ms, and the playheads moved "with little pauses".

- **Resolution.** A phone previews at no more than 2× and 720px on the short
  edge — a 3× screen had asked for 922×1640 redrawn every frame, through blur
  passes that cost in proportion. If playback still misses frames the preview
  steps down to 0.75 and then 0.5 of that, never back up during the session.
  Export is unaffected; it renders at full size from its own rig.
- **Playheads.** The timeline, the phone strip, the Lifestyle scrubber and the
  time readouts follow the clock frame by frame by writing straight to the
  page (`useClockFrames`) instead of re-rendering whole panels twelve times a
  second — smoother and far cheaper.
- **The canvas layer** no longer measures every element sixty times a second
  when nothing is selected; a press works out what is under it on the spot.
  Together: 18–22fps became 42–43fps under a 4× CPU slowdown.
- **First visit.** The video library (mediabunny) loads with the first video,
  and the export and project windows when first opened: the main script went
  from 929KB to 524KB. The service worker registers once the editor is up and
  idle — and not in Data Saver mode — instead of competing with the first
  load, and it no longer precaches every poster and sample photo (2.7MB);
  pictures are cached as they are shown — including the ones this visit
  showed before the worker started, re-requested once it takes over, so the
  opening project still reopens offline with its photographs. The two fonts
  the editor waits for are preloaded alongside the script. A loading screen
  shows before any script arrives, and the canvas says "Loading design…"
  until it can draw. Measured on Chrome's "Fast 3G" profile, first visit:
  something on screen at 1.5s instead of 3.8s, the design drawn at 3.5s
  instead of 4.6s.
- **Design cards** show their poster at once (a soft placeholder until it
  arrives), fetch their loop only while on screen, abandon a download scrolled
  away, and stay as posters on a slow or data-saving connection — including
  one Safari does not report, found out by a loop taking too long to start.

## D-113 — touch screens: a menu that looks like one, no surprise zoom

- The phone's menu is the three-line button, first in the top bar; the logo
  and title follow and open the same menu.
- iOS Safari zooms the page into any field under 16px when it is focused and
  stays zoomed, which hid Cancel and every close button off the edge. Fields
  are 16px on touch screens, and search boxes are no longer focused for you
  there — the keyboard covered half the list before anything was asked for.
- The page itself does not pinch-zoom (the picture has its own pinch zoom).
- A phone on its side gets the phone layout, with a dismissible note that the
  editor is laid out for a phone held upright.
- Sheets cap their height as a share of the screen rather than in `dvh`, which
  a browser that does not know it drops — letting a sheet grow past the top.

## D-114 — long settings show one section at a time on a phone

A caption's settings ran to three screens in a bottom sheet. Inside a phone
sheet each titled `Section` of a panel now registers itself and only the
chosen one draws, under a row of tabs named after them; a toolbar button opens
on the relevant tab (Crop → "Photo 2", a caption's Style → "Content"). The
panels themselves are unchanged and the desktop inspector is untouched.

## D-115 — "Fill frame" fills the canvas

It used to mean "ignore the template's inset", and no template had one, so it
changed nothing. Now, labelled "Fill canvas", the photo becomes a full-bleed
picture behind the rest of the design — its other photos and its words stay on
top — with the design's own timing and fade and a slow 6% push-in. It is a
pass over every scene template's output, applied in the template registry, so
every design gets it and the preview and export agree. The photo stays
selectable and can be moved and resized like any other.

## D-116 — one way in on every screen; clicks select; your photos go everywhere

From a review against a comparable editor and testing on a computer:

- **Tools under the picture, everywhere.** The phone's "Choose a design" and
  "Add your photos", and its Designs / Add / Photos / Text / Effects / Style
  tools, now sit under the picture on tablets and computers too — "an easier
  way for visitors to approach the product, even on desktops". Photos, Text,
  Effects and Style open those pages of the inspector (beside the picture on a
  wide screen, as a sheet on a narrower one); Designs and Add open their own
  windows. The phone's bottom sheets are centred windows on wider screens. The
  tablet's old "Choose a design / Photos, text and style" buttons are gone, and
  its header folds the five frame shapes into one chip so it fits one row.
- **Always there.** "Choose a design" and "Add your photos" no longer hide once
  the picture holds a photo of the person's own, or while something is
  selected.
- **Add your photos fills the whole design.** The picked photographs go into
  every photo slot, in order, across all scenes, repeating a short set rather
  than leaving samples mixed in; a one-scene design takes any extras as new
  slots. Frames and sizes stay, old crops go. One undo puts the old ones back.
- **Clicks select; the menu is a deliberate gesture.** Clicking or tapping an
  element that is already selected used to bring up its menu after a pause —
  "distracting and not the expected behaviour". A click or tap selects and
  nothing more, including on another element while one is selected (this
  replaces D-110's "the first tap only deselects"). The menu is right-click, or
  press and hold on a touch screen; a double-click or double-tap edits text or
  replaces a picture, as before. Dragging still moves only what is selected.

## D-117 — fake depth: z, turns, and depth-sorted groups

Rings, coverflows, tunnels and turning cards need things to pass in front of
and behind each other and to turn away from the viewer. Three animated
properties do it without a 3D engine: `z` (draw order inside a group marked
`depthSort`, re-sorted every frame), and `turnY` / `turnX` (a card turned about
its upright or level axis, drawn as a foreshortened, slightly leaning
parallelogram via one `ctx.transform`, darkened as it turns edge-on and further
when its back is showing). Hit testing walks the same depth order, so a click
lands on the card in front. A slot-tagged photo may sit in a turned card: the
selection box is scaled by the turn so it hugs what is drawn.

## D-118 — kinetic type and counting numbers

Text reveals gained `kinetic` — a line, word or letter at a time, each unit
rising, dropping, popping, scattering, waving, focusing, sliding, splitting,
flipping, stretching, glitching, typing, zooming or tilting into place, in
order, from the end, from the middle or at random, with an optional caret and
a matching exit — and `count`, which counts the numbers in the text up from
zero in their own format ("2,500+", "98.5%"). A figure made of several numbers
("24/7", "4.9/5") stands as written: counting each from nothing read as "0/0".
Randomness is a fixed hash of the unit's index, so every frame is
reproducible and the export matches the preview.

## D-119 — the template catalogue: families and variants

To reach the breadth of the reference product (about 500 scene templates and
36 multi-scene "profiles"), most of the library is now **families**: one
motion idea — a ring of cards, words that rise into place, a product with
callouts — and **variants** of it, each a few lines of data naming the
family, its settings, its copy and its photo range
(`src/templates/_catalog`). The family code (`src/templates/_families`) is
loaded on demand per family, like any template; the data is small and eager,
so the library lists everything without loading code. The manifest is
generated from the catalogue for these, and `lint:templates` builds and
checks every variant and film exactly as it checks a template file.

Coverage against the reference, in our own designs and names:

- **Text Motion** (23) and **Elements** (21): kinetic titles, quotes, big
  numbers, question-and-answer, lower thirds; buttons, seals, ribbons,
  metric cards, checklists, review cards, countdowns, date and price cards,
  end cards — the pieces text-only stories are built from.
- **Product Display** (12): spotlight, callouts, finishes, line-up,
  before/after, turntable, spec sheet, price reveal, detail lens, new
  arrival, range, unboxing.
- **Business** (15): app screens on phones, dashboards and case studies in
  browser windows, pricing plans, client logo wall, testimonials, team,
  speakers, hiring, how-it-works, process, project board, webinar, social
  feed, org chart.
- **Showcase**: Ring Path (15), Flow Track (21), Depth Stage (17), Tile Field
  (12), Deck Motion (12), Hero Stage and Photo Reveal (16), Scene Cuts (14),
  Photo Collage (8), Timeline (7), alongside the earlier Angle Stage, Soft
  Pop, Split Frame and Kinetic Type.
- **Corporate Ads films** (20): ten text-only **Text Stories** (announcement,
  mission, hiring, event, impact report, customer story, new service, sale,
  webinar, thank-you), five **Product Films** and five **Business Promos**,
  each a sequence of the scenes above with its copy written in, so every word
  is editable and every scene swappable.

Not replicated one-for-one: the reference's many near-duplicate variants
(dozens of "Silk" and "Impact" motions differing in a timing value). Where
they differ only in a number, one variant here with an adjustable motion
covers them.

## D-120 — the background is the person's to change

"Allow users to change background too." Style now opens with **Background**:
behind the design, a colour, a gradient, a pattern, a blur of the first photo,
or **your picture** — a photograph of the person's own filling the frame,
drifting slowly closer, with the background colour laid over it at an
adjustable **dim** so the words stay readable. Its colour is set right there,
not only through the palette. "Use on every scene" gives a whole ad one
backdrop. It is reached from a **Background** tool under the picture (and in
the phone's toolbar), and by right-clicking — or pressing and holding — where
nothing is on the canvas. The picture is saved with the project, restored on
reload, and sent to the exporter like any other photo.

## D-121 — every design has its own look; looks restyle in a tap

Every design used to open in the same near-black palette, because a new scene
always got one default look and changing design kept whatever the scene had —
"the dark background on every template makes it look somehow". Now:

- **Thirteen new palettes** — linen, cream, blush, sky, mint, lilac (light);
  sunshine, coral, terracotta, cobalt, emerald (colour); navy, orchid (dark) —
  join the six dark ones, each held to a contrast test (ink on ground and on
  cards at least 4.5:1). Each is paired with its ground as a **look**; light
  looks carry no vignette, which reads as dirt on cream.
- **Each design names its look** in the manifest. Hand-made designs and films
  choose theirs; catalogue variants take their category's looks in turn —
  words-first categories lean light and coloured, photographs in depth lean
  dark — unless they name one. The library is no longer a wall of dark cards.
- **What the card shows is what picking it gives**: choosing a design from the
  library brings its look (undo puts the old one back); a new project opens in
  its design's look; an ad film applies its look to every scene. Adding or
  changing a scene *inside* an ad keeps the ad's look (D-098's continuity).
- **Looks** lead the Style tab: every look as a swatch of the design's own
  ground, ink, card and accent, and "Try another" to step through them — the
  same design, restyled, in one tap. A background picture of the person's own
  survives a change of look; the new colour dims it.
- The free-tier mark turns dark on light grounds; white on cream all but
  vanished.

## D-122 — the open test release can switch Free and Pro

"As product is in development and test mode, add on toggle for FREE and PRO
to test for now. I can take it out later." D-093 kept the tier switch out of
the public build; for the open test it is in, as a two-sided FREE | PRO switch
in the top bar and in the phone's menu. One flag turns it off again:
`OPEN_TEST_RELEASE` in `src/entitlements/testRelease.ts`. The production test
that the public build offers no switch is skipped while the flag is on.

## D-123 — the library folds, and its cards are the colour they open in

With 240 designs and films the library is long. Each category's heading
now folds it away, with a count of what it holds, and "Collapse all / Expand
all" sits by the filters; what is folded is remembered on the device (browser
storage — a convenience, so a private window simply forgets). A search shows
everything it finds, folded or not.

"I would love the templates to show with the background colors for users to
see the exact look before clicking": every card is drawn on its design's own
ground colour (D-121) before its poster arrives, and the posters were
regenerated in each design's look. The poster and loop addresses now carry a
revision (`THUMBS_REVISION` in the manifest, bumped whenever `npm run thumbs`
rewrites them): the service worker serves posters cache-first, so an unchanged
address kept showing a returning visitor yesterday's dark poster for a design
that now opens in cream — the mismatch reported on Kinetic Type.

## D-124 — the Text tab lists every text, and every text can go

"Text on the canvas are hardcoded and they cannot be deleted." The Text tab is
now a list: each text in the design — the design's own and any added — is a
tile showing what it says, which opens to all its settings (words, font,
weight, alignment, size, colour, wrap, shadow, outline, pill, spacing, then
placement, motion and stacking). Each has a delete. A design's own text, once
deleted, stays in the list as "Removed" with **Put back**, which restores it
as the design wrote it; added text is a layer of its own and goes outright.
**+ Add text** puts a new line low in the frame (clear of the headline) and
opens its tile; in Lifestyle it lasts the whole design, in Corporate Ads it is
a three-second clip at the playhead, as before. Text picked on the canvas
opens its tile. The colour control shows the look's ink when the text has no
colour of its own, not white.

## D-125 — on a phone, a finished video goes to Photos

"I exported on iPhone, I only have options to save in Files and Drive." A web
page cannot write into the Photos app; a download on an iPhone goes to Files.
The way into Photos is the share sheet, whose **Save Video** saves it there.
So on a touch screen that can share files, the export no longer downloads on
its own: it finishes with **Save to Photos** (iPhone, iPad) or **Save or
share** (Android), which opens the sheet with the video, and **Save to Files
instead** beneath it. The sheet only opens from a tap, so it is a button
rather than automatic. A computer downloads as before.

Photos too (D-124, continued): "Under text, I am able to add texts with + Add
text button. Under Photos, no." The Photos tab now opens with **+ Add photo**,
which puts the picked photos on the canvas as layers of their own, and lists
them under **Extra photos** with Replace, Settings and Delete. The design's
own photo spots are filled as before.

## D-126 — every colour does what its name says

"On the Looks, the background color is changing the text color, and accent is
changing the background color." Two text designs (Scale Pop, Punch Swap) drew
their ground in the accent and their words in the background colour, so in
them each control moved the other thing; that inside-out mode is gone, and
those two open in colour looks (Cobalt, Coral) instead. Separately, every
button label, seal, badge, price burst and highlighted headline drew its
lettering in the background colour, so changing Background recoloured them
too. Lettering on the accent now has its own colour, `onAccent`: white or
near-black, whichever reads on the accent, worked out from it — so Background
changes only the ground. Text set to Pill takes it as well.

The Colours section says what each one paints: Background, Cards and panels,
Text, Secondary text, Accent — buttons, highlights. The gradient's second
colour says that it is also the cards'. A library test holds every design to
these meanings: no frame-filling layer in the accent or the text colour, and
no words in the background colour.

## D-127 — playback that keeps up, and an export that says how it was made

"On mobile, when I switched to Corporate Ads, the canvas and animations…
are dragging." What was measured, and what changed:

- An exported film was checked frame by frame: 300 frames, none repeated,
  evenly timed. Export renders every frame at its exact time, so a slow phone
  makes it slower to export, never jerkier. The only way a file inherits the
  preview's stutter is the live-recording fallback, used where the browser has
  no frame-by-frame encoder; the export now says so when that happened.
- **Music made playback judder.** While music plays the preview takes its
  time from the audio device, whose clock on an iPhone moves in ~21ms steps
  against a 16ms screen: some frames repeated the time, the next jumped. The
  time is now carried forward between the audio's steps (never ahead by more
  than 50ms, never backwards), so the picture moves every frame and stays on
  the beat.
- **Effects and transitions on Safari.** Their working surfaces were
  OffscreenCanvases; on the page they are now ordinary canvases, which Safari
  keeps on the GPU beside the visible one (copying to an OffscreenCanvas
  measured three times the cost in WebKit). The export worker still uses
  OffscreenCanvas.

## D-128 — deep navy is the product's colour

"A deep navy blue color for the background and offwhite color for the text…
Make deep navy blue one of my main colors for this app." Deep navy (#0d1b45)
with off-white (#f7f4ec) is now the brand surface: the top bar on every
screen, the library's category bars (thick, opaque, with their counts), the
inspector's tabs, the Text tab's tiles and the Extra photos list. One class,
`brand-surface`, re-points the chrome's colour tokens inside it, so buttons,
borders and muted text read correctly on navy without a second set of
styles. The accent moved from violet to a clear blue of the same family; the
phone's status bar and the installed app's theme colour are navy too.

## D-129 — one design becomes the first scene of a longer video

"Add a button somewhere to create multi-scene videos from Showcase and it will
push the current design to Corporate Ads and continue with design as scene 1."
**+ Scene** sits by the play controls in Lifestyle (computer and phone): the
project becomes a Corporate Ads video with the design on screen as scene 1 —
its photos, words and look kept — and the scene picker opens for scene 2.
One undo goes back to the single design.

## D-130 — scenes are rearranged by dragging them

"On the timeline, I should be able to move the scenes around to rearrange
them. That is a natural behaviour." Press a scene on the timeline (or on the
phone's scene strip) and move sideways: past a few pixels it lifts and follows
the pointer, a marker shows where it will land, and letting go puts it there
as one undoable step. A scene lands after every other scene whose middle it
has passed. Less movement than that is still a click; a finger held still is
still the long-press menu. "Move earlier / later" stay in the menu.

## D-131 — every group of settings is a navy bar that folds

"Under Look, Motion and Photos, sections should be having the navy blue deep
bg for clear demarcation… settings should find a way to manage screen, where
I can close item… and I can expand too." Every titled section in the
inspector — Photos, Text, Effects, Style, a layer's or the music's panel — is a
navy bar with a chevron and its name that opens and closes its settings, and
can carry actions on the bar itself (effects carry their delete there). On a
computer each folds on its own and is remembered on the device; in a phone's
sheet they work as one accordion — opening one closes the others — replacing
D-114's row of tabs, so a long panel is still never more than a screen.
Sections inside a section fold on their own.

Effects (the cards inside "Effects on this scene", an element's effects, and
the panel for an effect picked on the timeline) have the same navy bar: name,
type, fold, and a delete that is plain to see.

## D-132 — "Motion" becomes Effects; "Look" becomes Style

"I'm not sure what motion does on the app… if you have to rethink the concept,
please do." The tab held three different things under one vague word. It is
now **Effects** — the same word as the button under the picture — in the
order people reach for them: effects on this scene; the photo or text picked
on the canvas (its entrance, exit and emphasis, then how much it moves); and
speed and movement for the whole scene. The controls are said plainly: "How
much it moves" (was Motion strength), "Movement style" (was Feel), "Speed and
movement" (was Whole scene — motion). The canvas toolbar's and phone's
"Motion" button for a selected element is **Animate**. "Look" is **Style**,
matching the button under the picture. On the timeline the rows read Path,
Effects and Layer 1 rather than Motion, FX and L1.

## D-133 — a phone can change a scene's length and transition

The timeline's scene bar (length, transition, its speed and direction) had no
phone equivalent: a phone could not change how a scene arrives at all. A
selected scene's toolbar now has **Timing**, a sheet with the length, the
transitions as buttons, how long the transition takes, and which side it
comes from.

## D-134 — My brand: colours and logo, saved once, used anywhere

The local first step of the roadmap's Brand Kit. Style opens with **My
brand**: save the current design's colours, ground and logo as your brand, and
put them on any design — every scene of it — in one tap. Kept on this device
as a few colours and the logo's media id (the picture itself is in the media
store with every photo, never in browser storage); "Save this instead" and
"Forget" manage it. Accounts can carry it between devices later.

## D-135 — a video's scenes as pictures: the first Carousel Studio

Export now asks what to make: **Video**, or **Images** — one picture per scene,
taken once each scene has settled (fully arrived, clear of the transitions on
either side). As PNGs they download as one ZIP of numbered slides on a
computer and go straight to Photos through the share sheet on a phone; as a
PDF, one page per scene, which LinkedIn shows as a swipeable document. A
single design exports as one picture. The ZIP and PDF are written by small
in-house writers (stored ZIP with CRC-32; a PDF of JPEG pages), not libraries,
and the slides come from the same renderer as the video, watermark included
on the free plan. This is the roadmap's Carousel Studio built from what
exists: every Corporate Ads scene is already a designed slide.

## D-136 — nothing pushed off a short phone screen

"When I click on some elements… I don't get to see the use this design
button, it's pushed down beyond the screen." The design preview on a phone
was `inset-0` with the video sized by its own aspect, so a tall 9:16 preview
on a short screen (or with Safari's toolbar showing) pushed the buttons below
the fold. The preview is now exactly `100dvh` tall — the visible height, not
the layout height — and the video fills whatever room is left above the
buttons, which never shrink. The Export and Projects dialogs scroll inside
themselves within `100dvh` for the same reason. A test at 375×600 in both
engines checks the button is inside the viewport for a Design and a Video,
and fails on the old layout.

## D-137 — your photos fill the scene you are on

"When I clicked on a scene and add your photos, the photos is applied to all
scenes. I expected… only the current scene." In a video, Add your photos now
fills only the scene being worked on (up to that scene's photo spots), and
says so: "Your 3 photos are in scene 2." Photos has **Use on every scene**
for when that is what you want. A scene with no photo spots of its own points to
Photos → + Add photo, which puts a photo on top anywhere.

## D-138 — the effects already on something come first

Opening the effects library on an element or scene that already has effects
now lists them at the top — "On it now · 2" — each with its controls and its
own delete, above the effects that can be added. You see what is there before
piling more on.

## D-139 — Save to Photos says it saved

The share sheet does not say whether the picture or video was saved. When it
returns without an error, Export now replaces its button with
"✓ Saved — your video is in Photos" (and the same for pictures), so a phone
user knows it worked.

## D-140 — Design and Video

The two modes are renamed for what they make: **Design** (was Showcase), one
scene that can be saved and exported as a picture or a short clip, and
**Video** (was Corporate Ads), a sequence of scenes. A design is a building
block: in a video, **Add a scene** has two sources — a new scene from the
library, or **My designs**, every design saved on this device, brought in
with its words, colours and photos and a cross-fade. So the way to build a
video from your own work is: make designs, then put them in order.

## D-141 — a project file, and one menu on every screen

**Save project file** writes a `.qmotion` file — a stored ZIP of the project
JSON with every photo, sound and uploaded font it uses — and **Open project
file…** reads one back as a new project, so work moves between devices and
can be backed up without an account. The reader accepts only stored entries
from our own writer, checks every listed photo and font before using it, and
runs the usual migrations; a cut-short or altered file is called damaged. On
iPhones and iPads the open picker accepts any file, because iOS greys out an
extension it does not know.

The desktop now has the same single **Menu** as the phone (☰, left of the
logo): New design, New video, Open…, the project file, Rename, Save as, Make
a copy, the quick start, shortcuts and the theme. The small ▾ next to the
project name went: it was a second, partial menu that people did not find.

## D-142 — a quick start on the first visit

A small card on the first visit with three steps — Choose a design, Add your
photos, Export — each ticking itself off when done the ordinary way. "Got it"
or ✕ closes it for good on this device; the menu brings it back. It never
appears in thumbnails or frozen frames, and tests start with it closed.

## D-143 — designs grouped by what they are for

"Organize the design based on purpose." The library opens grouped by what an
organisation needs to say — Headlines & hooks, Products, Sales & prices,
Calls to action, Numbers & results, Quotes & reviews, People & teams, Events &
dates… for designs; Announcements, Product launches & offers, Brand &
company, Customer stories & results, Hiring, Events & webinars, Thanks &
celebrations for videos. A switch keeps the old grouping by style, and search
matches purposes too ("pricing", "hiring"). The mapping lives in one file and
a test keeps every design in a group of its own kind.

## D-144 — any font: the app's, the device's, or your own

The font of any text is chosen from a list in three groups: the app's own
fonts (still the defaults), **Your fonts** — uploaded .ttf, .otf, .woff or
.woff2 files, up to 8 MB, kept in IndexedDB and loaded before the first
frame — and fonts every device has (Georgia, Times New Roman, Palatino,
Garamond, Arial, Helvetica, Verdana, Trebuchet, Impact, Courier, a rounded
and a handwriting face). Uploaded fonts travel in the project file and are
handed to the export worker, so the video matches the preview. A broken file
is refused with a message rather than silently falling back.

Doing this found a real bug: a template text whose words had never been
edited did not take a new font, because the build memo listed only edited
texts. It now includes texts with style overrides too (test fails without the
fix).

I cannot draw new typefaces; free open-source fonts can be bundled with the
app if wanted.

## D-145 — + Add text opens a gallery of styles

"Fonts can have effects… Add texts will show lots of templates with
preformatted effects." **+ Add text** now opens a gallery of nineteen styles
— Headline, Serif, Sticker, Pill, Neon, Shine, Sparkle, Loud, Typewriter,
Script, Glitch and others — each a font, colour and outline or glow with an
entrance and an effect already set, previewed in the scene's own colours. One
tap adds it; everything about it stays editable.

## D-146 — Style keeps the everyday things in view

Style now reads My brand, Looks, Colours, Background, then **More** (folded
by default), which holds texture and timing — things people change rarely.
A section can now start folded; once opened or closed it is remembered.

## D-147 — Your photos: adding never replaces

"When I click take another photo, only the current photo is shown on template
and the previously taken photo is lost … let the photos remain as part of
uploaded photos for the project … I can select active photos and inactive
photos for different scenes."

A phone's camera hands over one picture at a time, and "Add your photos"
used to replace the scene's photos with whatever it was given — so each new
shot replaced the last. Now the project keeps **Your photos**
(`project.photoLibrary`): every photograph added, taken, used on top or as a
background, in the order it arrived, until the person deletes it. It is
saved, reloaded and carried in project files like any photo a scene shows.
Projects saved before it existed read it from their scenes.

Adding only adds: new photos join Your photos and fill the scene's spots
after the ones it already shows, while it has room. A full scene keeps its
photos and says so; the new ones wait in the list. In Photos, a tap uses a
photo in this scene or takes it out — the number on it is its place — and ×
deletes it from the project, from every scene that showed it (those carry on
with their other photos, or the samples) and from the canvas. Undo brings it
back. Phones get a **Take a photo** button beside Add photos. Replace photo
offers Your photos, and a photo uploaded there joins them.

## D-148 — the quick start points at the button

"I expected a popup on the element that you want the user to click as step
1 … something that is interactive and not just series of information that
block screen." D-142's card is now a guided tour: one small popup at a time,
beside the real button — Choose a design, then Add your photos, then Export
— with a ring round it. The person presses the button itself; the popup moves
on once the step is done, however it was done. Nothing is dimmed or covered,
it steps aside while a sheet or dialog is open, and **Skip tour** closes it
for good (the menu brings it back).

## D-149 — Set up for: social posts, business ads, or news and events

"There would be two types of users for the product; 1. Social users who would
use more of gallery for social posts to linkedin, instagram, etc. … 2. business
users who would use it for ads and business posts … ask users one simple
question on visit on what they would do most with Q Motion, this will shape how
the environment would be setup; user would be able to switch mode anyway."

A first visit now asks **What will you make most?**, once per device, after
any saved project has reopened and before the quick start:

- **Social posts** — photo galleries first (the coverflows leading), then
  stacks, moodboards, photo stories; opens on Polaroid Pass at 4:5.
- **Business ads** — products, prices, headlines, calls to action, reviews,
  results; advert films led by launches and offers; opens on New Arrival at
  4:5. The tour points to Video for advert films.
- **News & events** — dates, headlines, quotes, numbers; films led by
  announcements; opens on Eyebrow Title at 4:5 with no photos, and its tour
  skips the photo step. Added because 45 designs and every story film need no
  photos, which suits schools, churches, charities and teams.
- **A bit of everything** — the library exactly as before. Skipping the
  question (✕, Escape, a tap outside, a swipe) means this.

Each choice puts its groups first, opens a **Start here** row of six designs
(four films under Video) above them, and folds the rest — headings and counts
still showing. Nothing is hidden; a search or a Free/Pro or favourites filter
sets the picks aside and shows everything that matches. The "+ Scene" picker
follows the same order.

It is changed from **Set up for** at the top of the library (desktop rail,
the phone's Choose a design sheet, the tablet window) or **Set up for…** in
the menu. A change never touches anyone's work: only a project that is still
exactly the untouched starter (restore finished, nothing to undo or redo,
same content) is swapped for the new choice's opening design, keeping its id
and name. Links that name a design, thumbnails and frozen frames are never
interrupted, and a device whose storage is blocked is never asked.

The choice is a device preference in `localStorage` (`ms.workspace`), never in
a project. Folds are remembered per choice, so one choice's defaults never
leak into another; "everything" keeps the library's old key. On screen the
word is always "Set up for" — "mode" stays with Design and Video.

## D-150 — Purpose above the picture; Social by default; panels that resize

"The purpose did not work at all … Purpose should take small space at the top
of canvas; and selected item should also be deep blue; and only one row … The
default mode should be Social and user would be able to switch."

D-149's first-visit question, the switch at the top of the library and the
menu's "Set up for…" are replaced by one slim row above the picture on every
screen: **Purpose: Social · Business · News · All**, the chosen one in the top
bar's deep navy. Social is on until another is chosen. The quick start's first
step points at it ("Pick your purpose"), which keeps "ask one simple question
on visit" without a window in the way. Everything else of D-149 stands: the
order, Start here, per-purpose folds, and the rule that only an untouched
starting design is ever swapped — now with a changed frame shape no longer
counting as work, and the frame kept.

The library's header is two rows that never clip: search with a favourites
star and a navy fold-all icon, then All / Free / Pro (deep navy when chosen)
and the grouping. Cards take the frame shape chosen in the top bar — a
landscape card for 16:9 — showing the design's own still in that shape, made
by `npm run thumbs` at 360px for every shape it checks; a moving loop of
another shape plays whole rather than cropped. The "+ Scene" picker does the
same.

The library and settings panels resize by dragging their inner edge or with
the arrow keys, are remembered on this device, and return to the usual width
on a double-click; the picture always keeps at least 420px.

## D-151 — Covers & Thumbnails: business post covers and video thumbnails

"If you see the templates in my design, it looks like thumbnail that one can
use for social media posts, or youtube thumbnails … maybe you'd create another
category under Socials & Business."

A new family, `cover`, makes sixteen designs in a new category, Covers &
Thumbnails. Eight are business posts — Corporate Update, Brand Guidelines,
Q3 Report Highlights, Product Launch Info, Weekly Agenda, Milestone
Celebrations, Marketing Strategy, Annual Pitch Deck — and eight are
thumbnails — YouTube Bold, Podcast Episode, How-To Tutorial, Top 5 List, This
vs That, Day in the Life, Course Cover, Live Now. They share one composition:
a bold ground, a brand mark and name top left, a heavy headline, and a
photograph in a rounded panel, arch, circle, taped print or full bleed with an
accent shape behind it. Under the headline sits what the design is about: a
figure that counts up, an agenda that ticks itself off, numbered pillars,
steps, a button, a guest with a moving sound wave, a LIVE badge. Landscape and
square frames put the words left and the photograph right, as a video
thumbnail reads; portrait frames put the photograph above the words. The words
shrink together to fit their column, and a test holds every line inside the
frame and above the watermark band in every shape, with the longest copy
allowed. Every colour is a palette role, so a look restyles the whole cover.
The mark is the company name's first letter, since the person's own logo is
drawn where they place it (D-101).

They are two purposes of their own: Business posts (first for Business,
second for News) and Thumbnails & covers (second for Social, after Photo
galleries), with Start here picks from each.

## D-152 — your photos replace the samples, one for one

"When I add photos, the sample photos still stays there … please remove a
sample photo for each uploaded photos … When user do plus to make design
accommodate 6 photos, you use sample photos for those until the number of
picture uploaded match the design … Photo in this design section should
represent photos for the design template … Extra Photos will add additional
photos that are not part of the template."

A design's photo spot shows one of the person's photos or a sample. Adding
photos — + Add photo, Add your photos, the camera, a drop or a paste — takes
the sample spots first to last, keeping each spot's frame and size. More
photos than samples add spots up to the design's maximum; any beyond wait in
Your photos. A photo of theirs is never replaced by adding, so camera shots
build up (D-147). New spots — the Photo spots stepper, a new scene, a film
applied over their work — show samples the scene is not already showing,
never repeats of their photo; fewer spots drop samples before their photos.
The × on a spot, Use samples again, and deleting a photo from the project put
samples back; on a project saved before Your photos existed, nothing taken
off a spot leaves the list.

Photos reads, top to bottom: Photos in this design (the spots, each tagged
Sample or with an × on the person's own; + Add photo, and Take photo on a
phone); Your photos, only while some are not in the design, where a tap puts
one in the first sample spot; the chosen spot's settings with Replace; then
Extra photos — photos on top, anywhere. A design with no spots shows Extra
photos first, and photos added to it go on top. A paste now lands in one
place (it used to be added more than once), and toasts are centred again.

## D-153 — the timeline shows only what is used, folds away, and one bar adds everything

"The timeline on desktop view has taken almost all screen … show only used
timeline and hide others that are not in use … can I have the + Motion where you
already have the +Photo, +Text … have collapsible timeline in case where it is not
actively used."

- **Rows in use.** The ruler and Scenes are always there. Motion appears once
  anything in the project moves (two poses or more). It is the whole project
  rather than the selection, so the picture does not jump at every click. Effects,
  Layers and Music appear once something is on them, and go with the last thing on
  them. Empty rows with hints in them are gone. A new video's timeline went from
  243px to 131px.
- **It fits, and gives the room back.** The panel is as tall as its rows, up to
  45% of the window. A row that goes gives its height back to the picture, which
  reverses D-106's grow-only rule. The panel still holds still while anything in
  it is pressed. Dragging the top edge sets the most it may take
  (`ms.timelineHeight` is now a cap, so stored heights stay harmless).
  Double-click clears the cap; dragged right down, the panel folds.
- **It folds.** Collapse/Expand in the header folds the timeline to its header,
  ruler and scenes (97px), with a + beside Scenes for a new scene. The choice is
  remembered on this device (`ms.timeline`). With nothing stored, it starts folded
  when the window is under 760px tall. When something new appears (a first motion,
  effect, layer or music), the timeline opens for the visit without changing what
  is stored. The timeline draws the scene picker, so "Add a scene after…" works
  while folded.
- **One add bar.** + Text, + Photo, + Video (Pro; it was + Media), + Shape, +
  Sticker, + Number, + Motion, + Effect, + Sound, + Music.
  - It sits in the timeline's header for a video.
  - It sits beside the scrubber for a design, with Text, Photo, Shape, Sticker,
    Number, Motion and Effect only.
  - It is the phone's Add sheet: Scene first in a video, and a design has Add on
    the phone too.
  - It is one row that scrolls sideways when it does not fit, by mouse wheel or by
    its edge arrow, with a fade where there is more.
  - The tool strip lost its Add and is one row that scrolls the same way.
- **+ Motion** gives the selected layer, template photo or template text a motion
  in one undo step.
  - A layer's motion finishes where its exit begins, so the moment it finishes can
    be seen.
  - The timeline opens, the preview stops at the motion's end, and a toast says
    "Motion added — drag it to where it should finish."
  - On something already moving, it goes to the motion's start and says the bar's
    ends set the timing.
  - With nothing that can move selected, it says "Select a photo, some text or an
    element first."
  - The lane's own "+ Motion" is gone. On a phone a selected layer has Motion, and
    a template element's Animate became Motion.
- **The canvas at 1366×768**, for a new 16:9 video, went from 443×249 to 722×406
  (742×417 folded).

Later: D-162 made the bar the one row of actions and dropped the Motion row; D-163
made Shape, Sticker and Number one + Element and took + Music into + Sound.

## D-154 — smooth motion on a computer

"I am viewing on landscape on system, and I see that the motion drags; please fix
this and ensure smooth motion."

A phone's preview had been capped since D-112; a computer's had not. On a retina
laptop a 16:9 picture drew 1632×918 every frame — one and a half megapixels
through every blur, shadow and grain pass — and played at under twenty frames a
second with nearly every frame late.

- **Playing and paused.** On a computer or tablet the playing picture draws at
  most 0.8 megapixels (1184×666 for 16:9); paused, it goes back to the screen's
  own pixels, up to 1080 on the short edge. The canvas changes size inside the
  frame that draws at the new size, so it never flashes. Export is unaffected.
- **Exactly the frame shape.** Preview sizes are whole steps of the ratio (18px
  for 16:9), so templates lay out in exactly the export's design units — 1920
  wide, where the preview had been 1923 — and a change of resolution never
  rebuilds a design or moves a selection box. On a computer the picture gives up
  less than one step of its box so that, paused, every canvas pixel is one of the
  screen's.
- **Stepping down, everywhere.** D-112's step to 0.75 and then 0.5 now applies to
  computers and tablets too, to the playing size only. It counts late frames
  instead of averaging gaps, which hid stutter: a window (sixty frames or two
  seconds) is slow when more than one frame in eight is more than one and a half
  screen intervals late, or the average gap is over 25ms; two slow windows in a
  row step down. Never back up in a session; a reload or a new frame shape starts
  again. A phone's step is now a step of its capped size, so each one really draws
  less.
- **A paused picture is not redrawn when nothing changed** — only for a new time,
  size, photo, font, design, watermark, video frame or edit, and at least twice a
  second regardless.
- **Blur.** Bilinear steps that stop one doubling short of full size: a
  blurred-photo background costs a quarter to a third as much, 1.7 levels in 255
  apart on average. Each step clears past its edge, which removes a thin dark line
  round every blurred card in the depth designs. Shared with the export.
- **Beside the picture.** The quick start measures its button four times a second
  and on scroll or resize; its ring's glow fades instead of repainting a shadow.
  Keyframe panels hold the playhead still while the picture plays and read it when
  a button is pressed. The performance readout appears in development or with
  `?perf=1`, without a backdrop blur, and shows mean frame time, late frames and
  canvas size.

Measured at 1440×900, 2×: Polaroid Pass 16:9 went from about 19 to 33 frames a
second (39ms to 19ms a frame), Wide Ring from 19 to 35 (27ms to 13ms); paused, two
redraws a second instead of over twenty.

## D-155 — Image and Video

"There are two modes … I need the name to speak to exactly what they are."

The modes are **Image** (was Design) and **Video**; the stored ids stay 'showcase'
and 'motionAd'. Every word that changes with the mode is in one table (MODE_COPY):
in Image the library holds *designs*; in Video it holds *video templates* — whole
videos of several scenes — and a *scene* is one place in the video.

"Play once and stop is enough." Image plays its design once and rests on its
picture moment — the template's posterAtMs (D-033) at the scene's speed and inside
its length, otherwise the last frame — with Replay, and the moment marked on the
slider. Where it rests before the end, a 250ms cross-fade softens the cut. A new
design, a reopened project or a switch to Image plays again from the start once
its template has loaded; ?frozen stays put and ?thumb= keeps looping. Video still
loops.

"Allow the Design to be exportable as high definition images … user can be allowed
to export as videos as well … On Video, only video can be exported." Export in
Image opens on Image: a PNG or JPG of the frame on screen — the frame paused on,
otherwise the picture moment — shown small with the moment named, in sizes named
for what they are for in the image's shape: 16:9 YouTube thumbnail 1280×720 (a JPG
kept under 2 MB), Full HD 1920×1080, 4K 3840×2160; 4:5 Instagram post 1080×1350;
1:1 1080×1080; 9:16 1080×1920; 4:3 1440×1080; and twice each on the short side.
Free saves up to 1080 on the short side with the watermark, Pro up to 2160
(Limits.maxImageShortEdge, which replaces the unused maxExportHeight). Image can
still save a video. Video saves video only: D-135's carousel and LinkedIn PDF are
retired. The real-time fallback says when the file will be without sound.

"After choose a design, you should have Add a scene, and add your photos." Video's
start row is Choose a video template · Add a scene · Add your photos (three
columns on a phone, the icon above the words), and its library tool is Templates.
Add a scene offers New scene or Your images; a saved image comes in with the
layers on top of it, moved and cut to the new scene, in one undo step, so "the
animated version is what is used for that space". In a video the background menu
changes that scene's design rather than opening the video templates. Under an
image, + Scene is now Make a video (+ Video on a phone). Switching a video to
Image keeps the selected scene and the layers over it, sets the other scenes and
the music aside, and says so with the way back. The menu reads New image and New
video. Supersedes D-140's names and D-129's "+ Scene" label.

## D-156 — + Sound: a library of sounds, and clips that loop

"On the + segment, please let us add + Sound … generic sounds with effects that
helps the product to ship out videos with sounds instead of only custom music …
You will loop sounds to match the length of the sound on timeline as applicable.
Maybe you can help with sample sounds for now."

+ Sound opens the sound library: a window on a computer, a sheet on a phone. It
holds four background loops — Upbeat Pulse, Lo-fi Haze, Bright Corporate,
Cinematic Dawn — and eight effects: Whoosh, Swoosh, Pop, Click, Riser, Impact,
Chime, Applause. Every one can be heard first (Listen plays a background round its
loop, exactly as under the video) and added with one press. A background goes
under the whole video from its start, looping, and keeps running to the end as
scenes are added or taken away. There is one at a time: choosing another replaces
it, keeping its start, length, level and fades. The person's own music is never
replaced. An effect goes at the playhead on a Sounds row below Music, where
overlapping effects stack. Your own track is one press away ("Use a music file
from your device…"). Sounds are for videos only.

The sounds are original. Each is synthesised from code (`npm run sounds`): written
chord progressions, drums, bass and hooks for the loops, designed layers for the
effects. Each is checked for loudness (backgrounds −16 LUFS, effects −14 at their
height), clipping (peaks under −1dBFS), DC and a seamless join, and each is the
same bytes on every run. They are mono WAV: MP3 and AAC put a gap at every repeat.
The library is under 4MB, fetched only when a sound is heard or used, cached for
offline use after that, and never saved into a project or a project file, like the
samples (D-111).

Any music clip can now loop: a switch in its panel, a length on the timeline, and
"Fit to video" loops a track shorter than the video instead of leaving silence.
Trims, splits and slips keep a loop sounding exactly where it was. The preview and
the export share one loop (D-052). An export fetches the sounds it needs first,
and stops with the sound's name if one is missing rather than leaving it out of
the file.

## D-157 — one photo in focus at every moment

"At every moment, there must be a focused element that is being emphasized … the
pictures coming into focus to become bigger to fill the focus and becomes smaller
as it leaves focus."

Where several photos share the frame, one is the subject. Each arrangement has a
focus point: the front of a ring, the foot of a Ferris wheel, the crown of a
crescent, the middle of a coverflow or lane, the centre of a marquee's middle row.
The photo reaching it grows (about 1.45×, less where the stage is small), turns to
face you, straightens and comes forward, while the others step back to 0.86× and
darken by `shade`. The motion slows to about a third of its speed there and then
moves on; it never stops, and nothing snaps. Arrangements that hold still take
turns instead: a snake through a lattice's rows, the sweep of the radar arm, the
cards of a dealt deck one after another, the photos round a collage's words. Where
a layout comes and goes, the first photo to arrive takes the focus and the last to
leave keeps it, so no moment is without one. A photo at the edge steps inward as
it grows, so it never leaves the stage, crosses the headline or passes the content
floor; round a collage's centred words it moves to the nearest clear spot and
holds its place while the halo turns. A few designs add a character of their own:
the domino that stays standing, the winning slot reel, the deck card that takes
the empty middle, the polaroid print that rises and straightens. Piles keep their
top card as the subject and darken the cards beneath by depth. Every design's
still, which is also the frame an image rests on, is taken on a focus peak. A test
holds every design in these families to a clear focus at least 80% of the time in
four frame shapes.

Part 2. The Depth Stage, Hero Stage, Timeline, Product and Business families and
the hand-written Angle, Depth and Split designs keep one photo in focus after
their entrance. A moving arrangement lingers on the card at its focus point. A
still one gives each card a turn once all have arrived, never shorter than about
0.7s, so a short scene in a film shows fewer turns rather than a flicker. The
photo in focus grows (never past the stage or under the words), comes forward and
faces you; the others step back and darken, and words dim instead. Things that
stand on something grow upward from it: products on a shelf, portraits above their
names, milestones away from their line. Hand-keyframed entrances play as written
and the focus eases in afterwards. Stacks, before-and-after pairs and full-frame
designs are exempt by design. Library stills sit on a focus peak.

## D-158 — shapes, stickers and numbers (elements)

"Shapes can be added, selected and customized too … animations such as Youtube
like, YouTube subscribe, FaceBook like, lots of library for this … scroll of
applicable elements on smaller screen" and "you may have number elements that can
be added and modified."

Three new kinds of layer sit on the design like text and photos: **shapes**,
**animated stickers** and **numbers**. Each moves, keyframes, takes entrances and
effects, sits on the timeline in a video, spans the whole image in an image,
survives a switch between the two, and exports through the same renderer.

- **Shapes**: box, rounded box, circle, pill, triangle, diamond, hexagon, star,
  seal, heart, speech bubble, arrow and line, plus outline and dashed variants.
  Fill and outline take a look colour (which restyles with the look), a colour of
  the person's own, or none. Corners, points, arrowheads, the bubble's tail, size,
  dashes and shadow can all be changed. The side handles stretch the shape's own
  box, not its scale, so outlines keep their width and corners stay round. A line
  has only its two ends. The templates' own rectangles and ellipses are drawn
  exactly as before.
- **Stickers** are small looping animations drawn by code, not played from files.
  They can loop or hold still, change speed, colours and words, flip where that
  makes sense, and be swapped for another in place with Change sticker…. Stickers
  and numbers only grow from their corners.
- **Numbers** count from one figure to another over a set time, after a set delay,
  with a choice of feel. They support text before and after, decimals, thousands
  separators and a short form (1.2K). Digits sit in cells of one width so the
  figure never shuffles, and the box stays the same for the whole count. The same
  number at both ends is a still number: a step in a circle, a rank, a price. They
  use the text style controls.
- **The library**: + Shape, + Sticker and + Number in the add bar, and "Add an
  element…" on the picture's menu, all open one window (a sheet on a phone) with
  chips that scroll sideways, search, live previews, and what is on the design
  already first, where a tap selects one and × deletes it. Double-click, Enter,
  the selection toolbar and the phone's first tool open each element's own
  settings.
- **Characters**: presets use only Latin-1 characters, because the extended font
  subsets are not loaded.
- **The renamed text style**: the text gallery's "Sticker" style is now
  "Outlined".

Later: D-163 made + Shape, + Sticker and + Number one + Element.

**Stickers.** "Should we have animations that we can add too? … YouTube like,
YouTube subscribe, Facebook like, lots of library for this." Thirty stickers in
four kinds: **Social** (Subscribe, Like, Love, Notify bell, Follow, Share,
Comment, Save), **Reactions** (Laughing, Wow, Heart eyes, Sad, Angry, Cool),
**Badges** (NEW, SALE, Star burst, Check tick, LIVE, Hot, Limited tag, Five stars)
and **Pointers** (Arrow pointer, Tap here, Click, Swipe up, Drawn arrow, Scribbled
circle, Sparkles, Confetti). Each is drawn by code, not played from a file. Each
is a pure function of time and seed, so the preview, a scrub and the export draw
the same frame, and each loop ends exactly where it began. Every sticker has a
pop-in entrance and a gentle loop. It never disappears inside its loop, so an
Image that comes to rest on any moment shows it whole. Words (SUBSCRIBE, SALE,
LIVE, Swipe up…) are labels the person can change. Colours come from the look's
roles where that suits the sticker, and both colours can be changed. Nothing
copies a platform: the Subscribe button is a generic red with a bell, Like is a
thumbs-up in the accent, and there is no play-button logo, "f", camera or platform
name. Shapes are drawn with paths, never emoji, because emoji fonts differ between
devices.

## D-159 — a design's own parts are editable

"The T and the background box cannot be modified, changed, or customized. Same
with Episode 24 rounded background … the numbers cannot be modified."

A template's decoration can now be a **part**: a layer tagged `shape:<name>`, with
a name the template chooses and a label people read ("Brand mark", "Pill behind
the small line"). A part can be picked on the picture, recoloured (the design's
colour, a palette colour or one's own, as for added shapes in D-158), given
another outline colour, moved, resized, turned, stacked, given effects, deleted
and put back. Each change is one undo step. Several pieces that make one thing — a
tile and its letter, a button and its sheen, twenty dots — are one part. A pill,
button, highlight box or chip *follows* the words it sits behind, so dragging the
words carries it exactly, while it can still be picked on its own. Scattered
decoration (confetti, pulse rings) is listed in Style but never picked on the
picture, so empty space still opens the Background menu (D-120). Nothing that
fills the frame is a part.

Changes are stored on the scene (`shapeOverrides`) and applied after the build, as
nudges are, so recolouring never rebuilds. Words drawn on a recoloured part read
on it; words on a deleted part fall back to the Text colour. Style lists **Shapes
in this design** with Put back.

Letters and numbers are text the person can type into, on the picture or in Text.
The brand mark's letter follows the company name until one is typed. Numbers
follow the pattern typed: `1`, `01`, `Step 1`, `A`, `i`, or each one written out;
an empty one hides just that number. Each entry of a list (a pillar, a step) is
typed into on its own.

The photograph's frame now carries the photo, so dragging moves the framed photo,
and front and back mean something.

Doing this found a real bug: a text's colour was left out of the build key, so the
preview kept an old colour that the export had already changed. The colour is now
put on after the build.

The Covers & Thumbnails family came first; the others followed one at a time.

The Business family follows the covers. Phone frames, browser windows and their
buttons, logo tiles, post cards and portrait rings move with their photographs. A
plan's words, a quote's photo and words, and a column's title move with their
card. Plans, prices, features, quotes, names, steps, columns and roles are each
typed into on their own. Step numbers and like counts are numbers people change.
The featured badge, LIVE and the date are the person's text again. A part drawn in
fixed colours, such as the LIVE badge's red or a window's buttons, takes a new
colour too. Every still is unchanged.

Product and Timeline follow. Shelves, plinths, boxes, swatches, callout lines,
spec bullets, the line through an old price, the before/after divider and the
detail lens are parts. A callout's line and a bullet move with their words; a
swatch and the NEW badge (which you type into) move with their product; the strike
line moves with the old price. A timeline's line is one part, each stop moves with
its milestone, and each milestone is typed into on its own. Every still is
unchanged.

Every remaining family and design follows. Elements' buttons, pills, seals, cards,
chips, ticks, bars, ribbons and orbits; Text Motion's panels, rules, brackets,
underlines and quotation marks; Flow Track's film strip; and the rules, rings,
bullets, seams and progress dots of the designs built a layer at a time are all
parts. The countdown's numbers are typed in like any list. Deleting a part keeps
the words and photos that move with it. Only light (glows and scrims) and shapes
that fill much of the frame stay unpicked. A library-wide test now holds every
design to this: no decoration fixed, and no part that can be picked bigger than
half the frame. Every still is unchanged.

## D-160 — the library by purpose on every device, and designs shown in your frame shape

"On mobile, only the Start Here segment changes as I switch purpose … The By
purpose on the left pane is not needed." That phone had the library grouped by
style — one tap on a button whose explanation only showed on hover — and grouping
by style ignored the purpose, so only Start here changed. D-143's switch is gone:
the library is always by purpose, the saved choice is deleted once, and folds
saved while it grouped by style keep their purposes and lose their category names.
A search still finds a design by its style. On a phone or tablet, Start here is
one row that scrolls sideways, so the groups that change with the purpose are on
the first screen.

"When I click choose a design, it should take the aspect ratio." The large preview
now draws the design live with the real renderer, in the project's frame shape,
with the person's photos, words, look and logo — exactly what "Use this design"
gives, since both work the change out the same way (`prepareTemplateChange`). The
design's still in that shape shows at once; the recorded loop stands in only if
the design cannot be drawn. Playback in the editor holds still while the preview
is open. Cards move only in their own shape: the recorded loop where it was made
in that shape, the still in that shape otherwise — never a picture of another
shape boxed inside the card. With a mouse, resting on a card plays it live in that
shape, one card at a time; the "Add a scene" picker does the same, as the scene
would be added or changed.

In Video, a video template is a whole video. The library says so ("Using one
replaces your scenes. To add one scene, use Add a scene."), the large preview's
button reads "Use this video template" with "Replaces your N scenes" under it, and
once it has replaced more than one scene a note says how to get them back.

## D-161 — help that fits the device

"The Help ? shows Macbook help, shortcuts … This shouldn't be the case on other
devices." Keys are written the way the device writes them: ⌘ ⌥ ⇧ on a Mac, iPhone
or iPad, Ctrl, Alt and Shift elsewhere — in the shortcuts list, the right-click
menus, the Export button's tooltip, the undo note and the music panel. A device
counts as having a keyboard when it has a mouse or trackpad, or once a real key is
pressed outside a text field; it is remembered on that device. Without one, the
"?" button is not shown, menus show no key hints, and Help becomes "Touch
gestures": tap, double-tap, press and hold, pinch, double-tap to fit, the undo and
redo arrows, and on a phone swiping a panel down. The menu offers "Keyboard
shortcuts" or "Touch gestures" on every screen, the phone included.

## D-162 — one row of actions under the picture; the timeline keeps only what is in it

"On smaller screens, the timeline section covers largest part of the screen when
indeed it should have been the work area … the timeline should only include
elements (rows) for items that has elements configured or added … I would also no
specialized rows for items that can stack somewhere else if not major elements.
Then, the Choose Design, maybe it should also pack on same row with + Photo, +
Text, + Effect, etc. … Please ensure same buttons are not shown or both items are
not shown two different times with different representations."

**One row under the picture, each action once.** The start buttons (D-109, D-116),
the tool strip (D-116) and the timeline's scene bar are gone. Under the picture
there is one row: Play · the time · a row of actions that scrolls sideways when it
does not fit (D-153). It reads **Choose a design** (Image) or **Templates**
(Video), **+ Photos**, + Text, + Shape, + Sticker, + Number, + Motion, + Effect;
in a video also + Sound, + Music, + Scene and + Video (Pro); an image ends with
**Make a video**. In a video the row is the timeline's header, followed by
Collapse/Expand. In an image it sits over the slider, which now runs the full
width. On a tablet, where the inspector is a sheet, the row ends with
**Settings**, which opens it.

**+ Photos is the one way to add photos on a computer.** It does what Add your
photos did (D-152): each photo takes the place of a sample, one for one; the rest
wait in Your photos; a design with no photo spots takes them on top. The "+ Photo"
layer chip and the Add your photos button went. In the Photos panel the spots'
button reads **+ Add photos** and does the same; Extra photos' button reads **+
Add extra photos**.

**No tool strip.** The inspector's tabs — Photos, Text, Effects, Style — lead to
each panel. Background is a section of Style, and still on the canvas's
right-click menu.

**The scene bar's controls are on the scene.** + Scene is in the row of actions,
so the collapsed timeline's "+" went too. Change design, Length and transition,
Duplicate, Move earlier/later and Delete are in the scene's menu: right-click or
hold its clip, or the **⋯** on the selected one. Length and transition opens the
phone's Timing panel (D-133) as a small window. ⌘D, ⌥← ⌥→ and Delete do the same
from the keyboard.

**Timeline rows: scenes always, then two groups, each only while something is in
it.**
- *Layers:* L1, L2 … with the spare layer to drop onto (D-103), and the effects in
  the gaps between layer clips.
  - An effect is drawn over the whole frame and has no layer in the document, so
    its lane is worked out afresh each time: the first lane from the top where it
    overlaps neither a layer clip nor another effect.
  - A lane beyond the layers appears only when no gap is long enough; it is
    labelled Effects.
  - A layer dragged over an effect moves the effect to the next gap; nothing in
    the document changes.
  - Effect clips keep their look (✦; solid on the timeline, dashed in a scene),
    their drag, trim and menu.
- *Audio:* music and library sounds together, with overlapping clips stacked.
- *Motion has no row.*
  - A moving layer shows a line along the foot of its clip; selected, its motion
    bar (drag, diamond grips) is drawn in the lower half of its own clip.
  - A selected moving template element's bar is drawn on its scene's clip, and the
    scene row grows by the bar's height.
  - A scene with moving elements shows a small motion mark.

Placing effects in the layer lanes is safe: effects are never written to a lane,
layer settling (D-103) ignores them, and they still drag only sideways.

**Phone.** The row of big buttons above the toolbar went, and its height went to
the picture. The toolbar is Templates/Designs · Add · Photos · Text · Effects ·
Style. The Add sheet starts with + Scene in a video and has no + Photos. Photos
are added from Photos, whose panel holds + Add photos, Take photo, the photo spots
and Your photos — the only way to that panel on a phone. Backdrop went: Style
holds Background, and a long press on the empty picture offers Change background.
While something is selected the toolbar shows that thing's tools; Done brings the
main tools back.

**The quick start** points "design" at the row's first button (the first tool on a
phone), "photos" at + Photos (Photos on a phone), and "export" where it was.

## D-163 — a clearer row, one way to add audio, video layers with sound, a chosen picture

"The + Text, + Shape, etc. needs to be very clear to the eyes; just like how you
represented Templates." Every button in the row under the picture is drawn one
way: icon, "+ Label" in ink at medium weight, a visible border, one height and one
hover (the accent's soft tint and border). + Photos keeps an accent outline but no
solid fill — its hover was overridden by the shared one and turned white on white.
"I should have only one button to represent the Shape, Sticker, and Number": one
**+ Element** opens the elements library on all three. "I do not need to have a
separate + Music": + Sound is the one way to add audio, and its library opens on
**Upload your own sound or music** (MP3, M4A, WAV, OGG), which lands as a music
clip from the start of the video, as + Music's did.

"Uploaded video should have volume control … reduce, increase or mute": a video
layer's own sound now plays, in preview and export alike. It is decoded with the
picture and never stored as a clip; it is derived from the layer (`playedAudio`):
it starts with the layer, loops the whole video exactly as the picture does, lasts
as long as the layer, at `volumeDb` (−40…+6, default 0 = as recorded). `muted`
schedules nothing; a video with no sound track has none. **Videos in existing
projects, silent until now, play their sound at 0 dB, unmuted** — the recording as
made is the least surprising default, and Mute is one press. The inspector's Sound
section has Mute and Volume (one undo step per drag), or says "This video has no
sound."

"Let the animation stop on a specific image so that it can be the basis for export
to JPG": in Image mode, paused on a frame, **Use this frame** (or dragging the
picture mark) sets `Project.pictureAtMs`. The design plays once and rests there,
and Export → Image saves it ("Your chosen frame · 2.40s"). A frame paused on
elsewhere still exports as it is on screen. **Reset frame** returns to the
design's own picture moment; choosing another design forgets the chosen frame.
Undoable and saved with the project, with no schema change.

The phone's timing note ("Detailed timing work is easier on a larger screen")
closes itself after ten seconds, with a quiet × to close it sooner.

## D-164 — a new design stops on its picture, not at the end

"When a template is selected on Image mode, let the auto-play stop on the cue
and not play all the way to the end. The user can always click play to
intentionally see how it runs to the end." The play the editor starts by
itself in Image — a new design, a reopened project, a switch to Image — now
stops on the picture moment (the chosen frame, or the design's own) instead of
playing to the end and coming back to it, so nothing plays past the picture
and there is no cut back to it. Play and Replay are the person asking to see
the whole design: they still run to the end and then rest on the picture
moment (D-155). Moving the playhead by hand during that first play lets it
play on to the end. A design with no picture moment stops at the end, as
before.

## D-165 — photos on a phone: the library, moving photos, the waiting photos, and Video mode

"On mobile, when I click on Photos to upload photos to replace the sample
pictures, upload from library doesn't upload nor replace the sample photos … Take
photos works." Every photo picker now asks for `image/*` instead of a list naming
image/heic. With the list, an iPhone hands over the original HEIC, which then has
to be decoded on the phone — slowly, or not at all, for several large photos. With
`image/*` the phone converts each photo to JPEG as it hands it over, as it always
did for the camera. A HEIC that still arrives — dropped, pasted, or from a
computer — is decoded as before (D-011). + Photos, + Add photos, Take photo and +
Add extra photos keep their file inputs in one place, mounted once by the editor,
so a phone sheet that closes while the library is open can no longer take the
input with it. Only that one upload takes pasted pictures, so a paste is added
once. While several photos are read, the button counts them ("Reading 2 of 5…"). A
photo that cannot be read is named, with the reason, in a toast as well as beside
the button, saying what was added too ("3 photos added; 1 could not be read.
IMG_123.HEIC: …").

"The pictures cannot be moved around or rearranged." The spots used HTML drag and
drop, which touch screens never fire. Now a finger rests on a photo for 350ms,
then drags it; moving sooner is a scroll of the panel. A mouse drags after a few
pixels. The photo lifts and follows the pointer, its own spot fades, and the spot
it would go to is outlined. Releasing there moves it — one change, one undo step —
and selects it. A tap still selects. Move earlier and Move later move the chosen
photo one spot, as the dependable way for anyone and for the keyboard; both say
"Photo moved to spot N."

"I will rather like the pictures to be listed right under the Photo spots section
where I have x of n … since those two actions speak to the same thing and
section." The project's photos that are not in the design are now listed under the
Photo spots stepper, always in view, headed "Not in this design — tap one to use
it". There is no "Your photos" section to open any more. On a design with no photo
spots they wait under + Add extra photos, which places them on top. Messages say a
photo is "still in this project, under Photo spots".

"The + Video is not self-explanatory … + Video Mode." The switch reads **+ Video
mode** on a phone and a computer, and Video mode's clip item reads **+ Video
clip**, so two different buttons never both say Video. "It would be good to see
the video mode without that popup since the design will already be scene 1; then,
you can have a quick tip on the + Add." Switching no longer opens Add a scene. A
small tip points at where scenes are added: on a phone the toolbar's Add ("Your
design is scene 1. Tap Add, then + Scene, to add more scenes."), elsewhere + Scene
in the bar. It closes after ten seconds or when tapped, is shown once per device,
and the phone's timing note (D-163) waits until it has gone.

## D-166 — a scene keeps the main tools, a tap goes to that moment, and the strip shows your scenes

"When I tap on the scene 2, I see these options: Design, Timing, Effects, Copy,
Delete, Done … when I click on a scene, the menu for image design is what should
be displayed (Designs, Add +, Photos, Text, Effects, Style) … Can you toggle the
menu when the timeline is clicked so that I do not have to click on done." On a
phone a selected scene no longer swaps the toolbar. The main tools stay, acting
on that scene, and a slim row of the scene's own actions sits above them:
"Scene 2", Change design, Timing, Effects, Duplicate (was Copy), Delete apart and
last, and a quiet × that puts the row away. Tapping the scene again or the empty
picture does the same; the scene stays the one the tools act on. There is no
Done for a scene. The row scrolls sideways when it does not fit, with the scene
and the × always in view, and is a labelled toolbar ("Scene 2 actions"). Panels
opened from the main tools in a video of several scenes say which scene they
change: "Photos · Scene 2". An element's own tools still replace the main ones,
so the two rows are never shown together.

"When I click a scene it selects the entire scene and I cannot select a specific
time during the scene." A tap on a scene in the strip, or a click on its clip on
a computer, pauses (D-110) and moves the playhead to the moment tapped inside it.
A key press chooses the scene without moving the playhead; dragging still
rearranges scenes (D-130).

"While the pictures of the design changed, the timeline still shows the sample
pictures." The strip and the clips show each scene as it was made — its photos,
words, look, logo and parts — drawn by the real renderer, small, at its picture
moment (D-155). A scene is drawn again only when something that changes its
picture changes, one at a time in the browser's idle time, and the design's
poster shows until its first picture is ready.

"A new scene added should not inherit the pictures of previous scene, however …
the uploaded pictures should be available for selection." A new scene keeps the
logo and colours (D-098) but starts on the design's sample photos; the project's
photos wait under Photo spots, one tap each (D-165), and Use on every scene is
still there. Duplicate still copies everything. This replaces the part of D-137
and D-098 that carried photos into a new scene.

## D-167 — Elements: everything in the design, to pick and change

"On Video mode, when I add a new scene and I select the scene, I should have one
of the menus saying customize design … the most important thing for every scene
is to be able to modify the elements of those scenes … I would prefer a way to
see all design elements and select them to update as I like." **Elements** lists
everything in the design (Image) or the selected scene (Video), in reading order
under headings: **Photos** (each spot, "Sample" on a sample), **Words** (each
text by its name and words, each entry of a list on its own), **Shapes and
parts** (every part, scattered ones too — this is how they are reached), **Logo**
and **Added on top**. In a video the layers are on the timeline, not in a scene,
so a scene lists those seen during it, by when they arrive, with their time.

Choosing a row does exactly what a tap on the picture does, so the element's own
tools and settings open. If it is not on screen at the playhead (a word that
arrives later), the playhead goes there, paused: to the picture moment when the
element is seen then, otherwise just after it arrives. A deleted part or text
stays in the list, dimmed, with **Put back**; choosing it puts it back and picks
it. The list is worked out from what the preview last drew; it costs nothing
per frame.

On a computer it is the inspector's first tab, before Photos, Text, Effects and
Style: words and photos are not a style. On a phone in a video it is the first
action in a scene's row; in an image it sits beside Play, so the toolbar keeps its
six tools and Add stays for adding. A pick on a phone closes the sheet so the
element's tools are in view.

It works without a mouse: one Tab stop, then the arrow keys, Home and End, and
Enter or Space; rows are named with what they are and their state ("Photo 2,
sample", "Brand mark, shape, deleted — put back") under real headings; the
selected row is marked and follows the picture; rows are 44px on touch, and
scrolling respects reduced motion. The Add-an-element picker is now named as it
reads, so a screen reader never hears two things called "Elements".

## D-168 — Welcome back, a question before a video becomes an image, and Scene Cuts that read

"When I open the application again, it goes straight to my last design … it would
be nice to have a popup if an existing design exists to ask if user would like to
discard existing design or start a new one. You can also let them know they can
save the design." Opening the app afresh — a new tab or window, or the browser
started again — onto a project with work in it asks **Welcome back**: the design's
picture, its name and when it was last changed, **Continue editing** (also Escape)
or **Start a new design** — the menu's New image or New video, in the mode of the
design left. "Your designs save automatically on this device. Open them any time
from Switch project, at the top" (on a phone, "from Open… in the menu"). Nothing
is deleted: there is no discard here, since deleting a project cannot be undone.
Work is anything that differs from a workspace's starter or an empty new video
(`hasWork`). A reload of the tab in use is carrying on, not coming back, and asks
nothing; nor does a deep link, a frozen frame or a thumbnail. Nothing else is
remembered.

"In a video mode of multiple scenes, if a user clicks to go back to Image mode,
popup to tell user that their design will be lost and only one scene will be
available in the image mode and let them confirm; let the available scene be
scene 1." A video of more than one scene, or with sound, asks **Switch to Image
mode?** and says exactly what stays and what is set aside — "An image is one scene.
Scene 1 stays, with the layers over it; scenes 2–5, the layers over them and the
sound are set aside. You can undo this." — with **Switch to Image** and **Stay in
Video** (also Escape). Scene 1 is kept, not the selected scene (supersedes D-155's
rule). It stays one undo step, and the toast after it says how to get the video
back. A single scene with no sound switches without asking.

Both questions are real modal windows: focus starts on the first answer and stays
inside, Escape gives the answer that changes nothing, focus returns where it was,
no key reaches the editor behind, and on a phone the buttons are full width and
44px tall.

Scene Cuts' photos fill the frame edge to edge in every shape: their box is the
frame's own shape, 4% over, rather than the photo frame's 3:4, which left strips at
the sides of a wide frame — the photograph is the frame, so Frame ratio no longer
applies there. Their words, and the full-frame Photo Reveal designs', are light
with a soft shadow over the scrim whatever the look, as Soft Pop's words over
photos are: a light look's dark ink was unreadable on a dark photo ("Behind the
shutters").

## D-170 — resets that reset everything, edits that stay put, stickers that never vanish

"Reset the whole layout" put moved elements back but left recoloured, re-outlined and deleted parts as they were. It is now **Reset layout and shapes**: every position and every part back as the template made them, in one undo step. The note says what has changed and that words and photos stay, and a toast offers undo. Style's **Put every shape back** stays for bringing back deleted parts alone, colours kept.

**Edits stay on what they were made on.** Taking a word out of a list (a step, a pillar, a feature, a quote) moves the entries after it up one, and now their nudges, effects, motion and part changes move with them. A change on the third step stays on that step, now the second. The changes on the entry taken out go with it. An entry's parts are found from what the design draws: everything joined to the entry's words by `follows` that repeats once per entry, such as a step's disc or a pillar's pill and number. Taking an entry out is an undo step of its own. A number taken out still leaves its place empty, so nothing moves. Photos behave the same way: Delete on the picture, and the Photo spots stepper dropping a sample from the middle, keep each photo's changes on that photo. Reordering photos still leaves changes with the spot. Typed numbers do not renumber when a word goes.

**A design's parts are its own.** `shape:pill` in one design and in another are different shapes that share a name. A part's colour, outline, deletion, nudge, effects and motion are kept only while the design is the same, and go when the design changes, in the same undo step. Words, text styles, and text and photo nudges carry on as before (D-098), because a text slot's id means the same thing in every design.

**Stickers never vanish (D-158 kept).** The Drawn arrow and the Scribbled circle were empty for about 4% at each end of their loop, so an Image resting there showed nothing. They are now whole across the seam. Late in each loop the stroke fades to a faint copy and a fresh one draws over it, then the whole stroke is back underneath, with no jump. A test now requires every sticker to show visible ink at every sampled moment.

**Scene pictures on the timeline** are never narrower than a 16:9 one (36×20). A tall video's picture shows its middle, where designs keep their words; at its own shape it was 11px wide. Wide shapes are unchanged.

**A product callout's dot stays on the product.** The dot and line are one part that moves with the product. Dragging the callout's words now turns and stretches the line so it reaches them, instead of carrying the dot off. Every still is unchanged.

**Only what can be seen is picked.** An element is picked only by the part of it inside the picture and inside any mask window it is drawn in, so a marquee band or ribbon running past the edges no longer answers clicks on the space around the picture. Its outline, handles and drag still cover the whole element, so dragging something partly out of the picture neither shrinks its box nor slows it down.

Linux reference pictures for the artboard tests are committed beside the macOS ones.

## D-169 — no Done on a phone, Elements always in reach, and an app anyone can use

"Accessibility is important to me right now. We need to clean this app up." And
earlier: "Can you toggle the menu … so that I do not have to click on done to get
the other menu; that way, I can have both context menu and regular menu with a
single tap … than the Done which I never knew it was there."

**Every selection keeps the main tools.** What D-166 did for a scene, everything
now does on a phone: a photo or text of the design, a part, a layer (photo, text,
shape, sticker, number, video clip), the logo, an effect, a sound or music clip.
The toolbar — Designs/Templates, Add, Photos, Text, Effects, Style — stays, and
the selection's own tools sit in a slim row above it, headed by what it is
("Text · Headline", "Sticker · Subscribe button", "Part · Brand mark", "Music ·
Lo-fi Haze"). Each keeps its tools; only their place changed. The row is a
labelled toolbar, scrolls sideways with its name and × always in view, has 44px
targets and Delete apart and last. The quiet × puts the selection down; so does
tapping it again (after the double-tap window, so a double tap still edits) or
the empty picture. There is no Done anywhere on a phone: the effect panel's
became a × ("Deselect"), and the tablet sheet's reads Close.

**Elements is one tap away whatever is selected**, beside Play in an image and a
video alike, so it is no longer also in the scene's row (D-162: each action once).

**Accessibility.** An audit of the editor, library, inspector tabs, phone
toolbar and sheets, pickers, export window and both questions, at 1366×768 and
390×844, light and dark, now runs as tests/visual/a11y.spec.ts and fails on
serious or critical findings. Small print clears 4.5:1 everywhere: light muted
#575761 and faint #66666f, dark faint #9a9aa6. Every window is modal in full —
focus goes in, Tab stays inside, Escape closes (not while a video is being made),
focus comes back — through one hook shared by the pickers, sheets, Export,
Switch project, Save as and Shortcuts. The inspector's tabs work with the arrow
keys. A phone's primary controls are 44px: the top bar, the transport, the
sheets' ×, the pickers' search and Cancel. Picker tiles and menu items show the
focus ring. Under reduced motion the chrome's scrolls jump and no preview loops.
Two exceptions are accepted and listed in the test: the 9px test-release note,
and the developer-only frame-time overlay. @axe-core/playwright is not yet
installed; the test makes its checks directly and can adopt it later.

**One sticker plays at a time on a touch screen.** In the + Element picker the
tile a finger last rested on plays while it is in view, otherwise the one most
in view nearest the middle; the rest show their still. A computer still plays a
tile on hover or focus; nothing plays for reduced motion.

## D-172 — a video's sound in step with its picture, Frame ratio only where it works, and axe

A video layer's sound loops over exactly the picture's length (`exactWindow`). A decoded track a few milliseconds shorter than its picture is padded with silence each time round, and a longer one is cut, so every repeat starts with the picture's. Before, a shorter sound came round early and drifted further out of step on every loop. Preview and export share this through the one scheduler. An export started while a video has not loaded yet stops and says so, rather than leaving its sound out without a word.

A design whose photos keep a shape of their own declares `photoFrameRatio: false`: Scene Cuts (whose photos fill the frame), the Business, Pitch Deck and Cover designs, and Contact Sheet. On these, the Photos tab shows "This design's photos fill the frame." in place of Frame ratio, and keeps Size mode and Crop. A test builds every design at three ratios and holds the flag to what actually changes.

The accessibility test now also runs axe (WCAG 2.1 A and AA) on every screen, with the same two accepted exceptions. Its findings are fixed:
- Visible words are part of each control's name (effect tiles, the Free / Pro switch, Elements rows, look tiles).
- A clip's ⋯ sits beside the clip rather than inside it.
- Trim handles are hidden from assistive technology.
- Looks and Text styles are groups of buttons, no longer list items.

The menu's tooltip names New image and New video, the way to start afresh, and its labels are no longer cut short. Welcome back is unchanged: a reload of the tab in use does not ask.

## D-171 — what ships is what was tested, fast enough on a phone, and no failure is silent

**The production build is under test.** The suite runs against `vite build` + `vite preview` with `PW_PROD=1`: 302 passed, 0 failed, 114 skipped. The tests that read the dev-only handle skip there with a reason (`a11y`, `library`, `sounds`, `timelineSpace`, `welcomeBack`, one in `phonePhotos`). A new version of the app now waits for the person: the service worker no longer skips its wait, and a notice offers Reload, saved first. Taking over at once left the open page running old code, whose designs could then fail to load.

**On a phone.** `npm run measure:phone` measures cold load, first frame, preview frame rate and memory on a 390×844 touch screen with Fast 3G and the CPU slowed four times. The build names each purpose's opening design in the page as a `modulepreload` (`deploy/openers.ts`, checked by a test), so it downloads with the editor rather than a round trip after it. The first frame came 0.5–0.85s sooner. The preview keeps a photo only as sharp as the preview can show: its short edge at most the artboard's long edge, its long edge at most twice. A 4000×3000 photo is 2560×1920 (20MB) rather than 3840×2880 (44MB); eight added 230MB rather than 400MB. The video export decodes the files itself as before, and a picture larger than 1920 decodes them again (§9's two bitmaps). Cold load is about 4.5s against §14's 2.5s: the editor's code (275KB compressed) and fonts (82KB) are 2.1s of Fast 3G on their own. Code-splitting is the next step. `?perf=1` shows the readout on a phone too.

**Nothing fails without a word.** One module (`src/ui/shell/failures.ts`) chooses the words from the error, and a notice can carry its action and stay until dismissed.
- **Full device:** "This device is out of storage…", only when the browser says so.
- **A design or window that did not download:** offline-aware, with Reload. Chrome remembers a failed module, so only a reload fetches it again; it saves first.
- **MP4 unavailable:** "MP4 is not available in this browser — WebM will be used", and Export stays pressable.
- **Export:** out of memory, no storage, a missing download, a worker that stopped without a word, and keep this tab open. A sound that is not ready keeps its own words (D-172).
- **An error while drawing the editor:** a boundary saves the document and shows "Something went wrong — your work is saved" with Reload.

**MP4 tested up to the encoder.** The container and encoder settings live in `src/export/container.ts`, which the worker uses. Unit tests check H.264 High with key frames every two seconds, AAC, and a fast-start MP4 that reads back as 1080×1920 with both tracks. The format check asks with the export's own frame rate and bitrate. Mediabunny requests level 4.1 at 1080p60, where the H.264 table says 4.2. This is pinned by a test and on the owner's checklist; if a browser refuses it, the check falls back to WebM, and the fix is `fullCodecString` `avc1.64002a`. This build's Chromium encodes H.264 High, so the MP4 export tests run here too.

Rejected:
- An in-page "Try again" for a failed download, because Chrome never fetches the module again.
- Lowering §9's export-size rule, which would make exports soft.
- Caching drawn shadows to raise the frame rate on this GPU-less machine: not contained, and not representative of a phone.

## D-173 — a phone downloads the phone's editor, and the rest when it is wanted

Cold load on a phone (`npm run measure:phone`: 390×844, CPU 4×, Fast 3G, production build) went from 4.38s to 3.91s, median of five runs. The entry chunk went from 282KB to 184KB compressed, and a cold load from 403KB to 341KB.

**Each device's layout is a chunk of its own** (`src/ui/shell/layouts.ts`). The phone's layout and the wide one (library, inspector, top bar) are chosen by `useLayout`. The build names each in the page as a `modulepreload` behind a media query matching `useLayout`'s breaks (`deploy/layouts.ts`, checked by `useLayout.test.ts`), so a device fetches only its own, alongside the editor. The start-up screen stays until the layout has arrived, so the editor still appears whole. A layout change after opening keeps the current layout on screen until the other has downloaded.

**Everything a tap opens is fetched on first use or when idle** (`src/ui/shell/parts.tsx`, `prefetch.ts`): the export window, project list, effect, element, photo and sound pickers, shortcuts, a video's timeline and the phone's panels. Most likely first, one at a time, 1.5s after the first frame, never when the browser asks to save data. A part already here draws in the same frame. One that did not download says so: a window closes with the D-171 notice, a layout or the timeline shows the message in its place, both with Reload. The service worker precaches every new chunk, and `offline.spec` passes.

**Fonts are unchanged.** The interface uses the system font. The canvas needs both faces, which the opening designs use, and both are already the only files preloaded.

**2.5s is not reachable this way on Fast 3G.** Of the 3.9s, the page is 0.6s, the downloads about 2.7s (184KB editor, 37KB layout and opening design, 82KB fonts, 9KB CSS) and running the script and drawing about 0.55s. The budget allows about 170KB before the first frame, and fonts and CSS are already 100KB. Brotli on the real host saves about another 34KB. Next would be loading effect and sticker art on demand, with a load-before-drawing step like the templates have (D-029), including in the export worker.

Rejected:
- Deferring Inter or Archivo: every design draws with them, and §3E forbids a frame in a fallback face.
- A lazy catalogue: the library and the design list read it synchronously (D-029).
- Lazy-loading the context menu: it tracks the pointer that opens it.

## D-174 — Soft editorial · Clay: the UX0 foundations

The owner: "I need you to do a major facelifting for this application … The glassmorphism, modern views, the user experience upgrade, and accessibility upgrade … I prioritise clarity and softness that can cause stickiness for the users." The chosen direction is Soft editorial · Clay: warm paper, ink text, fine hairlines, softer radii and gentle warm shadows. One terracotta accent (`#ad4824` light, `#e57d55` dark) is kept for the main action, focus, sliders, switches and the chosen tab. Chosen filter chips and the New badge use ink, so the person's designs stay the most colourful thing on screen. The tokens are rewritten in three layers (primitive, semantic, component); every name the app used is kept and re-pointed. D-128's navy becomes ink or the sunk band, and D-130/D-131's navy section bars become soft header bands that fold exactly as before. Glass is only for what floats. Menus, dialogs, sheets and notices are frosted, with the blur on a layer behind the content so `fixed` children still cover the screen. Bars take only the frost's tint. The frost is written as `rgb()` with alpha so contrast checkers can read it, and turns solid where the browser can't blur or the person asks for less transparency. A colour field is painted once with gradients behind the chrome. The stage is a calm neutral in both themes (`#e7e3dd` and `#100e0c`). Archivo is used for headlines, Inter for everything else. Motion uses tokens, with short ease-out timing and press scaling, all set to zero under reduced motion. Every text and background pair clears WCAG AA in both themes, with the ratios listed in `DESIGN.md`. The shared components are restyled once so every screen inherits them. Behaviour, the renderer and template output are unchanged; no thumbnails regenerate.

**Studio calm (decided with the owner after UX0).** "The work area shouldn't be distracting … I need a product that will resonate well with a larger audience." Clay's warmth belongs to the landing page. In the studio the chrome is near-neutral, the stage a true neutral so colours read as they export, and the accent is spent only on the screen's one main action (Export) and focus; secondary actions, sliders, tabs and chosen items are ink and grey; selection handles are a neutral contrast colour that shows on any design. Done in UX2.

**Where the product is going (recorded for later work).** Signing in is on this device for now: Open Studio goes in, later visits go straight to the studio until Sign out. The owner plans user accounts, storage to collaborate on designs with others, and building with AI. So "nothing leaves your device" is how it works today, not a lasting promise: copy and decisions from here on present privacy in words that stay true once accounts and shared storage arrive.

## D-176 — Studio calm: the UX2 studio frame

The owner, after seeing UX0 in the studio: "Think well if that color works perfectly for the work area; I guess it is perfect for landing page. But, the work area shouldn't be distracting … I need a product that will resonate well with a larger audience." So the product has two surfaces. The landing page keeps Clay; the studio sets `data-surface="studio"` on `<html>` (so menus, dialogs and notices opened at body level follow it) and re-points the semantic tokens without renaming any. Its chrome is near-neutral stone with only a whisper of warmth (`#f6f5f3` page, `#fdfdfc` panels, `#1c1b1a` ink), and a neutral charcoal in dark (`#181817`, `#201f1e`), not brown. The colour field is off. The stage is a true grey with no hue, `#d9d9d9` light and `#2c2c2c` dark, so a design's colours read as they export and both light and dark designs have an edge. The accent budget: terracotta (`--c-cta`, `ui-btn--cta`) is spent only on Export and the focus ring. Everything else that was "accent" — a panel's one primary, + Photos and the add chips, sliders, switches, the chosen tab, tiles, rows, the timeline's chosen clip, the playhead and the picture-moment mark — is ink and grey, by re-pointing `--c-accent` to ink inside the studio. Danger stays red. The selection on the canvas is a white line between dark keylines with white, dark-edged handles, the same in both themes, so it shows on any design. The phone's transport and timeline summary, the scrub bar and the pane resizers move onto the shared classes. Notices sit at the foot of the stage, never over a control or an open sheet. Every text pair clears WCAG AA, listed in DESIGN.md. Behaviour, the renderer and template output are unchanged; no thumbnails regenerate.

## D-175 — a landing page, signing in on this device, the account menu, and a new Q

The owner: "This app should normally have a landing page which will market the app … I should be able to click on Open Studio, or some CTA on the header section to begin design and if logged in, redirect to the designer view until signed out to come back to landing page … the profile picture circle and when you click, I have your accounts and subscription, preference, and sign out … when logged in, right before that, I would prefer to have the Open Studio there."

**Two pages, one page file.** `/` is the landing page and `/studio` the studio. Accounts do not exist yet (§12), so signing in is on this device: Open Studio and Sign in set `ms.session` (a small record, `{kind:'device', since}`, so a real account can take its place). While it is set, `/` goes straight to `/studio`. Sign out confirms in one line ("Your designs stay on this device."), saves, clears it and opens `/`; projects stay. `public/route-boot.js` decides before anything draws. The build writes it into the page, and the security policy allows that one inline script by its hash. Any editor parameter (`template`, `scene`, `aspect`, `frozen`, `thumb`, `perf`) opens the studio at `/` or `/studio` without signing in: a shared link is a look, not a visit. Plain `/studio` signs in, as the installed app opens there (`start_url`). Unknown addresses go to `/`. Going in from the landing page counts as opening afresh for Welcome back (D-168).

**Each page downloads only itself.** The landing page and the studio are chunks of their own. The build lists each page's chunks, including D-171's opening designs and D-173's layouts, in an inert `<template>`; the boot script uses only the opened page's. The landing page fetches the studio once its first screen has settled (not on save-data or 2G), and opens it in the same page. Hosts serve the page at `/studio` (`_redirects`, `.htaccess` rewrite, no-cache header), and the service worker serves it offline.

**The landing page** is Soft editorial · Clay at full warmth, on its own `--lp-*` choices so the studio's calm surface (D-176) never reaches it. The hero's two designs are drawn by the app's own renderer on the lightest sample photos, after the stills; they pause off screen and in hidden tabs, have a Pause button, and hold their picture under reduced motion. Then: how it works in three steps, a showcase by the library's purposes whose cards open that design in the studio, Image and Video, what is in the studio, "How it works today" (privacy as how it works now; accounts and shared storage named as coming), pricing read from the entitlements, a last call and the footer. On a phone (Fast 3G, CPU ×4) it shows its words and pictures in 3.1s on 204 KB, none of it the studio's. The studio's cold load is 4.45s against 4.14s before on the same machine: two more requests, mostly on HTTP/1.1.

**The account** is a circle at the end of the studio's top bar and the phone's, opening a frosted window: on this device since when; plan with the Free/Pro test switch; storage used here; "Accounts are coming"; theme Light, Dark or System (new, stored in `ms.theme`); a reduced-motion note; Help and shortcuts; Sign out. The theme button, the tier switch and "Nothing leaves your device" left the bar.

**The Q** is redrawn for Clay (`brand/q-mark.svg`, `public/favicon.svg`): a paper ring on an ink tile, its tail in clay. `npm run brand` rasterises every PNG icon from it under the old names.

Rejected:
- A second HTML page for the studio: the service worker's offline fallback and every host's rewrites would have had to choose between two pages.
- Preloads straight in the page: the landing page would have downloaded the studio.
- Pulling the boot script in as a separate file: 0.6s on a phone before any page code started.
- Two lazy landing chunks: they split the studio's code into three more requests.

## D-177 — the studio is open to everyone; signing in is asked at the export of Pro content

The owner, after approving D-175: "You will allow users to go to the Studio and only let signed out users to sign-in when exporting. That way, users do not need to login before they do anything on the app … Keep that in mind in your developments." And then: "The sign-in to export is only applicable when pro content is used."

**Nothing signs in on the way in.** Open Studio, Browse designs, every showcase card, the keyboard path and `/studio` itself (where the installed app opens) open the studio signed out; `public/route-boot.js` no longer writes `ms.session`. Going in from the landing page still counts as opening afresh for Welcome back (D-168). Anyone can make, edit and export designs signed out. Signed out, `/` is the landing page, also for someone who has been in the studio; signed in, `/` still goes straight to the studio, and Sign out still returns to `/` and keeps the projects. The header's Sign in signs in (on this device) and opens the studio.

**Only an export of Pro content asks.** Pro is exactly what §12's limits gate, read against the Free plan (`src/entitlements/proContent.ts`, `exportNeedsAccount(project, choice, signedIn)`): a Pro design in any scene or the Pro ad a video came from, a video clip on top, a video longer than Free allows for its mode, or a picture larger than Free saves. Not the missing watermark, which follows the plan rather than the export and would make every Pro export ask; 720p and 1080p videos are for everyone. It is asked at the export window's own Export, not on opening the window, because a picture's size is chosen there, so the top bar, the phone's Export and ⌘E all reach the same one question. "Sign in to export" says why ("This export uses Pro features (a Pro design). Sign in to export it."), that signing in is on this device for now and accounts are coming, and offers Sign in and export or Not now. Signing in carries straight on with the export as chosen; Not now or Escape changes nothing. It is the shared question window (D-168): focus trapped and returned, 44px answers on a phone, axe-clean in both themes.

**One place to sign in.** The landing page's Sign in, the account menu's and the export's all go through `requestSignIn()` (`src/entry/session.ts`), which signs in on this device today and is the one function a real account flow replaces.

**The account menu signed out** says "Not signed in" ("Everything works signed out. Exports with Pro features ask you to sign in.") and offers Sign in in place of Sign out; the plan switch, theme and help are the same either way. Signing in there keeps the person in the studio.

The suite stays seeded as signed in (`tests/support/storage.ts`), so exports never stop to ask; the signed-out cases start from `SIGNED_OUT_STORAGE`. Every later change keeps this rule: no sign-in wall before Export, and none at Export for Free content.

Rejected:
- Asking when the window opens: a picture's size is only known once it is chosen, and asking twice in one export is worse than asking once at the end.
- Counting the missing watermark as Pro content: on the Pro test plan every export would ask, whatever it held.

## D-178 — UX3: the library, pickers and dialogs on one window

The owner wants a calm, clear, soft studio that "will resonate well with a larger audience", and "the work area shouldn't be distracting". UX3 puts every picker, dialog and card in the studio on one set of shared classes, so someone who has learnt one window has learnt them all. A picker is a frosted window (`glass ui-dialog ui-picker`) over the scrim: a sheet from the bottom on a phone, a window in the middle from 640px. Every window has the same header: an Archivo title, one line saying what happens, then the search, then Cancel or Close. Chips use the shared chip, with the chosen one filled in ink. Footers put the secondary first and the primary last; the primary is ink, except the export window's Export, which keeps the one terracotta button. Phone targets are 44px. Designs and tiles follow one card rule: the panel, a hairline, a 14px radius, a soft lift on hover, and an ink ring when chosen, never the accent. The design is the only colour on a card. Element tiles are no longer drawn in the open design's colours (navy squares with cyan shapes on a dark design, white on white on a light one). They sit on a neutral grey and are drawn in the studio's ink, read from the theme; stickers keep their own colours. On the design, an element takes the design's colours as before. New is ink on the panel; Pro is its own quiet amber, still told apart. Uploads, list rows, empty and loading states, progress and the close icon also use the shared classes. The export window changed in look only; every control and message works as before, including D-171's messages and D-177's sign-in prompt, which now sits on the restyled shared question window. Behaviour, the renderer and template output are unchanged; no thumbnails regenerate. Left for UX4: the account menu (being changed by D-177 at the same time), the phone's Frame shape, Menu and Scene timing sheets, the effect editors, and the text gallery.

## D-179 — UX4: the final pass

The owner wants a calm, clear, soft product that "will resonate well with a larger audience"; "the work area shouldn't be distracting"; "Accessibility is important to me right now." UX4 finishes the facelift. The last screens move onto the shared classes. The phone's Frame shape and Menu sheets use rows ringed in ink, and the Scene timing sheet uses chips filled in ink. The account menu uses the shared window header, with its shadow taken from the tokens (`ui-menu--window`). The effect editors inside the effect picker use the shared chip, badge, field and icon button, and the text gallery's tiles are shared cards. Notes over a picture use one class (`ui-pic-label`, a 60% black tint with white words). Chips that pick or filter what a window shows are 44px on touch (`ui-chip--pick`, decided by the owner); rows that do not fit scroll sideways with fading edges. Motion is short, eases out, and comes from where things come from: a phone sheet rises from the bottom; a window in the middle and a menu fade in where they will be, with the dimming fading in on a layer of its own. Arrivals are transitions from `@starting-style`, using transform and opacity only. Nothing arrives this way on the studio's first paint, because `data-motion` is set on `<html>` only once the studio has drawn. Closing is instant. Nothing in the chrome loops except progress; the quick start's glow pulses three times and rests. The landing page's rises are shorter (480ms). Notices used to be invisible with reduced motion on, because their rise also centred them; they are now centred by `translate` and simply show. Safe areas are respected by both top bars, the phone toolbar, sheets, pickers and the landing page. The sideways-phone note is a modal window with its own focus. What is read on a phone is 14–15px. Every control's visible words are part of its accessible name. The last raw radii, colours and strokes are on tokens (`--r-mark`, `--pic-label-*`, the landing page's `--lp-ok`). The accessibility spec now covers the new sheets, the effect editors, the text gallery and a 375×667 phone, with a check that nothing scrolls sideways. Behaviour, the renderer and template output are unchanged; no thumbnails regenerate. A preview that plays only when it is in view (the design cards, element tiles and effect tiles) could be measured while its sheet was still below the screen and then stay still; it now looks again once the sheet has finished rising (`lookAgainWhenSettled`).

Rejected:
- Scaling windows and menus in, or sliding them by a few pixels: a control measured or read a fraction smaller while it arrived.
- A separate always-present region for notices to be read from: every notice's words were on the page twice.
- Exit animations on windows and sheets: a window that lingers keeps focus it no longer means to hold.

## D-180 — effects and stickers are drawn with code fetched when a design needs it

The effects' and stickers' drawing no longer ships with the editor. A phone downloads 236KB of script and style before the first frame rather than 252KB (compressed), and 230KB of script on a cold load rather than 246KB. Cold load did not measurably change: `npm run measure:phone`, median of five, gave 4.78s before and 4.65s after on one run, 4.72s and 4.77s back to back on another. 16KB is about 0.09s of Fast 3G, inside the spread between runs. On this machine D-173's build also measures 4.7–4.8s.

**What the editor reads at once is a manifest; what draws is a download per category.** Names, categories, descriptions, settings, timings, sizes, colours, labels and keywords are in `src/core/effects/manifest.ts` and `src/core/stickers/manifest.ts`, written from the art files by `npm run art:manifest`. The library, pickers, timeline, inspector and Pro checks read them as before. The drawing is nine chunks, one per frame-effect category, one for element effects and one per sticker category, each 1.2–6.5KB compressed. Two sources of truth, as for the templates (D-029): `src/core/art/art.test.ts` fails if they disagree, and if any drawing file can be reached statically from the editor, either layout, the pickers, the renderer or the export worker.

**Load before drawing, everywhere** (`src/core/art/load.ts`). Whatever draws asks whether the art its document uses is here and fetches it if not. The artboard and library previews do nothing until it has arrived, not even resize the canvas, which would clear it, so the picture keeps the frame before the edit. Picker tiles wait the same way; the pickers bring their art in their own download. The export worker, stills, the landing hero and the real-time recording fallback wait before their first frame. Art already here draws in the same frame. Asked for art that has not arrived, the renderer draws nothing for it and counts a miss; the tests hold that at zero. A failed download shows D-171's notice with Reload, once. The service worker precaches the new chunks, and `offline.spec` opens the sticker picker offline.

**What else the phone downloads first was checked.** The inspector and the project-file code are not in it. The chunk named after the account menu is mostly the artboard. Effect rows, the add bar and the motion bar are drawn by the scrub bar on the first screen.

Rejected:
- Loading the account window on first tap: 1.5KB saved, and a "Loading…" moment on a slow phone.
- Moving effect descriptions and settings out of the manifest: about 3KB, and the inspector reads settings at once (D-173's lazy catalogue).
- Drawing a frame without a part that has not arrived, or a blank in its place: the frame before the edit is kept instead.
- A chunk per effect or sticker: about a hundred requests where nine do.

## D-181 — the photo in focus is bold

"When a picture is in focus it should cover a large part of the frame, bold, so nobody has to zoom on a phone."

The photo in focus now takes most of its stage, not a fixed step above the others. Each family works out its own peak: the size at which the card fills a set share of its stage, 0.82 to 0.94 depending on the family. It is never below D-157's peak, and the cards round it are spaced so it never lands on a neighbour. A card steps inward a quarter of the way into focus, so a large card never pokes past an edge, crosses the headline or passes the content floor. It also comes well forward, in front of piles and stairs.

- Single-photo designs are sized to fit their stage whatever the frame shape.
- Covers give the words at most two fifths of the height.
- One-sided timelines run their line near the far edge. The milestone in focus grows over the others on its side, never over the line or a label.
- Every library still sits on a focus peak, and the thumbnails are made at each design's real length.

A test holds every photo design, in 4:5, 9:16, 1:1 and 16:9, at its still and at every focus peak, to 70% of the frame's width or 55% of its height. Collages are held to 55% or 45%. There is a short allow-list of word-led and labelled designs, each with its reason.

Rejected:
- One global size multiplier: it would crowd collages and push stacks off the stage.
- 60% height in 1:1 and 16:9: it cannot be met without covering the headline.
- Letting the photo in focus cover labels or captions.
- Shrinking cover headlines below thumbnail legibility.

## D-182 — Video gets more films, a Start here that fits the purpose, and Play in the Export colour

The owner: "the templates on Video are not much. I need more templates … The start here seems not to be showing relevant ones for the category selected (socials, business, news, or all) … the Play button should be a color that is easily seen. So, do color you used for Export button." Video had 26 films, 10 of them words on a colour, and seven business-shaped groups, some holding one film. There are now 23 more catalogue films, built with `film()` from the library's own scenes, so every word stays editable and every scene can be swapped. All carry photos and 14 open with them. Eleven are Social Stories (a weekend recap, a travel diary, a year in review, a birthday, a wedding, a makeover reveal, a daily vlog, a recipe, a fitness journey, an outfit carousel, quick tips). Seven are business films with photos (new stock with its price, a menu special, a property listing, a grand opening, a review reel, an app tour, an event recap). Five are News Films (a breaking update, a weekly round-up, a milestone, results, a new starter). Each is 3–6 beats and 12–17 seconds, with a hook, a middle and an ending, one palette, varied transitions and British English sample copy. Five video groups are added (News & updates; Shops, food & places; Recaps & memories; Lifestyle & looks; Tips & how-to), each purpose orders all twelve for itself, and every group holds at least two films. Start here is now chosen per purpose in both modes. Social's Video picks are photo-led films about a person's own life. Business's are what a business sells, shown in its own photos. News's are the update, the week, the announcement, the date and the milestone. All, which had no picks, gets a best-of with its own caption, one pick from each of six groups across all three purposes. Every pick sits in its purpose's first groups, and a switch opens Start here, All included. Play, Pause and Replay wear Export's `ui-btn--cta` fill in every state and both themes, with an icon beside the word, under the picture and in the timeline, and round at 44px on a phone. The accent budget is now Export and Play. Posters and loops were generated for the new films only.

Rejected:
- Keeping All without picks: its first screen was the first group's first card, whatever the person wanted.
- Folding the new films into the old purpose groups: "Brand & company" would have held birthdays, and Social's first group would still have been business-shaped.
- A new outline or tinted Play button: the owner asked for Export's colour, and a third colour would break the budget's point.
- Changing Play's fill on hover or between states: a button that changes colour as it toggles reads as a different control.
- Text-only openings for social films: their posters read as words on a colour, the very thing the owner found too common.
- Picks longer than 15 seconds: the free cap would cut them on export.

## D-183 — a calmer pace, and Pace beside Play

The owner: "On the video templates, I see that the transition are too fast. Transitions on the animated elements are too fast and before user understands the element in focus, it goes to another. Can you please add a function to allow user define the speed? Make it clear and make it easy for users to do this. Then, for the default, let it have considerable delay." A photo's turn in focus lasted 0.1–1.3s in a film's short scenes, because every design shared its length out among all its photos. Turns now last at least 2.6s (`PACE.turnMs` in `kit.ts`): about 2s fully in focus, the easing applied twice so a photo holds still for three-quarters of its step, and 0.6s to hand over. A scene too short for every photo features fewer of them, spread across the set, the first and last kept so the hand-overs at each end still hold (`turnsIn`, `stepsIn`, `focusClock`, `turnLength`, `visitedCard`, applied across the families and the hand-written designs). Film transitions are 0.7s (a white flash 0.6s), beats that show several photos are at least 6–7.8s, and words-only films have 0.4s more a beat so the longer overlaps leave the words their reading time. At Steady the photo films now run 12–23s and the story ads 10–30s; `filmPace.test.ts` holds every turn to at least 1.9s in four shapes and every film to the free length. The owner chose a 30-second free video (60 for an image, unchanged). Pace sits beside Play under the picture and in the timeline: "Pace: Steady" opens Calm (0.7×, "Each photo lingers"), Steady (1×, "Balanced; the default") and Lively (1.4×, "Quicker, more energy"), each with the length it then plays, and a fine slider. It is every scene's existing speed (`look.speed`), so it is saved, reopened, exported and undone as speed always was, and the Motion tab's Speed (one scene) stays in step; scenes at different speeds read "Mixed", and a choice sets them all. A choice is one undo step, a slider drag one more; a scene added later takes the video's pace. It is a popover on a computer and a sheet on a phone, the rows whole 44px targets with drawn radios. A video's pace sits on the phone's line with Play; an image's line is full, so its pace sits right under Play at the end of the slider. Library stills moved onto the new focus peaks, and posters and loops were regenerated for every photo design and film.

Rejected:
- Slowing everything uniformly (a default speed of 0.7×): words and simple motions would drag, and a short scene would still flicker through every photo.
- A new "pace" field in the document: it would duplicate `look.speed` and could disagree with the Motion tab's Speed.
- Pace only in the Motion tab: three taps away from where someone watching it go by too fast already is.
- Scaling transitions with the pace: a 1s crossfade at Calm reads as a fault, not as calm.
- Calm 0.5× and Lively 2×: Calm dragged words, and Lively brought back the very flicker the owner reported.
- Keeping the free video at 15s: the calmer default puts most photo films past it.
- Putting Pace on the phone's Play line in Image mode too: with + Video mode, undo and redo it pushed Play off-centre and over Elements.

## D-184 — designs open on photographs that fit their purpose

The owner: "the images would work better if they are product images, or human pictures … For socials, it would do well to have human pictures to capture lifestyle." They generated 29 photographs from assets/samples/SHOT-LIST.md in three sets: A, social and lifestyle (ten, 4:5); B, products and places (eleven: seven products at 4:5, the watch 1:1, the living room and a wide boutique 4:3); C, people at work (four 1:1 headshots and four scenes: a team meeting, a stage, a shop owner, an evening event). `npm run samples` encodes them at their delivered size, never upscaled, as WebP at 0.72, stepping down to 0.60 for a photo that would pass 150 KB (only the park run). The 29 come to 2.3 MB, each 12–146 KB. The eight landscapes of D-049 stay on disk and re-encode byte for byte, so a project saved with `sample:dune` still opens and draws; no design chooses them any more. Names, sets, shapes and descriptions live in `src/media/sampleNames.ts`, and which design shows which in `src/templates/samplePhotos.ts`, by purpose group: the social groups, thumbnails, timelines, before and after, headlines and the social films take set A; products, sales, business posts and the product and shop films take B; the people designs take C's headshots, a name over a picture takes C's scenes, and news, events, numbers, hiring and announcements take C's scenes, then A; apps, lists and brand films take C's scenes, then B. Each list is ordered and holds at least ten different photos, so a scene of up to ten spots never shows one twice. A design with an obvious subject names its first photo (each business post and product design a different product, each thumbnail its topic, each film its subject), and the photo groups take turns among the five strongest A photos, so the library is not forty cards of one party. Headshots go only to designs that frame a portrait beside a name. Picking a design deals its samples afresh from its own list and leaves the person's photos where they are; "Use samples again", the × on a spot and more spots draw from the design's list too. A film deals its own set with one running position, so neighbouring beats never open on the same picture, and its portrait beats share a running list of headshots. Designs were written against B's names before B arrived; `B_STAND_INS` showed A and C in their place, and it is empty now. The landing hero shows a party, the sea, a shop and a latte, 267 KB against the landscapes' 276 KB, and a phone opening the Social studio fetches 640 KB of samples instead of 1001 KB. Every poster, loop and still was regenerated, at thumbs revision 5.

Rejected:
- One set for every design: product shots in a birthday collage, and a stranger's party behind a pricing post.
- Storing set B's names in documents and resolving stand-ins at draw time: the media store is keyed by id, and a project would change its pictures under the person when B arrived.
- Headshots as filler wherever a set ran short: a square portrait cropped to a strip or a tiny card is worse than a lifestyle photo.
- Upscaling the 895×1120 photographs towards 2,340 px for full-bleed exports: it invents detail and costs bytes for it.
- Encoding the plain-background product shots and headshots at a higher quality to reach 60 KB: no visible gain at 0.72.
- Rotating every group's first photo by a hash of the design's id: films and products read better with a chosen subject, so only the photo groups take turns.
- Keeping the landscapes in the landing hero for their lighter weight: four warm, human photographs cost slightly less.

## D-185 — every person once: designs open on their own number of photo spots

The owner: "Yes, fix the team headshot repeats." Meet the Team and Hiring Roles draw six people, but a link, Start here or a thumbnail opened them on four photo spots (a flat `DEFAULT_PHOTO_COUNT`), and a design with fewer photos than places cycles through them, so the first two headshots appeared twice. It was not only the team: 106 of the library's photo designs draw at least their slot `default` (`cardCount` in `kit.ts`), so every deck, ring, flow, halo, tile, timeline and depth design whose default is above four opened with repeats, posters included. Seven whose default is below four (Parallax Depth, Pull Focus, Spotlight, Flip Cards, Panels, Picture in Picture, Phrase Swap) opened with spots to spare, and How It Works, a design of words that takes photos only when given them, opened on four samples; it now opens without.

**A design opens on its own number.** `openingPhotoCount()` (`src/document/defaults.ts`) reads the slot `default` the manifest now carries for every scene design, held equal to the template's own by `library.test.ts`, so there is no second table to keep. `createScene` and `createProject` use it, and through them the link and thumbnail route (`store.ts`), the All workspace's opener (now three spots on Parallax Depth) and the landing. Picking a design (the library, Start here, the scene picker's replace) gives a scene of samples exactly the new design's number, dealt from its own list; a scene holding the person's photos keeps every spot and grows with samples to that number if it has fewer (`fitPhotos`). A new scene and a film beat already took the design's default or the beat's own count.

**Designs that drew more than their spots.** Each was given enough spots, or made to draw only its spots, whichever kept its look:
- Single marquee rows (Endless Ticker, Film Strip, Rising Pillar) now hold every photo, and open on as many as a 9:16 row shows: 8, 8 and 7, from 6, 7 and 6. The first photo used to come round again beside itself where the row wrapped.
- The marquee walls (Tilted Rows, Offset Mosaic, Drift Columns) open on 10, the whole of their list, from 8–9. A wall of 15–48 tiles still repeats past its list, by design.
- Slot Reels opens on 4, the fewest reels it draws; on 3 its fourth reel showed the first photo.
- Timelines draw a stop for each photo rather than at least their default, because a stop is a milestone with its own words: a film's "Day 1 … Day 5" was five labels and a sixth, unlabelled stop showing the first day again.
- Eight film beats with fewer photos than their design draws now have its number: the weekend recap's polaroid drop (5) and film strip (8), the travel diary's Ken Burns (4), the recipe's close-up (4), the outfit carousel's coverflow (6), the property listing's rack focus (5), and the two photo walls (10).

**The landing** plays the polaroid pass on seven prints, so its light set is seven photographs (adding the stage speaker, the creator's desk and the candle): 404 KB, from 267 KB, fetched after the page has drawn.

A person's photos fewer than a team's six: the team opens on theirs once each, in the first spots, and headshots in the rest, whether picked from the library or dealt by a film (`dealPhotos`), never their photo twice.

`src/state/openingPhotos.test.ts` opens every photo design and every film beat by each route — a link, Start here and the library from each workspace's starter and from an empty video, a new scene, every film, the landing — in every frame shape it takes. It checks that its spots repeat no sample within the design's list (ten at least), and that it draws no spot as two photographs: given one spot more, a design that cycles draws its earlier spots less (`src/templates/_test/drawnPhotos.ts`). Slices, reflections, reel faces and a row's wrap are the same photograph in pieces and do not count. Changed tests: `createProject()` and the All opener have three spots, and picking the team from four samples gives six people. Posters, frame-shape stills and loops were regenerated for the 124 designs and films whose opening changed, at thumbs revision 6.

Rejected:
- Raising the blanket four: a single-photo design would carry spots it never draws, and a design of three planes one it never shows.
- A table of each design's "people count": the slot `default` already says how many a design draws.
- Making the decks, rings and flows draw only as many as their spots: a ring of three cards or a coverflow of four looks empty, the reason they draw their default at least.
- Giving the marquee walls as many spots as tiles: forty-eight is past the twelve §14 allows, and they repeat by design.
- Keeping a scene of samples at its old count when a design is picked: four samples into the team showed two people twice, and a link to the same design opened it differently.
- Four landing photographs and a shorter polaroid pass: the landing would show a design the studio does not open.

## D-186 — lighter pictures: small hero photos, leaner posters and loops

The owner: "Can you minify the pictures? Or optimize the pictures so the page size is lighter?" Measured on the production build, a phone opening the landing page downloaded 577 KB of pictures and a desktop 692 KB, most of it the hero's seven full sample photographs (404 KB). The first screen of Designs on a phone fetched 195 KB of stills and 479 KB of loops. Nothing visible was to be lost.

**The hero draws small copies.** The hero fetched the full photographs (895×1120 and the like) and shrank them to 900 pixels. A canvas measuring what it draws showed the polaroid pass needs a print at most 535 pixels tall (its 264×469 picture on a desktop, at twice the screen; 396 on a phone), and the thumbnail design 220. Prints are cropped to fill, so for photographs of 4:5 or wider the height is what counts. `npm run samples` now also writes `public/samples/hero/<name>.webp`, 540 tall (432×540 for a 4:5, 960×540 for the stage speaker), at the samples' quality 0.72, resampled with `createImageBitmap`, which is crisper than the canvas's own smoothing; `--hero` writes only those. The seven come to 125 KB, from 404 KB, and the hero never enlarges one. At twice the size the latte's foam is a shade softer than the old draw; at the size a phone shows it the two are the same. "Add your photos" on the landing shows three of the same copies, so they cost nothing more; it used to show the full ones. `HERO_PHOTOS` moved to `heroDesigns.ts` so the script can name them without loading the renderer, and the service worker keeps the copies with the other pictures. The full samples, their size and quality (D-184) are unchanged byte for byte, and the studio and exports still draw them.

**Posters and frame-shape stills at WebP 0.72**, from 0.86 and 0.82. Nine designs were rendered as `npm run thumbs` does and saved lossless beside WebP at 0.5 to 0.82, then compared at twice the size a card shows them: headshots (Meet the Team), faces on the beach (Portrait Lift), a pale gradient with thin rings (Pulse Halo) and a dark gradient (Unbox). At 0.72 faces and gradients looked the same as at 0.82 (SSIM 0.984 against 0.989); at 0.66 cheeks began to soften, for 6% less. Every poster and still was regenerated with `npm run thumbs`, not re-encoded: posters 37 KB to 24 KB on average, stills 14.0 KB to 10.6 KB.

**Loops at 550 kbps**, from 900. Recorded at 350 to 900 kbps, frames from the same moment matched 900 at 550 and 650 (rooftops, braids, faces at twice their size); 450 began to smooth fine detail. All 279 loops were regenerated: 41.6 MB to 30.4 MB, 153 KB to 111 KB each. The saving is less than the bitrate suggests because the new loops carry more frames, 47 of 48 on average against 45. MediaRecorder records in real time, and on a busy machine heavy designs (decks, rings, depth) drew as few as 20 of the 48 frames a loop asks for, and would stutter. `gen-thumbs` now counts the frames each take carries, records again up to four takes when it falls more than four short, keeps the fullest and names any still short; every loop now has at least as many frames as the one it replaced. `--shard=i/n` splits a full run across processes. Thumbs revision 7, and the landing's `?v=7`.

Measured again with the same script: the landing page on a phone 577 KB to 261 KB of pictures, on a desktop 692 KB to 350 KB; the first screen of Designs on a phone 195 KB to 155 KB of stills and 479 KB to 360 KB of loops. The studio's opening is unchanged at 282 KB: it draws the full samples it may export. In the repository, `public/thumbs` went from 71 MB to 51 MB.

Not changed: the landing's strip draws five square stills at 64 pixels from files made for 360; a smaller set would save about 40 KB but is 279 more files to keep.

Rejected:
- Hero copies 640 or 720 pixels: nothing measured needs more than 540 tall, and 720 cost 204 KB for no visible change.
- Hero copies at a higher quality: 0.8 and 0.9 cost 155 and 267 KB, and the slight softness at twice the size came from resampling, not from the encoder.
- Stills and posters at 0.6 or 0.66: faces soften, for 6 to 12% less than 0.72.
- Loops at 450 kbps or lower: fine detail smooths; at 350 it blocks.
- Loops at a lower resolution: a phone card shows them about 510 device pixels wide, so 540 is what they need.
- Re-encoding the existing WebP and WebM files: each would carry its earlier losses twice.
- Rendering loops frame by frame and encoding them with ffmpeg: steadier and smaller, but a new pipeline and a tool outside §4.

## D-187 — real accounts: Better Auth on a Cloudflare Worker and D1

The owner: real accounts replace "sign in on this device" (D-175). Sign-in is by Google, a one-time code by email, or a passkey; there are no passwords, and Apple comes later. The studio still works signed out, and sign-in is asked for only at Export of something Pro (D-177). Projects stay in IndexedDB on the device whatever happens to the account. Plans are free, pro and team, stored on the user as `plan` (default free) and `planEndsAt`; entitlements read the plan from the session, and signed out is free. Admins come from the server secret `ADMIN_EMAILS`: they get the role at sign-in and lose it when their address leaves the list. Running costs stay on Cloudflare's free plan. It is built and tested locally only; nothing is deployed.

**One Worker** (`server/`, `wrangler.jsonc`) serves `dist/` as static assets with the SPA fallback and answers `/api/*`. Only `/api/*` runs code (`run_worker_first`), so pages and files cost no Worker requests or CPU, and the security headers on them come from `dist/_headers`, as before. `nodejs_compat` is on because Better Auth needs `AsyncLocalStorage`. `/studio` now rewrites to `/`, not `/index.html`, which Workers assets would redirect; `.assetsignore` keeps `.htaccess` off the site.

**Better Auth 1.7.30 on D1** (`server/auth.ts`). The tables are SQL in `server/migrations`, applied with `wrangler d1 migrations apply`; `0001_auth.sql` is generated from the options (`server/scripts/schema.ts`), so it matches them. The email code is 6 digits, lasts 10 minutes, allows 3 wrong tries and is stored hashed. Passkeys use `@better-auth/passkey`. Google uses PKCE (S256) and a state tied to a signed cookie. The admin plugin is on, with impersonation, password setting, role setting and user creation turned off. Sessions last 30 days, are refreshed daily and can be revoked; deleting the account and adding a passkey need a sign-in from the last 10 minutes, which the app gets with a fresh code or passkey ("Confirm it is you"). Cookies are `HttpOnly`, `SameSite=Lax`, prefixed `qms`, and `Secure` (as `__Secure-`) on https. OAuth tokens are encrypted at rest and verification identifiers hashed. The Worker passes on only an allowlist of Better Auth routes (`AUTH_ROUTES`, `ADMIN_ROUTES` in `server/app.ts`), and `disabledPaths` closes the password, email change and impersonation routes as well.

**Email.** Resend over `fetch` in production (`RESEND_API_KEY`). Locally, a dev mailbox: the email is logged and kept in a D1 table, readable at `/api/dev/mailbox`. Those routes exist only when the build flag `__DEV_TOOLS__` is true, which only the `dev` environment in `wrangler.jsonc` sets, so a production build has no path to them; they also answer only on localhost, and production never writes the table. The email is plain British English with the code in its subject, no links and no images, so a look-alike has nothing to copy and there is nothing to track.

**Abuse.** "Email me a code" is checked three ways before Better Auth sees it: Cloudflare Turnstile (refused without a passing token, and refused if Cloudflare cannot be reached), at most 3 codes per address in 15 minutes (`code_send_limit`, keyed by a hash of the address), and Better Auth's own limits stored in D1 and keyed by `CF-Connecting-IP`: 5 codes per visitor in 10 minutes, 10 code sign-ins in 5 minutes, and limits on passkey and Google starts and on deleting accounts. The test keys pass only in a dev build; production refuses to start with them, with a placeholder origin, a short secret or no Resend key (`server/config.ts`).

**Headers** (`deploy/securityHeaders.ts`). The app's CSP is D-171's plus Turnstile (`https://challenges.cloudflare.com` in `script-src` and `frame-src`), with HSTS for two years, `nosniff`, `Referrer-Policy`, a `Permissions-Policy` turning off camera, microphone, location, payment and USB, and `frame-ancestors 'none'` with `X-Frame-Options: DENY`. API answers get `default-src 'none'` and `Cache-Control: no-store`. The service worker never answers or keeps `/api/*` (`navigateFallbackDenylist`). A browser test exports an image and an MP4 under the Worker's headers and fails on any CSP refusal.

**Admin groundwork.** `roleFor` gives admin only to a verified address on the list. `syncRole` runs on every new session and writes `role.granted` or `role.removed` to `audit_log`. `requireAdmin` guards every admin route (401 signed out, 403 otherwise, and 403 if the stored role and the list disagree), and each admin action is audited. There is no admin screen yet.

**The app.** `src/account/` holds the account store (one `get-session` on start, again when back online or back in the tab), the API calls with plain-English errors, passkeys through Better Auth's client, Turnstile and the sign-in sheet. The sheet uses the app's own dialog frame, a bottom sheet on a phone: Continue with Google, an email field and Email me a code, and Use a passkey; then Check your email, with the code. Offline it says so and disables its buttons; the studio behind it is unaffected. It loads only when needed, so nobody who never signs in downloads it. The account menu shows the address, the plan, Add a passkey, Sign out, Sign out of every device and Delete my account, whose warning says the account goes for good and projects on the device stay. The old `ms.session` record is removed on first load (`route-boot.js`), which now reads `ms.account`, a hint the store keeps; an offline visit keeps the hint, so `/` still opens the studio. The developer's Free/Pro switch exists only in a development build, so D-122's open test release ends with it (`testRelease.ts` is gone).

**Running it locally.** `npm run dev:full` runs `wrangler dev` on :8787 with a local D1, and Vite with `/api` passed through. `npm run e2e:accounts` builds, starts the Worker on an empty database and runs `tests/accounts`. `server/README.md` has the rest. Plain `npm run dev` still works signed out; a development-only stored account (`ms.devAccount`) lets the existing browser tests start signed in without a server, and `tests/support/fakeAuth.ts` answers `/api/auth` for the Vite-only sign-in tests.

**Free plan.** No Queues, Durable Objects, KV or other paid features: D1 and static assets only, and email is sent after the answer with `waitUntil`. No password hashing; the heaviest work per request is a SHA-256 and a few small D1 queries. The Worker is 489 KB gzipped, well under the free plan's 3 MB.

Tests: `server/*.test.ts` run Better Auth on its real D1 path over an in-memory `node:sqlite` (36 tests: the admin rule, plan to entitlements, the headers, the email, the code flow, cookies, limits, Turnstile, Google's address, wrong codes). `tests/accounts` (15 tests, against `wrangler dev`) covers sign-in by a code from the dev mailbox, cookie flags, wrong codes, sign out, sign out everywhere, deleting an account, the admin role for admin@example.test only, both code limits, Turnstile refusals, a passkey added and used with Chromium's virtual authenticator, the Google redirect with state and PKCE, Export asking for sign-in and then going ahead, an image and an MP4 export under the CSP, the headers, the service worker and the offline message.

Left for later:
- D-188: deployment, which needs the owner's Cloudflare account (a D1 database id, the domain, secrets set with `wrangler secret put`).
- D-189: a Google Cloud OAuth client and consent screen, with the production callback address.
- D-190: a Resend sender domain (SPF, DKIM, DMARC) and a production Turnstile site key (`VITE_TURNSTILE_SITE_KEY`).
- D-191: payments that set `plan` and `planEndsAt`, and an admin screen on top of `requireAdmin` and `audit_log`.
- D-192: Sign in with Apple, where `server/auth.ts` leaves its place beside Google. (Listing, renaming and removing passkeys in the account menu is done: D-192.)

Rejected:
- Passwords, even as a fallback: they need hashing too heavy for 10 ms of CPU, and they are the main way accounts are taken over.
- Magic links instead of codes: a link opens a new tab, often in another browser on a phone, and loses the export the person was in the middle of. A code is typed where it was asked for.
- Running the Worker for every request: every page and file would count against the free plan's daily requests and CPU, for nothing.
- Better Auth's memory rate limit: each Worker isolate would keep its own counts. KV: its writes are limited on the free plan and it is eventually consistent.
- Cloudflare Queues for email: paid only, and `waitUntil` sends after the answer without one.
- Better Auth's whole handler with no allowlist: every plugin route, used or not, would be public.
- Admins chosen in the database alone: a changed database row could make an admin; the server's list must agree too.
- The dev mailbox behind an environment variable: a variable can be set in production by mistake; a build flag cannot be reached at all.
- Signing in before the studio opens: D-177 keeps the studio open to everyone.
- Moving projects to the account: the owner keeps them on the device. The account holds identity and plan only.

## D-188 — plans, prices, a currency selector and a 7-day Pro trial

The owner approved the plans and their prices, in US dollars a month:

| Plan | Price | Cloud storage |
|---|---|---|
| Free | $0 | 1 GB |
| Pro | $3 | 20 GB |
| Team 3 | $15 | 75 GB shared |
| Team 5 | $22.50 | 125 GB shared |
| Team 10 | $35 | 250 GB shared |
| Team 20 | $55 | 500 GB shared |
| Team 50 | $100 | 1.25 TB shared |
| Custom (more than 50 people) | priced by the admin calculator (D-189), from $2.00 a person | 25 GB a person |

Extra storage is $3 per 100 GB a month. Yearly billing charges ten months for twelve. Free keeps today's limits exactly: the watermark, 30-second videos (60 for an image), pictures to 1080 pixels on the short side. Pro has no watermark, full-length videos (2 minutes), pictures to 4K, Pro designs and your own clips; cloud save, direct posting, results and the inbox are labelled Coming soon because they are not built. Team is Pro for every member on one bill, members managed by the team owner; team spaces, a shared brand kit, a shared inbox and client review are Coming soon.

**One source.** The catalogue is data in `src/plans/catalogue.ts` (US cents a month), with the price maths beside it: yearly, a person, extra storage, an order's total. `src/plans/limits.ts` holds each plan's limits and storage; a test holds them equal to `getLimits()` until entitlements read them from there. The server lays the admin's prices (`plan_price_override` in D1) over the defaults and ignores unknown keys and unreasonable values, so the admin console (D-189) can change a price without a release and a typo cannot take a plan off the page.

**The trial.** Seven days of Pro, started with one tap, no card. One per account, keyed on the user id and on a SHA-256 of the normalised email (lower case, no "+tag", Gmail's dots ignored), so a second account on the same address is refused and the address itself is not kept. No team trials, and none on a paid plan. On day 5 an email and a notice in the studio say it ends in two days, with a link to order Pro. At the end the account is Free again by itself: the plan is worked out from the end time, so nothing has to run. Trial storage is 5 GB; if a trial ends with more than 1 GB stored, files stay readable for 30 days with no new uploads until an upgrade. The admin can list who is on a trial (`listTrials`).

**Currencies.** Prices are set in US dollars and shown in the visitor's currency at today's rate: US dollar, pound, euro, naira, cedi, Kenyan shilling, rand, Egyptian pound, CFA franc, Canadian and Australian dollars and rupee. The default comes from the browser's language and country (en-NG is naira), and a choice is remembered on that browser. Amounts are rounded once, from the whole price: two places, or whole units for the naira, the shilling and the CFA franc. Converted prices say "about" (≈ on screen) with the US dollar price beneath, and the note: "Prices in other currencies are approximate and use today's rate. The rate is fixed for 24 hours when you place an order." `snapshotQuote` fixes a price for 24 hours for the order form (D-190), and `POST /api/plans/quote` does it on the server.

The rates come from ExchangeRate-API's open access (open.er-api.com): free, no key, updated daily, and it includes the naira, which the European Central Bank's rates and Frankfurter do not. The server fetches at most once a day and keeps the rates in D1 with their time. A failed fetch serves the last good rates with their date, and tries again at most hourly; with none, the page shows US dollars only. The page credits "Rates by ExchangeRate-API" with a link, as its terms ask. Tests play back a recorded answer and never reach the network.

**The pricing page.** `/pricing`, in the landing page's look, linked from the landing header and footer, the landing page's own pricing section and Export's watermark note in the studio (a new tab, so the export stays open). Free, Pro and Team cards; monthly or yearly; the currency; a team size list (3, 5, 10, 20, 50 or Custom) with each size's price, price a person and storage; questions on the trial, files after a trial, currencies, ordering ("Orders are confirmed by hand until online payment arrives"), yearly billing, teams and what is coming. Order buttons go to `/order`, a placeholder that repeats the choice and says nothing has been ordered, for D-190's form to replace. Start 7-day free trial signs in first where nobody is (today's `requestSignIn`), then starts the trial; before the accounts service is deployed it says "Trials start once accounts are live. Nothing has changed on your account." `public/route-boot.js` opens `/pricing` and `/order` for everyone, signed in or not, with the landing page's code; each is a chunk of its own. The accessibility audit covers both pages, in both themes, on a computer and a phone.

**Left for integration.** With D-187: mount `handlePlansApi` in the Worker, run `runDailyPlanJobs` from a daily cron with the existing email sender, have entitlements use `planWithTrial` and `limitsFor`, and call `refreshTrialStatus()` after sign-in for the studio's notice (server/plans/README.md has the lines). With D-189: price overrides and the trial list. With D-190: the order form at `/order` and the quote endpoint. Open for the owner: what happens to a lapsed trial's files after the 30 days.

Rejected:
- The European Central Bank's rates (Frankfurter): no naira.
- Fetching rates in the browser: every visitor would call a third party, the security policy would need a new origin, and there would be no last good rates to fall back on.
- Converting monthly prices and multiplying by ten for a year: rounding twelve times drifts from the real yearly price.
- Showing prices in other currencies without saying they are approximate, or without the US dollar price: an order is confirmed in a fixed rate, not today's guess.
- Keeping the trial's email address in its own table: a hash recognises it again without keeping it.
- A job that switches accounts back to Free when a trial ends: worked out from the end time, a missed job can never leave someone on Pro.
- A team trial: the owner chose Pro only.
- Hiding unbuilt features from the plan cards: the owner asked for honest Coming soon labels.

## D-189 — the admin console, and plans and trials wired into the accounts Worker

The owner asked for two things. First, D-188's plans and trial joined to D-187's accounts: the plans API in the Worker, the daily job on a cron, entitlements that read the plan with its trial, and the trial button that signs in first. Second, a platform admin console at `/admin`, for the people in `ADMIN_EMAILS` only, to see and manage accounts, plans, trials, prices and the custom plan calculator, with every change in the audit log. Later the owner added that the console needs a passkey, with recovery codes for a lost one (below). It is built and tested locally; nothing is deployed, and no dependency was added.

**The wiring.** `handlePlansApi` is mounted in `server/app.ts` with the signed-in account. `runDailyPlanJobs` runs from the Worker's `scheduled` handler on a daily Cron Trigger (`17 6 * * *`, free on Cloudflare), sending the day-5 email through the existing sender. The session carries `planSeats` (a team's size), and entitlements read `planWithTrial` and `limitsFor`, so a trial gives Pro in the studio straight away and a lapsed trial is Free again without any job running. The pricing page waits for the account check before asking anyone to sign in, so a signed-in visitor is never asked twice.

**How admin access is protected.** In order, on the server, for every `/api/admin/*` call:
1. `requireAdmin`: a session (401 without one), an address on `ADMIN_EMAILS` that agrees with the stored role (403 otherwise), and a session signed in with a passkey (403 `PASSKEY_REQUIRED`).
2. A limit per admin: 300 reads and 60 changes a minute, counted in D1.
3. A change must come from the site's own Origin and be sent as JSON, so another site cannot post a form at it.
4. A change needs a passkey sign-in from the last 10 minutes; older, the console asks for the passkey again ("Confirm it is you") and retries.
5. Each change is written to `audit_log` with who, when, the target and small before and after facts, never secrets.

Answers are `Cache-Control: no-store`, and the page says `noindex`. The console is a chunk of its own, fetched only at `/admin`, so an ordinary visitor never downloads it. Anyone who is not an admin sees a plain "Not found", which says nothing about the console. Admins cannot suspend or delete their own account from the console. Deleting an account needs its email address typed in full, and suspending needs a reason, which is kept.

**The sections.**
- Overview: accounts by the plan in force, those on a Pro trial, new in the last 7 and 30 days, trials ending this week, and suspended.
- Users: search by email, a table with the plan, its end, the trial, created, last sign-in and status. Each account opens to its facts and history. There the admin can change the plan (Free, Pro or Team, seats, an end date), extend or end a trial, suspend with a reason, reinstate, sign out of every device, or delete.
- Trials: on trial now, ended, or all, with the lapsed-files rule beside them.
- Pricing: every catalogue price as an override, with a preview against the defaults and warnings when the catalogue stops making sense (a bigger team costing no more than a smaller one, say). Reset to defaults, today's exchange rates with Refresh now, and the calculator's rates.
- Custom plan calculator: below.
- Audit log: filters by action, admin, target and dates, with before and after shown side by side, newest first.
- Orders: a placeholder until D-190.
- Passkeys and recovery codes: below.

**The calculator** (`src/plans/customQuote.ts`), for teams of more than 50. In US cents a month: people at `perPersonCentsFrom` ($2.00 a person); storage at 25 GB a person, plus whole 100 GB blocks at $3 above that; priority support at a monthly fee; a percentage discount off those three; and X posts passed on at cost ($0.015 a post, $0.20 with a link), never discounted. A year charges the catalogue's 10 months for 12, but 12 months of posts. Each payment then carries a fee allowance, so that after the processor's 2.9% + $0.30 the price is what is left: total = (net + fixed) / (1 - percent). Our cost is R2 at $0.015 a GB a month as if the storage were full, the posts and the fees; the margin is the total less that. Each line is rounded to a cent once, so the figures on screen add up. The server works a quote out again from the stored prices and rates before it saves it, so a saved quote never takes the browser's word for it. Saved quotes are listed for D-190's order form.

**A lapsed trial's files** (the owner's rule, `lapsedSchedule` in `src/plans/trial.ts`). A trial that ends with more than Free's 1 GB stored online keeps its files readable for 30 days. Emails go 7 days and 1 day before those 30 days end, and then the online copies above 1 GB are deleted. Projects on a device are never touched. An account that upgrades in the meantime keeps everything. The daily job takes one step at a time, so a missed day never sends two emails at once. Until cloud storage exists, `NO_CLOUD_STORAGE` counts and deletes nothing.

**Passkeys and recovery codes for admins** (the owner's addition). The console and every `/api/admin` call work only for a session signed in with a passkey. Better Auth's session hook records `signInMethod` on each session (passkey, email code, Google or recovery code) from the endpoint that made it, and `requireAdmin` checks it on the server. An admin signed in another way sees "The admin console needs a passkey. Sign in with your passkey." with the button that starts it. The 10-minute rule for changes also needs a passkey: a recent code sign-in is not enough. Admins are asked for at least two passkeys, on different devices. The console shows how many they have and warns while there is only one, and removing the last one is refused. Once an admin has a passkey, another can be added only from a passkey or recovery-code session, so a stolen inbox cannot add one. There are 10 recovery codes, each 12 characters (about 60 bits), shown once with a download as a text file, and stored only as an HMAC with the server's secret. Each works once, after signing in another way, instead of a passkey: it opens a recovery session that can only add a new passkey, which the console asks for straight away. Making new codes replaces all the old ones. Using a code, adding or removing a passkey, and making codes are written to `audit_log` and emailed to the admin, and wrong codes are audited too. Attempts are limited to 5 an hour per admin and 10 an hour per IP address, under Better Auth's own limit on the route.

**Free plan.** A daily Cron Trigger, D1 and `waitUntil` only; no Queues or Durable Objects. The heaviest admin request is a few small D1 queries and one HMAC.

Tests: `server/*.test.ts` for the admin API (each route's guard, Origin and JSON, freshness, limits, every change and its audit), the plans wiring, the lapsed-files job, passkey-only access, the recovery codes (shown once, hashed, used once, replaced, limited, audited and emailed) and the last passkey. `src/plans/customQuote.test.ts` checks the calculator's maths against a worked example. `tests/accounts/admin.spec.ts` runs against `wrangler dev` with Chromium's virtual authenticator: the first passkey from the gate, a non-admin's Not found and 401 or 403 on every route, a plan change reaching the studio's entitlements, suspend and reinstate, signing out everywhere, deleting, the audit log, a price override on the pricing page, trials and the watermark, the passkeys panel and codes shown once, a recovery code on a new device, and a stale sign-in asking for the passkey again. The accessibility audit covers each section, the dialogs and the passkey screens on a computer and a phone.

D-190 adds the order form at `/order` and fills the Orders section: an order is placed against the catalogue or a saved quote, at the rate held for 24 hours, and an admin confirms it by hand, which sets the plan, seats and end date in one step, under the same guard and audit. Online payment comes after that.

Rejected:
- A separate admin site or Worker: a second deployment to keep secure, and the same accounts either way.
- Admin by a database role alone: a changed row could make an admin; the server's list must agree.
- Letting any sign-in reach the console: an emailed code is only as safe as the inbox, and Google only as safe as that account.
- Recovery codes that sign in on their own: a code would become a password. They only stand in for the passkey after a normal sign-in.
- Storing recovery codes encrypted, or hashed without a secret: a copy of the database must not be enough to try them.
- Working out quotes in the browser only: a saved price must be the server's sum.
- Deleting a lapsed trial's files at the end of the trial: the owner chose 30 days with two warnings.
- Cloudflare Queues for the emails, or a job per trial: paid only, and one daily cron does it.

## D-190 — orders by hand until a payment gateway exists

The owner asked for real orders before there is a payment gateway: an order form at `/order`, a reference and how to pay by bank transfer, an Orders section in the console where an admin marks an order paid, cancels or refunds it, and team seats that a team's owner fills by invitation. It is built and tested locally; nothing is deployed, and no dependency was added.

**The order form.** It takes the plan (Pro or a team from the catalogue, or a saved custom quote from `/order?quote=<id>`), monthly or yearly, extra storage in 100 GB blocks, the currency, a name, the email (filled in from the account), an optional organisation, the country and an optional note. The total is shown in the chosen currency with the US dollar price beside it, which is the one that binds. Signed out, the form asks the buyer to sign in when they press Place order, keeps every choice (in `sessionStorage` across a Google round trip, never the consent boxes), and then asks them to check the form once more and press again. Every field has a label, and an error is linked to its field by `aria-describedby`; a summary of the errors takes focus. The pricing page's "more than 50 people" link opens the form with the largest team chosen and a note asking for a quote, and says so.

**Consent.** Three boxes, none ticked: "I agree to the Terms and the Refund policy." (required, linking `/terms` and `/refunds`), "I ask you to start my plan straight away and I understand that if I cancel within 14 days I will pay only for the time used." (required), and "Send me occasional product news. You can stop at any time." (optional). The order keeps the wording's version (`CONSENT_VERSION` in `src/orders/order.ts`) and the time of each; the news choice is also kept in `marketing_consent` with its time.

**The server decides the price.** `POST /api/orders` prices the order again from the catalogue or the saved quote and today's held rate (`snapshotQuote`, 24 hours), and refuses with `PRICE_CHANGED` if the browser showed another US dollar total. A saved quote can be ordered for 30 days. Orders are limited to 5 an hour per account and 10 an hour per IP address, need a passing Turnstile check, a same-site request and a signed-in account, and a team member cannot order while on a team.

**After ordering.** The order is "awaiting payment" with a reference such as `QMS-7K4P2` (five characters from an alphabet without 0, O, 1, I or L). The buyer sees a confirmation page and gets an email with the reference, the amount and how to pay; every address in `ADMIN_EMAILS` gets an email with the details and a link to the order in the console. The bank details are the secret `PAYMENT_DETAILS` (JSON, one entry for each of GBP, CAD, NGN and USD; other currencies pay in US dollars). The repository holds only placeholders, and an entry that is missing or still a placeholder is never shown: the buyer reads "Payment details will be sent to you by email within one working day." and the admin's order page says to send them by hand. An unpaid order gets a reminder on day 5 and closes as expired on day 8, from the existing daily cron.

**The console.** Orders lists orders by status (awaiting payment, paid, expired, cancelled, refunded, or all) with a count on each, searches by reference, name, email or organisation, and shows each amount in US dollars and in the buyer's currency. An order's page shows the plan, the price and rate, the buyer, the consent with its version, the history and the team. Mark as paid takes the bank's payment reference and the date it arrived; it sets the plan, seats and an end date one month or one year from the payment (to the end of that day) through D-189's `setPlan`, and emails the buyer. Cancel takes an optional reason; Refund takes the amount and a reason, returns the account to Free, and emails the buyer. All three go through `requireAdmin`, need a passkey sign-in from the last 10 minutes, are written to the audit log and are refused when the order's state does not allow them (a paid order is refunded, not cancelled). Users show the team an account owns or is on, and saved quotes carry their order link.

**Renewals and the end of a plan.** A paid plan is reminded 7 days and 1 day before it ends. When it ends unpaid, the account is Free again and the lapsed-trial rule applies: files above Free's allowance stay readable for 30 days, with warnings 7 days and 1 day before they are deleted. A renewal paid before the end continues from the current end date rather than from the payment, so no paid time is lost; this differs from "one month from payment" only for early payers.

**Team seats.** One team per account: an account with its own Team plan owns a team, and anyone else is at most a member of one. The owner invites by email up to the seat count (the owner, the members and the open invitations count), each invitation working for 7 days and sent through the existing mailer. The invited person signs in with that address and accepts; they then have the owner's plan and its limits, and follow it when it is renewed, refunded or ends. The owner sees seats used and free, withdraws invitations and removes members, who go back to Free and are emailed. Only the owner pays; there are no other roles. Admins see a team's members on the order and on the account.

**Free plan.** D1, the daily Cron Trigger and `waitUntil` only.

Tests: `src/orders/order.test.ts` checks the input, references, the order's days, the paid period and the state changes. `server/orders.test.ts` covers pricing on the server, a changed price, consent, the guards and limits, the emails and their escaping, placeholder details never shown, mark as paid, cancel and refund with freshness and audit, day 5 and day 8, renewal reminders and the plan ending, an early renewal, and team seats, invitations (expiry, wrong address, a full team) and removal. `tests/accounts/orders.spec.ts` runs the whole journey against `wrangler dev`: the order form with its errors and signing in from it, the buyer's and both admins' emails, mark as paid in the console with a passkey, the plan on, an invitation accepted, the admin seeing the member, and the member removed. The accessibility audit covers `/order` with its errors, `/team`, and the console's orders, an order's page and its three dialogs, in both themes on a computer and a phone. `npm run e2e:accounts` can run on another port with `ACCOUNTS_PORT`.

Left for later: a payment gateway, which replaces Mark as paid; prorated upgrades from Pro to a team, or between team sizes; invoices as PDF; payment details per buyer's country rather than per currency.

Rejected:
- Showing placeholder bank details until real ones exist: a buyer could send money to an account that is not ours.
- Trusting the price the browser sends: the server prices every order again.
- Starting the plan when the order is placed: the plan starts only when an admin has seen the payment.
- A separate team object with roles: one owner who pays and members is all the owner asked for.
- Cancelling a paid order: that is a refund, with its amount and reason recorded.

## D-191 — one design in every frame size, with a caption for sharing

The owner's plan, phase 1, editor lane: "Resize for every platform: one design, four frame sizes; caption copied for the share sheet." CapCut offers a resize; ours had to work on the live site with no account and no server, and keep every plan limit as it is.

**Sizes in Export.** Below Save as (and, for an image, below the picture moment) Export lists the five frame shapes in a fixed order, the tall ones first: 9:16 Story (Reels, TikTok, Shorts, Stories), 4:5 Portrait (Instagram and Facebook feed), 1:1 Square (Instagram, LinkedIn, Facebook posts), 16:9 Wide (YouTube, X, LinkedIn video) and 4:3 Classic (slides, blog posts). Each row has a checkbox, the pixel size it will be saved at and, once ticked, the design drawn small in that frame by the exporter's own renderer on a rig of its own, a moment after it is ticked or the design changes; an unticked row shows only the frame's outline, so nothing is drawn that nobody asked to see. The shape being edited is ticked to begin with and marked Editing, so Export does exactly what it did until another is ticked. The names and platforms live in one place, `src/export/sizes.ts` (`FRAME_SIZES`), which the phone's Frame shape sheet now reads too, so the two never describe a shape differently.

**What a design cannot take.** A shape is offered only where every scene's design lists it in `supportedAspects` (§6.5); otherwise the row is greyed, its box disabled, and it says why: "Not available. Card Stack is not made for this shape." The shape being edited is always offered, since it is the one on screen.

**Making several.** Each ticked size is made one after another through the existing paths: a video through the export worker (or the real-time fallback), a picture through `renderStill`. Each is the same document with only `aspect` changed, made and let go; the project is never touched, and the frame shape switch still says what it said. The progress says "Size 2 of 3 · 4:5 Portrait" over the usual bar, Cancel stops the run, and what was finished is kept. A picture in another shape takes the matching size (`matchingPreset`): the same preset where the shape has it, else the same short edge, else the first the plan can save. A YouTube thumbnail chosen at 16:9 therefore saves the other shapes at 1080, as PNG.

**Names.** A video of the edited shape alone keeps its name (`my-post-1080p.mp4`); any other shape, or several, is named by its shape: `my-post-9x16.mp4`, `my-post-1x1.mp4`. Pictures already carry their pixel size (`my-post-1080x1920.png`, D-155), which differs per shape, so they keep it.

**Saving and sharing.** On a computer each file downloads as it finishes (Chrome asks once whether the site may save several files), and Export lists them with their sizes. The app's ZIP writer (`zip.ts`) is its own few dozen lines, not a dependency, and the files are wanted one by one on the platforms they are for, so no ZIP. On a phone nothing goes to Files behind the person's back (D-125): one Save to Photos shares every file through the share sheet where `navigator.canShare({ files })` takes them together, and a phone that takes one at a time gets one button per size, each ticked off as it goes. Save to Files instead is still there.

**The caption.** A plain text field in Export, saved with the project as `Project.caption` (optional; projects saved before it have none, so no migration), one undo step per run of typing. It counts characters as people do (an emoji is one) and notes the limits: X 280, Instagram 2,200, TikTok 2,200, LinkedIn 3,000. Past the limit of a platform of a ticked size it says so in red, by platform: "Too long for X, which takes 280. Shorten it before you post there." It is read out when the platforms it is too long for change, not on every key. Sharing passes it as the share's `text` where the phone accepts it and copies it to the clipboard in the same tap, with the notice "Caption copied. Paste it into your post.", since most apps drop the text when files come with it. Saving instead offers Copy caption, with the same notice.

**Limits kept.** Every size of one export uses the same settings, the same watermark and the same length, from the same `useEntitlements` as before, and the sign-in for Pro content (D-177) is asked once at Export, before the first size; nothing is gated differently per size. A Pro picture size still disables Export, whatever is ticked, and the matched sizes never pass the plan's short edge. Video stays 720p or 1080p for everyone. Nothing new is Pro.

On a phone the checkboxes are 24 pixels (WCAG 2.5.8); the whole row is the label. Each box is named by its shape ("9:16 Story, the size you are editing") and described by its platforms or its reason.

Tests: `src/export/sizes.test.ts` (platforms, availability, names, matched picture sizes, caption counting, warnings, the caption action); `tests/visual/resize.spec.ts` (the list and its previews, an unavailable size, three pictures at their own sizes with the project unchanged, 4K kept Pro, a Pro design asking once, the caption saved across a reload with its warning, Copy caption, sharing several at once with the caption as text and copied, and one at a time); `tests/visual/resize-export.spec.ts` (a video in two sizes, named by shape, each its own size).

Rejected:
- Changing the project's aspect for each export and back: an export runs alongside the live editor, and a half-finished run would leave the project in the wrong shape.
- A ZIP of the sizes: nobody posts a ZIP, a phone's share sheet cannot open one into Photos, and it would hold every video in memory at once.
- Encoding the sizes at the same time: each 1080p encode is CPU-bound (D-042), and several at once are slower than in turn and can run a phone out of memory.
- Offering every shape whatever the design: a design not made for a shape draws badly there, which is why it does not list it.
- Per-platform caption fields: one caption, warned about where it is too long, is what people paste.

## D-194 — legal pages, consent and accessibility

The owner wants the live site protected against legal claims, above all accessibility lawsuits, and approved all reasonable protections. The live site has no accounts and no payments, and photos stay on the device; accounts, `/pricing` and `/order` are on other branches (D-187, D-188, D-190) and come later. The policies cover the live site now and are ready for those, with paid-plan clauses marked "When paid plans are offered".

**Business details in one place.** `src/legal/company.ts` holds the trading name, a legal entity and a registered address for Canada, the United Kingdom and Nigeria, the privacy and legal contact email, Quebec's person in charge of personal information, and the last-updated date, each with `isPlaceholder`. Until the owner supplies them they are clearly fake values starting with `PLACEHOLDER`, and the pages never show them: `detail()` prints a plain sentence instead, such as "Our registered address in Canada will be listed here soon." `src/legal/legal.test.ts` renders every page whole and fails if a placeholder appears; it also renders them with real details to check those do appear.

**Five legal pages**: `/privacy`, `/terms`, `/cookies`, `/refunds` and `/accessibility`. They are client routes like `/studio`: `public/route-boot.js` opens them for everyone, signed in or not, as `data-route="legal"`; `src/legal/boot.tsx` is a chunk of its own with its own preload template (vite.config.ts); `deploy/routes.ts` lists them in `LEGAL_PATHS`, so `deploy/headers.ts` serves each as the page with no-cache, in `_redirects` too. Each page has a summary, the date, one small line ("This page is general information about how we work. A lawyer will review it, and we will update it if anything needs to change."), a list of its sections, and real headings. Tables keep their columns and scroll inside their own focusable box on a phone. The landing page and the legal pages share one footer (`src/legal/SiteFooter.tsx`) with the legal links in the same place and order on every page (WCAG 3.2.6), and the in-development notice now links the terms. In the studio, the notice links the Terms, Privacy, Cookies and Accessibility in a new tab, and the account menu's Help lists all five.

**The privacy policy** covers the UK GDPR and Data Protection Act 2018, PECR, PIPEDA and Quebec's Law 25, Nigeria's NDPA 2023 and the EU GDPR. Today it says, as the code shows, that nothing a person adds leaves the device (`connect-src 'self'`, no upload code, IndexedDB), and that the host sees what any host sees. For accounts it lists email, name, passkeys, sign-in records, plan and trial details and orders, with lawful bases, retention (trial files deleted 30 days after a lapsed trial, warned 7 days and 1 day before), processors (Cloudflare, Resend, Google sign-in, ExchangeRate-API, which our server calls, not the browser), transfers, rights, the ICO, OPC, CAI and NDPC, and children (not under 13, or 16 where local law says; parental consent under 14 in Quebec and under 18 in Nigeria).

**The terms** never exclude liability for death, personal injury or fraud, and say they do not affect consumer rights; the business liability cap applies to business users only; consumers keep their home country's mandatory law. **The refund policy** covers the 14-day right to cancel with the "start straight away" rule, cancelling at any time, the cardless trial, pro-rata refunds or credit when the service fails, manual payments refunded the same way, and Canadian and Nigerian consumer law.

**Cookies and storage: no banner.** An audit of the live site found no cookies; IndexedDB for projects, media, fonts and the last project; local storage for settings the person chose or one-time tips (`ms.theme`, `ms.favourites`, `ms.brand`, panel sizes, folds, and so on), `ms.session` for signing in on this device and `ms.tab` in session storage; the service worker and its caches for offline use; and no third-party requests at all. Everything is strictly necessary for the service asked for or remembers the person's own choice, stays on the device and is never read by us, so under PECR no consent is needed and a banner would only get in the way. The policy explains this. `src/legal/storageAudit.test.ts` fails if code stores a key the policy does not list, or sets a cookie.

**Consent.** The live site has no email, name or feedback field. Every sign-in (the account menu's and Sign in to export) shows "By continuing you agree to the Terms and confirm you have read the Privacy policy." (`SignInNotice`); there is no checkbox, so nothing is ticked in advance, and no marketing exists, so there is no opt-in. The photo picker links the privacy policy beside "It stays on this device." `docs/legal/form-consents.md` gives the exact wording and behaviour for the accounts branch: sign-in, trial start, and the order form's two required unticked boxes and the optional marketing box.

**Accessibility, against WCAG 2.2 AA.** axe now runs the WCAG 2.2 A and AA rules on every screen in a11y.spec.ts, and the audit covers the five legal pages in both themes on a computer (with Tab) and a phone, and at 320 pixels. Fixed:
- The test-release notes were 9 and 10 pixel faint print with a contrast exception. They are 11 pixels in the muted ink, clear 4.5:1, and the exception is gone.
- The timeline clip's ⋯ button was 16 by 20 pixels; it is 24 by 24 (2.5.8).
- `lang="en-GB"`, and each route has its own title (`Studio | Q Motion Studio`, `Privacy policy | Q Motion Studio`).
- The skip link is fixed while focused, and the pages keep 96 pixels clear under the sticky header when focus or a link scrolls, so nothing focused hides beneath it (2.4.11). A test tabs through the landing page and the privacy policy to check.
- Design cards that play by themselves on a touch screen had no pause and ignored reduced motion. They now honour reduced motion, and Pause previews in the library and "Pause moving previews" in the account menu stop them, remembered as `ms.previews` (2.2.2). Element and effect tiles follow the same setting. The landing hero already had Pause and held still under reduced motion.
- Dragging alternatives (2.5.7): a music clip's start and a layer's start and end now have sliders, alongside the existing Move earlier and later for scenes and photos and the position sliders for layers.
- Flashing (2.3.1): the Flash effect could flash eight times in half a second and Lightning up to six times a second. Flash now gives no more flashes than fit 340 milliseconds apart, Lightning tops out at 1.4 strikes a second (2.8 flashes), and Flicker blinks at most every 340 milliseconds.
- The fallback preview video is marked decorative.

Not fixed, and listed in the accessibility statement: the picture itself is a canvas (the Elements list and text fields are its text alternatives, and exports carry no alt text); moving an effect or a motion along the timeline still needs a drag with a pointer; the phone studio turns off iPhone page pinch so pinching zooms the picture; some studio tool rows scroll sideways at 320 pixels; glitch effects still change quickly for a moment; and no full screen reader test with NVDA, JAWS or VoiceOver has been done. The statement says partly conformant, not fully, and promises a reply to a reported barrier within 5 working days. No overlay widget.

**Claims.** `docs/legal/claims-review.md` lists every change with the before and after text: "No editing skills needed", "for any feed", "Made for everyone", the accounts promises on the landing page and in the account menu, and Sign in to export's claim that signing in keeps exports. The privacy statements were checked against the code and kept.

**Trademarks.** Seven display names used other companies' marks or a person's name; they are renamed without changing template IDs: YouTube Bold to Bold Thumbnail, Polaroid Pass and Polaroid Drop to Instant Print Pass and Drop, Coverflow Glide, Coverflow Snap and Soft Coverflow to Cover Glide, Cover Snap and Soft Cover Row, and Ken Burns Relay to Slow Pan Relay. `docs/legal/risk-register.md` records these, the licences (fonts OFL, sounds and icons original, sample photos generated by the owner, with the tool for the newest set not recorded), registrations (ICO fee, NDPC, Quebec's person in charge, an EU representative), the export metadata check, the watermark wording, and a section on data protection fees by country.

Owner to supply: entity names, the three addresses, a monitored contact email, and Quebec's person in charge. Until the email exists there is no way to report a barrier, which is the top item in the risk register.

Rejected:
- A cookie banner: nothing stored needs consent, and a banner would train people to click past it.
- An accessibility overlay: they do not fix the site and have themselves drawn lawsuits.
- Showing placeholder details marked "example": a visitor could still take them as real.
- Opening the legal pages in the studio's own window: a separate route can be linked, printed and read without the editor's code.
- Disabling the order form's button until both boxes are ticked: a disabled button does not say what is missing.

**Merged with the accounts branch (D-187 to D-190).** Real accounts replace signing in on this device, so the D-194 pieces move onto them: the sign-in sheet carries `SignInNotice` under its ways in (and ties its errors to the email and code fields, and takes a pasted code with spaces), the account menu keeps the notice under Sign in with the legal rows and Pause moving previews, the pricing page shows the notice by Start trial once signed in, and Delete my account says account details go within 30 days and order records stay 6 years. The order form's boxes are unchanged and link `/terms` and `/refunds`. The route lists are combined in `public/route-boot.js` and `deploy/headers.ts` (legal pages first, as `data-route="legal"`; `/pricing`, `/order`, `/team` and `/admin` with the landing page's code), and every rewrite goes to `/`, as D-187 needs on Workers. The privacy policy and the cookie page now describe a site with accounts: the sign-in cookies (`qms.session_token`, `qms.state` while signing in with Google, `qms.better-auth-passkey` while using a passkey), Cloudflare Turnstile as the one other company whose code runs, and `ms.account`, `ms.orderDraft`, `ms.currency`, `ms.billing`, `ms.trialNoticeDismissed` and the admin console's `adm.q`, each strictly necessary. `ms.session` is retired, and `ms.devAccount` exists in development builds only. `src/legal/storageAudit.test.ts` now also fails on a third-party origin in the security policy that the cookie page does not name, and `server/cookies.test.ts` fails on any cookie the server sets that the page does not list.

## D-193 — phone checks

The owner asked for the live site and the studio to be checked thoroughly on phones, and for what was broken to be fixed, bearing in mind D-191's multi-size Export and D-194's legal pages and narrow transport line. Checked at 320×568, 360×640, 375×667, 390×844, 412×915, 430×932, 844×390 and 768×1024, and with Playwright's iPhone 13 and Pixel 7: every route (`/`, `/studio` and the five legal pages), every phone sheet, the Export window, the photo picker, the share step, safe-area insets (through the DevTools protocol's inset override), turning the phone mid-edit, dark mode and reduced motion.

**Fixed:**
- **The project's name at 320 pixels.** The top bar squeezed it to "U". Under 380 pixels the logo, which only decorates, gives its room to the name, the bar's gaps and the frame shape and Export pills are a little tighter, and the name ends in an ellipsis after about eight letters ("Untitled…"). "Not saved" moved from beside the name to its own strip under the bar, where it can say the whole sentence: "Not saved. Your latest changes are not being kept on this device."
- **Purpose at 320 pixels.** The row was centred wider than the screen, so Social and All were cut off at both ends and the page itself grew 3 pixels wide. The chips are slimmer when the bar is under 380 pixels, so all four fit; where they still do not (in the column of a phone held sideways, or with larger text) the row scrolls sideways in the shared `SideScroll`, its clipped edge fading under an arrow. The bar is a container query, so the chips size to the bar, not the screen; under 310 pixels the word "Purpose" is visually hidden and still names the group for a screen reader. The computer's row is unchanged.
- **Close buttons on phone sheets.** One measured 43.99997 pixels against a 44-pixel minimum: a size in rem, met exactly, can round under. `ui-close` (a Tailwind utility, so it can be used as `pointer-coarse:ui-close`) sets a floor of 44.5 pixels in both directions and stops the row shrinking the button. It is on every bottom sheet's ×, the tablet sheet's Close, the photo picker's ×, Your projects' Done on a touch screen, and the × on a selection's row. Merged with the accounts branch (D-192), the sign-in sheet's × uses it as well: on a phone, and on any touch screen when the sheet is a centred window; `tests/visual/phoneChecks.spec.ts` measures it at 320. And `watchKeyboardInset` now starts once in `src/main.tsx` for every page rather than in the studio's boot, so the sign-in sheet's email and code fields stay above the keyboard on the landing, pricing and order pages too.
- **A phone held sideways.** One column under the bars left the picture 50 by 89 pixels at 844×390, behind a "Turn your phone upright" window. Sideways (the same query as the phone layout's own), the picture now takes the left and the controls stand in a column on the right, at the foot by the thumbs: Purpose at the top, then the in-development line, the transport line, the slider or timeline, and the tools. The picture is 177 by 314 pixels at 844×390 and 137 by 244 at 568×320. The column scrolls if a Video's timeline and a selection's row make it taller than the screen. The transport line's narrow layout (D-194) now follows the line's own width rather than the screen's, so it works in the column too. The window asking people to turn the phone upright is gone: the editor is now laid out for both ways round. The tab order is unchanged.
- **Export's Image and Video choices** were 23.94 pixels tall, the padding round 11-pixel text. Every `Segmented` choice is now at least 24 pixels tall, and 36 on a touch screen.
- **The tablet's slider and picture mark** were a 4-pixel slider and a 16-pixel mark on a touch screen. On a coarse pointer they take the phone's 28-pixel slider and 24-pixel mark.
- **The on-screen keyboard.** Safari, and Chrome by default, lay the keyboard over the page, so a sheet or window pinned to the foot of the screen sat behind it while a caption or text was typed. `watchKeyboardInset` (`src/ui/shell/keyboardInset.ts`) reads `visualViewport` and sets `--keyboard-inset` to the keyboard's height while a field has the focus and the page is not pinch-zoomed; every scrim stands on it, and the field is scrolled back into view. The Export window and Your projects took their height from `dvh`, which does not shrink for the keyboard; they now take it from the dimmed screen.
- **The sheet width at 320.** Because the Purpose row made the page 323 pixels wide, every sheet was 323 pixels wide too, with 3 pixels off the right. Fixed with the row.

**Pinch-zoom (WCAG 1.4.4).** D-113 turned page zoom off on every touch screen with `touch-action: pan-x pan-y` on the page, which also stopped anyone enlarging the landing page and the legal pages in Chrome on Android, though the accessibility statement said they zoomed as normal. Zoom can be allowed without breaking the picture's own gestures, so it is. The page is now `touch-action: manipulation` (pinch allowed, double-tap zoom off, so quick taps stay taps). The picture keeps its pinch zoom (D-110): its stage is `touch-none`, and Safari's `gesturestart` is cancelled only when the pinch starts on the stage. A pinch on the tools, a sheet or any other page zooms the page. The accessibility statement's limit now says exactly that: a pinch that starts on the picture zooms the picture, and one anywhere else zooms the page.

**Checked and found sound:** no horizontal scroll on any route at any width, nor in any sheet or the Export window; the Export window at 320 with all five sizes ticked, a caption past X's limit and its warning, the five pictures made and shared at once with the caption as the share's text; the Photos sheet and the photo picker; long sheets scroll inside themselves (Choose a design, Menu, Photos, Elements, Frame shape); notch and home-indicator insets upright and sideways; the project unchanged after turning sideways and back; dark mode and reduced motion at 320.

Tests: `tests/visual/phoneChecks.spec.ts` checks no sideways scroll at every width on the studio, the legal pages and the landing page and with sheets open at 320; no overlapping header, transport or tool controls and none under 24 pixels at 320, 360 and 390; the name showing several letters and an ellipsis at 320; every Purpose reachable whole at 320 and in the sideways column, with the arrow wherever the row scrolls; sheet Close buttons at least 44 by 44; Image and Video at least 24 pixels tall; page zoom allowed but not from the stage; the project kept through turning; the picture, the transport line and the tools fitting and working at 844×390, 667×375 and 568×320; and a window standing above a simulated keyboard. `src/ui/shell/keyboardInset.test.ts` covers the inset sum.

Not fixed: the accessibility statement's audit date is still 9 December 2026, as this was a phone check rather than a full audit. A real on-screen keyboard could not be raised in the test browser, so the keyboard is checked against a simulated `visualViewport`; it needs a check on a real iPhone and Android phone.

Rejected:
- Wrapping Purpose onto two rows at 320: the owner asked for one row (D-150), and slimmer chips fit.
- Keeping the "Turn your phone upright" window over the new sideways layout: nothing now needs it.
- `interactive-widget=resizes-content` in the viewport tag: it helps only Chrome, and would shrink the whole studio, picture included, whenever any field took the focus. The visual viewport covers Safari and Chrome alike.
- Leaving page zoom off in the studio and listing it as a limit: the picture's gestures do not need the whole page held still.

## D-192 — a private test version of accounts on Cloudflare

The accounts version runs as its own Worker, `qms-accounts-staging`, built by
Workers Builds from the `accounts-prep` branch with `wrangler deploy --env
staging`, at `qms-staging.cloudpointsystems.com.ng`. It has its own D1
database (`qms-accounts-staging`), sends sign-in mail from the verified
Resend domain `send.cloudpointsystems.com.ng`, and sits behind Cloudflare
Access, as do the Pages previews (`*.qmotionstudio.pages.dev`); the public
site stays open. It has no workers.dev or preview addresses, because the
account's workers.dev name carries a personal name. Test accounts stay in
the test database and do not move to the real site. The public launch waits
for the final name and domain, because passkeys and Google sign-in are tied
to the address, and for the company details the privacy policy must name.
Secrets live only in the Worker's settings, never in the repository.

**Passkeys and the admin console in the account menu.** On the test
version the owner added a passkey, had the email to say so, and found
nothing in the menu to show it; and the menu said "admin" with no way to
the console. Both worked on the server: the menu only added passkeys and
showed a short toast, and the console was reached only by typing `/admin`.
The menu now has a Passkeys row with how many, which opens the list: each
passkey's name (the device and the day, "iPhone, 10 Dec 2026"), when it was
added and whether it is synced, with Rename and Remove. Better Auth keeps
no last-used date, so none is shown. Adding one says so in the menu, in a
live region a screen reader announces, and the list shows it at once; a
cancelled prompt, a browser that cannot make passkeys and a device that
already has one each get a plain sentence. Remove asks first, saying what
it will mean; the server's rule stands (an admin's last passkey stays,
`LAST_PASSKEY`) and its sentence is shown. For an admin, by the role in
the server's session, an Admin console item opens `/admin`, saving the
project first; the console and its passkey step-up are unchanged, and
every admin call is still checked by the server. Tested in
`tests/accounts/passkey.spec.ts` and `admin.spec.ts` (the setup now goes
menu, console, step-up), and audited in both themes in
`tests/visual/a11y.spec.ts`.

## D-195 — cloud save: projects on every device

The owner's plan, phase 2: "Projects on every device: photos and videos synced, version history, storage by plan", with the gate "a project made on a phone opens on a laptop". Projects stay local-first. The device's autosave (§13) always writes first, so being offline never loses work. Signed in, each project is then also saved to the account. Signed out, nothing changes and nothing is sent.

**Server.** Migration `0500_cloud.sql` adds `cloud_project` (owner, id, name, size, current and last version), `cloud_version` (the document as JSON, its kind: save, conflict or restore), `cloud_version_media` (which media each version uses) and `cloud_media` (owner, SHA-256, kind, type, bytes), plus `cloud_upload` for large files arriving in parts. Every key starts with the owner, and every query puts the signed-in account's id first, so an id from the browser only ever narrows within the account's own rows. Media lives in R2 (binding `MEDIA`) at `m/<owner>/<sha-256>`, so the same photo is stored once per account however many projects use it. Buckets: `q-motion-studio-media` (production, to be created by the owner), `q-motion-studio-media-dev` (local only, under `--persist-to`) and `qms-media-staging` (staging; it now exists). Without the binding, the cloud routes answer "not available" and the studio stays local.

**API** (`server/cloud/routes.ts`, under `/api/cloud`): usage; list, read (current or a version), save, delete; list versions and restore; media HEAD, GET and PUT (up to 8 MB, checked against its SHA-256), and larger files in 8 MB parts through R2's multipart upload (start, part, complete, cancel). Every route needs a session; changes must carry the site's Origin (and JSON where they send JSON). Rate limits through `takeApiAllowance`, per account: reads 600 a minute, saves, deletes and restores 120 a minute, uploads 600 parts in 10 minutes. The audit log records project deletions, restores, and the cloud data deleted with an account (counts only).

**Conflicts.** A save sends the version the device last saw. The version number is claimed first with one `UPDATE … RETURNING`, and the version only becomes current if the project is still at that version. Otherwise it is kept as a "Kept from another device" version beside the newer one, and the answer says so (409 `CONFLICT` with `savedAs` and `currentVersion`). The studio shows a notice and carries on from the account's current version, so later edits on this device build on the newer one. Nothing is lost on either side: both are in the version history.

**Limits.** Storage is the plans' existing allowances (`src/plans`: `storageGbFor`, `storageAccess`), not new figures: Free 1 GB, Pro 20 GB, the 7-day trial 5 GB, a team its bundle's (75 GB for 3 seats up to 1,250 GB for 50, Custom 25 GB a person), shared by the owner and every member, and a paid order's `storage_gb` when that is more (extra storage blocks). Uploads stop at the allowance (413 `STORAGE_FULL`). After a lapsed trial or paid plan over Free's allowance, reading stays open for the 30 days (D-189) and uploads stop. Versions kept: Free 5, Pro and Team 30 (`CLOUD_VERSIONS_KEPT` in `src/plans/limits.ts`, beside the plan limits); the current version is never trimmed. Media types and sizes are the studio's own (`src/cloud/rules.ts`, held equal to the decoders by a test): photos JPEG, PNG, WebP, AVIF, HEIC and HEIF up to 40 MB, video MP4, WebM and QuickTime up to 80 MB, audio as the studio accepts up to 40 MB. A document is at most 1 MB.

**Deleting.** Deleting a project deletes its rows, and then any media no remaining version uses (R2 and D1). Media no version uses is otherwise swept an hour after it arrived (a file goes up before the document that uses it), and abandoned part uploads after a day. Deleting the account, by its owner or an admin, runs a Better Auth `user.delete.after` hook that deletes every cloud row and R2 object of the account. The daily plan jobs now use the real storage (`r2CloudStorage`) for lapsed trials and plans: the most recently changed projects that fit in Free's allowance are kept, the rest deleted oldest first.

**Studio.** `src/cloud/sync.ts` and `syncQueue.ts`: after each local save, a project that was edited this session is queued; after a 2-second pause its media go up (hashed once and remembered in a `motion-studio-cloud` IndexedDB database, then sent only if the account does not have them), then the document. Offline it waits for the online event; other failures are tried again up to 5 times, further apart. Opening a project or the starter design never adds a version on its own. The status sits beside the save state: "Saved to your account", "Saving…", "Offline, will sync", "Account storage full", "Not synced yet, will retry" on a computer, and the short form under the project's name on a phone (the full words for screen readers), announced politely. Your projects lists the account's projects with "On this device", "In your account" or "This device and your account"; opening one from the account downloads it and its media, checks each file's SHA-256, and from then on it is an ordinary local project. A project changed on another device since this one last had it opens from the account. Deleting a synced project deletes it from both. Version history is in the project's menu (computer and phone) with Restore, which saves the chosen version as a new current one. The account menu shows "Stored in your account: x of 1 GB" with a meter and the versions kept. The photo hints, the photo picker, the phone menu, the studio's notice, the landing page, the terms, the privacy policy and the cookie page now say what signing in saves, where (Cloudflare D1 and R2), for how long, and that deleting the account deletes it.

**Tests.** `server/cloud.test.ts` (sessions on every route, owners on every row and file, the bucket missing, Origin, rate limits, conflicts, restore, trimming on Free and Pro, media checks, multipart, quota, deleting a project and the account, the lapsed-plan trim), `src/cloud/syncQueue.test.ts`, `src/cloud/rules.test.ts`, and `tests/accounts/cloudSave.spec.ts`: a phone-sized browser signs in, names a project and adds its own photo; a computer-sized browser with nothing but the account opens it from Your projects and draws the same photo.

Left out:
- Uploaded fonts stay on each device (the document still names them; the other device falls back until the font is added there).
- Large files' SHA-256 is checked by the server only for files up to 8 MB; parts are checked on download by the device instead. A wrong hash could only spoil the account's own copy.
- No merge of two devices' edits: a conflict keeps both as versions rather than combining them.
- Background sync while the studio is closed, and syncing projects never opened while signed in: a project goes up once it is edited signed in.
- Sharing projects with other people, and a team's shared projects.
- Media downloads are not cached by the browser (`no-store`); they are kept in IndexedDB once downloaded.

Rejected:
- Storing documents in R2: they are a few kilobytes, and D1 gives the version list and the owner checks in one query.
- A global media store deduplicated across accounts: it would tell one account what another had uploaded.
- Overwriting the account's copy on conflict ("last write wins"): the owner asked to keep both.

## D-196 — brand kits: a logo, colours and fonts saved once and put on any design

The owner's plan, phase 2, editor lane: "Saved brand kit: logo, colours and fonts saved once and applied to any design; today each project keeps its own." D-134's My brand (a design's colours and logo) becomes a **brand kit**: a name, a logo, one to six colours, a heading font and a body font from the fonts the app ships (Archivo, Inter and the faces every device has; uploaded fonts stay on their own device, so a kit cannot name one), and an optional handle or watermark that goes beside the logo.

**What a kit is.** A plain record (`src/brand/kit.ts`): an id that never changes, `createdAt` and `updatedAt`, the colours, the roles the person chose, the fonts as `FontId`s, the logo as the project's own `LogoSettings` (a media id; the picture is in the media store with every photo, never in browser storage), and the handle. The colours become the design's five roles: the ones the person chose under "Where they go", the rest worked out so a kit of one colour already reads (the first colour is the background; text is the brand colour that reads best on it at 4.5:1, otherwise white or near-black; the accent is the most colourful of the others). A warning shows when the chosen text colour reads at less than 4.5:1. `kitBrand` gives the project's `Brand` record, which an apply now fills in.

**Where kits live.** One module reads and writes them (`src/brand/kitStore.ts`), in browser storage under D-134's key `ms.brand` (already in the cookie notice). A brand saved before kits existed is read as the first kit, so nobody loses it. For the cloud-save workstream: every save moves `updatedAt` forward, and `mergeKits` takes kits from elsewhere, adding new ones and replacing one only with a newer copy. A kit moves between devices now as a small `.qbrand` file (`src/brand/kitFile.ts`): JSON holding the kit and its logo. Every field is checked before any of it is used; files over about 5.5 MB, logos over 4 MB or not PNG, JPEG, WebP, GIF or AVIF, unknown fonts, bad colours, other formats and newer versions are refused with a reason. An imported kit gets a new id, so importing never overwrites one already here.

**Applying.** "Apply to this design" (Style's Brand kit section and the Brand kits window) puts the kit on every scene of a video at once, as one undo step ("Apply brand kit"). It changes only what a template hands to the person (`src/brand/applyKit.ts`). It changes the five palette colours; background treatment, grain, vignette and corner radius stay the design's. Text slots the template draws in its headline face take the kit's heading font, and those in its body face take the body font, with nothing else in their style touched (size, weight, tracking and wrap stay). The template measures the words in the new face when it builds, as it does for a font chosen in Text. It also sets the logo where the template places one, with the handle as its lockup. A test builds every design in the library at every frame shape it claims, in the kit's widest face (measured a fifth wider than the app's own), and holds it to the same parts and the same fit for every text that fitted before. A marquee repeats its words as often as they fit across, so only the number of copies may differ. **Start new designs with this kit** makes a design picked from the library arrive in the kit, in the same undo step as the pick. A purpose's own opener is left as that purpose's starter, so a purpose still swaps it (D-150).

**Free and Pro (§12).** Free keeps **one** kit, which is what D-134 gave everyone, so nothing free becomes paid; Pro keeps up to **ten** (`maxBrandKits` in `src/entitlements`, read through `useEntitlements`). Applying, editing, exporting and starting new designs with a kit are never gated. Kits kept on Pro stay usable and editable after a move to Free; only adding another is refused, with the reason and, where the test switch exists, Go Pro.

**Look and access.** Style opens with Brand kit: the active kit's colours, logo and fonts at a glance, Apply (the panel's ink primary), Edit kits… and the new-designs switch. Brand kits is the shared picker window (D-178): a sheet from the bottom on a phone, a window in the middle from 640px, fetched when first opened (D-173). Every field is labelled, chips and buttons are 44px on touch, the close is the round drawn icon, focus stays inside and returns to its opener, nothing scrolls sideways at 390px, and it is axe-clean in both themes.

The Style tab's button reads just "Apply" (or "Apply to all N"), so it fits the side panel on one line; its accessible name is "Apply brand kit to this design" (or "…to all N scenes"), which starts with the visible word as WCAG 2.5.3 asks. The Brand kits window keeps the full wording.

Rejected:
- Storing kits in IndexedDB: a kit is a few hundred bytes of colours and ids, the same as D-134's, and reading it synchronously is what lets a picked design arrive in the kit without waiting.
- Putting the kit's background treatment and vignette on the design, as D-134 did: they change a design's layers, and a kit is to change only colours, fonts and the logo.
- Changing user-added text layers' fonts: they are the person's own, not the template's slots.
- Applying the kit to New image's opener: it would stop that opener counting as the purpose's untouched starter (D-149, D-168).
- Including uploaded fonts in a kit: another device would draw the kit in a fallback face.

## D-197 — ready to rename, and checks on every push

The owner is choosing the final product name and .com domain, so the current name may change. A rename is now one file, and nothing anyone sees today has changed.

**One brand module.** `src/brand.ts` holds the product's name, the short name under the installed app's icon, the export watermark line ("Made with …", built from the name), the file name used for an untitled export, the site's address and domain (today the Cloudflare Pages project's own, rendered nowhere yet), a support email placeholder that is never shown, social handles (none yet) and the project file's extension and format id. It is plain values with no imports, so `vite.config.ts`, `deploy/` and the render core inside the export worker can all read it. The legal entity, addresses and legal contact stay in `src/legal/company.ts`, whose trading name now reads the brand module.

Moved onto it: 63 places in 33 files (a few of them comments, now worded without the value), namely the page titles of the studio and the legal pages, `index.html`'s title and boot screen (written in by a small Vite plugin from a `%BRAND_NAME%` marker, in the dev server and the build alike), the PWA manifest's name and short name, the landing page, the header and footer, the legal pages' copy, the boot screen, the menus' project file hints, error and console messages, the sound library's licence line, the watermark, the export file name fallback, the project file's extension, format id and messages, and the tests that assert any of these. The build's `index.html`, `manifest.webmanifest`, `_headers`, `_redirects` and `.htaccess` are identical to before apart from chunk hashes, and the visual suite's reference pictures are unchanged.

**Old files keep opening.** The reader accepts every extension in `BRAND.projectFile.acceptedExtensions` and every format id in `acceptedFormats`; a rename adds the new extension in front and keeps `.qmotion`. The format id need not change at all.

**Not renamed, on purpose.** The IndexedDB stores (`motion-studio-projects` and the rest), the package name and the Vite plugin names carry the old working title but are ids: renaming the stores would lose every project on every device. The placeholder test card's "MOTION STUDIO" is the earlier working title and is drawn only while a design loads; it is listed by `rename:check` and left alone. The pictures with the name in them (`brand/q-mark.svg` and `public/favicon.svg`, in their `<title>`; the icon PNGs are the "Q" alone) are listed in the checklist, not redrawn.

**A guard and a report.** `src/brand.test.ts` fails if the name, short name, watermark line, domain or project file extension is written anywhere in the repository outside `src/brand.ts`, apart from a short list of history files (DECISIONS.md, README.md, DESIGN.md, BUILD-SPEC.md, the two hosting notes, `docs/`) and the two SVGs. `npm run rename:check` prints every place each value comes from, the files that read the module, and the stable ids. Both use `scripts/brand-scan.ts`. `docs/rename-checklist.md` lists the steps outside the code: Cloudflare Pages, Access and Turnstile, the Worker's `APP_URL`, `PASSKEY_RP_ID` and `EMAIL_FROM` on `accounts-prep`, Google OAuth, Resend, the legal pages and app stores, and what users lose (passkeys, browser storage at the old address, the installed app; test accounts stay on the test database).

The `server/` code on `accounts-prep` still writes the name in Better Auth's settings and the email templates. It moves onto the brand module when that branch is merged; the guard test will name each line.

**Checks on every push.** `.github/workflows/checks.yml` runs on pushes to `main`, `main-8xpawc` and `accounts-prep` and on pull requests: `npm ci`, `tsc -b`, ESLint, Vitest, `lint:templates` and `vite build`, on Node 22 with npm's cache. A workflow runs on a branch only once the file is on that branch, so `accounts-prep` gains it when it takes this change.

Playwright is not run in CI yet. The full app project takes many minutes on two workers and the export project about 13 more; its reference pictures were made with this environment's Chromium and fonts, and a hosted runner's differ enough to fail them for reasons that are not bugs; and four tests are known to be flaky under load (they pass alone). Running it would make the check slow and red for no fault, which teaches people to ignore it. It is added when the reference pictures are made in a container CI can use too.

Rejected:
- Reading the name from `package.json`: its name is an id with the old working title, and Vite's config, the worker and the tests would each read it differently.
- Generating `index.html`'s title through Vite's own `%VITE_…%` environment replacement: it needs an environment variable, a second place to set the name.
- Renaming the IndexedDB stores to match: it would empty everyone's studio.

## D-198 — the product is Stovida

The owner confirmed the name: **Stovida**, said "sto-VEE-da", from stories ("sto") and life ("vida"). It replaces Q Motion Studio. The address stays `https://qmotionstudio.pages.dev` until stovida.com is connected.

**The brand module.** `src/brand.ts` now says Stovida for the name and the short name (the same word: it fits under an icon), so the page titles, header, footer, boot screen, landing page, legal pages, PWA manifest, error messages and the legal trading name follow it. The watermark follows the name ("Made with Stovida"). An untitled export's file name starts `stovida-`. `siteUrl` and `domain` are unchanged.

**Files saved before the rename keep opening.** A new `FORMERLY` record in the brand module keeps the old name, extensions and format ids. The project file is now `.stovida` with the format id `stovida-project`; `.qmotion` and `q-motion-studio-project` stay in the accepted lists. The brand kit file (D-196) also carried the old name, in its format id `q-motion-studio-brand-kit` and its `.qbrand` extension (the "q" of Q Motion), so it moves onto the brand module too, as `BRAND.kitFile`: `.stovidakit` and `stovida-brand-kit`, still opening `.qbrand` files and the old id. Unit tests open a file under every accepted format id for both kinds of file.

**The guard watches the old name.** The scan now also treats the former name and short name, and both kit extensions, as guarded: if "Q Motion Studio" creeps back into the app outside the history files, `src/brand.test.ts` fails. A short name equal to the name is listed once; before, two identical terms would each have counted as covered by the other and hidden every hit. The untracked `review/` folder of screenshots is not scanned.

**Leftovers cleared.** The test card drawn while a design loads said "MOTION STUDIO", the earlier working title; it now draws `BRAND.name` in capitals. Its five Linux reference pictures were remade (the macOS ones were left: they are made on the owner's machine, and still pass within the 2% tolerance).

**Not renamed, on purpose.** The `motion-studio-*` IndexedDB stores (renaming them would empty everyone's projects), the package name, the Vite plugin names, and the history in this file and `docs/`.

**How to say it.** One quiet line under the hero's buttons: "**Stovida** (sto-VEE-da): stories, brought to life." The words are `BRAND.pronunciation` and `BRAND.tagline`. The bracketed spelling-out is `aria-hidden`: a screen reader says the name itself, and would read "sto-VEE-da" as a strange word or spell "VEE" letter by letter, so it hears "Stovida: stories, brought to life." A Playwright test checks both the visible line and what is left for a screen reader.

**An interim S.** A Q beside the word Stovida no longer fits, so `brand/s-mark.svg` is a draft S for the owner to approve, in the Q's language: a paper stroke 7.5 units wide on the same ink tile (rx 15), drawn from two ellipse arcs, its last turn in clay and cut clear of the paper by an ink stroke, as the Q's tail is. `public/favicon.svg` is a copy. `npm run brand` now draws from it (or from a drawing named as its argument) and writes the top bar's mark as `public/brand-mark.png` instead of `brand-q.png`. The Q is kept, unused: `brand/q-mark.svg` and `brand/q-source-*.webp`. To go back, copy `brand/q-mark.svg` to `public/favicon.svg` and run `npm run brand -- brand/q-mark.svg`.

**Legal.** The pages read naturally with the one-word name ("Stovida is a tool for turning photos…", "the company that runs Stovida in your country"). No company details were added; the entities, addresses and contact stay placeholders that are never shown.

Still to do (docs/rename-checklist.md): connect stovida.com and then change `siteUrl` and `domain`; on `accounts-prep`, `EMAIL_FROM`, `APP_URL`, `PASSKEY_RP_ID` and the email templates and Better Auth names in `server/`; the social handles; approval of the S, or a final mark.

**The marks (owner's choice of style, D-198).** After an interim S and three alternatives, the owner liked a ribbon S with a play button at its heart and asked for the play button to stand out on its own as the small mark, in both the warm and a navy-and-teal palette, and left the choice to us. Chosen: the warm palette, so the logo and the app speak with one voice and the app keeps its look; navy and teal would have meant moving every accent colour, and blue-teal gradients are the common look among video apps. Three drawings, flat vectors drawn here rather than an image tool's picture, so they scale and can be registered:
- `brand/stovida-logo.svg`, the main logo: the ribbon S, ink turning to clay, a play button where the story turns. Landing page, print and social profiles, on light grounds.
- `brand/stovida-icon.svg`, the app icon: the same S in paper and clay on the ink tile. Install prompts and home screens (icon-192/512, maskable, Apple touch).
- `brand/stovida-mark.svg`, the small mark: a tilted photo frame with a clay play button, which still reads at 16px where the S would not. Favicon, the top bar and the small icons; `public/favicon.svg` is a copy.
`npm run brand` now cuts each icon from the drawing that suits its size. The interim S and the Q stay, unused. A designer should refine the chosen drawings before launch.

Rejected:
- `.qbrand` kept for the kit file: its "q" is the old name, and a rename is the time to change it while the old one is still accepted.
- Reading the pronunciation aloud to screen readers as "said sto-vee-da": they already say the name, and a second spelling-out is noise.
- Keeping `public/brand-q.png` as the top bar's file name with an S in it: a file named for the wrong letter misleads whoever opens it next.

## D-199 — dropdown menus in ink; the play-frame mark stays the logo

The owner asked for the dropdown menu to stand out the way a picked Purpose does, and, having seen the ribbon S in the app, found it unbalanced and asked for the play-frame mark everywhere while other logo options are explored.

**Menus in the chosen chip's ink.** The app menu and the right-click menus (`ContextMenu`, `.ui-menu--ink`) are filled with `--chip-on-bg` and lettered in `--chip-on-ink`: dark with light words in the light theme, light with dark words in the dark theme, so they stand clear of the studio behind them. Hints, rules, hover and the danger red are mixed from the menu's own ink, so their contrast holds in both themes (axe: no violations in either). The account panel and the pace picker stay frosted: they hold controls and lists, not a short run of commands.

**One mark, everywhere.** The play-frame mark (`brand/stovida-mark.svg`) is the favicon, the top bars, the landing page's bar, the loading screen and the install and home-screen icons. The ribbon S drawings stay in `brand/`, unused, with the earlier experiments; `npm run brand -- <mark> [<app icon>]` tries another.

Rejected:
- The ribbon S as the visible logo or app icon: the owner found it unbalanced.
- Dark menus in the dark theme too: a dark menu over a dark studio loses the very separation the owner asked for.

## D-200 — designs found by occasion; a design picked in Video plays from its start

The owner searched the library for "birthday", "wedding", "anniversary" and "date" and found nothing: "all templates should have tags that let them come up for searches when those templates are suitable for the search term." And in Video: "when a new design/template is selected, it practically makes sense that the selected template starts to play from the start; instead of continuing to play from play head."

**Search by occasion.** `src/templates/search.ts` gives every purpose the occasions it suits (`PURPOSE_TAGS`, typed so a new purpose without words fails the build) and a few designs their narrower subject (`TAGS_BY_ID`). A design is found by its name, family, purpose, line and those words. Matching is by word: every word typed must start a word the design is known by, a plural `s` is ignored and small words ("the", "my") are skipped, so "weddings" finds weddings, "wed" finds them as it is typed, and "date" no longer finds every "update". In the Image library "birthday" now finds 104 of 230 designs, the photo galleries, stories, stacks, hero photos, timelines and date card and countdown; in Video it finds 7 of 49.

**A new pick plays from the start.** In Video, picking another design moves the playhead to 0 and plays on, looping as before (`usePlayOnce`). Opening another project, or a change that keeps the same design, leaves the playhead where the person put it. Image already played each new design from its start (D-155, D-164).

Rejected:
- Tags on each of the 270-odd designs by hand: most share their group's occasions, and a design added later would be unfindable until someone remembered to tag it.
- Greeting words on the headline and animated-text designs: tried, and a birthday search then opened on business lines ("We build tools that save you time"). The single-photo hero designs carry the greetings instead.

## D-201 — team administration: roles, leaving, and a company domain that keeps its people

The owner: "As a team owner, you should be able to invite other users or emails to take part of your license. Anyone invited will need to create an account or login with existing account if it exists with the email invited, and that account have the license assigned by the team. When team license expires, all premium content fails to export with appropriate message. Owners can set roles which includes admin, editor, etc on what you think is relevant. … I need some level of administration for the team license. For users who use their custom domain to register, and they invite users on that domain, they may have the right to lock in the user and do not allow the user to deassociate from the teams plans. However, individuals should be able to freely leave the teams plan in case they want to have their individual plans such as going to Pro or Free."

**Roles.** Four, in one table that the page and the Worker both read (`src/orders/teamRoles.ts`, `can(role, action)`): the owner pays and can do everything, and is the only one who makes or unmakes admins, sets up the company domain and sees the renewal date; an admin invites editors and viewers, withdraws their invitations, removes them and moves them between the two, and cannot touch the owner or another admin; an editor (the default for an invitation) and a viewer differ only on the team's shared designs, which come next (`edit-team-designs`, `view-team-designs`, `comment` are already in the table). Every seat is a full Pro licence whatever the role. Every team route asks the caller's role on the server. `teamContextOf(db, userId, now)` in `server/orders/team.ts` gives `{ ownerId, role, active, endsAt }` for the shared designs to build on.

**Invitations and joining.** An invitation has a role, and the email says it. The page asks the invited person to sign in, or to create an account with the invited address, then accept; the licence applies at once. A trial running then simply ends, and the page says so first. A paid Pro of their own no longer stops them: the page warns that the team licence replaces it while they are on the team, the plan (and its end date) is kept on the membership, and it comes back if they leave or are removed before it ends; otherwise they go back to Free. Only the owner of a Team plan of their own is refused.

**Leaving.** A member leaves from `/team` (the account menu's "Your team" leads there), after a confirm that says what they go back to and that they can then buy Pro or stay on Free. It is recorded, and the owner gets a short email.

**Company domain.** An owner who signs in with a work address can claim that address's domain, never another and never a public provider's (`src/orders/teamDomain.ts` lists them, with the families that have a domain in each country: yahoo.co.uk, hotmail.fr). They prove it with a DNS TXT record, which the Worker looks up through Cloudflare's DNS over HTTPS when they press Verify, at most ten times an hour; a domain is proved by one team at most. Once proved, they can keep members with addresses on it from leaving: those members read "Your organisation, acme.com, manages your place on this team. Ask your team owner if you need to leave." in place of Leave, and the Worker refuses them the same way. The owner and admins can still remove them; members on other domains can always leave; turning the lock off, or the team plan ending, frees them. Claims, verification and the lock are recorded.

**When the licence ends.** Everyone on the team is on Free, as before. Export now says why: a Pro design, a video clip or a longer video does not export, with "Your team's licence ended on 3 January 2027, so Pro designs can't be exported. Ask your team owner to renew it.", or for the owner "Renew it to export Pro designs again." with a link to the prices; a design with nothing Pro in it exports with the watermark and the same reason. Ordinary Free accounts see exactly what they saw. `/team` shows the ended state too. The admin console shows each member's role, the domain and whether it is locked.

**Server.** Migration `0600_team_admin.sql` adds `role` to `team_member` and `team_invite`, the kept plan to `team_member`, and the `team_domain` table. New routes: `POST /api/team/members/:id/role`, `POST /api/team/leave` and `POST /api/team/domain/{claim,verify,lock,remove}` (server/README.md lists them all).

Rejected:
- Roles that limit the licence (a viewer without Pro exports): the owner pays for seats, and a seat that is less than Pro would be a second price list in disguise.
- Verifying the domain by an email to an address on it: anyone with one mailbox there could lock their colleagues in. DNS shows control of the domain itself.
- Claiming any domain the owner types: an owner on gmail.com could otherwise claim a stranger's company.
- Giving a joiner's paid Pro back automatically when the team plan ends while they are still on it: they leave (nothing then holds them) and it comes back then, so a renewal the owner pays a day late does not bounce people between plans.
- Ownership transfer: out of scope, as decided; the owner cannot leave their own team.

## D-202 — team designs and comments: shared in the sharer's space, comments pinned to a moment, mentions by email

The owner: "This brings me to think that every design may have comment section where collaborators can tag members to pass instructions. You will have to intelligently know how to place that functionality."

**Sharing.** Anyone on a team who may edit team designs (owner, admin, editor) shares one of their cloud projects from Switch project ("Share with team" beside it) or the project menu. It stays where it was: in the sharer's space, their rows, their R2 media and their storage allowance; `team_design` only records that it is shared. Switch project gains a second tab, Team designs, listing what is shared with the person's team, who shared it and how many threads are open, and `/team` lists the latest few with links into the studio. The sharer, the team owner and admins can stop sharing, and the sharer keeps the design. Leaving the team or being removed ends access to the others' designs and stops sharing the person's own. A team copy on a device is linked to its sharer's space, never sent as the person's own, and kept off Your projects; when access ends it is taken off the device unless it is open.

**Editing.** Owner, admins and editors save into the shared design through the same version and conflict machinery as their own projects (the server checks the team role, not only the owner's id), and media they add goes into the sharer's media space. Each version records who saved it (`cloud_version.saved_by`), and version history says "by Ada Example" or "by you"; two editors saving at once keep both, as two devices always did. Opening a team design, or a mention's link, always takes the current version from the sharer's space.

**Viewers.** A viewer opens, plays and scrubs a team design and comments on it. The studio says "View only. You can comment; make a copy to change it." with Make a copy beside it (D-203), and never sends a viewer's changes; the server refuses a viewer's save, restore or upload regardless (`VIEW_ONLY`). When the team's licence has ended, team designs and their comments stay readable, but nothing saves and no new comments are taken, with D-201's wording: "Your team's licence ended on 3 January 2027, so team designs are read-only. Ask your team owner to renew it."

**Comments.** A Comments button beside Export, on a team design only, shows the open threads; it opens a panel beside the picture on a computer or a tablet, so the timeline stays in reach, and a sheet on a phone. A new comment is pinned to the scene and the moment on screen when it is posted; the thread's "Scene 2 · 0:04" selects that scene and moves the playhead there. Threads take replies; the author, owner, admins and editors resolve and reopen them; authors edit their own; authors, the owner and admins delete (a deleted comment leaves "This comment was deleted." so replies keep their place). Show resolved brings resolved threads back. Comments are plain text up to 2,000 characters, drawn as text, never HTML. While the panel is open and the tab visible, it asks again every 25 seconds; no sockets.

**Mentions.** Typing @ lists the team, by name and address, to choose from by keyboard or pointer; the body keeps a `<@id>` token, and the server accepts mentions of people on that design's team only. Each person mentioned gets an email (plain text and simple HTML, no tracking) with the design's name, the comment and a link that opens the studio on that design at that comment; one email per person per comment at most, and none while an earlier mention on the same design from the last ten minutes is still unread. New comments are limited to 30 in ten minutes per person. The account menu has Mentions with the unread count; opening a thread marks its mentions read.

**Polish from D-201.** `/team`, the prices and the order page show who is signed in in place of Sign in (the initial alone on a phone); the seat count is in the heading font with tabular figures; every row of People has the same layout at desktop width. The role descriptions on `/team` now say what each role does with team designs.

**Server.** Migration `0700_team_designs.sql`: `saved_by` on `cloud_version`, and the `team_design`, `design_comment` and `design_comment_mention` tables. New routes, in server/README.md: share and stop sharing, `GET /api/cloud/team`, `GET /api/cloud/mentions`, and the project, version, media and comment routes under `/api/cloud/team/:owner/:project`.

Rejected:
- Real-time comments over websockets: a Durable Object and a socket per open panel for something read every few minutes; polling while the panel is open is enough.
- Comments on designs that are not shared: a private design has nobody to talk to, and a comment there would outlive any share it was meant for.
- Copying a shared design into the team's own space: two copies drift apart, and the storage would be counted twice. The sharer's space is the one source.
- Letting viewers save a separate draft of a team design on their device: changes nobody else can see look like lost work. Make a copy makes it theirs, openly.
- An email for every mention, however many: a busy thread would bury the person mentioned. One a comment, and a quiet ten minutes while they have not read the last.
- Mentioning anyone by address: comments would become a way to email strangers.

## D-203 — viewers cannot reach the editing controls

After D-202 a viewer saw "View only" over a studio whose every control still worked: they could change photos, text and the design, and none of it was ever saved. That reads as lost work.

**The rule.** On a team design this person cannot change (a viewer's, one whose team's licence has ended, or one no longer shared with them; `isViewOnly`), every control that changes the design is visibly unavailable. One hook, `useViewOnly()` in `src/ui/team/viewOnly.ts`, answers "is the open project view-only for me" for all of them, and `viewOnlyNow()` gives the same answer to key presses and pastes. A person's own designs, and an editor's, admin's or owner's team designs, are never view-only and nothing changes for them.

- The inspector stays in view, so its settings can be read, but dimmed and `inert`, under one line: "View only. Make a copy to change this design."
- The row of actions under the picture (Use this frame, Choose a design, + Photos, + Text and the rest), the top bar's mode, frame shape and undo/redo, and the timeline's rows other than the time ruler are dimmed and `inert`. The picture moment's mark still moves the playhead but no longer chooses a frame.
- The library can still be searched and browsed; picking a design does nothing but say the same line in a notice, and the line sits under the library's search. The Purpose bar never swaps a view-only design for an opener.
- The picture has no selection layer, so nothing on it can be selected, dragged, resized or typed into.
- Delete, undo, redo, duplicate, bring to front or back and moving a scene do nothing from the keyboard; a pasted photo is not added.
- On a phone the toolbar, the frame shape chip, Elements, + Video mode and the scene strip's scenes are dimmed and `inert`, undo and redo are disabled, the menu's Mode is inert, and an editing sheet asked for some other way says the line instead of opening.
- Play, the pace, the slider and the playhead, Comments, Export, Projects and Switch project, Make a copy, help and the account menu all work as ever.

`inert` rather than `disabled` on each control: one attribute on a container covers every control inside it, it takes them out of the Tab order and the accessibility tree, and the audit does not judge the contrast of what cannot be reached. React 18 does not know the attribute, so `globals.d.ts` declares it and `inertWhen` sets it.

Rejected:
- Hiding the editing controls: the studio would look broken, and the inspector is worth reading.
- Refusing changes in the store: the controls would still look usable, which was the problem.

## D-204 — signed in everywhere: one account menu, profile page, team console

The owner, in eight points: signed in, every page shows who is signed in and Sign out, never Sign in; the logo goes home and stays signed in; the account button shows the avatar and the first name, with initials on a calm colour until a picture is uploaded; a profile page changes the name and the picture; one account menu everywhere, the admin console included; a team console with navigation that is always showing; account pages always load fresh; and a sign-in that a security check stopped says so, with a way to reload.

**The profile button and the menu.** One component, `src/account/AccountMenu.tsx`, is used by the studio's top bar (computer and phone), the site header (home, pricing, order, team, profile), the legal pages and the admin console. The button is the avatar (`src/account/Avatar.tsx`) and, where there is room, the first name (`firstName`, the name's first word); its accessible name is "Account: Grace", made from its own words so what shows is part of what is read out (WCAG 2.5.3). The menu lists, in this order on every page: Open the studio, Home, Your profile, Your team (a member) or Manage your team (an owner or admin, from `GET /api/team`), Mentions with the unread count, Admin console (platform admins only), then Sign out and Sign out of every device. The current place has `aria-current="page"` and says "You are here". The studio's menu keeps its passkeys, theme and Delete my account around the same list.

**The avatar.** Until a picture is uploaded it is the initials (first and last names' first letters, one letter for one name, the email's first letter without a name) in white on one of eight dark, calm colours chosen from the account id (FNV-1a), each at 4.5:1 or better against white. A Google sign-in leaves Google's account picture in the user's `image` field; it is not shown, because the cookie policy promises that the site loads no images from other companies and the CSP's `img-src` keeps to our own origin. The initials show until the person uploads a picture, which replaces it.

**Home, still signed in.** A signed-in visit to `/` still goes on to the studio (D-175): people open the app from the home screen and expect the studio. The logo, the menu's Home and the site's section links set a mark for the tab (`ms.home`, sessionStorage), and `public/route-boot.js` then shows the home page signed in; opening `/studio` clears it. A new tab or a typed `/` goes to the studio as before. The studio's logo saves the project before leaving. On a phone the studio's logo sits inside the project button, so Home is reached through the menu there.

**The profile page, `/account`.** Name (1 to 80 characters, trimmed, no control characters; the same rule, `checkName` in `src/account/profileRules.ts`, in the browser and the Worker), picture (upload, replace, remove) and the email address, with "Your email address cannot be changed here. It is how you sign in, and how your team invites you." The browser cuts the chosen picture to its middle square and draws it at 256 by 256 as WebP (PNG where the browser cannot write WebP), so the upload is small whatever the camera made.

**Server.** `server/account/routes.ts`: `PATCH /api/account/profile` (the name only; any other field is refused, so the email can never change there), `PUT` and `DELETE /api/account/avatar`, and `GET /api/account/avatar/:userId/:file`. Each checks the session on the server and takes the user from it, never from the browser; changes need one of our origins; each has a rate limit and a body cap (4 KB for the name, 512 KB for a picture, refused with 413). A picture must be WebP, PNG or JPEG by its Content-Type (415 otherwise) and by its first bytes (400). It is kept in R2 at `avatars/<userId>/<random>.<ext>` with its type, and its path goes in the user's `image` field; the old object is deleted when a picture is replaced or removed and when the account is deleted (Better Auth's delete hook). It is served only to the person, their teammates and admins, with its stored type, `nosniff` and a year's private cache (the address changes with each upload); anyone else gets 404. Team people lists carry each person's picture. Our own `PATCH` rather than Better Auth's `update-user`, which would accept any `image` address. Request logs are kept on the Worker (`observability`), so a sign-in that never reached it can be told from one that failed in it.

**The team console.** `/team` is now a console laid out like the admin console: sections on the left, always showing; on a phone, a row of them across the top that scrolls sideways, each 44 pixels tall. An owner or admin has Overview (the plan, its end date and the seats used), People, Invitations, Team designs, Company domain (the owner only) and Plan and seats (renew, or change the number of seats, through the order form); a member has Overview, Team designs and Leave team, which the company domain lock may hold. Each section has its own address (`/team/people` and so on, `src/landing/pricing/team/paths.ts`), which the hosts serve as the page (`deploy/headers.ts`), route-boot opens with the site's code, and the service worker leaves to the network. Moving between sections keeps the loaded team and moves focus to the section's heading. Every behaviour and server route of D-190, D-201 and D-202 is unchanged, only arranged.

**Account pages always load fresh.** `/team`, `/account`, `/admin`, `/pricing` and `/order` are in the service worker's `navigateFallbackDenylist`, so a visit goes to the network for the page and the code it names, and an old cached page can never show an account in a state the server has moved on from (a plan bought, a seat taken, a role changed). The studio keeps its offline start and its "A new version is ready" prompt. `/` is not listed: the precache answers it as the directory index regardless of the denylist, and the studio at `/` must keep working offline; the home page reads the account from the server once drawn either way.

**When the security check stops a sign-in.** Cloudflare's browser check (or Access on the test version) can answer the account service's requests with a page of its own, or a redirect to another site, which the service never saw. `call` in `src/account/api.ts` now treats an answer that is not JSON, one redirected away from our origin, or a request that throws while the browser is online as that, and says "The site's security check needs refreshing. Reload the page, then try again." with a Reload the page button in the sign-in sheet. The passkey button's requests go through the same check (`checkedFetch`) with a 20-second limit, and any failure on the way ends the wait with that message rather than leaving "Waiting for your passkey…" on screen. Offline is still said as offline.

Rejected:
- Sending a signed-in visit to `/` to the home page always: the home screen app and every bookmark of `/` expect the studio (D-175).
- A query string such as `/?home` for the logo: it would be shared and bookmarked, and the studio's own links already use query strings.
- Storing pictures as data URLs in the user row: every session read would carry them, and D1 rows are not for images.
- Serving pictures from a public bucket address: anyone with the link would see them; the person, their team and admins are the only ones who need to.
- Letting the browser send any picture size and type to be resized on the server: Workers have no image library to spare, and a 20 MB photo would cost every upload. The browser does it once.
- Showing the Google account picture by adding Google's picture host to the CSP: the page would then load images from another company, which the cookie policy says it does not, for something that is not strictly necessary.
- A select box for the team sections on a phone: a row of tabs shows where the person is without opening anything.

## D-205 — updates reach every device by themselves; Share, People and comments easy to find; a safer sign-in

The owner, in eight points: a new version reaches every device without anyone pressing anything; the profile button is the last thing in the site's bar; the studio menu's Plan and storage rows lead somewhere; team members can see who is in their team; commenting can be found; Send a new code no longer blanks the page; a mistyped email address is caught; and a new account is asked for a name.

**1. Updates, replacing D-171's wait.** D-171 made a new version wait for the person, because a worker that took over at once left the open page running old code whose files could then be missing. That wait meant phones and home-screen apps stayed on old versions for weeks. Now:
- The service worker is built with `registerType: 'autoUpdate'`, `skipWaiting: true`, `clientsClaim: true` and `cleanupOutdatedCaches: true` (`vite.config.ts`). The skip and the claim are inside the worker's own code, so a device whose open page still has the old "prompt" code gets the new worker too: the new worker activates without being asked. The old page's code reloads on `controlling` once its own prompt had shown.
- Pages check for a new version on load, when the tab is shown again (`visibilitychange`), when the browser comes back online, and every 30 minutes (`src/update/updates.ts`). The worker is registered with `updateViaCache: 'none'`.
- What happens when the new version takes over is decided by `decideOnUpdate` in `src/update/policy.ts`, a pure function with unit tests. On site pages, the page reloads at once unless a form has unsaved typing, when a notice offers Reload instead. In the studio, the page reloads quietly only when the project is saved and the person is not editing (no text field focused, no pointer pressed, no dialog or menu open) and nothing is exporting. Otherwise the existing "A new version is ready" notice stays, with Reload, which saves first. The studio still opens offline; its navigation fallback is unchanged.
- A missing lazy file (`vite:preloadError`, or a failed chunk in the entry's failure page) reloads the page once. A time in session storage (`ms.missingFileReloadAt`, listed in the cookie policy) stops a second reload within 60 seconds, so a file that is really gone cannot loop. Offline, it does not reload. This is what makes taking over at once safe now, where D-171 found it was not.
- `sw.js`, `index.html` and `manifest.webmanifest` are never cached over HTTP; hashed files under `/assets/` keep a year's immutable cache. There is no `public/_headers`: `deploy/headers.ts` writes `_headers` at build time for both Pages and the Worker's asset layer. D-205 adds a `/studio/*` rule there, and `headersFor` treats `/studio/...` as the page. `deploy/headers.test.ts` checks all of this.
- The test (`tests/visual/updates.spec.ts`) uses two builds. It copies one `dist` into A and B and changes B's revision and a marker in its page rather than running the build twice, which would take minutes and give the same result. A plain Node server serves them with the real headers. Four cases: a site page moves from A to B; the studio reloads quietly when saved; the studio keeps its notice while a dialog is open and Reload then reaches B; and a device whose A worker is still waiting in the old prompt style gets B. "Shown again" is tested with a `visibilitychange` event, since a headless browser has no tab to hide.
- Risk kept: a page from before this change that is already showing its own "new version" notice reloads on `controlling` without saving, so up to 700 milliseconds of edits (the autosave's wait) could be lost once, on that one update.

**2. The site bar.** Signed in, the bar ends: theme, Open Studio, profile. Signed out, Sign in takes the last place. The legal pages show the profile button last when signed in and still show no Sign in when signed out, as before.

**3. The studio account menu.** The Plan row is a link: an owner or admin goes to `/team/plan`, a member to `/team`, and someone without a team plan to `/pricing` (`planPlace` in `src/account/planPlace.ts`). "Stored in your account" links to the storage note on the pricing page (`/pricing#storage`). Leaving saves the project first. On a phone both rows are 44 pixels tall.

**4. People for every member.** A member's team console now has a People section (`/team/people`, and in the phone's row of sections) that only reads: picture or initials, name, email and role, with the owner marked and the person's own row marked "You". It comes with the existing team answer (`GET /api/team`) as `people`, built by `teamRoster` in `server/cloud/team.ts` from the same `teamPeople` list that mentions already use; no new route. It adds each person's role, which mentions do not show, because the owner asked for roles. Owners and admins keep their managing People section.

**5. Commenting can be found.** The studio's top bar (computer and phone) has a Share button for team members who may edit team designs. It shares the open design with the team; once shared it reads "Shared" and opens a menu with Stop sharing. It does not show for a design that someone else shared. Once a design is shared, the Comments button shows the number of unread mentions on an accent badge; with none unread it shows the number of open threads, as before. An empty Team designs section says "No designs shared yet", explains where Share is, and has an Open the studio button. The accounts end-to-end test covers it: the owner shares, a member opens the design from Team designs and comments, and the owner sees the comment.

**6. Send a new code no longer blanks the page.** On the code step the sign-in sheet had no box for the security check, and `turnstileToken` fell back to `document.body` and emptied it. Only a real site key reaches that code, because the test key returns at once, so local tests never saw it. The sheet now keeps its `data-captcha` box on every step, and `turnstileToken` refuses any element that is not marked as such a box (`isCaptchaHost`), with unit tests. The order form had the same fallback and now uses its own box. The sign-in sheet sits inside an error boundary (`SignInBoundary`): if it ever fails, it says "Signing in stopped" with Reload and Close rather than leaving a blank page. A test sends a new code and signs in with it.

**7. Typos in the email address.** `suggestEmail` in `src/account/emailTypos.ts` compares the domain with twelve common providers by edit distance, counting a swap of two neighbouring letters as one edit. It allows one edit for domains up to eight characters and two for longer ones, and leaves the part before the @ alone. The sheet then asks "Did you mean …?" with "Yes, use it" and "No, keep …". The code step offers "Wrong address? Change it".

**8. A name.** After a first sign-in by code, or on accepting an invitation, someone with no name is asked "What should we call you?". They can skip it. The name is saved with the existing `PATCH /api/account/profile` and the same `checkName` rule. It is asked only after a code because a passkey sign-in means the account already existed. While the name is empty, the account menu offers "Add your name", which goes to `/account`.

Rejected:
- Keeping the prompt and only checking more often: devices nobody opens for days would still wait for a tap, which was the complaint.
- Reloading the studio at any time: a half-typed text or an open export would be lost.
- Unregistering old workers from the server with `Clear-Site-Data`: it would also clear saved projects held in the browser.
- A separate route for the member People list: the team answer already goes to members and is checked on the server.
- A typo check through an outside email validation service: it would send the address to another company before the person has agreed to anything.

## D-206 — team messages: one team chat, direct messages, and an Inbox

The owner chose "Team chat + direct": one conversation for the whole team, private conversations between two people on the same team, and an Inbox that gathers them with mentions and comments on designs, with emails about unread messages.

**Who can read what.** Everyone on an active team (owner, admin, editor, viewer) reads and writes the team chat. A direct conversation is between two people who are on the same team when it starts, and only they can open it: the team owner, admins and platform admins get the same "not found" as a stranger, and nothing in the admin console shows messages. Every call asks afresh who is on the team, so leaving, being removed or the licence ending closes the conversations at once; what the person wrote stays for the others under their name ("Someone who left the team" once their name can no longer be found). In a direct conversation with someone who has left, the one still on the team can read it but not send ("This person is no longer on your team, so you cannot write to them here."). When the licence ends, team messages close for everyone, read included, with D-201's wording ("Your team's licence ended on 3 January 2027, so team messages are closed."), because, unlike designs, nothing in them belongs to anyone's own space.

**Writing.** Messages are plain text, 1 to 4,000 characters, after control characters other than new lines are removed (`cleanMessage` in `src/messages/rules.ts`, the same in the browser and the Worker). They are drawn as text, never HTML; a web address becomes a link with `rel="noopener noreferrer nofollow"` and nothing is fetched from it. Authors edit their own ("edited") and delete their own ("Message deleted"); the owner and admins can delete anyone's message in the team chat, which is written to the audit log without the words. Sending is limited to 60 messages in ten minutes. Mentions reuse D-202's `<@id>` and picker: in the team chat anyone on the team, in a direct conversation only the two people in it.

**The Inbox, `/inbox`.** On a computer, the list on the left (Team chat first, then Mentions and comments, then direct messages with the person's name, picture and unread count, and New message) and the conversation on the right; on a phone, the list, then the conversation full screen with Back. Each message shows the picture or initials, the name, the time and "edited"; your own have a "You" label and a line on their left, so they are not told apart by colour alone. Enter sends and Shift+Enter starts a new line; on a touch screen Enter is a new line and Send sends. A message that cannot be sent stays in the box with the reason. "Load earlier messages" pages back 30 at a time. New messages from others are announced once in a polite live region, and switching conversation moves focus to its heading. Mentions and comments lists mentions of you in messages and design comments, and comments by others on designs you shared, newest first; viewing it marks them read. The account menu's Mentions (D-202) is replaced by Inbox, and an old `/mentions` link opens the Inbox's Mentions and comments. The team console has a Messages link to it. Someone on no team is told what the Inbox is for, with a link to the Team plan.

**Unread.** The account button shows a small count on the avatar ("99+" past 99) and its name becomes "Account: Grace, 3 unread"; the menu's Inbox shows the same count, in words for screen readers. The count is everything unread in conversations plus the unread mentions and comments. It is asked for once a minute, and at once when the tab comes back. No sockets: an open conversation asks every 12 seconds while the tab is visible, at once when it becomes visible, and every two minutes while hidden.

**Emails.** Sent when a message is sent, through D-202's mechanism: to the other person in a direct conversation, and only to the people mentioned in the team chat. At most one per conversation per person in ten minutes (`notified_at`), none to someone who read that conversation in the last 30 seconds (they are watching it), none for edits, and none to someone who turned them off with "Email me about messages I have not read" in the Inbox. The email holds the author's name, a preview of 140 characters, HTML-escaped, and a link to the conversation in the Inbox; nothing else of the conversation.

**Deleting an account.** The person's read markers, email setting and mentions are deleted; their messages keep their place but lose their words and show as from "Deleted account". The privacy policy lists team messages: what is kept, why, and for how long.

**Server.** Migration `0800_team_messages.sql`: `team_conversation`, `team_conversation_member`, `team_message`, `team_message_mention`, `team_conversation_read` and `team_message_setting`. Routes under `/api/team/messages`, in server/README.md. The browser's code is in `src/messages/`.

Rejected:
- Websockets or Durable Objects: a socket per open tab for a team's chat; polling every 12 seconds while it is in view is enough and costs nothing when nobody is looking.
- Emailing the whole team for every team chat message: a busy chat would flood everyone. People mentioned are emailed; the rest see the badge.
- A delayed email job ("still unread after ten minutes"): the only scheduled job runs daily. Sending at once, but not to someone reading the conversation and at most once in ten minutes, gives the same effect.
- Letting the team owner or admins read direct messages: people would not trust them with anything private. They can moderate the team chat, which everyone can read anyway.
- Keeping the email switch on the profile page: the profile page is shared with other work in progress, and the switch sits best where the messages are.
- Keeping messages readable after the licence ends: the team's people may already be leaving, and a read-only chat nobody can answer invites confusion. Renewing opens everything again.

---

## D-207 — the capability seam is removed; D-009 revisited
**Partly supersedes D-009.**

D-009 said that every operation some browsers cannot perform would go through a capability registry, with providers tried in a fixed order (native, then local-wasm, then remote), and that there would be no runtime server. Its own "Revisit if" list includes collaboration features. Those have now been built, so this entry records the revisit.

**The seam was never wired up.** `src/capabilities/` (`registry.ts` and `types.ts`: `registerProvider`, `resolveCapability`, `CapabilityProvider` and the provider order) was imported by nothing else in `src/`. No provider was ever registered, and no test covered it. Export checks what the browser supports directly instead: `probeFormats` and `canUseOfflineExport` in `src/export/index.ts` choose the offline WebCodecs worker, and `src/export/fallback/mediaRecorder.ts` is the real-time fallback for browsers without WebCodecs. The folder has been removed, and so has its line in README.md's source map.

**What still holds from D-009:**
- The renderer runs in the browser. It is the preview, and decision A's single render function serves both the preview and export.
- Export is not offloaded to a server. Video and images are still encoded on the person's device, and nothing is uploaded in order to export.

**What is superseded:**
- "No runtime server". There is now one Cloudflare Worker with D1 and R2. It handles accounts, plans and orders (D-187 to D-190), cloud save of projects and their media (D-195), team designs and comments (D-202), and team messages (D-206).
- §9's "nothing is uploaded", which D-009 relied on, now holds only for someone who is signed out. Signed in, projects and their media are also saved to the account (D-195), and team designs, comments and messages are kept on the server.
- The remote capability provider and the native → local-wasm → remote order. Nothing uses them.

**If a render or export service is wanted later,** D-012 still applies: the thumbnail job already drives the real app in headless Chrome, so a render service would be packaging work. Any such service should get its own decision rather than bring back an unused registry.

Rejected:
- Keeping `src/capabilities/` "for later": 124 lines that nothing called, and a decision that pointed readers at them as if they were in use.
- Routing export through the registry now: export's own checks already pick the right path, and wrapping them would add a layer without changing what any browser can do.

---

## D-208 — a signed-in bar, Messages in the bar, and shared designs that stand out

The owner, after testing D-206: messages were hard to find (only inside the account menu), the main menu showed Templates, How it works and Pricing to people who were signed in and paying, and a design shared in a chat looked like any other link.

**The site's bar by who is looking** (`src/landing/siteNav.ts`, one list for the wide bar and the phone's menu). Signed out, it is unchanged: Templates, How it works, Pricing, Open Studio and Sign in. Signed in, the links are the app's: Studio (the bar's Open Studio on a wide screen), Team for someone on a team, and the plan. Someone on Free (a trial included, since they are not paying) keeps one link to the plans, "Upgrade"; someone who pays sees their plan as a small badge ("Your plan: Pro" to a screen reader), going where D-205's `planPlace` sends it. A team member who cannot manage the team has no plan badge, because its place is the team page, already in the bar as Team. While a browser that was signed in waits for the account, the bar shows no links rather than the shop window for a moment. There is no Projects link: projects open inside the studio and have no address of their own yet.

**The phone's menu.** Below 880 pixels, where the links never fitted, they are now under a Menu button (a disclosure: `aria-expanded`, Escape and a press elsewhere close it, focus goes back to the button), with the same items as the wide bar. The panel is solid, not frosted, so the page does not show through.

**Messages in the bar.** For someone on a team, an inbox button stands just before the profile button, which stays the last thing in the bar (D-205), on every site page and in the studio on a computer. One press opens `/inbox`. It shows the unread count from D-206's `useUnread` (asked once a minute, only while the tab is visible, and on focus), and its name says it in words ("Messages, 3 unread", "Messages, none unread"), so the figure is never the only sign. Where the button shows, the avatar no longer carries the same count; on the studio's phone bar, which has no room for another button, the avatar keeps it as before. Messages is not also a text link, so it is never offered twice.

**Shared designs in chat.** A link in a message to one of the team's designs on this site (`/studio?design=<owner>.<project>`, D-202's `designLink`) is drawn as a card under the words: "Shared design", the design's name and who shared it (from the team's design list), and Open. It has a 2px outline in the accent (`--c-accent`) on the accent's soft ground; the outline is 5.5:1 against the panel in the light theme and 5.9:1 in the dark one, above WCAG 1.4.11's 3:1. Any other address stays a plain link, and nothing is fetched from it (D-206).

Rejected:
- Keeping Pricing for everyone: a paying customer has no use for it in the main bar, and the plans are one press away from the plan badge and the account menu.
- A text "Messages" link as well as the inbox button: two ways to the same place side by side, with the count shown twice.
- Leaving the unread count on the avatar too: the same number twice, read out twice.

**Revised.** The owner found the signed-in links pointless: Team and a Team plan badge both led to the team page, none of them did anything, and every place was already in the profile menu. Signed in, the bar now carries actions only: the logo, the theme switch, Open Studio, the inbox button for someone on a team, and the profile button last. Studio, Team and the plan badge are gone. The one exception is someone on Free (a trial included), who keeps a small "Upgrade" link to /pricing; on a phone it stays in the bar, slightly smaller, since a free account has no inbox button and it fits at 390 pixels on one line. Signed in, there is no Menu button on a phone. Signed out, the bar and its phone Menu are unchanged.

## D-209 — past a lapsed security check by reloading, not by signing out
**Builds on D-204 and D-205.**

The test version sits behind Cloudflare Access, whose session lasts 24 hours, and Cloudflare's browser check can step in on the live site. When either does, the app's background calls to `/api/auth` are answered by the check, not the account service. The session check read that as "signed out", and the Sign in sheet then said the security check needed refreshing. After a manual reload the owner was signed in straight away: the app's own session was still good.

**The session check.** `refreshAccount` (src/account/account.ts) now tells three answers apart: the account service's own, a security check (D-204's rules, moved to `src/account/securityCheck.ts` so the check that runs on every page does not load the sign-in code), and no answer (offline, or no service in development). A security check says nothing about the session, so the state stays as it was: still "checking" on a first ask, and a signed-in person stays signed in.

**Reloading past it** (`src/account/securityReload.ts`). A top-level page load passes the check again, so the page reloads itself, once:
- at most one automatic reload in two minutes, noted in `sessionStorage` (`ms.securityReloadAt`); with nowhere to note it there is no automatic reload, because a second one could not be told from a loop;
- never while something would be lost: D-205's facts say whether it is safe (in the studio, a saved project with nothing typed, dragged, exported or open over the editor; on the site's pages, no unsent typing), and also not while the sign-in sheet is open, a text field has focus, or a window has typing in it;
- otherwise a small notice says "Your connection to the site needs refreshing. Reload the page to carry on." with Reload. It goes as soon as the service answers again.

**The Sign in sheet.** It keeps its message and Reload button. When only the email field has been used (the first step, not "Confirm it is you"), it also reloads itself under the same guard and keeps the typed address in `sessionStorage` (`ms.signInEmail`, for ten minutes, used once), so the next sheet fills it in. Reload by hand keeps it too.

Both keys are strictly necessary, hold no more than they say, and are listed in the cookie and storage policy (`src/legal/content/cookies.tsx`, D-194).

Rejected:
- Reloading every time: a check that does not clear after a reload would loop.
- Asking the Worker whether the session is still good some other way: the check stands in front of every request to it, so no request can get past it without a page load.
- Opening the sheet again by itself after the reload: the reload usually signs the person in, and the sheet's caller (export, order form) is not known after a reload.

## D-210 — Comments on every design: private notes kept on this device
**Builds on D-202 and D-205.**

The owner: "I cannot add a comment to a design that is not shared. Enable comments on all designs in case I need to add comments to track something." Then: private notes on shared designs too, with team comments the default.

**The button.** Comments now shows on every design in the studio, on a computer and a phone, signed in or not. On a design that is not shared (or no longer shared with this person) its panel is "Private notes" and its count is the open notes; on a shared design the count is the open team threads plus the open private notes.

**Private notes.** Written, pinned to the scene and moment on screen, edited, resolved, reopened and deleted as comments are; no replies and no @mentions. At the top of an unshared design's panel: "Only you can see these notes, on this device. Share this design with your team to tag members and work on it together." with Share, which shares at once where the top bar's Share would; signed out it opens the sign-in sheet; on no team, an ended licence or a role that cannot share it goes to the team page (`planPlace`), which says which and what to do. Typing @ in a note shows that line instead of a picker.

**On a shared design** the box asks "Who can see this": Team (chosen every time the panel opens) posts a team comment with @mentions as before; Only me keeps a private note, and typing @ says "Switch to Team to tag someone." Notes are listed among the team's threads by time, marked with a lock and "Only you" on a muted background. Notes written before a design was shared simply appear there.

**Storage.** IndexedDB, a database of its own (`motion-studio-notes`, D-068), keyed by project id (`src/persist/notes.ts`). Never inside the project document and never uploaded, so sharing a design or saving it to the account reveals nothing. Deleting a project deletes its notes (`deleteProject`). Every call is wrapped: where the browser keeps nothing, notes last until the page closes and the panel says so. Listed in the cookie and storage policy as strictly necessary (D-194).

The writing box, time words and pin jumps that comments and notes share moved to `src/ui/comments/commentParts.tsx`. After posting, focus stays in the box (the button pressed is then disabled), so Escape still closes the panel.

Rejected:
- Notes in the project document: they would travel with the design to the account and to the team once shared.
- Syncing notes to the account: "on this device" is the promise the notice makes, and it stays simple to keep.
- A separate folded "Your private notes" section on shared designs: once Only me exists there, notes belong in the one list, marked.

## D-212 — the Google account picture, copied once to our own storage
**Builds on D-204.**

Someone who signs in with Google now starts with their Google picture instead of initials, without any page loading an image from Google. After a Google sign-in (the session hook, `signInMethodFor` says 'google'), and only if the person has no picture of their own and has decided nothing about it yet, the Worker fetches the picture once in the background (`waitUntil`, so signing in is not slowed) and keeps it through `storeAvatar` (server/account/routes.ts), the upload's own path: R2 under `avatars/<user id>/`, its address in `image`. The browser only ever loads it from this site, so the cookie policy's promise and the CSP's `img-src 'self'` stand. The privacy policy says so in one sentence.

**The fetch** (`server/account/googlePicture.ts`): HTTPS, host exactly `lh3.googleusercontent.com` (no port, no user name, no look-alike or subdomain), redirects followed by hand only to that host and at most twice, a JPEG, PNG or WebP whose first bytes match its Content-Type, at most the upload's 512 KB, and five seconds in all. The address comes from the `picture` claim of the ID token Google just gave, or the one Better Auth left in `image` at sign-up; `=s96-c` becomes `=s256-c` to match the avatar's size. A failure is logged as a plain reason, never with an address or an email.

**Choices stand** (`avatar_source`, migration `0910_avatar_source.sql`): 'upload', 'removed' or 'google', one row an account. An upload or a removal records it; a row is never cleared while the account lasts, so a removed picture is not copied again at the next sign-in. The Google copy claims the row and sets `image` only if no row and no picture of ours are there, in the same statements, so an upload made meanwhile wins and the copy is deleted. The migration marks existing uploads, and Google accounts with no picture or with a removal in the audit log, as chosen. The profile page asks `GET /api/account/profile` and, for a copied picture, says "From your Google account. Upload your own or remove it at any time."

Rejected:
- Showing the picture from Google's address: the site promises no images from other companies.
- Copying it at every Google sign-in: it would bring back a picture the person removed.
- Other googleusercontent.com hosts: Google's profile photos come from `lh3`; others can be added to `GOOGLE_PICTURE_HOSTS` when Google documents them.

---

## D-211 — team groups: named conversations the owner and admins set up
**Builds on D-206.**

The owner asked earlier: "maybe the admin can create groups that should be visible to each other". D-206 left room for them (`kind` `group` in `team_conversation`); this builds them.

**Who does what.** The team's owner and admins make a group with a name (1 to 60 characters, one line) and choose its people from the team; they can rename it, change its people and delete it. Its people see it in the Inbox under **Groups**, between Team chat and Direct messages, and use it exactly like the team chat: write, edit and delete their own messages, mention each other, unread counts, polling and emails for mentions ("Ada mentioned you in the group “Launch crew”"). In New group the person making it is ticked to begin with: joining at creation writes only "Ada created the group", never "added themselves". They can untick themselves on purpose, and then the self-add rules below apply if they join later. Editors and viewers cannot make or change groups. Managing groups uses the team-change rate limit (`API_LIMITS.team`, 30 in ten minutes, shared with invitations and role changes).

**Who can read a group.** Only its people. Everyone else gets "not found" for every read and write, read markers and polling included, and cannot be mentioned in it, so a mention never tells anyone outside that a group exists. That includes the owner and admins who manage it: the Groups window shows them every group's name and people, never its messages. To read one they add themselves; the group then shows "Ada added themselves to the group" to everyone in it (worded without assuming anyone's pronoun), and it is written to the audit log (`team.group.self-added`). Moderation stays as D-206: the owner and admins can delete others' messages in the team chat only, never in a group or a direct conversation.

**The group's own lines.** Making, renaming and changing a group's people are written in it as short lines ("Ada created the group", "Ada added Grace and Alan", "Ada removed Alan", "Ada renamed the group to “Launch”"), stored as messages with an `event` and drawn as words between the messages. Nobody can change or delete them, and they do not count as unread. Someone added to a group can read what came before, but it is not counted as unread for them.

**Leaving.** Leaving or being removed from the team takes someone out of every group on it (`leaveTeam`), and joining again does not put them back. Deleting a group deletes its messages, mentions and read markers at once; the empty row stays, marked `archived_at`, so the audit log still points at something. Every change is audited: `team.group.created`, `renamed`, `members-changed`, `self-added`, `archived`, with people's ids and never a message's words.

**Server.** Migration `0900_team_groups.sql` adds `team_conversation.archived_at` and `team_message.event` (both nullable, so existing rows read as before) and an index. Routes `GET`/`POST /api/team/messages/groups` and `PATCH`/`DELETE …/groups/:id` (server/README.md). The window is `src/messages/GroupDialog.tsx`: labelled fields, focus kept inside, Escape closes it and focus goes back to the button that opened it.

Rejected:
- Letting the owner and admins read every group, as they can the team chat: a group would then be no more private than the team chat, and people would not use it for anything they would not say in front of their managers.
- Hiding a group from the owner and admins entirely: they made it and answer for the team, so they need to see who is in which group. Its name and people are enough for that.
- Adding themselves quietly: the group's people should know who can read what they write. The line and the audit entry make it visible.
- Keeping a deleted group's messages: nobody could ever read them again, so keeping them would only hold personal data for no purpose.

---

## D-213 — a signed-in Home page: the owner's ten decisions
**Revises D-175 and D-204. Builds on D-195, D-202, D-206, D-208 and D-210.**

The owner asked for "the signed-in home page; like a Dashboard" with recent designs, designs shared with the team and unread mentions, and for an answer to how people manage many projects "without having to give them extensive trainings". The research and plan (Claude Docs, 19 December 2026: code audit, 42 competitor help pages, 50 UX sources) recommended a Home page at `/home` with four jobs: back to recent work in one click, start something new, see what teammates need, and know where each design is saved. The owner accepted all ten of its decisions on 19 December 2026:

1. **Signed-in people land on Home**, in a browser and in the installed app. A signed-in visit to `/` and the app's start address open `/home`, with "Continue editing" as its first section. Direct links (a shared design, a comment, a template) still open the studio. This reverses D-175 and D-204, which sent signed-in visits straight to the studio.
2. **One word: "designs".** The studio's "Switch project", "Your projects" and "Open…" become one name, and the backup file becomes the "design file" (the `.stovida` extension stays). Database and store names keep their old words (D-197, D-198).
3. **Home works signed out too**, listing the designs on this device with a plain offer to sign in and keep them safe. The public landing page stays at `/`.
4. **The Bin keeps deleted designs for 30 days**, counted towards storage (second release).
5. **Delete moves a design to the Bin**; "Remove from this device" frees space and keeps the account copy (second release).
6. **Design pictures are stored in the account** (second release), privately, with one added sentence in the privacy policy. The first release keeps them on the device only.
7. **Folders come in the second release, with the full library**, because marketing teams will sort many kinds of designs. One level to start; My folders (private) and Team folders (Team plan, shared designs; owners, admins and editors manage them, viewers browse). A folder never hides a design: Recent and All designs always show every design, with its folder's name. Deleting a folder returns its designs to "No folder". Folders live in the account, on every plan with no limit. Filters cover Image or Video and shape; a purpose filter waits until designs record their purpose (D-149 is per device today).
8. **No tracking.** Success is measured through short usability sessions, totals the server already holds and support messages, so the cookie and privacy policies' promise of "no analytics, advertising or tracking" stands. The owner: "Keep the promise as long as there is not big tradeoff". A measure that needs tracking comes back to the owner as a decision with its trade-off; tracking is never added quietly.
9. **The owner nominates about five people per usability round.**
10. **The first release is Phases 0 and 1 together**: design pictures and summaries on the device, an address for each design, marking one Inbox item read, and Home itself.

Home is a portal, not a chart dashboard: no charts, no layout people rearrange, no "suggested for you". Each release goes through screenshots, the test version, a usability round and the owner's approval before the live site.

Rejected:
- Keeping the studio as the signed-in landing page (D-204): the overview is easy to miss, and work waiting in the account or from teammates stays hidden.
- Home in the browser and the studio in the installed app: two behaviours to explain, and app users would miss mentions.
- Folders in the first release: Home and the foundations come first; folders are built with the library so they arrive once, in their final form. Figma's and Clipchamp's later changes to how work was organised left people unable to find it.
- Folders "later, if needed" (the plan's first recommendation): the owner expects marketing teams to need them.

---

## D-214 — the foundations of Home: design summaries and pictures, an address for each design, one Inbox item read
**Revises D-095. Builds on D-068, D-111, D-195, D-202, D-206 and D-213.**

D-213's first release needs four things the studio did not have: a way to list designs without reading every document, a picture of each, an address that opens one, and a way to mark a single Inbox item read. This is that groundwork; Home itself is built on it.

**Summaries.** Each design on this device has a small record in a database of its own (`motion-studio-summaries`, D-068): its name, Image or Video, shape, scene count, when it was made and saved, and a picture once one is drawn (`src/persist/summaries.ts`). `writeProject` writes it with every save and `deleteProject` deletes it, so New, Save as, Make a copy, opening a design file and team copies all have one without their callers changing. A save keeps the picture already there, in the same transaction. Designs saved before this have none: the first listing builds theirs from the documents, once, and from then on only the summaries are read (with 200 designs, not one document is read the second time). The file imports nothing of the editor, the renderer or React, so Home's page can use it. Store names stay as they are (D-197, D-198).

**Pictures.** Drawn in the studio, never on Home: after a save that worked, about 320 pixels wide, in the browser's idle time, at most once every 30 seconds while someone edits and once more when the page is hidden or closed (`src/persist/picture.ts`). An image is drawn where it rests (D-155, D-163); a video at its first scene's own picture moment, so it is not the blank start of an entrance. WebP where the browser can encode it, JPEG where it cannot (Safari), kept as bytes rather than a Blob (D-111), and on this device only (D-213's sixth decision moves them to the account later). A failure is silent and never touches the save. A viewer's copy of a team design gets a picture too: it is drawn once when it opens, which costs one small drawing and shows what the design really looks like.

**An address for each design.** `/studio?project=<id>` opens the person's own design with that id: from this device, or, signed in, from their account as the Switch project dialog brings it down (also when the account's copy is newer). A copy of a design a teammate shared is never "theirs", so a link cannot open someone else's design; anything else not found says "We couldn't find that design." and the studio starts as usual. `/studio?new=image` and `/studio?new=video` start a design as the menu's New image and New video do. Afterwards the address names the open design (`history.replaceState`) and follows it as other designs are opened, `new=` never survives a reload, and a team design someone else shared shows plain `/studio`. Template, scene and team-design links (`?design=…&comment=…`) are left exactly as they were (`src/ui/persist/studioLink.ts`, `useRestore`).

**Keeping storage (revises D-095).** The browser is asked to keep this site's storage at the person's next press or key after a save that worked, inside that gesture, because Firefox asks the person and answers only a request made while they are doing something. Refused, it is asked again at most once a day (the time is kept in the meta database beside `lastOpened`). Nothing is shown; Home reads `navigator.storage.persisted()` itself (`src/persist/keepStorage.ts`).

**One Inbox item read.** `POST /api/team/messages/inbox/read-one` with `{ kind, id }`, under the same rules as marking them all read: our origin, JSON, a small body, the message-write rate limit, an active team. A mention in a message reads its conversation up to that message, never further and never back from where it was, and without counting as having the conversation open, so emails are unchanged. A mention in a comment is read for the caller only. A comment on a design they shared is read on its own: migration `0920_inbox_item_read.sql` adds `design_comment_read`, a row a person and a comment, and the Inbox's flags, its count and the badge's count all honour it; deleting the account deletes its rows. An item that is not there or not the caller's is "not found" either way, so the answer never says it exists. Seeing the Inbox still marks nothing read, and "mark all read" works as before. The team designs list (`GET /api/cloud/team`) now gives each design `unread`, the caller's unread items on it by those rules, counted in the same query, and none on an ended team.

Rejected:
- Reading the documents to list designs: a long list would read megabytes to show names and dates, and every save would make Home slower.
- Drawing pictures on Home: it would need the renderer and every photo decoded on a page that should open at once.
- Keeping pictures as Blobs: WebKit will not store them in a private window (D-111).
- Asking for storage right after the save, as before: Firefox ignores a request made outside a gesture, and asking after every refusal would nag.
- Moving the "comments seen" time forward to mark one comment read: it would mark every older comment read with it.

---

## D-215 — the studio says "designs", and its logo goes Home
**Builds on D-099, D-141, D-168, D-195 and D-213 (decisions 1 to 3).**

The studio called the same list three things: "Switch project" beside the name, "Your projects" as the window's title and "Open…" in the menu, and its toasts sent people to "Switch project". D-213 chose one word, "designs", and one name for the list. The list is now **All designs** everywhere: the window's title, the computer's menu item and the phone menu's row. Toasts say where to look in the same words: "Find it in All designs, in the menu". The "Switch project" button beside the name is gone; the name stays a button that renames in place. The window itself stays until Home replaces it in a later release.

**Where a design is** (D-195) now reads "On this device only" for a design not in the account, and "In your account" for one that is, whether or not this device has it too ("This device and your account" said more than people need to choose). Team designs still say who shared them. The icons and the `data-where` values are unchanged.

**Names.** A new image starts as "Untitled image"; a new video stays "Untitled video". An empty name falls back to "Untitled design", in `cleanName()` and on the server. Stored designs keep the names they have. The backup file is the "design file": "Save design file" and "Open design file…" in both menus, and the reader's own error words ("That project file is damaged") are shown as "design file", since `src/persist` keeps its words. The `.stovida` extension, its MIME type and the format do not change. Other words people read in the studio follow ("Your designs stay on this device", "Delete designs you no longer need"); database and store names, code identifiers and URL parameters keep "project" (D-197, D-198). A unit test (`src/ui/projects/wording.test.ts`) fails if "Switch project", "Your projects", "project file" or "Untitled project" comes back outside comments in the studio's folders.

**The logo goes Home.** On a computer and on a phone the Stovida logo is a link to `/home`, named Home ("Stovida, Home" on a computer, where the word Stovida shows beside it), for everyone, signed in or not. A plain click first writes the open design to this device and sends whatever is waiting to the account (`flushCloud`), as switching designs does, then goes; a click that opens a new tab leaves this tab as it is. A failed save is logged and the person still goes, since the design is kept on the device either way. On a phone narrower than 380 pixels the logo gives its room to the name (D-193), so the phone menu has a Home row as well. A team member's phone bar also holds Share and Comments, so there the logo gives way under 440 pixels: with it, the bar ran 8 pixels off a 390-pixel phone and the design's name had 4 pixels at 414. It replaces D-204's link to `/` with its tab mark, which the studio no longer needs.

**Welcome back** (D-168) is never shown when the studio opens on something named: `?project=`, `?new=`, `?design=`, `?template=` or `?scene=`, the ways Home, a shared design and a template open it. Otherwise it is asked as before, and points to "All designs, in the menu" (on a phone, "in the menu at the top left").

Rejected:
- Keeping "Open…" as the menu item with "All designs" as its hint: two names for one place again.
- Renaming the stored data and code to "design": a migration for words nobody reads (D-197).
- Keeping the "Switch project" button with a new name: the menu already has the list, and Home takes over finding work.
- Changing every "your projects" in the privacy and cookie policies now: those pages change with their own review and date; only the sentence that names the old window was changed.
---

## D-216 — Home itself: the page at /home, where each design is saved, and Back up now
**Builds on D-213, D-195, D-202, D-206, D-208 and D-210. Revises D-175 and D-204.**

D-213 accepted Home; this builds it. `/home` is drawn by the site's code (`src/home/`), works signed in and signed out, and never loads the editor, its stores or the renderer: every design opens in the studio by its address (`/studio?project=<id>`, `/studio?design=<owner>.<project>`, `/studio?new=image|video`). There are no charts, nothing to rearrange, nothing suggested, and nothing about the visit is counted or sent anywhere.

**Getting there.** A signed-in visit to `/` now opens Home: `public/route-boot.js` rewrites the address to `/home`. The installed app's start address is `/home` too, and the service worker never serves it from its cache (`ACCOUNT_PAGES`). The hosts serve `/home` as the page, never cached, with `X-Robots-Tag: noindex` because it is each person's own. Editor links, `/studio`, unknown addresses and `/mentions` behave as before. Signed in, the logo goes to Home on every page of the site; the account menu's Home goes to `/home`. The `ms.home` tab mark is kept for one purpose only: the site's links to the landing page's sections (`/#how` from the footer) still show the landing page to someone signed in. The logo clears it, and opening Home or the studio clears it, so the logo always means Home. Signed out, the bar gains "Your designs", to Home, only when this browser keeps designs.

**The page, top to bottom.** The bar, with Create (New image, New video, Open design file…) in place of Open Studio. The create row. One "Protect your work" notice when it is needed. Continue editing: the eight most recent of the person's own designs, this device's and the account's merged in true time order (the later of the two times for a design in both), each card one link named by the design, with its picture or a calm placeholder that says Image or Video and the shape, "edited 2 h ago" and where it is saved. The meta row leaves room for a short folder name in the second release. For you, on an active team: up to five unread mentions and comments, mentions first, newest first, each with Open and Mark as read. Shared with your team: up to eight, most recently updated first, By everyone or By me, with Invite people for the owner and admins. The storage line. Free and Pro accounts with no team see no team sections. With no designs at all, one "Create your first design".

**Where each design is saved** (`src/home/where.ts`), in four phrases: "On this device only" (never sent from this device and not in the account's list, or signed out), "In your account", "Latest changes on this device only" (saved here after cloud save's last mark, `src/cloud/meta.ts`) and "Shared with your team" (an own design that is shared). The third wins over the fourth, because it is the one that could be lost.

**Back up now.** `backUpDesigns` in `src/cloud/sync.ts` sends designs from IndexedDB through the studio's own `sendProject`, media first, the same way and with the same conflict handling, without the studio's stores; team copies of others' designs are never sent as the person's own. Progress and the result are said in a status region, and a full account says so plainly. The studio's cloud save is unchanged. Home reads cloud save's marks for its labels through `deviceCloudFacts`, which also keeps team copies off the person's own list while the account is still being asked for, or with no connection.

**Open design file on Home.** The picker needs the press on this page, so the file is read here by the studio's own reader (`readProjectFile`, free of the editor), its media and fonts written to this device, and the design saved as a copy with a new id, as the studio's Open does; the studio then opens it by its address.

**Seeing is not reading.** Home asks the Inbox for its mentions and comments and never calls `/inbox/read`. Mark as read uses D-214's `read-one` for that one item. For you asks again whenever the unread count moves, which is already asked once a minute (D-206): no new polling.

**On this device.** Two new keys, both in `localStorage` and wrapped so a refusal changes nothing that matters: `ms.homeNotice` (when a notice was put away, for seven days) and `ms.homeShared` (By everyone or By me).

Rejected:
- Linking "See all designs" to the studio as if it opened the full list: it opens the last design. Home says the rest are in the studio's list of designs until the library arrives in the second release.
- Sending the whole open-file flow to the studio: the browser only opens a file picker from a press on the page that shows it, so it would take two presses and a page load.
- Keeping `ms.home` for the logo: Home is now where `/` goes for someone signed in, and a mark that turns the logo into the landing page would surprise them.
- Asking the Inbox every few seconds for For you: the unread count already moves when something new arrives.
- A separate copy of the cloud upload for Home: two paths that send designs would drift apart; Home uses the studio's.

## D-217 — Home beside Image and Video in the studio's bar

The owner, on the test version: "I think you should have three options there: Home, Image, and Video. So that Home can take us back to the dashboard if user is going back to see other works."

**The control.** The bar's switch now reads Home, Image, Video. Home is a link to `/home`, and it saves the design first, as the logo does (D-215, `homeLinkProps`). Image and Video stay the mode, so only they dim and go inert on a design this person cannot change (D-203); Home is always in reach. A thin rule between Home and Image shows that one is a place and the other two are the design's mode.

**Room on a tablet.** From 1024 pixels up the option shows the house and the word. Below that it shows the house alone, still named "Home" for screen readers and with "Home: all your designs" as its tip. With the word at 768 pixels the design's name fell from 94 to 18 pixels; with the house alone it keeps 59 pixels, and 100 from 834 up.

**The phone.** Unchanged: the phone bar has no mode switch, and Home is in its menu and on its logo (D-215).

Rejected:
- Home as a third button inside the mode group: it would read as a third mode, and it would dim with Image and Video on a design this person cannot change.
- Hiding the logo on a tablet to make room: the mark is the product's name in the bar, and it is where people already look for the way home.

## D-218 — a bar that fits: the frame shape in one box, an outlined switch, and the Inbox in a window

The owner, on the test version: "the top menu now is getting a scroll bar which is very very bad. Can you put the aspect ratio selection into a dropdown with a visible dropdown icon … like MS Word does font selector with a modern look and feel? … Anything you can do to save space would be very welcomed." And: "when I clicked on Messages icon, it took me straight to another page; can that be opened inside a layover window … can be closed once done?" And for Home, Image and Video: "a solid outline around it".

**The frame shape.** One box, `AspectPicker`: the shape drawn small, its ratio and a down arrow, about 72 pixels where five buttons took about 210. It opens a list of the five shapes, each drawn, named and with where it is used (`FRAME_SIZES`, as Export and the phone say them), the chosen one ticked. It is a listbox: the arrows move, Enter or Space chooses, Escape or a press outside closes, and focus goes back to the box. The tablet's chip that opened the phone's sheet is gone; the box serves every width with the bar.

**Room.** From 1024 pixels up everything fits, signed in on a team with Share, Comments, Messages and the profile, and the design's name keeps its full 100 pixels: below 1280 Share and Comments show their icons alone (still named for screen readers), below 1536 the cloud says "Saved" (the full "Saved to your account" in its tip and read out) and the profile shows the avatar without the first name. The bar's scroll bar is hidden, so a window narrower than any of these still scrolls without one.

**The outline.** Home, Image and Video are ringed in 2 pixels of ink (`ui-seg--outlined`), which follows the theme; the accent stays Export's.

**The Inbox in a window.** Messages, the account menu's Inbox and Home's "See all in Inbox" open the Inbox in a window over the page (`InboxWindow`), about three quarters of a computer's screen and the whole of a phone's; it closes with ✕, Escape or a press outside, and focus goes back to Messages. The window keeps its place inside: opening a conversation never changes the address. A link in it that goes elsewhere (a shared design) closes it and, in the studio, saves the design first. `/inbox` stays the page for links from emails and for "Open as a page"; the team console's own Messages link still goes there. `Inbox.tsx` is now the Inbox itself, drawn by the page and by the window; one host on a page draws it.

Rejected:
- Hiding parts of the bar behind a "More" menu: Share, Comments and Messages are used often, and an icon with its name for screen readers keeps each one press away.
- A side panel for the Inbox, as Comments has: the conversations and the open conversation side by side need more width than a side panel gives.
- The accent for the switch's outline: the studio spends it only on Export (D-176).

## D-219 — the library of designs at `/designs`: search, sort, filters, stars and a card menu

The dashboard plan's 2.1 and 2.2 (F13, F14, F18, F21): one place that lists every design the person can open, finds one as they type, and lets them rename, copy, star or remove a design without opening it.

**The page.** `/designs`, drawn by the site's code without the editor (`public/route-boot.js`, `sitePage`), signed in or not. The body is `src/library/LibraryView.tsx`, which `LibraryPage.tsx` wraps in the site's bar and footer, so the shared frame of signed-in pages can hold it as it is. Four views: All designs, Starred, Shared with team (team accounts) and the Bin (`?view=bin`, drawn by `src/library/BinView.tsx`, a placeholder until the Bin arrives). A search, a sort (last edited, date created, name), Kind (images or videos), Shape and, on a team, Whose (mine, or shared with the team), as a grid or a list. Every choice is in the address (`?view=starred&q=sale&sort=name&kind=video&shape=9x16`): a view, sort or filter is a new history entry, so Back undoes it; typing replaces the entry, so Back does not walk back through every letter. Folders (2.7) have a marked place under the views, and "Can't find a design?" (2.6) under an empty search.

**The list.** Home's own gathering (`useHome`, `mergeDesigns`): this device's designs at once, the account's and the team's after, so the two pages always agree. A teammate's shared design is listed once, with who shared it; one the person shared is their own. The rules (search, filters, sort, address) are pure functions in `src/library/model.ts` with their tests. The search folds case, accents and spaces and needs every word, in the name or the sharer's name. A filter on kind or shape leaves out a design whose kind or shape is not known here (only in the account, until 2.4 adds them to the account's list).

**A thousand designs.** Filtering and sorting a thousand takes well under a millisecond each (model.test.ts). The page draws 48 cards and 48 more as the end of the list nears (an IntersectionObserver), and a card is drawn again only when its own design changes, so typing never redraws the list. Measured in the browser with 1,000 designs on a heavily loaded test machine: opened in about 2 seconds (most of it loading the page and reading the device), six letters typed and the list narrowed in about 0.6 seconds, a new sort in about 0.1 seconds.

**Stars.** Signed out, kept on this device (`ms.stars`: ids and times only). Signed in, kept in the account, on the design's own row (`cloud_project.starred_at`, migration `0930_library.sql`), so they match on every device and go with the design when it is deleted. `POST`/`DELETE /api/cloud/projects/:id/star` and `POST /api/cloud/stars` (in `server/cloud/library.ts`) name the signed-in account first, are the caller's own space only (never under `/team`), check the site's Origin and the ids' form, take at most 500 ids and 64 KB, and share the cloud write allowance. The account's list carries `starredAt`. On signing in, this device's stars for designs now in the account are carried there in one request and forgotten here; a star for a design not in the account yet stays on the device until it arrives. A change shows at once and is put back, with a message, if the account refuses it.

**The card menu.** A button on each card named "More for <design>", a `ui-menu` with Open, Rename…, Make a copy, Star or Remove star, and Move to Bin; the arrows, Home and End move, Escape closes and focus goes back to the button. A teammate's design offers Open only. Rename is a small window (`useDialogFocus`) and cleans the name by the studio's rules: trimmed, at most 80 characters, never empty (`src/document/designName.ts`, which the studio now uses too). Rename and Make a copy work on this device's copy, fetching a design only in the account (or newer there) first, and then send it on as the studio's cloud save does (`backUpDesigns`). Move to Bin calls `moveToBin` in `src/library/binActions.ts`, which for now keeps today's delete behind a question; the Bin replaces that file.

**Names for new designs (F21).** "Story, 19 Dec" for an image and "Story video, 19 Dec" for a video: the shape's own name (`FRAME_SIZES`, now in `src/export/frameSizes.ts`, free of imports so the site can read it) and the day it was started, in British order. Given in `createProject`, so every way of starting a design is covered. A starter opened on an earlier day still counts as untouched: a name that is still the one it was given is left out of the comparison.

**Elsewhere.** Home's Continue editing has "All designs", its "more designs" line says "See all designs", and its team section has "See all" (to Shared with team). The account menu lists Designs after Home. The team console's Team designs no longer repeats the list: it says how many are shared and links to Shared with team, or how to share the first one.

Rejected:
- A list drawn by position (a virtual list with absolute rows): cards differ in height between grid, list and phone, and a growing list keeps the page's own scrolling, find-in-page for what is drawn, and plain keyboard order.
- Stars in a table of their own: a column on the design's row goes with the design when it is deleted, with nothing to tidy up.
- Starring a teammate's design: its row is the sharer's; a star there would be theirs, not the person's.
- Keeping the search in history with every letter: Back would undo one letter at a time.
- A left rail of views inside the page: the shared frame of signed-in pages will have a left rail of its own; the views are a row of tabs above the list.
- "Untitled image" with a number ("Untitled image 3"): it says nothing about which design it is.

## D-220 — the Bin: deleted designs kept for 30 days, Remove from this device, and clearing unused photos and videos
**Builds on D-195, D-202, D-213, D-214 and D-216. Dashboard plan, package 2.3 (F15, F23).**

Deleting a design was permanent and asked first. It now goes to the **Bin**, which deletes nothing: the design is hidden from every list, kept for 30 days, and Restore puts it back exactly where it was (its name, versions, picture, photos and its place by when it was last changed). Moving to the Bin does not ask; the notice says "Moved “…” to the Bin." with Undo, as a polite status. Only deleting for good asks: Delete forever, Empty Bin, and clearing unused files.

**In the account.** Migration `0940_bin.sql` adds `cloud_project.binned_at` and `bin_unshared_team`. `POST /api/cloud/projects/:id/bin`, `…/bin/restore`, `GET /api/cloud/bin` and `POST /api/cloud/bin/empty` (`server/cloud/bin.ts`) are the owner's own, never under `/team`, with the cloud write and read limits and the site's Origin; deleting one for good is the existing `DELETE /api/cloud/projects/:id`. A binned design is left out of the account's list, and its own routes (open, save, versions, restore a version, share, comments) answer `IN_BIN`, so a device that has not heard yet can never bring it back. Binning a shared design stops sharing it and records the team, so the Bin and Restore say so; Restore never shares it again. Binned designs still count towards storage, and a lapsed plan's clean-up deletes them first. The daily job deletes designs binned 30 days ago, at most 500 a run, with the media no remaining version needs (the existing sweep, with its usual grace).

**On this device** (`src/persist/bin.ts`, a database of its own): a mark per binned design, kept signed out too. `listProjects` and `listSummaries` leave binned designs out unless asked. Signed in, the account's copy is binned at once, or the change waits and is sent when the account can be reached. `syncBin` (whenever the studio is ready, when someone signs in or out, and when the Bin opens) sends waiting changes, follows other devices (binned there, restored there, deleted there) only for designs this device has had in that account, and deletes this device's binned designs after 30 days. Cloud save never sends a binned design. A link to one (`/studio?project=…`) opens the studio as usual and says it is in the Bin, with Restore, which opens it.

**Remove from this device** is offered only when this device saved or opened the version the account has now and has changed nothing since (checked again with the account on the press). It deletes the copy here and the files no other design here uses; the design stays listed from the account and opens again from there. **Clear unused photos and videos** finds files no design here (binned ones included), no brand kit and no open design uses, says how many and how much space, asks, and clears them. Files added in the last ten minutes are kept, as a studio open in another tab may not have saved the design that uses them yet. A design's files are found by every string in its document, whatever its version, so a file is never cleared by a document shape this code does not know.

The client API is `src/library/binActions.ts`; the Bin's page is `src/library/BinView.tsx`, for `/designs?view=bin`, tested on its own through `tests/harness/bin.html` until the library page holds it. The studio's list says Move to Bin, Remove from this device and Open the Bin.

Rejected:
- Keeping the binned state in the design's summary: every save rewrites the summary, and a lost mark would bring a design back.
- Asking before Move to Bin: nothing is lost, and a question for a reversible step teaches people to click through the one that is not.
- Sharing a restored design again by itself: the team may have moved on; the owner shares it again if they want.
- Purging from the account in the request that lists the Bin: deletion belongs to one daily job that can be audited.
- Clearing files by the editor's own list of media fields: an older document, or a field added later, would lose its photos.

## D-221 — design pictures, kind and shape kept in the account

Package 2.4 of the dashboard plan (F17). A design opened on another device showed an empty card on Home, with no kind or shape: the small picture (D-214) was kept on the device only, and the account's list had only the name, times and size.

**What the account keeps.** Each design's kind (Image or Video) and shape, copied by the server from the document at every save or restore that becomes current, so a team member's save fills them in too and no device has to send them separately. Migration `0960_design_pictures.sql` adds the columns and fills in kind and shape for designs saved before it, from their current version. And one small picture a design, in R2 at `p/<owner>/<project>`, apart from the media, with its SHA-256, type, size and time on the design's row (`server/cloud/pictures.ts`).

**Sending it.** Only the owner, only from the site, at most 512 KB, and only a WebP, JPEG or PNG by its own first bytes (the profile picture's `sniffImage`), whatever the request says. It counts towards the account's storage. The studio sends it after a save, and when it draws a new one for a design already in the account, but only when it is not the picture last sent from this device (`p:<account>:<project>` in cloud save's own database): the picture is drawn at most every 30 seconds, and most saves send nothing new. A team copy of someone else's design never sends one.

**Seeing it.** The owner at `/api/cloud/projects/:id/picture`; the team at `/api/cloud/team/:owner/:project/picture`, only while the design is shared with them, by the same checks as the design itself. Anyone else is told there is nothing there, as for a design with no picture. It is served `private, no-cache` with its SHA-256 as the ETag, `Vary: Cookie` and `nosniff`: the browser keeps a copy for itself and asks each time, and the server checks who is asking before it answers 304. `finish` (server/app.ts) keeps that caching for these addresses only.

**Home.** A card shows this device's picture first, then the account's (fetched with the person's sign-in, shown from an object URL that is given back when the card goes), then the design's shape drawn with its kind. A picture carries a small "Video · 9:16" tag; screen readers hear "Video, 9 by 16" with the card's details. The box keeps its size whichever shows, so nothing moves when a picture arrives. The same for the designs shared with the team.

**Deleting.** The picture goes with the design however it goes: deleted by its owner, trimmed by the plans' daily job (`deleteAbove`, which now counts pictures in what it keeps) and with the account (`deleteEverything`). A picture arriving while its design is deleted is deleted at once. Any new way of deleting a design (the Bin's purge) must call `deletePictures` too.

**Privacy policy.** One sentence under "Your projects and their media": pictures are kept with the account so the list shows them on every device, shown only to the person and, while shared, their team, and deleted with the design. The "no analytics, advertising or tracking" promise is unchanged.

Rejected:
- Sending the picture inside the save's JSON: every save would carry it, and the document's size limit and versions would hold copies of it.
- Storing the picture as a media file by its hash: media is kept per version and swept when no version uses it, so an old picture would linger or vanish on the wrong schedule, and a team viewer could ask for it by hash.
- A long `immutable` cache, as the profile picture has: a design that stops being shared must stop showing at once, so every view is checked.
- The device sending kind and shape: the server already has the document, and a team member's save would otherwise leave them stale.
- Checking the plan's read-only month before each picture: a card's picture is not the design's content, and it would cost several queries a card.

## D-222 — a quick switcher (Ctrl+K, ⌘K on a Mac) in place of the studio's list of designs

Package 2.5 of the dashboard plan (F19): one box to find any design by name and open it, from the studio and from Home, by keyboard alone.

**The switcher.** Ctrl+K, or ⌘K on a Mac, iPhone or iPad, opens a window with one box over the page; the same keys close it. With nothing typed it lists the designs worked on most recently (the open one left out, so Enter goes back to the one before it), then the team's most recently changed shared designs, then things to do: New image, New video, Open design file…, Manage designs (in the studio), All designs (`/designs`), Go to Home (not on Home) and, for a team, the Inbox (in its window, D-218). Typed words keep only what matches: the whole name, then its start, then a word's start, then anywhere, then several words in any order, then the letters in order ("smr" finds "Summer sale"); capitals, accents and curly quotes never matter, and a shared design is found by who shared it too. The rules are `src/switcher/search.ts`, pure and tested.

**Keyboard and screen readers.** The box is a combobox and the list its listbox, the option in hand named by `aria-activedescendant`, so focus never leaves the box. ↑ and ↓ go round, Page Up and Page Down move five, Enter opens, Escape closes, and focus goes back to where it was (`useDialogFocus`). Home and End go to the first and the last option in an empty box; with words typed they move along the words, as in any box, and Ctrl+Home and Ctrl+End move the list. A status line says how many designs and things to do are shown, "Nothing matches …", or "Opening …".

**Ctrl+K and text.** Ctrl+K means nothing in the studio's or the site's fields, so it works while typing too. On Apple, Ctrl+K in a text field deletes to the end of the line, so there only ⌘K opens the switcher and Ctrl+K is left alone. It never acts with Shift or Alt, while an input method is composing, once something closer has handled the key, or over another window (a dialog or a menu), which keeps its own keys.

**Where it is.** In the studio: the keys, and Find a design in the menu on a computer and on a phone, where All designs was. On Home: the keys, and a Find a design button beside Continue editing. On the site's other pages, signed in: the keys, from beside the account button, where the Inbox window is hosted. Only the first host on a page answers, so Home never shows two. The shortcut is in the shortcuts list. Code that does not import the switcher (the new app shell's Search designs button) opens it with `window.dispatchEvent(new CustomEvent('stovida:open-switcher'))`; the page's host listens for it as it listens for the keys.

**Opening.** In the studio a design opens in place, as the old list opened it: the open design is written first, the account's copy is fetched when it changed elsewhere since, and the media is restored before it shows (`useOpenDesign`). A team design opens from its sharer's space; if the team is not known yet, the studio saves and goes to the design's address. On the site a design opens in the studio by its address (D-214), and a design file is read where it was chosen, as Home's own Open design file… does (D-216).

**One list of shared designs.** The switcher reads the designs the way Home does: this device's, the account's and the team's shared list (`teamApi.designs`), merged by Home's own `mergeDesigns`. The old list's Team designs tab is gone, so the studio no longer has a second list of shared designs.

**What is left of the old list: Manage designs.** Opening and switching moved to the switcher; New image and New video moved with them. Four jobs had no other home, so a slimmed window keeps them, opened from the switcher's Manage designs: renaming the open design, making a copy of any design, sharing one of the person's own designs with the team or stopping, and deleting a design (from this device and the account, or from the account alone). Its rows no longer open designs; its one button, Find and open a design, gives way to the switcher. Stopping the sharing of someone else's design, which a team's owner and admins could do only from the old Team designs tab, is now in the studio menu while that design is open. Once `/designs` does all four, Manage designs can go.

**Wording.** "All designs" is now the `/designs` page's name. The studio's words that pointed to the old list now point to Find a design (Welcome back, Make a copy's note, the team console, the privacy page's line on deleting a design from the account).

Rejected:
- Keeping All designs in the menu as well as the switcher: two ways in to two lists of the same designs, and a name that now belongs to `/designs`.
- Dropping Manage designs and sending everyone to `/designs`: that page is being built, and deleting or copying a design must not go missing meanwhile.
- A second request for the team's shared designs kept by the switcher: it reads the one Home reads, each time it opens, and keeps nothing.
- Ctrl+K on Apple too: it would take a text field's own key away from people who use it.
- Home and End always moving the list: someone correcting a word typed in the box expects them to move along it.
- A Find button in the studio's bar: the bar has no room to spare (D-218), and the menu is where the list of designs was found.

## D-223 — Storage on the account page, a calm warning when a plan lapses, and "Can't find a design?"

The dashboard plan's package 2.6 (F20, F22): people need to see how much of their allowance is used and which designs take the room; to learn, before the 30-day trim after a lapsed trial or plan (D-189), which designs it would remove; and to find a design that is not where they looked.

**What a design's size counts.** Every version kept of it, plus the photos, videos and sounds only it uses. A file two designs share is counted in neither, so each size is what deleting that one design would free. The same figure is used for the largest designs and for the designs at risk. Units are in thousands, as the allowances are (1 GB is 1,000,000,000 bytes, `formatBytes` in `src/cloud/storage.ts`), so "1.4 GB of 1 GB" adds up.

**The server.** `GET /api/cloud/storage` (`server/cloud/storage.ts`): read-only, signed in only, the caller's own space only, every query keyed by the account's id first, and under the cloud reads' rate limit. It answers the space used and the allowance (`cloudAccess`, the figures uploads are held to), whether a team shares it, the account's own bytes, the ten largest designs, and the designs at risk. Those come from `planTrim` (`server/cloud/store.ts`), the rule taken out of `deleteAbove`, which now deletes exactly what `planTrim` lists, so the panel and the trim cannot disagree; the date is `lapsedSchedule(end).deleteAt`, the rule the daily jobs' steps follow. Designs at risk are listed for a paid plan from 7 days before it ends (as its renewal reminders) until its grace is closed, and for a trial from its day-5 reminder until its grace is closed; only for the account that bought the plan or had the trial, since the jobs trim only that account. Nothing is listed when what is stored fits in Free's allowance.

**The account page.** A Storage panel under the profile, at `/account#storage`: "0.8 GB of 1 GB used (80%)", or past the allowance "1.4 GB of 1 GB used (400 MB over)" so the overrun is never hidden, with a bar (ink, the accent only once the allowance is passed; the bar is hidden from screen readers, the words say it all), the largest designs with links into the studio, and, when something is at risk, "Designs that don't fit in Free": when the plan ends or ended, what Free keeps, which designs and how much, the date, that the most recently edited are kept first and that copies on devices are not touched, then three ways to keep them: renew (a team's owner at `/team/plan`, anyone else from `/pricing`, or order Pro after a trial; `renewLink`), save a design file of each, or delete designs until the rest fits.

**Home.** A notice only when something is at risk: "Your plan has ended" (or "ends on …"), how many designs would be removed and when, with See which designs, the same renew link and Not now. Not now puts it away for a day, kept as a time beside the other Home notice's under `ms.homeNotice`, so nothing new is stored; the cookie page says so. No notice in the studio: it has no natural place for a second plan notice beside the trial's, and Home and the emails (D-189) already say it.

**"Can't find a design?"** `src/library/FindHelp.tsx`, a folded disclosure: it may be in the Bin (kept 30 days); a teammate may have shared it (Shared); it may be on another device and not backed up yet; or another account: it says which account is signed in (the name and email the account menu already shows), or offers Sign in. `place` leaves out the reason about the page it is on, and in the Bin says that after 30 days a design has gone for good. Home shows it when there are no designs; the library and the Bin import it.

Tests: `server/cloudStorage.test.ts` (signed in only, read-only, own designs only, sizes with a shared file, ten at most, no list more than a week before a plan ends, the list in its last week equal to what `deleteAbove` then deletes, during and after the 30 days, a trial from day 5, nothing when it fits), `src/cloud/storage.test.ts`, `src/home/storageNotice.test.ts`, and `tests/visual/storage.spec.ts` (the panel, the notice and its day's rest, the help from the keyboard, signed out, axe in light and dark, a computer and a phone).

Rejected:
- Counting shared media in every design that uses it: the sizes would add up to more than is stored, and deleting the "largest" might free nothing.
- Working out the at-risk list in the panel's own code: a second copy of the rule could drift from the one that deletes.
- Warning for a whole paid period or a whole trial: a notice that is always there stops being read; a week before matches the renewal emails.
- A new browser key for the notice's rest: the existing one holds times already.

## D-224 — Folders: My folders and Team folders, kept in the account

Package 2.7 of the dashboard plan (F24): "My folders" for a person's own designs and "Team folders" for the designs shared with their team, one level deep, kept in the account so they look the same on every device. Everyone signed in has My folders; Team folders come with the Team plan.

**What a folder is.** Only where a design is filed. The design stays where it was (its owner's space, D-195), and Recent and All designs show every design whatever its folder: the library's view is narrowed only when a folder is chosen (`filterByFolder` with a view of null returns every design). A design is in at most one of its owner's folders and, while it is shared, at most one of its team's; the key of `design_folder_item` (kind, the design's owner, the design) holds that. Names are one line of 1 to 60 characters, with control and invisible characters (those that reorder or hide text) taken out; two folders of one kind cannot share a name in any case. At most 200 folders of a person's own and 200 a team.

**Who may do what** (`src/library/folderRules.ts`, read by the studio and the Worker alike):

- My folders: their owner, and nobody else. Only designs saved to the account can be filed; one only on this device is asked to be backed up first.
- Team folders: the owner and admins make, rename and delete them and file any team design; editors file the team designs they can change (all of them, D-202); the person who shared a design may always file it, whatever their role now; viewers see them and change nothing. On a team whose licence has ended nothing changes, and the folders stay readable, as team designs do (D-203).

**Who will see it.** A design that is not yet shared goes into a Team folder only after a second step in the window: it names the team and how many people are on it ("Grace's team: 6 people"), says that putting the design there shares it with the whole team and what they can do with it, and that sharing can be stopped; the button reads "Share and move". A design already shared with the team moves at once, since who sees it does not change. The server holds the same line: the caller's own unshared design goes into a Team folder only with `share: true`, and is then shared by the same `shareDesign` as Share, audited as `team.design.shared`.

**Settled with the coordinator, on the owner's authority:** Team folders are made, renamed and deleted by the owner and admins only; the who-will-see step is shown only when moving into a Team folder will share the design; a design only on this device is backed up to the account before it can be filed, as the window says. Each design's button reads "Move to folder…".

**Staying right.** Deleting a folder deletes its filings, so its designs are in No folder. Deleting a design, or the account, removes its filings (and the account's folders, and its team's if it owned one); stopping sharing, leaving the team or being removed takes the design out of Team folders. And every list checks again as it reads: a personal filing only while the design is in the account, a team filing only while the design is shared with that team by someone still on it, so a filing any clean-up missed is never shown.

**The API.** `/api/folders` (`server/cloud/folders.ts`, `server/cloud/folderRoutes.ts`), on its own path so cloud save's routes are untouched: list, make, rename, delete, and `PUT /items` to file or take out. Every call checks the session; changes need our origin, JSON and a body of at most 4 KB, and count against cloud save's read and write limits. Team folders' changes are audited without their names. Migration `0950_folders.sql`.

**The parts.** `FolderRail` (a rail on a computer; on a phone a "Folder: …" button that opens the same list in a sheet), with All designs, then My folders and Team folders, each with No folder and its folders by name and how many designs each holds; new, rename and delete by the "More" menu or by keyboard (arrows, Home and End move; F2 renames; Delete asks, saying no design is deleted). `MoveToFolderDialog` with a choice for each kind. The library page (built alongside) places them; until then they are tried on a harness page served by the dev server only (`tests/harness/folders.html`).

Rejected:
- Folders inside folders: the plan says one level, and two levels need a tree that is hard to use on a phone.
- Keeping folders on the device: they would differ between the phone and the computer.
- Letting editors make Team folders: a shared space's names and shape are for the people who run the team, as groups are (D-211).
- Filing a design into a Team folder silently sharing it, or refusing an unshared design outright: the first surprises people with who can see their work; the second makes them find Share first.
- The who-will-see step for a design already shared with the team: it says nothing new, and a step that says nothing teaches people to press through it.
- Filing designs only on this device: a folder in the account would then name a design the account does not have, on every other device.
- Database triggers for the clean-up: simpler, but the clean-up would live away from the code that deletes and unshares, and a stray filing is already hidden by the checks as it is read.

## D-225 — Share to social media, part one: share from the device

The brief: share an exported picture or video straight from the person's device, with no platform accounts or keys.

**Share…** Under what Export made, where this browser's own share menu takes the files (`navigator.canShare({ files })`), "Share…" opens it with the files and the caption as its text: Instagram, TikTok, WhatsApp, LinkedIn, email, whatever the device offers. The caption is copied in the same press, since most apps drop the text when files come with it. Closing the menu is a choice, so nothing is said. A phone that saves to Photos through the share menu (D-125) already has that menu above, so it is not offered twice.

**Share to…** For everywhere else, most computers among them: a panel listing Instagram, TikTok, X, LinkedIn, Facebook, WhatsApp and Email, a chip each in a sideways row (a radio group: the arrows move and choose). Each says honestly what happens: the file is in your downloads (with Download again), the caption is copied, and the platform opens in a new tab with `noopener noreferrer` where it has somewhere to post from. X's Post intent (`https://x.com/intent/tweet?text=`), WhatsApp's click to chat (`https://wa.me/?text=`) and email (`mailto:?subject=&body=`) take the caption; LinkedIn's and Facebook's share links take only a web address, so their sites open and the person pastes; Instagram and TikTok say to post from the phone app, or from instagram.com and tiktok.com/upload on a computer. Only documented parameters, and no tracking ones.

**The caption helper.** The caption is the project's own (D-191), saved with the design. The panel adds optional hashtags (each word made a #tag, each once), a live count against the chosen platform's limit (X counted as X counts: emoji and Chinese, Japanese and Korean characters two, a web address 23), a warning past it, Copy, and "Use the words in your design" where the person typed words on the design and the caption is empty. While the panel is open its caption box stands in for Export's own, so there is one. The hashtags and the platform last chosen are remembered for each design on this device only (`ms.share`, the 50 most recent designs, wrapped so a refusal changes nothing).

**Steps for the device in use.** A touch screen is given the phone app's steps only, and a computer the website's only: Instagram and TikTok never tell a phone about their websites, nor a computer to tap +. The other platforms' steps are the same on both.

**The owner's decisions.** The caption stays with the design and syncs with it, as D-191 has it; only the hashtags and the platform are kept on this device. TikTok's limit stays at 2,200. "Share…" and "Share to…" are written with the single ellipsis character.

**The right shape.** The panel says whether the shapes made suit the platform, or which shape suits it best, from `FRAME_SIZES`, with "Tick it under Sizes above and export again". No new sizes.

**Later.** `src/share/targets.ts` holds the targets and a `DirectPoster` interface with an empty `DIRECT_POSTERS` list: where a later "Post directly to a connected account" plugs in, off until its server side is switched on.

Rejected:
- Opening each platform with `window.open`: a real link (`<a target="_blank" rel="noopener noreferrer">`) is announced as a link and opens the same way; email opens in place.
- LinkedIn's `share-offsite` and Facebook's `sharer.php`: both share only a web address, and a design exported on this device has none.
- A second caption kept on this device: the caption already lives with the design (D-191); a second copy would drift from it.
- TikTok's 4,000 in-app limit: 2,200 fits everywhere TikTok posts from, its own upload API included.

## D-226 — Share to social media, part two: posting straight to connected accounts, built and switched off

Part one is the device's own share sheet after export. Part two lets someone connect a Facebook Page, an Instagram professional account, a LinkedIn profile, a YouTube channel, a TikTok or an X account, and post an exported design to it from Stovida. It is built now and stays off until Stovida runs on its real address and each platform has approved the app. The owner's steps, costs and review times, with sources, are in `docs/social-posting.md`.

**The switch.** Nothing exists unless the Worker var `SOCIAL_POSTING` is exactly "on", the secret `SOCIAL_TOKEN_KEY` is set, and a platform has both its client id and secret; each platform appears by itself when its two keys are set. While the platforms review the app, the secret `SOCIAL_TESTERS` (comma-separated addresses) limits it to those accounts. Off, or for anyone not on the list, every `/api/social` address answers 404 and the account page shows nothing. `wrangler.jsonc` sets none of these.

**The server** (`server/social/`). One connector interface (authorise address, code for tokens, refresh, who was connected, post a picture, post a video, ask again while the platform processes, withdraw access) and one connector per platform, written from the official documentation and each marked "not yet tried against the live API". OAuth uses `state` everywhere and PKCE (S256) where the platform takes it on the web (YouTube, X); the state is kept as a hash, bound to the account and the session that started it, used once and good for ten minutes. Tokens are sealed with AES-GCM under a key derived from `SOCIAL_TOKEN_KEY`, with the owner, platform and account bound in, and are never logged, returned or put in an error. Every query is keyed by the owner; every route has a limit; changes need one of our origins. Migration `0970_social_accounts.sql`.

**The file.** The browser sends the exported file in 8 MB parts to R2 under `social/<owner>/<id>`. Platforms that fetch it themselves (Facebook, Instagram, TikTok photos) get a signed address that works for two hours; the others are sent the file by the Worker. The file is deleted once its posts are done, by the daily job after an hour unused, and after a day in any case. A post's words are cleared once it is posted or fails; its record goes after 30 days.

**Leaving.** Disconnecting withdraws access at the platform where it allows (not Instagram, which has no way) and deletes the tokens. Deleting a Stovida account does the same for every connected account and deletes its files and records (`forgetSocialOf`, from Better Auth's delete hook).

**The page.** `src/social/`: the calls, a "Connected accounts" card on the profile page that draws nothing while it is off, and `socialShareTargets()`, which gives the share sheet "Post to <platform> (<account>)" targets only when the server says it is on and an account is connected.

Rejected:
- Asking the browser to post to the platforms itself: the tokens would live in the browser, and several platforms forbid it.
- One public bucket address for the files: anyone with it could fetch the file for as long as it stayed; a signed, two-hour address does the job.
- Keeping tokens unencrypted because D1 is private: a copy of the database would then be a copy of everyone's access.
- Switching by var alone, without the platform's keys: a platform switched on without its keys would show a button that cannot work.
- Building the full posting screen now: TikTok's audit dictates what it must show, and part one's share sheet decides where it sits.

## D-227 — leaving a group yourself
**Builds on D-211.**

Until now someone in a group could not leave it; only the team's owner or an admin could take them out.

**Where.** Every group's conversation has **Leave group** in its heading, beside Edit group for the owner and admins; Edit group has it too when the caller is in the group. It opens the shared confirm window (`ConfirmDialog`, D-168), which says what happens: "You will stop getting its messages, and it leaves your Inbox. Your earlier messages stay in the group, and its people will see that you left. Someone who manages the group, your team’s owner or an admin, can add you back." Focus starts on **Stay in the group**; Escape or a press outside stays, and focus goes back to Leave group. Once left, the group goes from the list at once, the badge and the list are asked afresh, and "You left “Launch crew”." is shown at the top of the list and takes focus, so a screen reader hears it.

**Server.** `POST /api/team/messages/conversations/:id/leave`, with no body: there is no one else's id to send, so it can only ever take the signed-in caller out. It reaches the conversation as every other route does (`reach`: on the team now, the plan in force, in the group), so anyone outside the group, the owner and admins who manage it included, gets "not found". The team chat and a direct conversation answer 400 `NOT_A_GROUP`. The group shows the line that already existed for a manager unticking themselves, "Ada left the group" (`event` `left`): no new message type. Unread counts and mentions need nothing of their own: both are counted only in conversations the caller is in, so they stop at once, and the leaver can no longer be mentioned there. Two presses at once leave once and write one line. Audited as `team.group.left`; the team-change rate limit, as for every change to a group's people. No migration.

**The last manager.** Nothing to hand over. A group is managed by the team's owner and admins (D-211), not by the people in it, and the team always has its owner, so no group is ever left without someone who can manage it. A manager who is in the group can leave it like anyone else. The last person can leave too: the confirm says the group stays for the owner and admins to add people to or delete, and it stays in their Groups window with nobody in it, as it already could after people left the team.

Rejected:
- Handing management to the longest-standing person in the group: groups have no managers of their own, so there is nothing to hand over, and inventing a group-level role would change D-211's ownership model.
- Stopping the last person leaving: they would be kept in a conversation they no longer want, and the owner and admins can already tidy an empty group.
- Deleting the leaver's messages, or their mentions and read markers: the conversation would read with gaps for everyone else, and the scope of every count already hides them from the leaver.
- A `memberId` in the request: the route would then need a check that it is the caller's own, where having no id at all cannot go wrong.

## D-228 — test upkeep: the phone bar at 320, one decode pass a seek, a Vite cache of its own

**The phone's name at 320 pixels.** D-210 put Comments in the phone's top bar on every design, and its 48 pixels came out of the name, which fell to 22 pixels against D-193's "several letters, then an ellipsis". Under 380 pixels the bar's gaps are now 2 pixels, the frame shape's pill drops its down arrow (the pill still reads as a button, and it is named "Frame shape 9:16. Change") and keeps a 44-pixel target, and Export's pill is slimmer. The name has 59 pixels again; nothing else in the bar changes, and nothing at 380 pixels and up.

**A video seek decodes once.** `VideoClip`'s fill asked `getSample` for the frame at the playhead and then iterated from the same time; Mediabunny's iterator already starts at that frame, so every seek decoded its run from the keyframe twice, on two decoders. The fill is now the iterator alone: half the work, so the preview's placeholder gives way sooner, and export's awaited fills are faster too.

**`STOVIDA_VITE_CACHE`.** Worktrees that share one node_modules shared Vite's dependency cache, and one server re-bundling it gave the others "504 Outdated Optimize Dep". When the variable is set, `vite.config.ts` keeps the cache there and `playwright.config.ts` gives each port a folder of its own under it; unset, nothing changes.

## D-229 — an app shell for the signed-in pages, and Home as a dashboard

The owner, on Home: "just one page and users need to scroll to understand, no navigation, no proper or intelligent arrangement of elements or views, no filters or organisation", and every page should have navigation that takes people where they expect. Published guidance (NN/g, Material 3, Carbon, Atlassian, GOV.UK, Polaris) and the design tools people already know agree on a persistent, labelled left navigation on a computer, a rail on a tablet and a bottom tab bar on a phone.

**The shell (`src/shell/`).** Home, the Inbox, the profile, the team console and the admin console are drawn inside `AppShell`; pricing, ordering and the legal pages keep the site's bar. Across the top: the logo ("Stovida, Home", to `/home`), "Search designs" with its Ctrl+K (⌘K on a Mac) hint, which sends `stovida:open-switcher` for the quick switcher to open, the theme, and the account (the Inbox button and the profile, or Sign in). From 1024 pixels: a labelled sidebar of about 240 pixels with Create (New image, New video, Open a design file), Home, Designs, Inbox with its unread count, and Team (or "Create a team", to the Team plan); at its foot the storage meter (decimal units, as the plans count them, linked to `/account#storage`), Upgrade on Free or Plan and billing otherwise, Help (`/help`) and Collapse sidebar. Folded, it is a rail of about 76 pixels, an icon over a short word, remembered on this device (`ms.shellRail`). From 600 to 1023 pixels, the rail only. Under 600, a tab bar of five (Home, Designs, Create, Inbox, You), each at least 44 pixels; Create and You open sheets, You with the account menu's own places, Plan and billing, Pricing, Help, the legal pages, the theme and Sign out. The navigation is one `nav` named Main at each width, the open page is `aria-current`, and the sheets are modal windows that give focus back.

**Home.** A greeting by the local hour ("Good morning, Grace") and three Create tiles of about 96 pixels; the start area keeps room above them for a prompt box later, with no placeholder now. Then two columns: "Recent designs" with chips (All, Images, Videos, and Shared with team for someone on a team), two rows of four, and "See all in Designs" to the library at the same filter (`?kind=image`, `?kind=video`, `?view=shared`); beside it, about 320 pixels, For you (up to five mentions and comments, Open Inbox) and, on a team, the three latest shared designs. Each chip has its own empty state with one action; a first-time person sees the tiles and a short welcome, not empty sections. Protect your work is a slim, dismissible line shown only while designs are on this device alone or not backed up. On a 1280 by 800 laptop all of it is above the fold. On a phone: the greeting, a strip such as "2 new mentions" to the Inbox, a row of three Create buttons, chips that scroll sideways, six cards in two columns, and See all.

**Kept.** The same data (`useHome`, `mergeDesigns`, the Inbox's mentions, the team's designs), the studio links by address, the signed-out Home, the seven-day rest for the notice, and nothing about the visit counted or sent. A design kept only in the account has no kind on this device, so it shows under All but not under Images or Videos. A card's name is its visible words, the design's name first (WCAG 2.5.3).

Rejected:
- A hamburger menu on phones: it hides the places people use most; five labelled tabs keep them one press away.
- Tabs for the chips: they filter one list rather than switching panels, so they are pressed-or-not buttons.
- Starred as a chip now: favourites are not on this branch; `src/home/dashboard.ts` marks where it joins.
- Binding Ctrl+K in the shell: the quick switcher binds it itself, and two listeners would open it twice.

## D-230 — Describe your design: three AI plans built from our own templates, and AI captions

The owner approved a test version of AI design: a person describes what they want; the AI returns three design plans; each is checked and built into a normal, editable project from the existing templates; the person picks one. And "Write a caption" in Export. Off until the owner adds a key and approves the privacy wording.

**Plans, not pictures.** The model never draws. It chooses from a catalogue of our templates (`src/ai/catalogue.generated.ts`, written by `scripts/ai-catalogue.ts` from the templates themselves; `catalogue.test.ts` fails when it is out of step): each design's id, purpose, tier, photo range, durations, shapes, logo, and text slots with their limits; each film's beats; the looks, fonts and background music. About 39,600 characters, some 9,900 tokens, the same for every request and cached. A plan (`src/ai/schema.ts`) names a purpose, a film or scenes of designs, a look, two fonts, the logo, music, the words for each slot, a caption and hashtags; a response is three plans or a reason to decline. The schema is strict: every field required, no extra fields, enums from the catalogue.

**Nothing is trusted.** `validatePlan` (`src/ai/plan.ts`) holds every plan to what the person chose and may use: the mode and shape they picked; free templates on Free; designs made for the shape; unknown or unlisted ids replaced by the first free design for the purpose, then the workspace's opener; words cut at a word to each slot's limit, lists cut at an entry; durations and photo counts within the design's and plan's limits; "mine" only when they have photos; one scene for an image; at most eight scenes for a video, or a film's beats in order; the brand look only when the kit's text reads on its ground (4.5:1); the logo only with a kit logo; the caption within the strictest limit of the shape's platforms. Each change is noted. `fallbackPlans` gives the workspace's three starting designs when nothing usable came back. `planToProject` builds the project through the usual actions and `migrate()` must pass.

**The call.** One model, `claude-opus-5-6`, named once (`server/ai/model.ts`), through the official SDK: structured outputs, adaptive thinking at effort "medium" set explicitly, the system prompt and catalogue cached, and the server-side refusal fallback on. A refusal, a schema failure or an unusable answer is asked once more; a second failure falls back to templates. Tests hand in a recorded fake; nothing here calls the real API.

**What is sent.** The description, Image or Video, the shape, the kit's colours, fonts and handle, whether it has a logo, how many photos (never the photos), and Free or paid. For a caption: the words on the design, its shape and kind, and the handle. Prompts and answers are not stored or logged.

**Credits.** Counted per account per calendar month (UTC) in D1 (`0990_ai_usage.sql`, counts only). Costs and allowances are in one place beside the plan limits (`src/plans/aiAllowance.ts`): design 10, caption 1, a later "change" 3; Free 30 a month, Pro 75, Team 75 a seat in one pool under the team's owner. Overridable later from the admin console (`AiAllowanceOverrides`). Credits are taken before the model is asked, in one statement that cannot pass the allowance, and given back when the service fails or the answer falls back; a decline keeps them. Every answer says the credits left and when they start again (`/api/ai/status` too).

**The API.** `POST /api/ai/design`, `POST /api/ai/caption`, `GET /api/ai/status` (`server/ai/routes.ts`, after the cloud routes): a signed-in session (401), the site's own origin and JSON (403), ten a minute an account (`API_LIMITS.aiDesign`, 429), the allowance (403 `AI_ALLOWANCE_USED`), a request under 16 KB and a description under 2,000 characters (400), declined requests 422. Off unless `AI_DESIGN_ENABLED` is "1" (503 `AI_DISABLED`) and `ANTHROPIC_API_KEY` is set as a secret (503 `AI_NOT_CONFIGURED`); status then says `enabled: false` and the studio shows nothing.

**In the studio.** "Describe your design…" in the menu, on a computer and a phone, only while AI is on. The window (`DescribeDesign`, fetched the first time it opens, with the catalogue) takes the description, Image or Video and the shape, says "Uses 10 credits" and how many are left, and says what goes to Anthropic and not to include personal details. Three pictures follow (`VariationsPicker`, drawn with `drawPicture`); nothing is saved until one is opened, as a new design starts. `DescribeDesign` is exported for Home, not yet placed there. In Export, "Write a caption" sits beside the caption box and fills it; Undo puts back what was there.

**Evaluation.** `src/ai/eval/prompts.json`: fifty requests from small businesses in Nigeria and other English-speaking markets, images and videos, with tricky ones (very long, Yoruba, Hausa, French, a prompt injection, four that must be declined). `scripts/ai-eval.ts` runs them through Opus 5.6, Sonnet 5.6 or Haiku 5.5 as the Worker would and writes a side-by-side report with each request's cost from the reported usage. Not run yet: it needs a key and costs money.

**Privacy.** `docs/ai-privacy-draft.md` proposes the privacy and terms wording. The live legal pages are unchanged.

Open:
- Content credentials (C2PA) for designs made with AI: not added; to decide before AI leaves the test version.
- The owner's approval of the wording, the key, and the numbers of credits.
- "Change it by asking", a connector for other AI apps, and AI pictures: later, separately.

Rejected:
- The model drawing the design or writing layout code: it could make things the studio cannot edit; plans built from our templates are always ordinary, editable projects.
- Validating on the server: the studio knows the kit, the photos and the workspace, and builds the project; the server checks the request and counts credits.
- Charging for a fallback or a failure: the person got nothing they asked for.
- Sending photos so the model could choose among them: not needed to plan, and the photos are the most personal thing in a design.

## D-231 — every page has a way on: "Page not found", Help, one bar for the site and one name for each place
**Builds on D-175, D-194, D-204, D-205, D-208, D-213, D-215, D-216, D-217 and D-218. Revises D-175 (unknown addresses), D-194 (the legal pages' bar) and D-215 (the logo on a computer and on a small phone).**

The owner asked that every page have navigation that takes people where they expect. An audit of every page, signed out, on Free and on a team, on a computer and a phone, found these gaps; this fixes them. The signed-in app shell (a sidebar and a phone tab bar for Home, the Inbox, the account and the team) is separate work and is not part of this.

**Page not found.** `public/route-boot.js` sent an address the app does not have to the studio for anyone signed in, which made a new "Untitled image" from a typing mistake, and silently to `/` for anyone else. Now the address stays as typed and the site's code draws "Page not found" there (`src/landing/NotFoundPage.tsx`): the site's bar and footer, what happened in one sentence, and the ways on (`src/landing/sitePlaces.ts`). Signed in: Home, Pricing, Help. Signed out: the landing page, Designs (Home's list of the designs kept in this browser), Pricing, Help. Signed in, Home already holds the designs, so Designs is not offered twice; when the app shell gives Designs an address of its own, `notFoundPlaces` adds it. The page never opens the studio and asks search engines not to list it. Only the editor's own parameters (`?template=` and the rest) still open the studio at any address; `/studio?project=`, `?new=image|video`, `?design=`, `/mentions`, the legal pages and every site page work as before. `sitePage()` returns `notfound` for anything it does not know. `src/entry/routeBoot.test.ts` and `src/landing/sitePage.test.ts` hold the rules.

**Not found under a page.** `/team/<anything unknown>`, or a section this person's role does not have, says "Page not found" in the team console with a Team overview button, instead of the overview under the wrong address. `/order?ref=` with a reference this account has no order for (the server's 404), or one that is not a reference at all, says "Order not found" with Pricing and Home (`src/landing/pricing/OrderNotFound.tsx`).

**The admin console's refusal** is the same "Page not found" page, bar and footer included, so an admin address still looks exactly like one that does not exist (D-189).

**The studio's bar.** On a computer the logo is no longer a link: the Home pill beside it (D-217) is the way to Home, and two Home links side by side were one too many. On a phone the logo stays in the bar on every plan and every width; it used to give way under 380 pixels, and under 440 on a team member's bar, where Share pushed it out. Below 440 pixels Share moves into the phone's menu as "Share with your team" (or "Shared with your team", with Stop sharing), and the menu gains an Inbox row with the unread count, which opens the Inbox window (D-218). The bar's gaps, the frame shape's pill and Export are a little tighter below 440 pixels, so the design's name keeps some room. The studio gains "Skip to content", to the design.

**The legal pages** use the site's own bar and footer: signed out, Templates, How it works, Pricing, Sign in and Open Studio; signed in, Open Studio, the Inbox for a team, and the account menu. Signing in from a legal page, Help or "Page not found" stays on that page. The footer on every page carries Templates, How it works, Pricing and Help above the legal links.

**Help** is a page of its own at `/help`, served like every page (`deploy/headers.ts`) and listed in `SITE_PAGES` and `sitePage()`: getting started, where designs are kept, the studio's keyboard shortcuts and touch gestures (the same lists as its Shortcuts window, `src/ui/shell/shortcuts.ts`), and how to get in touch in the legal pages' own words (`ContactLine`), so it says the contact address will be listed soon rather than inventing one. Help is linked from the footer, the account menus and "Page not found".

**The account menus.** "Add your name" and "Your profile" were two links to the same page; now the profile's entry says "Add your name" while the account has no name and "Your profile" after. The site's menu gains Plan and billing (where the plan is managed: the plans, or the team), Pricing where that is not the plans (so a team member still reaches the prices), and Help (`MorePlaces`). The studio's menu calls its plan row Plan and billing, adds Pricing for a team, and adds Help (in a new tab, like the legal pages, so the design stays open); its shortcuts row is named for what it opens.

**One name for each place.** The labels that changed:
- Account menus: "Open the studio" is "Open Studio" ("Studio" when you are in it); "Your team" and "Manage your team" are "Team" (the hint still says what the person can do there); "Plan" is "Plan and billing"; "Help and shortcuts" is "Keyboard shortcuts" or "Touch gestures"; new "Pricing" and "Help".
- The inbox button: its name "Messages, 3 unread" is "Inbox, 3 unread", and its tip "Messages" is "Inbox". The team console's "Messages" link is "Inbox".
- The site's bar, signed out: "Your designs" is "Designs".
- The logo: "Stovida, Home" when it goes to `/home` (signed in, in the site's bar, footer and the admin console); "Stovida" when it goes to `/` (signed out). It was "Stovida, home" in the footer, on the legal pages and in the admin console whichever it did.
- The team console and the team page's buttons: "Open the studio" is "Open Studio".

**The page that did not load** (`src/entry/failed.ts`) has "Go to Home" beside Reload, and when the device is offline it says so in its title ("You are offline") and changes its words when the connection comes or goes.

**Focus.** Closing the sign-in sheet gives focus back to the button that opened it, if nothing else has taken it (`returnFocus`, `src/account/signIn.ts`).

Rejected:
- Keeping Share in a team member's phone bar and hiding the name: the name is the way into the design's menu and the only place the design is named.
- An Inbox button in the phone's bar: at 390 pixels the bar had no room for it beside Home, the name, the frame shape, Comments, Export and the account without each falling under a finger's 44 pixels; the menu row is one press from the bar and says the count in words.
- Moving the site's bar out of `Landing.tsx` so the legal chunk does not carry it: a large move in a file the app shell work also changes. The legal pages now load the landing page's module, which every other site page already does.
- Sending an unknown address to the landing page with a notice: the address would change, and Back would not undo the mistake.
- A server 404 status for unknown addresses: the hosts serve the page for every address (`not_found_handling`), and an installed app opens offline; the page says it, and asks not to be listed.

## D-232 — the December release: twelve branches together, wired up, and the security review's fixes

The release branch `home-release` brings together test-upkeep (D-228), groups-leave (D-227), nav-fixes (D-231), dash-shell (D-229), p2-library (D-219), p2-bin (D-220), p2-folders (D-224), p2-storage (D-223), p2-pictures (D-221), p2-switcher (D-222), share-device (D-225), social-posting (D-226) and ai-design (D-230), merged in that order. Where two branches did the same thing differently, both behaviours were kept; where they truly competed, the later branch won. Every migration is kept under its own number (0930, 0940, 0950, 0960, 0970, 0990).

**Choices made in the merges.**
- Home's cards keep their name as their visible words (D-229) and say their kind and shape ("Video, 9 by 16.") through a hidden description, rather than an `aria-label` that would hide the name.
- When a lapsed plan's storage must shrink (D-223), designs in the Bin go first, then the oldest; each removed design takes its small picture with it (D-221).
- The studio's Manage designs (D-222) keeps p2-bin's Move to Bin with Undo and Remove from this device; it has no permanent Delete. Deleting for good is the Bin's alone.
- Home has no separate "Find a design" button: the shell's Search designs and Ctrl+K (⌘K) open the switcher.
- The app shell's "You" sheet uses the account menu's own places (`MorePlaces`), so the phone and the menu list the same things.

**The wiring.**
- `/designs` is drawn inside the app shell, with the sidebar's Designs current. The shell mounts the quick switcher itself, signed in or out; the account menu's switcher stays for the pages outside the shell, and only the first on a page answers (`switcherState`), so Search designs and Ctrl+K each open one window, once.
- The Bin is the library's `?view=bin`. The library's Move to Bin moves a design there at once with an Undo notice; nothing is deleted from the list. Restoring a design that was shared says it is no longer shared and offers "Share with the team again"; it never shares it by itself. Home and the library bring the Bin into line with the account as they open (`syncBin`), so the 30 days and a deletion on another device are kept. Emptying the Bin and the daily purge delete each design's picture where they delete its row, as Delete forever already did.
- Signed in to the account, the folders sit beside the designs on a computer and in a picker on a phone, and each of the person's own cards has "Move to folder…". A teammate's design still offers Open only. Sharing, stopping sharing and a move ask for the folders again.
- On a phone the library's Sort, Kind, Shape and Whose fold behind one "Filter and sort" button, which says how many choices are made; the search, the views and Grid or List stay in sight. A card's "More" button sits beside its name, under the picture, so it never covers the shape or picture, and its menu opens upwards.
- "Can't find a design?" is under the library, opened under an empty search, and under the Bin with the Bin's own reason.
- Home's chips gain Starred (the person's starred designs, from the account or this device) and "See all in Designs" follows the chip. Home's last "Open the studio" is "Open Studio". "Page not found" offers Designs beside Home when signed in, and its signed-out Designs goes to `/designs`.
- Sizes are in decimal units everywhere they are shown (1 GB is 1,000,000,000 bytes): the account's Storage panel says "312.0 MB of 1 GB", like the shell's meter; the studio's device storage, the export sizes and a refused file's size follow. The upload limits themselves are unchanged (they are binary megabytes the server also checks, and changing them would refuse files already saved).
- AI design previews (D-230) never show the bundled sample photos, which belong to other designs (a bag, a trainer and a watch on a bakery's poster): with photos of their own, the person's photos fill every spot; without, the preview shows a plain "Your photo here" frame (`src/ai/placeholder.ts`), drawn in memory and never written into a design. The design opened from it starts with its template's starting photos, as any template does.
- The frame-rate readout is shown only by the development server, never in a production build, `?perf=1` included.
- The studio's phone bar keeps the logo (the way to Home) at every width on every plan (D-231) and still gives the design's name several letters at 320 pixels (D-228): under 380 pixels the menu, Comments and account buttons are 36 pixels wide (still 44 tall) and the gaps close up.
- The shell's Inbox link says its unread count as words inside the link ("Inbox, 4 unread") rather than in an `aria-label`, so its name starts with the words it shows.
- The admin console's two Search buttons are "Search accounts" and "Search orders": inside the app shell they sat beside its Search designs button, and two buttons both named Search could not be told apart.
- The library keeps Home's Grid and List switch and dashed empty box in its own stylesheet, since Home's dashboard no longer draws them, and pads its page like Home's inside the shell.

**The security review of social posting and AI design.** Both stay switched off on staging.
- H1. Credits for AI design were refunded whenever the answer could not be used, so a request built to be declined cost nothing and could be repeated. Now the credits are kept once the model has answered. They are refunded only when the service could not answer: no connection, a 429, or a 5xx (including overloaded). A 400 or other 4xx keeps them, as the request reached the model's service and was refused for what it asked. The one retry is kept for a refusal and a schema failure, not for running out of tokens; after it, the starting designs are offered without a refund, as they are for an empty answer. The AI privacy draft and the picker no longer promise "no credits were used".
- M1. `SOCIAL_TESTERS` failed open: unset or empty meant everyone. Now unset, empty or a list that names no one keeps posting off; only exactly `*` opens it to everyone signed in.
- M2. Two status checks at once could each publish a processed video. A check now claims the post (`status = 'publishing'`, only from `processing`) and only the request that changed the row publishes; the others answer with the post as it is, shown as processing. Whatever happens next moves it out of `publishing` (posted, failed or back to processing). A claim left by a request that died is taken again after 15 minutes.
- L1. `validatePlans` skips variations, scenes and texts that are not objects instead of throwing.
- L2. The limit of ten waiting files is one `INSERT … SELECT … WHERE (SELECT COUNT(*) …) < 10`; a request over it gives up the upload it began.
- L3. A LinkedIn picture is uploaded with the bearer token only to `https://www.linkedin.com` or `https://api.linkedin.com`, with no port or user name in the address. The video parts send no token and are not checked. Pictures for posting are held to 8 MB.
- L4. A finished upload's first bytes must be a JPEG, PNG or MP4, as its declared type says; anything else is deleted and refused (415).
- Instagram's token exchange still sends the app secret in a GET query, as Meta documents; `docs/social-posting.md` says so.

**Tests.** `bin.spec` runs against `/designs?view=bin` and its stand-in page is gone. The specs that opened the studio's old "All designs" open Manage designs through Find a design; the accounts suite's teamDesigns spec has one menu item of each name. `customMedia`'s "an uploaded clip decodes and draws" waits for the decoded frame (`decodedBand`).

Rejected:
- Writing the "Your photo here" frame into the opened design: it would be a file no device has, which every save, export and copy would have to know about.
- Refunding AI credits on a 4xx: a request the service refused for its content is one the model's provider has already handled.
- Moving the folder rail's choice into the address with the other choices: the rail's picker is its own component (D-224), shared with its own tests; a later change can add it.

**Legal wording approved.** On 22 December 2026 the owner approved this release's legal wording for the live site: the privacy policy's new text on deleting a design (the Designs page, Move to Bin, Delete forever, or deleted for good after 30 days), the cookie policy's `ms.shellRail` entry, and the "last updated" date of 22 December 2026. The design-pictures and Manage designs sentences, already on the pages from D-221 and D-222, are approved with them. The AI privacy draft (`docs/ai-privacy-draft.md`) is not part of this approval; it waits until AI design is switched on.

## D-233 — the live release: stovida.com, a rehearsal behind a lock, and today's site kept for 90 days

The owner asked for a plan for the live release, and settled its seven decisions on 22 December 2026. The plan, with the options compared, is the Claude Doc "Stovida live release plan" (https://claude.ai/artifact/NtW9akHiJUBnEidTCzMVeM).

**The owner's decisions.**
1. The live address is stovida.com. stovida.app is registered later.
2. The old address (qmotion.mariemaxsolutions.com) keeps today's site (D-200, commit d01d1a5) for 90 days, frozen on its own branch `legacy-site`, with a banner saying Stovida has moved and how to take a design across: Save project file there, Open project file at stovida.com. Then it forwards to stovida.com. Design files saved by today's site open in the release unchanged: the file format is the same (D-141) and older documents are migrated on opening.
3. A rehearsal of about three days on stovida.com, behind a Cloudflare Access lock only the owner can pass, before anything is public.
4. A quiet launch: public but unannounced for two weeks, then announced.
5. Paid plans open from launch day, paid by bank transfer (D-190).
6. AI design and social posting stay off at launch.
7. The target is the week of 11 January 2027. It moves if the domain, the company details, the lawyer's review or the ICO registration are not ready.

**Done on 22 December 2026.** The live D1 database `stovida` (Western Europe) and R2 bucket `stovida-media` (Western Europe) exist. Migrations 0001 to 0990 are applied and recorded in its `d1_migrations` table; its schema matches the test version's object for object (86 tables, indexes and triggers). The top level of `wrangler.jsonc` is now the live Worker `stovida`: served only at the custom domain stovida.com (no workers.dev or preview addresses), `APP_URL` https://stovida.com, `PASSKEY_RP_ID` stovida.com, `EMAIL_FROM` from send.stovida.com, AI design off. The `dev` environment keeps its old name and has no routes, so local runs never take the live address.

**Still to do, once stovida.com is in Cloudflare:** the Workers Builds trigger for `stovida` (`npx wrangler deploy`, build variables `NODE_VERSION` and `VITE_TURNSTILE_SITE_KEY` from a Turnstile widget that lists stovida.com), the secrets, Google sign-in's redirect, Resend's sending domain, and the Access lock for the rehearsal.

**Order.** The Pages project `qmotionstudio` moves to the `legacy-site` branch before anything merges into `main`. Without the banner, that branch serves exactly what is live today, so the move can happen before the rehearsal; `main` then builds only the live Worker.

**The old site's offline copy.** Today's site installs a service worker that precaches the app and answers page loads from that copy (`navigateFallback`), and it waits for a Reload before taking an update (D-171). So the banner reaches a device after its owner presses Reload on the update notice. For the same reason a plain redirect after 90 days would never reach devices with the offline copy, and a redirected `sw.js` stops them updating at all. Before the old address forwards, it gets one last update whose service worker removes itself and its caches, and `/sw.js` is left out of the redirect.

**Built, not published (22 December 2026).** The banner is a thin strip that cannot be closed, so it needs no new browser storage: under the studio's top bar, under the phone's own top bar with shorter wording, and above the header on the landing and legal pages (`src/ui/moved/`, branch `legacy-site`). The last update is branch `legacy-final`: `selfDestroying` in the PWA settings, and a `public/_worker.js` that Pages runs in front of the site, forwarding every visit to stovida.com with its path and query, permanently, except `/sw.js`. It was checked end to end in Chromium against a local stand-in for Pages running that same `_worker.js`: a device with the old offline copy is sent to stovida.com/studio and is left with no service worker and no cache. Cloudflare's local Pages server could not be used for that check (it kept loading this repository's live Worker settings), so the last update gets one check on a private Pages preview before day 90.

**Checked on Pages (23 December 2026).** The old site's previews were switched on for `legacy-site` and `legacy-final` only, behind the existing Access app for `*.qmotionstudio.pages.dev` (owner only). The `legacy-final` build log reports "Found _worker.js in output directory" and a compiled Worker; the owner confirmed that every page forwards to stovida.com with its path and that `/sw.js` is served, and that the `legacy-site` preview shows the banner as approved. The live old address was not touched and still serves d01d1a5.

Rejected:
- The release at both addresses for 90 days (option A): sign-in at the old address would be by email code only, and it is more to build and support; the owner judged the old address is used mostly by the owner and testers, for whom saving a few files is no hardship.
- Forwarding on launch day: designs kept only at the old address would be out of reach.
- Both addresses for good: two addresses to support, a split brand, and passkeys and Google sign-in at one address only.
- A banner that can be dismissed: remembering that needs new browser storage, which the cookie policy would have to list.
- Reusing the test version's database or bucket for the live site: test accounts and files would become live ones.

## D-234 — the studio opens in Video on a design picked at random; Home makes no empty designs and can delete; a compact Inbox; files on messages and comments

The owner asked for six changes on 23 December 2026: land in Video rather than Image, since most people will find video editing more interesting; show a different design each time a new one opens, to help people find templates; stop Home from filling the dashboard with empty designs; let people delete designs from the dashboard; make the Inbox compact and clean, like a phone messenger; and let people attach pictures and media to messages and to comments, to use in their designs.

**Video first.** A first visit, New design and the Create menu open Video before Image. The first visit opens an upright 9:16 video, as most social video is.

**A design picked at random.** Every new design opens on a template picked at random (`src/state/freshDesign.ts`): free unless the person is on Pro, made for the frame being used, and from the first half of their workspace's purposes (so a café sees café designs first), falling back to every usable template when that leaves nothing. The last six picks are skipped, so opening several new designs in a row shows different ones. Choosing a workspace on a design nobody has touched yet swaps it for one that matches.

**No more empty designs.** The cause: a new design was saved the moment it opened, and Home saved the open design again on the way out. Now a new design is marked untouched (`src/document/untouched.ts`) and is not saved, listed or named in the address until its first change. The mark is one-way: the first change clears it, and an undo back to the starting point still saves. Empty designs already saved on a device are not removed automatically; they can now be deleted from Home.

**Delete from Home.** Each design card on Home has a More menu with Open and Move to Bin. The Bin keeps it for 30 days (D-220), and a notice offers Undo for 8 seconds.

**A compact Inbox.** The page heading is one line. The list and the conversation share one bordered panel that fills the window. Messages are bubbles: yours on the right in the accent colour; someone else's on the left with a small picture, shown once for a run of messages from the same person within five minutes. Edit and Delete appear beside a bubble on hover, or on a phone after tapping it, instead of under every message. The box is one rounded line that grows as you type, with a round Send button. Every target is at least 44 pixels on a phone.

**Files on messages and comments.** On the Team plan, a message, a group message, a direct message, a comment on a team design or a reply can carry up to four pictures (JPEG, PNG, WebP, GIF, up to 15 MB each), videos (MP4, MOV, WebM, up to 50 MB) or sounds (MP3, M4A, WAV, up to 20 MB). Pictures show in the conversation, videos and sounds play in place, and each has Save, which downloads it so it can be added to a design. A file can be pasted as well as chosen. A message or comment may be files alone. Private notes (D-210) cannot carry files, since they never leave the device.
- *How it works.* A file is sent first (`POST /api/team/attachments`), kept against its uploader, and then claimed by the message or comment that carries it. One not sent within a day is deleted by the daily job, as are the files of a deleted message, comment, design or account (`sweepAttachments`).
- *Who can open one.* Exactly the people who can read what carries it: the conversation's people for a message, the design's team for a comment, and only the uploader before it is sent. Anyone else gets "not found", so a file's existence is not given away.
- *Safety.* The type is read from the file's own first bytes, never from its name or the browser's word, and only the types above are kept; SVG, HTML and PDF are refused because a browser can run them. Files are served with their own type, `nosniff`, a sandboxing content-security policy and same-origin resource policy, from the team's own address. Names lose their folders and awkward characters. Uploads have the message rate limit and a cap of 24 waiting files a person.
- *Storage.* Files count towards the team's storage, and an upload is refused when the team is full.
- *Database.* Migration `1000_attachments.sql` adds the `attachment` table. Applied to the test database and recorded in its `d1_migrations` on 23 December 2026; not yet applied to the live database, which needs it before its first deploy.

**Privacy policy.** The policy covered team messages but not comments on team designs (a gap from D-202) or files. The owner approved the new wording on 23 December 2026: files on messages, a new entry for comments on team designs (with files, and that Only me notes never leave the device), the purpose of comments, and how long attached files are kept. The policy's date is now 23 December 2026.

**Opening without a jump.** On the test version the owner saw the studio open on an image, play it, and jump to the video. Two causes: until the restore opened the real design, the studio showed the workspace's Image starter and played it; and the video's first scene could need a moment more to load after the design opened. Now, until the real design is open, the studio shows an empty frame in the mode it will most likely be (Video, or Image for `?new=image`), marked untouched so it is never saved or taken for a pick, and nothing plays until the open design's first scene can be drawn. The browser tests' plain openers keep the old starter. `tests/visual/opener.spec.ts` records every frame of a first visit and checks it is Video at 9:16 throughout, still until the design is in.

**The quick start.** The owner asked for a Next button on each step of the tour, as the rightmost button, with Skip tour beside it. Next moves to the following step at once, done or not; a step passed this way comes back after a reload, since nothing new is stored. On the last step the one button is Done, which closes the tour. The design step also changed to fit the random opener: the design the studio opens, or swaps in when a purpose is chosen, is not the person's pick; a different design after it is, and so is a design already picked when the tour appears.

**The browser tests.** About twenty browser test files open the studio with nothing saved and expect the same design every time. On the development server only, a browser that keeps `ms.opener` = `plain` gets the plain openers of before: a first visit keeps the workspace's own starter, and a new design opens without a template picked at random (`plainOpeners` in `src/state/freshDesign.ts`). The tests' seeded storage sets it; `tests/visual/opener.spec.ts` leaves it out to test the real behaviour. A production build never reads the key (checked by the storage audit, as for the development account), so the cookie policy need not list it. New designs are still not saved until changed, with or without it.

Rejected:
- Saving a new design and deleting it later if untouched: it would still appear on other devices in between, and a crash would leave it behind.
- A random template from the whole library: a café would be shown wedding and gym designs first; the workspace's purposes keep the pick relevant without hiding the rest.
- Files of any type: documents and archives add risk (a browser can run some of them) without helping anyone design; they can be shared another way.
- Linking files straight from the file store: anyone with the link could open them, and access could not follow the conversation.
- "Use in design" from a message straight into the studio: worth doing next, but it needs the studio's media library to take a file from the account; Save covers it for now.

## D-235 — a performance and security pass: fewer database trips, a cached price list, lazy pictures, instant clicks, and tighter sign-in

The owner asked on 24 December 2026 for ten things across the app: fix every N+1 query; index what is searched and sorted; cache what rarely changes; load pictures below the fold lazily; make clicks update the screen before the server answers; check every input on the server; rate limits and account lockout; no passwords in plain text; error messages that are friendly and give nothing away; and no secret visible in the browser. Some of these were already in place; this entry records what changed and what was checked.

**Database trips (items 1 and 2).** Loops that asked the database once per item now ask once per batch: team message emails, mentions, group members, comment mentions, deleting designs and their versions, emptying and purging the Bin, the storage trim, plan changes for a whole team (one statement), and the daily order jobs. Lists of ids are sent in slices of 90 (`server/sqlIn.ts`), under D1's limit of 100 values a statement. Migration `1010_indexes.sql` adds 13 indexes for the searches and sorts the query planner showed as full scans. Two scans remain on purpose: a small window query in messages, and the price-override table, which has a handful of rows and is now cached.

**Caching (item 3).** The price list and exchange rates are kept for a minute in the Worker (`server/memo.ts`) and forgotten the moment the admin changes them; the browser keeps the price list for five minutes. The app's icons are cached for a day. Settings and menus are part of the app itself, which is already cached by the service worker and long-lived asset caching, so they need nothing more.

**Pictures (item 4).** Pictures in lists, pickers, the Bin, Home and avatars load only when scrolled near. Logos and the landing page's first pictures stay eager, since they are on screen at once.

**Instant clicks (item 5).** Sending a message or comment, editing, deleting, resolving, marking read, renaming and moving folders, and the email setting now show the change at once, marked "Sending…" where it matters. If the server refuses, only that change is undone, the words typed are given back, and a plain message says what happened. Favourites and Move to Bin already worked this way. Creating a folder still waits, because it needs the server's id.

**Inputs (item 6).** Every query already used bound values; the few names put into SQL are fixed in code or checked against a strict pattern. Three routes read a request body with no size limit (orders, the admin console, price quotes); they now refuse anything larger than they need (`server/jsonBody.ts`), as every other route already did. Sign-in requests over 64 KB are refused before they are read.

**Lockout (item 7).** Rate limits were already in place per network address and per email address. A patient attacker changing network addresses could still keep guessing codes for one account, so wrong codes are now counted per address, whoever sends them (`server/lockout.ts`, migration `1020_sign_in_lockout.sql`). After 10 wrong codes in a day, signing in with an emailed code to that address pauses for 24 hours, and no new codes are sent to it. A right code clears the count. Only real guesses count: a try when no code is waiting guesses nothing, so it cannot be used to lock someone out. Passkeys and Google still work during a pause. The table keeps a hash of the address, never the address itself, and each pause is written to the audit log.

**Passwords (item 8).** The app has no passwords: people sign in with an emailed code, a passkey or Google, and password sign-in is switched off. Sign-in codes, admin recovery codes, invitation links and sign-in states are stored only as hashes; platform tokens for social posting are encrypted. Nothing needed changing.

**Error messages (item 9).** The server already answers unexpected errors with one plain sentence and logs the detail privately; the sentence now also says to try again in a moment. The app turns every account error code into a plain sentence and never shows a code; the new pause and size refusals have their own.

**Secrets (item 10).** A scan of the built app found no keys, no secret names, no source maps and no admin address. One match for an access-key pattern was inside the encoded picture decoder, not a key. Secrets live only as Worker secrets. One gap was found and closed: the sign-in library also put the session token in the JSON of a sign-in and of each session check, where developer tools could show it. The token now stays in its cookie only, which no script on the page can read. The security headers (content policy, HTTPS only, no framing) were already in place.

**Considered and not done.**
- Locking the whole account, not just emailed codes: anyone could then lock anyone out by guessing; passkeys and Google stay open so the real person always has a way in.
- Caching per person (designs, messages) in the Worker: they change often and must be up to date; the app keeps its own copies on the device.
- Showing new folders before the server answers: the folder needs the server's id before designs can be filed in it.

## D-236 — page-load speed: measured on a phone, and the largest problems fixed

The owner asked on 24 December 2026 for a measured check of how the app loads for a person on an ordinary phone, the biggest problems fixed, and before-and-after numbers. The visual design is unchanged.

**How it was measured.** A production build served by `vite preview` (with compression, as in production), with the local accounts Worker behind `/api`. Lighthouse 12, mobile settings (simulated slow 4G and a four-times slower processor), a fresh browser profile for each run, the median of three runs. Pages: the landing page, Pricing, Home, the library (`/designs`) and the studio, each with the first-visit choices already made (the quick start finished, both workspaces open), signed out.

A first set of numbers was thrown away: without a server behind the preview, the session check got a web page instead of an answer, treated it as a security check (D-209) and reloaded every page once. That cannot happen in production; it only made the first numbers wrong.

**What was found.**
- The library and Home drew placeholders first, then read this device's designs from its own storage and drew again. With no designs yet, the page shrank and the footer leapt up from below the screen: a layout-shift score of 0.21 on the library (0.1 is the "good" limit).
- The landing page's largest picture, the hero's tall still, was only asked for once the page's script had run and drawn it.
- The hero's moving picture and the studio download started while the first screen was still rising into place, so their start-up work competed with it.

**What changed.**
- Home and the library read this device's designs beside their own code, before they first draw (`src/home/deviceRead.ts`, started by `src/landing/boot.tsx`, waited for at most 0.6 seconds). The first picture is the final one, so nothing jumps. If the read is slow or the person signs in meanwhile, the page reads again itself, as before. Designs from the account and the team still fill in after, as before.
- The landing page fetches the hero's two stills at once, beside the code (`hero-preload`, written by the build from `src/landing/heroPosters.ts` and applied by `public/route-boot.js` only at `/`, never on the site's other pages or Home).
- Work the landing page can do without (the moving hero, fetching the studio) now also waits until the first screen has finished rising into place (`whenSettled` in `src/landing/enter.ts`). The moving picture starts well under a second later than before; the stills show meanwhile.

**Before and after** (Lighthouse mobile, median of three; the machine was shared with other work, so blocking time varies a lot between runs):

| Page | Score | Largest paint | Blocking time | Layout shift |
|---|---|---|---|---|
| Landing | 49 → 54 | 5.3 s → 5.9 s | 9,576 ms → 1,225 ms | 0 → 0 |
| Pricing | 80 → 94 | 2.8 s → 2.7 s | 577 ms → 128 ms | 0 → 0 |
| Home | 82 → 88 | 3.4 s → 3.4 s | 361 ms → 186 ms | 0 → 0 |
| Library | 52 → 85 | 3.5 s → 3.5 s | 1,512 ms → 243 ms | 0.212 → 0 |
| Studio | 55 → 58 | 4.5 s → 4.4 s | 1,240 ms → 990 ms | 0 → 0 |

Pricing and the studio were not changed; their differences are run-to-run variation. The studio opens a random design, so how much it downloads varies with the design.

**Considered and not done.**
- The landing page's largest-paint figure. The hero rises into view with a fade; the browser counts its picture as painted only at the first repaint after the fade ends, so the figure follows the animation, not when the picture is actually seen. Shortening or removing the entrance would change the design.
- Making the moving hero cheaper. Its own work measures about 1–3 ms a frame even on a slowed processor; most of the remaining blocking time in the test is the test browser drawing the canvas without a graphics chip, which phones have. Public speed tests run the same way, so the landing page will still score lower there than it feels. Whether the moving hero is worth that is the owner's call.
- Splitting the studio's first load further. Its long tasks are React setting up the editor; splitting it is a larger piece of work with a risk to behaviour.
- Trimming the offline copy (about 7 MB). It is downloaded only once the studio is idle (D-112), so it does not slow the first load; the admin-only parts are about 100 KB of it.

## D-237 — Use in design: a file on a message or a comment goes straight into the open design

The owner asked on 25 December 2026 for the step D-234 left for later: a picture, video or sound sent in a message or on a comment should go into the design with one click, instead of Save and then adding it again from the device.

**Where it shows.** Beside Save on each file, whenever a design is open in the studio: in the comments panel (a sheet on a phone) and in the Inbox when it opens as a window over the studio. The Inbox page and the Inbox over Home have no open design, so their files keep Save only. The studio provides the action (`src/ui/editing/InDesignProvider.tsx`, around the comments and the Inbox window in `AppShell`); the message list only reads whether it is there (`src/messages/inDesign.ts`), so neither the Inbox page nor Home downloads any of the studio for it.

**What it does.** The file is read with the person's own session, from the same address the picture is shown from, and handed to the studio's own way in for that kind of file, so every check, limit, placement and message is the one people already know:
- a picture goes in as + Photos puts one: in place of the next sample photo, or on top where the design has no photo spots, with the same toast ("Your photo replaced a sample.") and kept with the design's photos;
- a video clip goes in as + Video clip does, as a layer at the playhead, only in a video and only where + Video clip is allowed;
- a sound goes in as "Upload your own sound or music" does, as a clip from the start of the video, selected, only in a video.

Each is one step to undo. The button says "Adding…" while it works, then "Added to your design." beneath the file, or "That file could not be added. Try saving it and adding it from your device." A design the person may only view offers nothing, as + Photos is not offered to them either. On a phone, Save and Use in design are each at least 44 pixels tall.

**What a picture design offers.** A picture design takes pictures only: a clip or a sound in a message has Save there, and Use in design once a video is open.

**Tests.** `src/messages/inDesign.test.ts` covers which kinds each design takes and how a file is read. `tests/accounts/useInDesign.spec.ts`, against the real Worker: a picture from the team chat and one from a comment fill two photo spots, Undo and Redo take the first out and back, the Inbox page has Save only, the phone's Inbox window and comments sheet work with full-size targets, and in a video a clip and a sound are added while a picture design offers Save only.

**Considered and not done.**
- Showing Use in design on the Inbox page or over Home, opening the studio first: it would have to choose which design to open and leave the page; for now the person opens the design, then uses the file.
- Asking where a picture should go (which spot, or on top): + Photos already has one clear rule, and a file from a message should land where the same file from the device would. The photo can be moved or swapped afterwards.
- Downloading through Save and reading the downloaded file: a browser does not hand a downloaded file back to the page; reading it directly is the same file, with the same session, and nothing new is sent anywhere.
- Copying the file into the design's storage on the server without the device: the studio decodes and checks media on the device, as it does for every file a person adds.

## D-238 — Change it by asking: the open design changed by the AI as one step that Undo takes back

**Status: a draft for the owner.** It joins DECISIONS.md when the branch is merged. Like the rest of AI design (D-230), it shows only while AI is switched on.

The owner asked on 24 December 2026 for the next AI step after Describe your design: say what to change in the open design ("warmer colours", "shorter words", "add a scene about delivery", "make it 15 seconds") and have it changed, with nothing else touched and a way back.

**Where it is.** "Change it by asking…" sits in the menu on a computer and on a phone, under Describe your design, only while `/api/ai/status` says AI is on. When Describe your design opens a design, its notice offers "Change it by asking" at once. The window has one box ("What should change?"), a few ideas that fill it (for a video: Warmer colours, Shorter words, Add a scene about delivery, Make it 15 seconds), the cost and what is left ("Uses 3 credits · 27 credits left this month, more on 1 Jan"), and a note on what is sent to Anthropic.

**The design as a plan.** The studio describes the open design in the plan form D-230 already uses (`describeDesign` in `src/ai/change.ts`): each scene's design and words (the person's, or the design's own when they typed none), length, transition and photo count; the look (a named look when every colour matches one, "brand" when it matches the brand kit, otherwise "design", meaning as it is); the faces, when every headline or body slot shares one; whether the logo is on; the library music; the caption and its hashtags; and the name. The colours as they are now go with it, so "warmer" has something to start from. A design with a scene whose layout the AI does not know, or with more than 20 scenes, is not guessed at: the window says plainly that it cannot be changed by asking, that everything can still be changed by hand, and that Describe your design makes one that can.

**The server.** `POST /api/ai/change` sits beside the other AI routes in `server/ai/routes.ts` and has the same guards, in the same order: off unless `AI_DESIGN_ENABLED` and the key (503); a session (401); the site's own origin and JSON (403); the shared AI limit of ten a minute (429); a body under 16 KB, and a request of 1 to 1,000 characters (400); then the allowance (403 `AI_ALLOWANCE_USED`). The plan is rebuilt from its known fields only, each held to a pattern or a length (`parseChangeRequest` in `src/ai/prompt.ts`), so nothing else in the body reaches the model. The tier is the server's, never the studio's.

**The model call.** As `server/ai/model.ts` already makes it: the same model constant, the official SDK, structured outputs with a strict schema (`CHANGE_RESPONSE_SCHEMA`: a reason to decline, and the whole plan), adaptive thinking with effort set, the server-side refusal fallback, and a system prompt with the catalogue that never varies, so it is cached as Describe's is. The prompt says to change only what is asked, copy everything else exactly, keep the scenes' designs, never invent prices, dates, numbers or names, and decline scams, fakes and anything that is not a change to this design. The design's words and the request are fenced and named as content, not instructions. A refusal or a schema failure is asked once more; a second failure answers "We could not make that change. Nothing was changed. Try saying it another way."

**Credits (for the owner: see below).** Three credits are taken before the call (`AI_CREDIT_COSTS.change`, already planned). They are given back when the service fails without answering (no connection, 429, 5xx, 529). Once it has answered, they are kept, whatever it answered: a change, a decline (422 `AI_DECLINED`), or two failures. This follows D-232, which replaced D-230's refunds so that asking again and again cannot be made free. The brief for this step said to give them back after two failures; D-232 is the later rule, so it was followed, and the owner can choose otherwise.

**Checking the answer.** The studio checks the answer with `validatePlan`, as D-230 does, with two additions in its context: designs the open design already uses are kept even when they are not offered for new designs or are past the person's plan (`keep`), and a video that has grown past eight scenes keeps them (`maxScenes`). The design's own plan is checked the same way, and the two checked plans are compared, so anything the checker would trim in the design as it is (a word past a slot's length) trims the same in both and is not mistaken for a change.

**Applying it.** The difference is made into one action, named "AI change", so it is one undo step (`planChange`). Scenes are paired by design and words, then by design in order. New scenes are built as Describe builds them, with the person's photos dealt in and the design's colours as they are now; scenes left out are removed; the rest are put in the plan's order, the first with no transition. A kept scene keeps everything of its own — its photos and crops, nudged elements, effects, the logo's place — and only its words, length, photo count or transition change if the plan says so. The look, faces and logo change across every scene; the library music is swapped or removed, and any other sound, a recorded voice among them, stays; the caption and name change only if the plan's do. Layers on top (words, stickers, photos) are not part of a plan and are never touched. If the design changed while the AI was working, nothing is applied and the window says so.

**Afterwards.** The window lists what changed in plain words, from a comparison of the two plans ("Added scene 3: Product Spotlight", "Scene 1: Headline reworded", "Length: about 21 seconds (was about 16 seconds)", "Colours: Ember"), and the checker's notes that matter to a person ("Some words were shortened to fit their space."). Undo puts it all back; Ask for another change starts again from the design as it now is. When the answer changes nothing, the window says so.

**Privacy.** Sent: the request; the design described as a plan (its layouts, words, colours, fonts, length, music, caption and name); the brand kit's colours, fonts and handle and whether it has a logo; how many photos the design has; and the plan tier. Never the photos, videos, logo, recorded sounds, the person's name or email. Nothing typed or returned is stored or logged; only the credit count is kept. `docs/ai-privacy-draft.md` now covers the change, and the wording in the window is there for the owner to approve with the rest.

**Checks.** `src/ai/change.test.ts` describes designs and changes them by hand as the model might, including adding, removing and reordering scenes, a new length, a new look, new music with a recorded voice kept, a new layout for an image, and one undo step that gives back the design exactly. `server/ai.test.ts` covers the route with a recorded fake in the model's place: every guard, credits taken, kept and given back, the retry, a decline, a plan with no scenes, fields that are not read, and that nothing typed is stored. `tests/visual/aiChange.spec.ts` runs it in the browser with the AI answers written in the test, on a computer and a 390-wide phone. No test calls the real service or needs a key. `src/ai/eval/changes.json` holds 16 change requests for three invented designs, with what a good answer does; `scripts/ai-eval.ts` does not run them yet.

**For the owner to decide.**
- Credits after two failures: kept, per D-232 (above), or given back as the brief said.
- The privacy and terms wording in `docs/ai-privacy-draft.md`, now including this step.

**Considered and not done.**
- Sending a picture of the design: it would send the person's photos, which the privacy promise rules out, and cost far more; the plan describes everything a change can touch.
- An answer that lists only the changes (a patch): a whole plan reuses the strict schema and the checker exactly as Describe does, and the studio works out the difference itself, so a muddled patch cannot half-apply.
- Changing layers on top, effects or photo crops: plans do not describe them, and a change that moved them would surprise people; they stay as the person left them.
- Emptying a text slot by asking: the checker drops empty words, so a slot the answer leaves empty keeps its words rather than going blank by mistake.
- Changing the shape, or Image to Video: they rebuild the whole design, which Describe your design and the shape menu already do.
- Applying without showing what changed: the list and Undo are how a person can trust a change they did not make by hand.

## D-239 — subtitles for video designs: the words said, written out by Cloudflare's speech recognition, timed, editable and in the export

The owner asked on 24 December 2026 for automatic captions on video designs: the studio writes out what is said in a video, shows it over the video at the right moments, lets the person correct it, and includes it in the exported video, with a .srt file to download. This entry records how it was built. It is switched off (`CAPTIONS_ENABLED` "0") until the owner has tried it on the test version and approved the privacy wording.

**Called "Subtitles" in the studio.** "Caption" already means two things there: the words posted with a design (D-191, Write a caption) and the text layers ("New caption", D-158). A third meaning would confuse people, so the words said on screen are **Subtitles** everywhere a person reads them: "Add subtitles…", the Subtitles window, "Download .srt". The switch keeps the name the brief gave it, `CAPTIONS_ENABLED`, and the routes sit under `/api/ai/subtitles`.

**Where it starts.** A video layer with sound has "Add subtitles…" under its Sound section, on a computer and on a phone. It shows only while subtitles are switched on, or when the design already has subtitles to change; otherwise the studio shows nothing of them. The window opens on that video and offers the design's other sounds too.

**What can be written out (`src/subtitles/sources.ts`).** Any sound in the design that may hold speech: a video layer's own sound, muted or not (a muted video is the commonest reason to want subtitles), and any sound file of the person's own on the sound track, which is where a recorded voice-over goes, so a voice-over is covered without more work when it lands. Music and effects from the library are never sent. Each source is one clip at its place in the design.

**The sound sent.** The browser makes it with the decoded sound the preview already uses and the same scheduling as the export (`scheduleClips`), so the words line up with the moments they are heard: one channel at 16 kHz, that clip alone, at full level (a quiet or muted clip is still heard clearly), quiet recordings lifted to a clear level. It goes as plain 16-bit WAV (`src/subtitles/wav.ts`, shared with the Worker), in parts of at most two minutes, so no request is large and a long video shows its progress ("part 2 of 4"). Ten minutes at most are written out; a longer clip says so. Silent parts are not sent, or charged.

**The provider: Cloudflare Workers AI, Whisper.** `@cf/openai/whisper-large-v3-turbo`, through the Worker's `AI` binding. The owner approved it on 25 December 2026. Why: the sound stays with Cloudflare, which already hosts the app; there is no new company, key or dependency; and it is cheap. Published figures: about $0.000513 per minute of sound (46.63 Neurons a minute at $0.011 per 1,000 Neurons), with 10,000 free Neurons a day (about 214 minutes), reset at 00:00 UTC. It sits behind one small interface (`Transcriber`, `server/ai/transcriber.ts`), so another provider can replace it without touching the route. Its answer is checked field by field; segments it thinks are probably not speech are left out, since Whisper tends to invent words over music.

**When it is busy.** On the Workers Free plan, calls fail once the day's free Neurons are used, until 00:00 UTC, and Workers AI also turns calls away when it is full or a rate is passed. Any capacity, quota or rate error from the binding is answered `503 SUBTITLES_BUSY`: "Subtitles are busy at the moment. Please try again later." (the brief's wording, with the studio's word for them), with the credits given back. Any other failure is `502 SUBTITLES_FAILED`, also with the credits given back.

**The route (`server/ai/subtitles.ts`).** `GET /api/ai/subtitles/status` says whether subtitles are on and, signed in, the credits. `POST /api/ai/subtitles?language=` takes one part: a signed-in session, from the studio's own address with `Content-Type: audio/wav` (which another site cannot send without asking first), 12 requests a minute an account, at most two minutes and about 3.9 MB a part, and only 16-bit mono WAV at 16 kHz, checked from the file's own header. Off unless `CAPTIONS_ENABLED` is "1" and the binding exists (503 otherwise). The sound and the words are never stored or logged; a failure logs only its kind.

**Credits.** One AI credit for each started minute of sound, from the same monthly pool as AI design (30 on Free, 75 on Pro, 75 a seat on Team), set in `src/plans/aiAllowance.ts` beside the others (`AI_CREDIT_COSTS.subtitles`). Each two-minute part is charged for its own started minutes, so a whole clip costs one credit a started minute in all. The window says what it will use, up to, before anything is sent. The cost to us is negligible against plan prices: a Pro account using all 75 credits on subtitles is about 75 minutes, under 4 US cents against a $3 monthly price, and most of it is inside the free daily allowance. The credit cost is there as a fair-use limit, not to recover cost.

**Languages.** Automatic ("Find it for me"), English, French, Yoruba and Hausa, which the model knows by name. Igbo and Nigerian Pidgin are not offered: the model does not list them, and the window says so plainly. Pidgin usually comes out as English. Yoruba and Hausa are less accurate than English and French, which the terms wording reflects ("can mishear words, names and languages").

**From words to subtitle lines (`src/subtitles/lines.ts`).** A segment of speech can run for ten seconds and two lines of a phone screen, so the words are regrouped into short cards: at most 42 characters (70 on a wide frame), at most five seconds, a new card after a full stop or a pause of 0.7 s, each up at least 0.7 s and never over the next. Word times are the model's own; without them a segment's time is shared out by length.

**In the design.** An optional `subtitles` field on the project: `{ lines: [{ id, startMs, endMs, text }], shown, look, place, size, language? }`. Optional, like timeline effects (D-100), so no schema change or migration step is needed: a design saved before opens and saves exactly as before, and an older app opening a newer design keeps the field and ignores it. It is read only through `readSubtitles`, which drops lines without words or time, cuts text to 200 characters, keeps 2,000 lines at most and falls back to the defaults for anything unknown, since a design can come from a file or another device. Video designs only. Every change is an action (`src/document/actions/subtitles.ts`), so it is saved, synced, undone and redone like anything else; writing them out again replaces only the lines over that clip.

**How they look (`src/core/render/subtitles.ts`).** Drawn by the one renderer the preview and the export share, after the layers and the timeline effects and under the watermark, so what the person sees is what the file has. Not a layer to move: the look is fixed for reading, white words in bold, either on a dark box (74% black, the default) or with a dark outline, whatever the design's colours, in the brand's body font. Inside the shape's safe area; on a 9:16 frame they end three quarters of the way down, where short-video apps put their own captions, clear of the buttons and names those apps lay over a video and of most designs' lower-third headlines (first tried at 80%, where they covered a template's headline). Bottom or top, small, medium or large.

**The editor.** The Subtitles window lists every line with its start and end (typed as 0:03.2), its words, and Delete. Choosing a line's number plays from there, and the line on screen is outlined as the video plays. Above the list: Show subtitles on the video (off keeps the lines but draws nothing, in the preview and the export), Look, Place and Size. Below: Download .srt, Write again…, Remove subtitles.

**Privacy.** The window says, before anything is sent: "The sound of this clip, and nothing else from your design, is sent to Cloudflare, which runs the app, to be written out. It is not kept, and the words come straight back to you. We keep only how many credits you use." Draft wording for the privacy notice and terms is in `docs/ai-privacy-draft.md` (a Subtitles section, the credit cost, and that subtitles can mishear). No analytics or tracking is added.

**The Worker's settings.** `wrangler.jsonc` names the `AI` binding for the live Worker and again for the test version (an environment does not inherit bindings), with `CAPTIONS_ENABLED` "0" on both. The development environment has no binding: a local run and the browser tests see subtitles as off, and need no Cloudflare login. Noted in `server/README.md`.

**Tests.** `server/subtitles.test.ts` (the switch and the binding, the session, the same-site rule, the sound's format and length, credits per started minute, given back on failure and when busy, the monthly allowance, the rate limit, the service's answer read safely, the busy errors told from faults) and `src/subtitles/subtitles.test.ts` (cards from what was heard, every action, saving and opening, reading malformed subtitles, the line at each moment, .srt, times on a card, the WAV and its parts, the cost, the sources, and the API client). Nothing calls the real service; the browser test fakes the API.

**For the owner to decide.**
- The cost: 1 credit a started minute is proposed; change `AI_CREDIT_COSTS.subtitles`.
- Switching on: set `CAPTIONS_ENABLED` to "1" on the test version, try it, approve the privacy wording, then the live site.
- Whether to move to the Workers Paid plan if the free daily allowance is often used up; until then, people see "busy, try again later" after about 214 minutes a day across all accounts.

**Considered and not done.**
- Subtitles as ordinary text layers: each line would be a layer on the timeline, hundreds for a long video, each movable and restylable, so a fix to the look would mean changing every one; and the timeline would fill with them. A track of its own keeps them together and readable.
- Sending the video file, or the whole mix: larger, slower, and it would send music and other sounds that are not needed.
- Word-by-word highlighting ("karaoke" captions): the model gives word times, so it can come later; plain lines first.
- Translation into another language: Whisper can translate to English only; better done as its own feature.
- Igbo and Nigerian Pidgin by name: the model does not support them; offering them would promise what it cannot do.
- Another provider (OpenAI, Deepgram, AssemblyAI): a new company receiving the sound, a new key and contract, for no clear gain at this size; the interface allows a change later.
- A design-wide entry in the menus: kept to the video's Sound section for this first version, so as not to clash with the menu changes being made at the same time; to add when merging if wanted.
- Storing the sound to write it out in the background: nothing is kept; the person waits a few seconds a minute of sound instead.

## D-240 — voice-over for video designs: record over the video as it plays, laid on a Voice row, the music lowered under it

The owner asked on 25 December 2026: "Users can speak through play and it will lay it over video designs."

**Recording.** In a video, **+ Voice-over** sits beside + Sound in the add bar, and in the Add sheet on a phone. Pressing it asks for the microphone (then, and only then), counts in 3, 2, 1, and plays the video from the playhead while the microphone records. Stop, Escape, or the end of the video finishes the take; Discard throws it away. A small window at the top says what is happening in words ("Allow the microphone", "Recording in 2", "Recording", with the time so far and where the take started), with a beating dot beside the word, never colour alone. Its buttons are real buttons, at least 44 pixels square, and focus moves to Stop once recording starts. The rest of the studio cannot be touched during a take, because an edit made mid-take would move what is being spoken over. With the playhead at (or within half a second of) the end, a take starts from the beginning.

**Silent while recording.** Nothing plays through the speakers during a take, so the music never reaches the microphone. The video still plays, so the person can time their words to it. The microphone is asked for with echo cancellation, noise suppression and automatic level, as a call would be.

**The take is an ordinary audio clip.** A take is an `AudioClip` with `voice: true` and its own media, so saving on the device, saving to the account, storage counting, the export's mix, undo and redo all work as they do for music, with no migration (`src/document/types.ts`). It starts where recording started; the count-in is cut off the front (`takeWindow`, `src/core/audio/voiceTake.ts`), and nothing past the end of the video is kept. Short fades (30 ms in, 120 ms out) stop the first and last syllables clicking. Adding a take, re-recording it, deleting it and turning its music setting on or off are one undo step each. The automatic captions work can transcribe a take like any other sound in the design, since it is one.

**Several takes.** A design can hold any number of takes at different points. Takes that overlap stack on the Voice row, as overlapping music does, and both play. Re-record replaces the one take, from the same starting point, keeping its volume and music setting.

**A Voice row of its own.** Takes are drawn on a Voice row under the Audio row, labelled "Voice-over" on the clip. This departs from D-162, which put music and sounds in one Audio group: a voice is the main thing heard over the video and the one thing the person made themselves, and among the music it would be hard to find. Like the other rows, it appears only once there is a take.

**Its controls.** Selecting a take shows a short panel (`src/ui/inspector/VoicePanel.tsx`): where it starts (a slider, as an alternative to dragging, WCAG 2.5.7), **Re-record**, **Delete voice-over**, Volume, and the switch **Lower other sounds while I speak**. On a phone the toolbar offers Settings, Re-record and Delete. The take can also be dragged and trimmed on the timeline like music, and the clip's menu says "Delete voice-over".

**The music goes down under the voice.** While a take plays, everything else (music, library sounds, a video layer's own sound) is lowered by 12 dB, to about a quarter of its level. It starts going down a quarter of a second before the voice and comes back over half a second after it, so the first word is never spoken over full music. Takes less than three quarters of a second apart count as one, so the music does not bob up between them. The whole take counts, pauses included: music rising in every pause sounds like a fault. The switch turns this off for one take. The automation is built from the same points (`src/core/audio/duck.ts`) by the graph the preview and the export share (`scheduleClips`), so the export sounds as the preview did; the browser test measured the music under a take at 0.25 of its level in the exported file.

**The file.** Browsers record in their own formats: Opus in WebM on Chrome, Edge, Firefox and Android, AAC in MP4 on Safari. Not every browser can read every other's, and a design saved to the account may be opened next on another device. So the kept part of the take is turned into a plain WAV file, mono at 32 kHz, 16-bit (`src/media/audio/wav.ts`), which every browser reads. That is about 64 KB a second: a 30-second voice-over is under 2 MB, and the 10-minute limit on any sound is about 38 MB, inside the 40 MB limit on sound files.

**Microphone permission.** The site's Permissions-Policy blocked the microphone (`microphone=()`). It is now `microphone=(self)` (`deploy/securityHeaders.ts`): this site may ask, frames and other sites still may not, and the browser still asks the person first. The header tests check it (`server/headers.test.ts`, `tests/accounts/exportAndHeaders.spec.ts`). If the person refuses, the studio says nothing was recorded and how to allow the microphone in the browser's settings; with no microphone, that none was found; with a microphone in use by another app, to close that app; in a browser without recording, which browsers can. The microphone is released as soon as the take ends.

**Privacy.** A recording never leaves the device except as part of the person's own saved design, as their other media does. Nothing is sent anywhere else, and there is no analytics, advertising or tracking. The privacy policy already covers media in saved designs; no new wording is needed.

**Tests.** Unit tests: the take's timing and the count-in cut, the format chosen, the refusal messages, the WAV writer, the duck spans and gain, the graph wiring for preview and export, the actions, and the Voice row. Browser tests with Chrome's fake microphone (`tests/visual/voiceOver.spec.ts`): a take lands on the Voice row where it started, with its panel; undo and redo; the studio is silent during a take; Discard keeps nothing; Escape stops and keeps; the take survives a reload; Image designs have no voice-over; the phone's Add sheet, 44-pixel Stop and toolbar. Export tests (`tests/visual/voiceOver.export.spec.ts`): the take is in the exported sound where it was recorded and nowhere else, and the music is lowered under it.

**For the owner to decide.** These were chosen to be sensible and are easy to change: the 12 dB duck (some prefer 9 or 15); silence while recording rather than letting people with headphones hear the music; and WAV rather than a smaller compressed file.

Considered and not done:
- Keeping the browser's own recording (WebM or MP4): about a tenth of the size, but a design recorded in one browser could lose its voice when opened in another, such as an older iPhone. WAV always opens.
- Compressing the take to MP3 or Opus in the studio: needs an encoder library, a new dependency, for a saving the person rarely notices at these lengths.
- Playing the music during the take for people wearing headphones: a browser cannot reliably tell headphones from speakers, and music through speakers spoils the take. It could come later as a choice.
- Lowering the music only while words are spoken: it pumps up and down between words and phrases. The whole take is lowered instead.
- A separate kind of track for voice in the document: it would need a migration and changes to saving, export and storage, where an audio clip with one flag needs none.
- Correcting for the microphone's own delay: a few tens of milliseconds, too little to notice for speech, and browsers do not report it consistently.
- Replacing only the part of a take that overlaps a new one: Re-record and Delete cover the common case; overlapping takes stay separate and visible.
- Voice-over in Image designs: an image has no sound.

## D-241 — "What do you want to make?" on Home: Describe your design from the dashboard

D-230 built Describe your design for the studio menu and left it ready for Home, but not placed there. This puts it on the Home dashboard (`/home`).

**Where and when.** A box headed "What do you want to make?" sits above the three Create tiles, under the greeting and any notice. It shows only when the person is signed in and the AI service says it is on (`GET /api/ai/status` returns `enabled` and `signedIn`). Signed out, Home makes no AI request at all. Signed in with AI off, or before the answer comes, Home draws nothing new, so nothing moves on a visit without AI.

**What it holds.** One text field ("Say what it is for, in a few words"), a Describe your design button, three example buttons (A Friday bread offer, Our new opening hours, A birthday wish for a customer) and a line with the cost: "Three designs to choose from · uses 10 credits of your 30 credits". An example fills the field and puts the cursor in it, so the person can add detail before going on.

**What the button does.** It opens the studio's own Describe your design window, with the typed words already in it. The person sees the credits, the privacy note, Image or Video and the shape there, and nothing is sent until they press Make three designs in the window. The three pictures come from the same picker (`VariationsPicker`). The design picked is saved to this device as a new design, made the last one opened, and opened in the studio by its address (`/studio?project=…`), as Home opens any design (`src/home/openMadeDesign.ts`). On Home there are no photos of the open design to deal in, and the shape starts at Square 1:1.

**Keeping Home light.** The box itself is small and part of Home. The window, the picker and the template catalogue (D-230) are fetched the first time the box is used: when the field gets focus, an example is pressed or the button is pressed. Home's first load is as the speed pass (D-236) left it. Because Home has no editor, the window gets its own media store there for drawing the pictures (`src/home/HomeDescribeWindow.tsx`).

**Layouts and access.** On a computer the field and button share a line, with the examples below. On a phone (390 wide) the button goes under the field at full width and the examples wrap, one to a line where needed. Every field and button is at least 44 pixels tall, the field has a label for screen readers, and Tab moves from the field to the button. Closing the window puts the cursor back in the field.

**Tests.** `src/home/homeDescribe.test.ts` checks when the box shows, its words and examples, and that a picked design is saved, made the last opened and opened by its address. `tests/visual/homeDescribe.spec.ts` uses a stand-in AI service on a computer and a phone: the box above the tiles, no window code on first load, 44-pixel targets, an example and the keyboard into the window with the words carried over, nothing sent before Make three designs, three drawn pictures, and the picked design open in the studio. Two more cases check that a signed-out Home shows no box and never asks the AI service, and that a signed-in Home with AI off shows no box.

**Choices made for the owner (reversible).**
- The button opens the window rather than sending at once, so the cost and privacy note are always seen before credits are spent.
- An example fills the field rather than opening the window straight away.
- After a design opens from Home, the studio does not show the "Change it by asking" offer it shows after Describe in the studio (D-238): that needs a new address flag in the studio. It can be added later.

Considered and not done:
- Sending the words straight from Home with the cost on the button: quicker, but the privacy note and the Image or Video and shape choices would be skipped or need repeating on Home.
- Loading the window with Home: it would add the template catalogue (about 40,000 characters) to every visit, against D-236.
- Showing the box signed out with a sign-in prompt: it would ask the AI service on every signed-out visit and add a box most visitors cannot use yet.
- Scrolling the examples sideways on a phone: the third example was cut off and easy to miss; wrapping shows all three.

## D-242 — AI controls in the admin console: switches, credit costs, monthly credits and this month's use

The owner asked for a page in the admin console where the platform admin can switch the AI features on or off, set what each use costs and how many credits each plan gets, and see how many credits were used this month. It is built on 26 December 2026.

**The page.** A new console section, AI (`/admin#ai`, `src/admin/sections/AiSection.tsx`), between Custom plan calculator and Audit log. It works on a computer and a phone. It has three parts:
- *Features.* One switch each for Describe your design, Change it by asking, Write a caption and Subtitles. Beside each, the page says plainly whether it is running. When the server has it off it says "Switched off on the server; ask your developer.", and when the key or the speech service is missing it says that the server is not set up yet.
- *Credits.* What each use costs (design, change, caption, and subtitles per started minute) and the credits each month for Free, Pro and Team (Team is per person, pooled across seats). Each field shows its default and is marked when changed. Bounds: a cost is a whole number from 1 to 100, so nothing becomes free by mistake; a month's credits are a whole number from 0 to 100,000, and 0 gives a plan no AI. The page checks as you type; the server checks again and keeps nothing if any value is wrong. Reset to defaults asks first.
- *Credits used this month.* By plan: how many accounts used AI and how many credits. Counts only, from the `ai_usage` table, by each pool's plan now. A team counts once, as its owner, and a pool whose account has since been deleted shows as "Accounts since deleted". No prompt, answer, name or email is shown or kept.

**The master switch.** The Worker variables stay in charge. A design feature runs only when `AI_DESIGN_ENABLED` is "1", the key is set, and the admin has it on. Subtitles run only when `CAPTIONS_ENABLED` is "1", the speech binding is there, and the admin has them on. The admin can switch a feature off, but never on past the server. The page receives only yes or no for each variable, key and binding, never a value.

**Storage.** One JSON row in the existing `admin_setting` table (key `ai.settings`), beside the calculator's rates, so **no migration is needed**. A row that cannot be read, or holds values outside the bounds, falls back to the defaults for those values, and a missing switch stays on. Settings are kept in memory for a minute in each Worker instance, like the price list (`server/memo.ts`), and forgotten the moment the admin saves. Another Worker instance can show the old values for up to a minute.

**Checks and audit.** `GET /api/admin/ai`, `POST /api/admin/ai` and `POST /api/admin/ai/reset` go through the admin console's usual checks: an admin on the list, a passkey sign-in, the studio's own origin, JSON under 64 KB, a sign-in from the last 10 minutes for a change, and the admin rate limit. Each change is written to the audit log as `ai.settings.changed` or `ai.settings.reset`, with before and after for only the values that changed (for example `cost.design: null → 12`, where null is the default).

**What the studio and the Worker read.** The Worker reads the settings only on `/api/ai/…` paths. `/api/ai/status` now also says which of the three design features are on (`features`), and it reports AI as off when all three are off. A feature that is switched off answers 503 `AI_DISABLED` and takes no credits. The credit costs and allowances in every answer use the admin's numbers. The studio hides each menu entry (Describe your design, Change it by asking) and the Write a caption button on its own switch. A Worker from before this change sends no `features`, which the studio reads as all on.

**Tests.** Server unit tests cover the bounds, reading a stored row, the minute's memory and forgetting it, what runs, and the counts by plan (`server/ai/settings.test.ts`). Admin API tests cover each guard (another site, not JSON, too big, not an admin, no recent sign-in, email code only), validation, the audit entries, the studio seeing a change at once, and reset (`server/adminApi.test.ts`). The AI and subtitles route tests cover the per-feature switch and the admin's numbers. A browser test drives the page against the real Worker (`tests/accounts/admin.spec.ts`).

Choices made for the owner, all easy to change:
- No new migration: the existing `admin_setting` table already holds admin settings as JSON.
- Every feature defaults to on in the admin settings, so nothing changes until the admin switches something off; the server variables still default to off.
- A cost cannot be 0. If the owner wants a free action, the lower bound is one line in `server/ai/settings.ts`.
- This month's use is grouped by each account's plan now, not the plan it had when the credits were used, since only counts are kept.

Considered and not done:
- A new `ai_settings` table: it would hold one row, and `admin_setting` already does this job.
- Letting the admin switch a feature on when the server has it off: the variables are the safety net for cost and privacy wording, and a database row should not be able to pass them.
- Per-person use, or the most active accounts: the privacy policy promises counts only, and the owner asked for totals by plan.
- Spreading a change to every Worker instance at once: the price list already accepts a delay of up to a minute, and the studio reads the status again when it opens.
- Separate on and off switches for the voice-over: it uses no AI service and no credits.

## D-243 — word-by-word subtitles: "Word by word" and "Big words"

Subtitles (D-239) showed a whole line at a time. Short social videos now commonly show each word lighting up as it is said, or a few large words at a time. Two looks are added beside Box and Outline.

**Word by word.** The line on screen is drawn in white with a dark outline, and the word being said is drawn in the highlight colour. The lit word is the last one to have started: nothing is lit before the first word, and a pause keeps the last word lit rather than flicker it off and on.

**Big words.** One to three words at a time, large (about 1.8 times the line size) and in capitals, the word being said lit the same way. A group ends after three words, at a comma or full stop, or before it would pass 16 characters, so it stays readable at that size. The first group shows until the speaking starts.

**The highlight colour.** The brand kit's accent, when it has at least 7:1 contrast with the black outline (WCAG's enhanced level, so only a light, bright colour) and is plainly different from the white words (at least 1.3:1 against white). Otherwise a strong yellow, `#ffd43b` (about 14:1 on black). The first screenshots used a mid purple accent that passed 4.5:1 but was hard to read over a photo, so the bar was raised from 4.5:1 to 7:1. The picker explains this in one line.

**Word timings.**
- *From the service.* Workers AI Whisper already returns each segment's `words` with `start` and `end`, and `server/ai/transcriber.ts` already read them (D-239). They were used only to split lines; now they are kept on each line as `words: { text, startMs, endMs }[]`, on the project clock, one per space-separated word of the line, inside the line and in order. Times are kept only when the service gave them; times shared out by length are not stored.
- *Lines without them.* Lines written before D-243, typed by hand, or where the service gave no word times have no `words`. They still work: the words are shared out over the line by length at drawing time, so a long word stays lit longer than a short one.
- *Reading back.* A saved line's `words` are checked like the rest (`readSubtitles`): kept only when there is exactly one per word of the line, with number times, then clamped into the line and put in order. Anything else is dropped, and the line falls back to shared-out times. An unknown look falls back to Box.
- *Migration.* The shape change is a new optional field, so no `schemaVersion` step is needed: designs from before D-243 open unchanged (tested through `migrate()`), and the reader above handles any value.

**Editing.** When the person changes a line's words, words left as they were keep their times (matched by longest common sequence). A word put in place of another, between the same kept words, takes its time. New words share the time between the kept words either side; if that is under 80 ms a word, the neighbouring words give theirs up too, until there is room or the whole line is shared out again. A removed word leaves the others where they were. When a line's start or end changes, its word times move and stretch with it. Every change stays one undoable action.

**Preview and export match.** The looks are drawn by the one renderer the preview and the export share (`src/core/render/subtitles.ts`), as a function of the moment alone, so the frame the file has at a moment is the frame the preview showed there. The whole run is laid out once, centred and wrapped, and each word is drawn where it fell in its own colour. The .srt download stays a line at a time.

**Reduced motion.** In the studio preview only, when the person has asked for less motion, Big words shows the whole line, lit word by word, instead of flashing a few words at a time. Word by word is unchanged there: only a colour changes, nothing moves. The export always keeps the chosen look. This is a new `stillWords` switch on the render rig, set only by the studio's own preview.

**Picker.** The Look picker has four choices: Box, Outline, Word by word, Big words. On a phone they sit two to a row so no name is cut short.

**Tests.** Unit tests for keeping, reading, sharing out and editing word times, Big words groups, the highlight colour, the old-design migration and the drawing (the lit word changes on exactly its first millisecond); a browser test with the transcription faked, on a computer and a phone; and an export test checking that the lit word in the file is in the same place as in the preview at two moments, and not the other moment's place.

Considered and not done:
- *Using the accent at 4.5:1.* That is enough for plain text, but a mid-tone accent on a thin outline over a moving photo was hard to read in testing.
- *Storing shared-out times on every line.* It would make old and new lines look alike, but would freeze a guess as if it were heard, and an edit could not tell the two apart.
- *A box behind the line for Word by word.* The outline reads over any video and lets the accent colour stand out; a box would dull it. Box remains available for whole lines.
- *A pop or bounce on the lit word.* It would add motion the reduced-motion rule then has to remove, and a scale change makes words jump about. Colour alone is clear.
- *A colour picker for the highlight.* The brand accent keeps designs consistent; a separate choice can come later if people ask.
- *Word-level .srt (or another format with word times).* Platforms take plain .srt lines; word timings in a download would not be shown by most of them.
- *A `schemaVersion` bump.* Nothing old needs converting; a bump would only stop older builds opening new designs.

Choices made for the owner (reversible): the 7:1 bar and the yellow default; the 16-character and three-word limit for Big words; capitals for Big words; Big words held to the whole line under reduced motion in the preview, Word by word left as it is.

# D-244: Voice-over with headphones, and Add to a design from the Inbox

**Status:** draft, for the owner's approval. Built on branch `voice-extras`; not published.

## Context

Two gaps were left by the last round of features:

- **Voice-over (D-240)** keeps the studio silent during a take, so the music never leaks from the speakers into the microphone. People wearing headphones cannot hear the music they are speaking over, which makes timing hard.
- **Use in design (D-237)** only works where a design is open: in the studio's comments and in the Inbox window over the studio. On the Inbox page and the Inbox over Home, a file has Save only, so the person must save it and add it again from their device.

## Decision

### 1. "I'm wearing headphones: let me hear the design"

- A switch in the take window, shown from the moment Record is pressed until the take rolls (during "Allow the microphone" and the 3-2-1). It is also in the voice-over's own panel, beside "Lower other sounds while I speak".
- **Off by default.** One plain line under it says why: "Off unless you turn it on: through speakers, the design's sound would be recorded along with your voice."
- **On:** the design plays during the take, lowered as it will be under the finished voice. A stand-in for the take, from where it starts to the end of the video, goes through the same lowering rules as a real take (`src/core/audio/takeMix.ts`). It has no media, so nothing is played for it. When a take is recorded again, the old take is left out, and its own music setting is kept.
- **Off:** silence, as before.
- **Remembered on this device only** (`localStorage` key `ms.voiceHeadphones`), like Pause previews. The same person may wear headphones at one computer and not at another.
- The microphone asks for echo cancellation, noise suppression and automatic gain either way, as it already did.
- The switch is a real switch (`role="switch"`), 44 pixels tall, with its state in words ("On"/"Off") as well as by its look.

### 2. Add to a design

- Where no design is open (the Inbox page, the Inbox over Home), each file has **Add to a design** beside Save. In the studio, Use in design stays as it was.
- It opens a dialog (a sheet on phones) listing the person's recent designs, from this device and the account, merged in time order as Home merges them (up to 8), plus **New design**.
- **Rules are the same as Use in design:** a picture can go in any design; a video clip or a sound only in a video design. For clips and sounds, only video designs are listed, the dialog says so, and New design starts a video. For pictures, New design starts an image.
- Picking a design saves a small note in **this tab's session storage**: the file's id, name and checked type, which design, and the time. The studio then opens that design (`/studio?project=<id>` or `/studio?new=video|image`). **Nothing about the file is in the address, and the file itself is never carried.**
- Once the studio has opened the design, it reads the note once and removes it. It checks that the open design is the one asked for, fetches the file by its id with the person's own session, and adds it through Use in design's own path: the same checks, one step to undo, and the same messages ("Added to your design." or the plain failure).
- The studio refuses a note that is more than 10 minutes old, that is dated in the future, or that is not well formed (for example, an id that is not a plain id). Reloading never adds the file twice.
- If the design could not be opened, nothing is added and the person is told so.

## Considered and not done

- **Headphones on by default, or detecting headphones.** Browsers do not reliably say whether sound goes to headphones or speakers, and guessing wrong records the music into the take. Off by default is the safe choice.
- **Letting people change the switch mid-take.** Changing it mid-take would reschedule playback while someone is speaking. It is shown before the take rolls, and its state is said during the count-in.
- **Software echo removal of the music from the recording.** This would be heavy and imperfect. The browser's own echo cancellation is asked for, and headphones are the reliable answer.
- **The attachment id in the address** (for example, `?addFile=<id>`). It would be harmless in itself, but it is easy to share or bookmark, which could re-add a file later. Session storage keeps the note to this tab, for one use.
- **Carrying the file itself** (as data in storage or the address). This was rejected: it is large, and the rule is that file contents never travel this way. The studio fetches the file by id with the session.
- **Listing team designs shared by others.** The list shows the person's own designs, as Home's Continue editing does. Team designs open in a different way, and their edit rights vary. This can be added later if people ask for it.
- **Image designs taking clips or sounds.** Not allowed, as with Use in design and + Video clip.

## Decisions for the owner

- The switch is off by default and remembered per device. Its wording follows the request.
- Add to a design lists up to 8 of the person's own recent designs; team designs are not listed.
- The note expires after 10 minutes.

## Approved by the owner (26 December 2026)

The owner approved two new lines for the cookie and storage policy (`src/legal/content/cookies.tsx`) on 26 December 2026, and they were added in commit 2850c3e; the storage audit unit test passes. Both are necessary and functional, and the promise of no analytics, advertising or tracking still holds.

The approved wording, in the policy's own columns (key, where kept, what it is for, how long it lasts):

1. **`ms.voiceHeadphones`**, kept on this device (local storage).
   - *What it is for:* "That you said you wear headphones when recording a voice-over, so the design is heard while you record. Holds only the word on."
   - *How long it lasts:* "Until you change it or clear site data"
2. **`ms.addToDesign`**, kept in this tab only (session storage).
   - *What it is for:* "When you use Add to a design in the Inbox: which file and which design, so the studio can add the file once the design opens. Holds the file's id, name and type, never the file itself."
   - *How long it lasts:* "Until the studio opens, ten minutes at most, or you close the tab"

As added beside the `ms.previews` line:

```tsx
  { necessary: true, key: 'ms.voiceHeadphones', where: 'local', purpose: 'That you said you wear headphones when recording a voice-over, so the design is heard while you record. Holds only the word on.', lasts: 'Until you change it or clear site data' },
  { necessary: true, key: 'ms.addToDesign', where: 'session', purpose: "When you use Add to a design in the Inbox: which file and which design, so the studio can add the file once the design opens. Holds the file's id, name and type, never the file itself.", lasts: 'Until the studio opens, ten minutes at most, or you close the tab' },
```

## Also fixed

- **Discard during a take could keep it (D-240).** Discard paused the clock while the "video ended" listener was still attached, and that listener could keep the take. The listeners are now removed first. The test "the studio is silent while recording, and Cancel keeps nothing" failed about 1 run in 3 before the fix, and passed 32 of 32 runs after it.

## Files

- `src/ui/audio/headphones.ts`, `src/core/audio/takeMix.ts` (+ test), `src/ui/audio/VoiceOverRecorder.tsx`, `src/ui/audio/voiceOver.ts`, `src/ui/inspector/VoicePanel.tsx`, `src/ui/shell/AppShell.tsx`
- `src/messages/addToDesign.ts` (+ test), `src/messages/AddToDesignDialog.tsx`, `src/messages/Attachments.tsx`, `src/messages/inDesign.ts`, `src/ui/editing/PendingAttachment.tsx`
- Tests: `tests/visual/voiceOver.spec.ts` (fake microphone), `tests/accounts/addToDesign.spec.ts`


No database changes, no new dependencies, and no change to the security headers.

## D-245 — the AI privacy and terms wording approved and published; AI on for the test version

**Date:** 26 December 2026. **Status:** done; AI on for the test version only.

**What the owner decided.** The owner approved the privacy and terms wording in `docs/ai-privacy-draft.md` (D-230, D-238, D-239), with the bracketed values as written, and the provisional defaults left open by the last four features:

- the yellow word highlight for word-by-word subtitles, with the brand accent used only at 7:1 contrast or better (D-243);
- Add to a design listing up to 8 of the person's own recent designs (D-244);
- every AI switch on the admin page starting on (D-242).

**What changed.**

1. **Privacy policy** (`src/legal/content/privacy.tsx`): two new sections, *AI design and captions* (`#ai-features`) and *Subtitles* (`#subtitles`), word for word from the approved draft. Anthropic is added to the list of companies that help us, and Cloudflare's row now names Workers AI and the sound of a clip chosen for subtitles. One row is added to the lawful-basis table: what you send to the AI features, to make what you ask for, under contract. That row is new wording, consistent with the approved sections, for the lawyer to see.
2. **Terms** (`src/legal/content/terms.tsx`): a new *AI features* section (`#ai`), word for word from the approved draft, ending with a link to the privacy section.
3. **The date** at the top of every legal page is now 26 December 2026.
4. **In the studio**: the notes beside Describe your design, Change it by asking and Add subtitles end with "How we handle it", a link to the matching privacy section that opens in a new tab, like every legal link in the studio (`PrivacySectionLink` in `src/ui/shell/LegalLinks.tsx`). Write a caption's note is a button tooltip, which cannot hold a link, and is unchanged.
5. **Switches**: `AI_DESIGN_ENABLED` and `CAPTIONS_ENABLED` are `"1"` under `env.staging` in `wrangler.jsonc`. Subtitles need no key and work at once. Describe, Change and Caption also need the `ANTHROPIC_API_KEY` secret on `qms-accounts-staging`; until it is added the AI status says off and the studio hides them. The live Worker and the dev environment keep both at `"0"`.

**Still to do before the live launch.** The lawyer review of the new sections, and the checks listed at the top of `docs/ai-privacy-draft.md`: a data processing agreement with Anthropic, the transfer basis, and Cloudflare's current Workers AI terms.

### Considered and not done

- **Switching AI on for the live site.** It waits for the lawyer review and the launch (D-233).
- **A summary line for the AI features at the top of the privacy policy.** The approved wording has none, so none was written.
- **Adding the key.** A secret is the owner's to add in Cloudflare, never in the repository or the chat.

