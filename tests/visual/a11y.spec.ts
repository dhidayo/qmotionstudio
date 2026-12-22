import AxeBuilder from '@axe-core/playwright';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { fakeAdmin } from '../support/fakeAdmin';
import { fakeAuth } from '../support/fakeAuth';
import { fakeTeamMember, fakeTeamOwner } from '../support/fakeTeam';
import { FAKE_PICTURE_PNG, fakeProfile } from '../support/fakeProfile';
import { fakeMessages, fakeNoTeamMessages } from '../support/fakeMessages';
import { FAKE_DESIGN_LINK, fakeTeamDesigns } from '../support/fakeTeamDesigns';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { SCHEMA_VERSION } from '../../src/document/types';

/**
 * D-169: "Accessibility is important to me right now. We need to clean this
 * app up."
 *
 * An audit of the editor's chrome, on a computer (1366×768) and a phone
 * (390×844), light and dark: the editor in Image and in Video, the library,
 * the inspector's tabs, the phone's toolbar and sheets, the pickers, the
 * export window and the two questions (Welcome back, Switch to Image mode?).
 *
 * Two kinds of check, on every screen. axe (@axe-core/playwright, D-172) runs
 * the WCAG 2.1 A and AA rules. Alongside it, checks made directly, for what
 * axe does not reach or judges differently: Chromium's own accessibility tree
 * (over the DevTools protocol) for names, roles and headings; computed
 * colours for contrast; boxes for touch targets; real Tab presses for focus;
 * and the running animations under reduced motion. A test fails on a serious
 * or critical finding of either. Knowingly accepted exceptions are listed in
 * ACCEPTED, and kept out of axe by AXE_EXCLUDED, each with its reason.
 * A11Y_REPORT=1 prints every finding, moderate and minor ones too.
 */

type Impact = 'critical' | 'serious' | 'moderate';
type Finding = { readonly rule: string; readonly impact: Impact; readonly where: string };

const DESKTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };
const IMAGE = '/?template=pop-float&aspect=1:1&frozen=3000';
const VIDEO = '/?template=quick-pitch&aspect=9:16&frozen=2000';

/**
 * Knowingly accepted, each with why. Matched against "rule: where".
 */
const ACCEPTED: readonly { readonly match: RegExp; readonly reason: string }[] = [
  {
    match: /data-perf-overlay/,
    reason: 'The frame-time overlay is a developer tool: shown only in development or with ?perf, never to the people using the app.',
  },
];

/*
 * The developer overlay, as an axe exclude (D-172). The test-release note's
 * old contrast exception is gone (D-194): it is muted, not faint, and clears
 * 4.5:1 like every other word.
 */
const AXE_EXCLUDED: readonly { readonly selector: string; readonly rules?: readonly string[]; readonly reason: string }[] = [
  { selector: '[data-perf-overlay]', reason: 'The frame-time overlay is a developer tool, never shown to the people using the app.' },
];

// WCAG 2.2 A and AA since D-194, which adds target size (2.5.8) among others.
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];

// axe takes a few seconds a screen, and a test audits up to eight screens.
test.describe.configure({ timeout: 120_000 });
// Every part of the audit sets its theme, mode and windows through the dev-only handle (D-171).
test.skip(process.env['PW_PROD'] === '1', 'Reads the dev-only editor handle, which the production build rightly omits.');

/** axe's WCAG 2.2 A and AA rules over the whole page, the picture's canvas aside (it has no DOM to judge). */
async function axeFindings(page: Page): Promise<Finding[]> {
  let builder = new AxeBuilder({ page }).withTags(AXE_TAGS);
  for (const excluded of AXE_EXCLUDED) if (excluded.rules === undefined) builder = builder.exclude(excluded.selector);
  const { violations } = await builder.analyze();
  const out: Finding[] = [];
  for (const violation of violations) {
    for (const node of violation.nodes) {
      const target = node.target.map(String).join(' ');
      if (AXE_EXCLUDED.some((e) => e.rules?.includes(violation.id) === true && node.html.includes(e.selector.slice(1, -1)))) continue;
      const impact = node.impact ?? violation.impact;
      out.push({
        rule: `axe ${violation.id}`,
        impact: impact === 'critical' || impact === 'serious' ? impact : 'moderate',
        where: `${target} ${node.html.slice(0, 120)}`,
      });
    }
  }
  return out;
}

type Handle = { __motionStudio: { editor: { getState: () => { setTheme: (t: string) => void } } } };

async function open(page: Page, url: string, theme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.goto(url);
  await page.waitForSelector('canvas');
  await page.evaluate((t) => { (globalThis as unknown as Handle).__motionStudio.editor.getState().setTheme(t); }, theme);
  await page.waitForTimeout(600);
}

const INTERACTIVE = new Set([
  'button', 'link', 'textbox', 'searchbox', 'combobox', 'slider', 'checkbox', 'radio', 'tab', 'menuitem',
  'menuitemcheckbox', 'menuitemradio', 'switch', 'spinbutton', 'listbox', 'option', 'treeitem',
]);

/** Names, roles and headings, from Chromium's own accessibility tree. */
async function treeFindings(cdp: CDPSession): Promise<Finding[]> {
  const { nodes } = await cdp.send('Accessibility.getFullAXTree') as {
    nodes: { ignored: boolean; role?: { value: string }; name?: { value: string }; properties?: { name: string; value: { value: unknown } }[]; backendDOMNodeId?: number }[];
  };
  const out: Finding[] = [];
  const describe = async (id: number | undefined): Promise<string> => {
    if (id === undefined) return '?';
    try {
      const { node } = await cdp.send('DOM.describeNode', { backendNodeId: id }) as { node: { localName: string; attributes?: string[] } };
      const attrs = node.attributes ?? [];
      const pairs: string[] = [];
      for (let i = 0; i < attrs.length; i += 2) {
        const key = attrs[i] ?? '';
        if (key === 'class' || key === 'style' || key === 'd') continue;
        pairs.push(`${key}="${(attrs[i + 1] ?? '').slice(0, 40)}"`);
      }
      return `<${node.localName} ${pairs.join(' ')}>`;
    } catch { return '?'; }
  };
  let lastLevel = 0;
  for (const node of nodes) {
    if (node.ignored) continue;
    const role = node.role?.value ?? '';
    const name = (node.name?.value ?? '').trim();
    if ((INTERACTIVE.has(role) || role === 'dialog' || role === 'img' || role === 'toolbar' || role === 'radiogroup' || role === 'tablist') && name === '') {
      const disabled = node.properties?.some((p) => p.name === 'disabled' && p.value.value === true) === true;
      out.push({ rule: 'name', impact: disabled || role === 'img' || role === 'tablist' || role === 'radiogroup' ? 'serious' : 'critical', where: `${role} ${await describe(node.backendDOMNodeId)}` });
    }
    if (role === 'heading') {
      const level = Number(node.properties?.find((p) => p.name === 'level')?.value.value ?? 0);
      if (lastLevel > 0 && level > lastLevel + 1) out.push({ rule: 'heading-order', impact: 'moderate', where: `h${lastLevel} → h${level} "${name}"` });
      lastLevel = level;
    }
  }
  return out;
}

/** Contrast of every piece of visible chrome text against what is behind it (WCAG 1.4.3, AA). */
async function contrastFindings(page: Page): Promise<Finding[]> {
  const found = await page.evaluate(() => {
    type Rgba = [number, number, number, number];
    const parse = (c: string): Rgba | null => {
      const m = /rgba?\(([^)]+)\)/.exec(c);
      if (!m?.[1]) return null;
      const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
    };
    const over = (top: Rgba, under: Rgba): Rgba => {
      const a = top[3];
      return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1];
    };
    const lum = ([r, g, b]: Rgba): number => {
      const ch = (v: number): number => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
    };
    const background = (el: Element): Rgba | null => {
      const layers: Rgba[] = [];
      for (let node: Element | null = el; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.backgroundImage !== 'none') return null;
        const bg = parse(style.backgroundColor);
        if (bg && bg[3] > 0) {
          layers.push(bg);
          if (bg[3] >= 1) break;
        }
      }
      let colour: Rgba = [255, 255, 255, 1];
      for (const layer of layers.reverse()) colour = over(layer, colour);
      return colour;
    };
    const describe = (el: Element): string => {
      const data = [...el.attributes].filter((a) => a.name.startsWith('data-') || a.name === 'aria-label').map((a) => `${a.name}="${a.value.slice(0, 24)}"`);
      let up = el.parentElement;
      for (let i = 0; i < 4 && up && data.length === 0; i++, up = up.parentElement) {
        for (const a of up.attributes) if (a.name.startsWith('data-') || a.name === 'role') data.push(`^${a.name}="${a.value.slice(0, 24)}"`);
      }
      return `<${el.localName} ${data.join(' ')}> "${el.textContent.trim().slice(0, 30)}"`;
    };
    const out: { where: string; ratio: number; need: number }[] = [];
    const seen = new Set<string>();
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('canvas, svg, [data-artboard-stage], [data-welcome-picture]')) continue;
      const text = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length > 0);
      if (!text) continue;
      const box = el.getBoundingClientRect();
      if (box.width < 1 || box.height < 1 || box.bottom < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
      // Inactive controls are exempt (WCAG 1.4.3), as is anything faded on purpose.
      if (el.closest(':disabled, [aria-disabled="true"], [inert]')) continue;
      let faded = false;
      for (let node: Element | null = el; node; node = node.parentElement) if (Number(getComputedStyle(node).opacity) < 1) { faded = true; break; }
      if (faded) continue;
      const bg = background(el);
      const fg = parse(style.color);
      if (!bg || !fg) continue;
      const ink = over(fg, bg);
      const [a, b] = [lum(ink), lum(bg)];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      const need = large ? 3 : 4.5;
      if (ratio + 0.005 < need) {
        const where = describe(el);
        if (seen.has(where)) continue;
        seen.add(where);
        out.push({ where: `${where} ${style.color} on rgb(${bg.slice(0, 3).map(Math.round).join(',')})`, ratio, need });
      }
    }
    return out;
  });
  return found.map((f) => ({ rule: 'contrast', impact: 'serious' as const, where: `${f.where} = ${f.ratio.toFixed(2)}:1, needs ${f.need}:1` }));
}

/** Targets on a phone: the primary controls 44px (Apple's and WCAG 2.5.5's size), everything else at least 24px (2.5.8, AA). */
async function targetFindings(page: Page): Promise<Finding[]> {
  const found = await page.evaluate(() => {
    const PRIMARY = '[data-phone-toolbar], [data-phone-scene-row], [data-phone-transport], header, [role="dialog"] > div > div:first-child';
    const out: { where: string; w: number; h: number; primary: boolean }[] = [];
    const controls = document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="radio"], [role="switch"], [role="menuitem"], [role="checkbox"], [role="option"]');
    for (const el of controls) {
      if (el.closest(':disabled, [aria-disabled="true"], [inert], [aria-hidden="true"]')) continue;
      const box = el.getBoundingClientRect();
      if (box.width < 1 || box.height < 1 || box.bottom < 0 || box.top > innerHeight) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.pointerEvents === 'none') continue;
      // A range's thumb is its target, sized by the browser; a link inside a sentence is exempt (2.5.8).
      if (el instanceof HTMLInputElement && (el.type === 'range' || el.type === 'file')) continue;
      if (el.localName === 'a' && style.display === 'inline') continue;
      const primary = el.closest(PRIMARY) !== null;
      const name = el.getAttribute('aria-label') ?? el.textContent.trim().slice(0, 24);
      const tag = [...el.attributes].filter((a) => a.name.startsWith('data-')).map((a) => `${a.name}="${a.value.slice(0, 20)}"`).join(' ');
      if ((primary && Math.round(box.height) < 44) || Math.round(box.height) < 24 || Math.round(box.width) < 24) {
        out.push({ where: `<${el.localName} ${tag}> "${name}"`, w: Math.round(box.width), h: Math.round(box.height), primary });
      }
    }
    return out;
  });
  return found.map((f) => ({ rule: 'target-size', impact: 'serious' as const, where: `${f.where} ${f.w}×${f.h}${f.primary ? ' (primary)' : ''}` }));
}

/** Tab through the page: every stop must show where focus is (WCAG 2.4.7). */
async function focusFindings(page: Page, stops = 40): Promise<Finding[]> {
  const out: Finding[] = [];
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); });
  const seen = new Set<string>();
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press('Tab');
    const result = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const focused = getComputedStyle(el);
      const ring = (focused.outlineStyle !== 'none' && parseFloat(focused.outlineWidth) > 0) || focused.boxShadow !== 'none';
      const tag = [...el.attributes].filter((a) => a.name.startsWith('data-') || a.name === 'aria-label' || a.name === 'role').map((a) => `${a.name}="${a.value.slice(0, 20)}"`).join(' ');
      const where = `<${el.localName} ${tag}> "${el.textContent.trim().slice(0, 24)}"`;
      if (ring) return { where, ok: true };
      // A visible change of border or background stands for a ring; compare with the element unfocused.
      const before = { border: focused.borderColor, bg: focused.backgroundColor, color: focused.color };
      (el as HTMLElement).blur();
      const plain = getComputedStyle(el);
      const changed = plain.borderColor !== before.border || plain.backgroundColor !== before.bg || plain.color !== before.color;
      (el as HTMLElement).focus({ focusVisible: true } as FocusOptions);
      return { where, ok: changed };
    });
    if (!result) continue;
    if (seen.has(result.where)) break;
    seen.add(result.where);
    if (!result.ok) out.push({ rule: 'focus-visible', impact: 'serious', where: result.where });
  }
  return out;
}

/** Under reduced motion, nothing in the chrome keeps moving (§13): no running CSS animation outside the picture. */
async function motionFindings(page: Page): Promise<Finding[]> {
  const running = await page.evaluate(() => document.getAnimations()
    .filter((a) => a.playState === 'running')
    .map((a) => {
      const target = (a.effect as KeyframeEffect | null)?.target;
      const timing = a.effect?.getComputedTiming();
      return { target: target instanceof Element ? `<${target.localName} ${[...target.attributes].filter((x) => x.name.startsWith('data-')).map((x) => x.name).join(' ')}>` : '?', duration: Number(timing?.duration ?? 0) };
    })
    .filter((a) => a.duration > 1));
  return running.map((r) => ({ rule: 'reduced-motion', impact: 'serious' as const, where: `${r.target} ${r.duration}ms` }));
}

/** A modal window keeps focus inside it (WCAG 2.1.2 the other way round: no escape into the page behind). */
async function trapFindings(page: Page, dialogName: string | RegExp): Promise<Finding[]> {
  const dialog = page.getByRole('dialog', { name: dialogName });
  const out: Finding[] = [];
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab');
    const inside = await dialog.evaluate((el) => el.contains(document.activeElement));
    if (!inside) {
      out.push({ rule: 'focus-trap', impact: 'serious', where: `Tab ${i + 1} left “${String(dialogName)}”` });
      break;
    }
  }
  return out;
}

/**
 * The site scrolls smoothly (landing.css), so a press that moves focus, such
 * as the order page's error summary, is still scrolling for a moment. Judged
 * mid-scroll, a box passing under the sticky bar reads as covered; wait until
 * the page has stood still for a few frames.
 */
async function settled(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => {
    let last = -1;
    let still = 0;
    const started = performance.now();
    const tick = (): void => {
      const now = window.scrollY;
      still = now === last ? still + 1 : 0;
      last = now;
      if (still >= 5 || performance.now() - started > 3000) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }));
  // The same for an entrance that fades in, such as the landing page's name line: judged halfway, its colours are not yet its own.
  await page.evaluate(() => Promise.race([
    Promise.all(document.getAnimations()
      .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
      .map((a) => a.finished.catch(() => undefined))),
    new Promise((resolve) => { setTimeout(resolve, 3000); }),
  ]));
}

async function audit(page: Page, label: string, opts: { phone?: boolean; focus?: boolean } = {}): Promise<Finding[]> {
  await settled(page);
  const cdp = await page.context().newCDPSession(page);
  const findings = [
    ...await axeFindings(page),
    ...await treeFindings(cdp),
    ...await contrastFindings(page),
    ...(opts.phone === true ? await targetFindings(page) : []),
    ...(opts.focus === true ? await focusFindings(page) : []),
  ];
  await cdp.detach();
  return report(label, findings);
}

function report(label: string, findings: readonly Finding[]): Finding[] {
  const open = findings.filter((f) => !ACCEPTED.some((a) => a.match.test(`${f.rule}: ${f.where}`)));
  if (process.env['A11Y_REPORT'] !== undefined && open.length > 0) {
    console.log(`\n[${label}]\n${open.map((f) => `  ${f.impact} ${f.rule}: ${f.where}`).join('\n')}`);
  }
  return open.filter((f) => f.impact !== 'moderate');
}

function expectClean(findings: readonly Finding[]): void {
  expect(findings.map((f) => `${f.rule}: ${f.where}`)).toEqual([]);
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`on a computer, ${theme}`, () => {
    test.use({ viewport: DESKTOP });

    test('the editor in Image: library, inspector tabs and focus', async ({ page }) => {
      await open(page, IMAGE, theme);
      const all: Finding[] = [...await audit(page, `desktop ${theme} image`, { focus: true })];
      const tabs = page.getByRole('tablist').first().getByRole('tab');
      for (const name of ['Elements', 'Photos', 'Text', 'Effects', 'Style']) {
        await tabs.filter({ hasText: name }).first().click();
        await page.waitForTimeout(250);
        all.push(...await audit(page, `desktop ${theme} tab ${name}`));
      }
      expectClean(all);
    });

    test('the editor in Video, and its pickers', async ({ page }) => {
      await open(page, VIDEO, theme);
      const all: Finding[] = [...await audit(page, `desktop ${theme} video`)];
      for (const [button, dialog] of [
        [/^\+ Element/, /^Add an element/],
        [/^\+ Sound/, /sound/i],
        [/^\+ Effect/, /effect/i],
      ] as const) {
        await page.getByRole('button', { name: button }).first().click();
        const window = page.getByRole('dialog', { name: dialog }).first();
        await expect(window).toBeVisible();
        await page.waitForTimeout(300);
        all.push(...await audit(page, `desktop ${theme} ${String(dialog)}`), ...await trapFindings(page, dialog));
        await page.keyboard.press('Escape');
        await expect(window).toHaveCount(0);
      }
      expectClean(all);
    });

    test('the export window and the Switch to Image question', async ({ page }) => {
      await open(page, VIDEO, theme);
      const all: Finding[] = [];
      await page.getByRole('button', { name: 'Export', exact: true }).first().click();
      const exportWindow = page.getByRole('dialog').first();
      await expect(exportWindow).toBeVisible();
      all.push(...await audit(page, `desktop ${theme} export`), ...await trapFindings(page, /Export/));
      await page.keyboard.press('Escape');
      await expect(exportWindow).toHaveCount(0);

      await page.getByRole('group', { name: 'Mode' }).getByRole('button', { name: 'Image', exact: true }).click();
      await expect(page.getByRole('dialog', { name: 'Switch to Image mode?' })).toBeVisible();
      all.push(...await audit(page, `desktop ${theme} switch`), ...await trapFindings(page, 'Switch to Image mode?'));
      expectClean(all);
    });

    test('Welcome back', async ({ page, context }) => {
      await open(page, IMAGE, theme);
      await page.getByRole('button', { name: 'Video', exact: true }).click();
      await page.getByTitle('Add a text overlay').click();
      await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved', { timeout: 10_000 });
      const again = await context.newPage();
      await again.emulateMedia({ colorScheme: theme });
      await again.goto('/studio');
      const dialog = again.getByRole('dialog', { name: 'Welcome back' });
      await expect(dialog).toBeVisible({ timeout: 10_000 });
      expectClean([...await audit(again, `desktop ${theme} welcome`), ...await trapFindings(again, 'Welcome back')]);
    });
  });

  test.describe(`on a phone, ${theme}`, () => {
    test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

    test('the editor in Image and Video, the toolbar and a selection row', async ({ page }) => {
      await open(page, IMAGE, theme);
      const all: Finding[] = [...await audit(page, `phone ${theme} image`, { phone: true })];
      const canvas = await page.locator('canvas').boundingBox();
      if (!canvas) throw new Error('no canvas');
      await page.touchscreen.tap(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
      await expect(page.locator('[data-phone-toolbar="selection"]')).toBeVisible();
      all.push(...await audit(page, `phone ${theme} selection`, { phone: true }));

      await open(page, VIDEO, theme);
      await page.locator('[data-phone-scene="1"]').tap();
      await expect(page.locator('[data-phone-scene-row="1"]')).toBeVisible();
      all.push(...await audit(page, `phone ${theme} video scene`, { phone: true }));
      expectClean(all);
    });

    test('the sheets and pickers', async ({ page }) => {
      await open(page, VIDEO, theme);
      const all: Finding[] = [];
      const main = page.locator('[data-phone-toolbar="main"]');
      for (const tool of ['Templates', 'Add', 'Photos', 'Text', 'Effects', 'Style']) {
        await main.getByRole('button', { name: tool, exact: true }).tap();
        await page.waitForTimeout(350);
        all.push(...await audit(page, `phone ${theme} sheet ${tool}`, { phone: true }));
        await page.getByRole('dialog').last().getByRole('button', { name: /^Close/ }).first().tap();
        await expect(page.getByRole('dialog')).toHaveCount(0);
      }
      await page.locator('[data-phone-elements]').tap();
      await page.waitForTimeout(300);
      all.push(...await audit(page, `phone ${theme} elements`, { phone: true }));
      await page.getByRole('dialog').last().getByRole('button', { name: /^Close/ }).first().tap();

      await main.getByRole('button', { name: 'Add', exact: true }).tap();
      await page.locator('[data-add="element"]').tap();
      await expect(page.getByRole('dialog', { name: 'Add an element' })).toBeVisible();
      await page.waitForTimeout(300);
      all.push(...await audit(page, `phone ${theme} element picker`, { phone: true }));
      expectClean(all);
    });

    /*
     * D-179: the sheets UX3 left for UX4 — Frame shape, Menu, a scene's
     * Timing — and the effect editors inside the effect picker and the text
     * gallery, on the shared classes now.
     */
    test('Frame shape, Menu and Scene timing', async ({ page }) => {
      await open(page, VIDEO, theme);
      const all: Finding[] = [];
      await page.locator('[data-phone-aspect]').tap();
      await expect(page.getByRole('dialog', { name: 'Frame shape' })).toBeVisible();
      await page.waitForTimeout(350);
      all.push(...await audit(page, `phone ${theme} frame shape`, { phone: true }), ...await trapFindings(page, 'Frame shape'));
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);

      await page.locator('[data-phone-menu]').tap();
      await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
      await page.waitForTimeout(350);
      all.push(...await audit(page, `phone ${theme} menu`, { phone: true }), ...await trapFindings(page, 'Menu'));
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);

      await page.locator('[data-phone-scene="1"]').tap();
      await page.locator('[data-phone-scene-row="1"]').getByRole('button', { name: 'Timing' }).tap();
      await expect(page.getByRole('dialog', { name: /^Scene 2/ })).toBeVisible();
      await page.waitForTimeout(350);
      all.push(...await audit(page, `phone ${theme} scene timing`, { phone: true }), ...await trapFindings(page, /^Scene 2/));
      expectClean(all);
    });

    test('the effect editors in the effect picker, and the text gallery', async ({ page }) => {
      await open(page, VIDEO, theme);
      const all: Finding[] = [];
      const main = page.locator('[data-phone-toolbar="main"]');
      await main.getByRole('button', { name: 'Effects', exact: true }).tap();
      await page.getByRole('button', { name: '+ Add effect' }).first().tap();
      await page.locator('[data-effect]').first().tap();
      await page.getByRole('button', { name: '+ Add effect' }).first().tap();
      await expect(page.locator('[data-current-effects]')).toBeVisible();
      await page.waitForTimeout(350);
      all.push(...await audit(page, `phone ${theme} effect editors`, { phone: true }));
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);

      await main.getByRole('button', { name: 'Text', exact: true }).tap();
      await page.getByRole('dialog').getByRole('button', { name: '+ Add text' }).tap();
      await expect(page.locator('[data-text-gallery]')).toBeVisible();
      await page.waitForTimeout(350);
      all.push(...await audit(page, `phone ${theme} text gallery`, { phone: true }));
      expectClean(all);
    });

    test('the export window, Switch to Image mode? and Welcome back', async ({ page, context }) => {
      await open(page, VIDEO, theme);
      const all: Finding[] = [];
      await page.getByRole('button', { name: 'Export', exact: true }).tap();
      await expect(page.getByRole('dialog', { name: /Export/ })).toBeVisible();
      await page.waitForTimeout(300);
      all.push(...await audit(page, `phone ${theme} export`, { phone: true }));
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: /Export/ })).toHaveCount(0);

      await page.locator('[data-phone-menu]').tap();
      await page.getByRole('button', { name: /^Image/, pressed: false }).first().tap();
      await expect(page.getByRole('dialog', { name: 'Switch to Image mode?' })).toBeVisible();
      all.push(...await audit(page, `phone ${theme} switch`, { phone: true }));
      await page.getByRole('button', { name: 'Stay in Video' }).tap();

      // Some work, written to disk: a fresh tab asks Welcome back.
      await page.locator('[data-phone-toolbar="main"]').getByRole('button', { name: 'Add', exact: true }).tap();
      await page.getByRole('group', { name: 'Add' }).locator('[data-add="text"]').tap();
      await page.waitForTimeout(2_000);
      const again = await context.newPage();
      await again.emulateMedia({ colorScheme: theme });
      await again.goto('/studio');
      await expect(again.getByRole('dialog', { name: 'Welcome back' })).toBeVisible({ timeout: 10_000 });
      all.push(...await audit(again, `phone ${theme} welcome`, { phone: true }));
      expectClean(all);
    });
  });
}

/** Nothing makes the page itself scroll sideways (WCAG 1.4.10 at a phone's width). */
async function overflowFindings(page: Page, label: string): Promise<Finding[]> {
  const wide = await page.evaluate(() => ({
    page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    view: document.documentElement.clientWidth,
  }));
  return wide.page > wide.view + 1
    ? [{ rule: 'overflow-x', impact: 'serious', where: `${label}: the page is ${wide.page}px wide in a ${wide.view}px window` }]
    : [];
}

/*
 * A small phone (D-179): 375×667, the iPhone SE's screen — the studio in
 * Image and Video, a sheet, and the landing page, in both themes, with
 * nothing scrolling sideways.
 */
const SMALL_PHONE = { width: 375, height: 667 };
for (const theme of ['light', 'dark'] as const) {
  test.describe(`on a small phone, ${theme}`, () => {
    test.use({ viewport: SMALL_PHONE, hasTouch: true, isMobile: true });

    test('the studio in Image and Video, and a sheet', async ({ page }) => {
      await open(page, IMAGE, theme);
      const all: Finding[] = [...await audit(page, `small ${theme} image`, { phone: true }), ...await overflowFindings(page, 'image')];
      await open(page, VIDEO, theme);
      all.push(...await audit(page, `small ${theme} video`, { phone: true }), ...await overflowFindings(page, 'video'));
      await page.locator('[data-phone-menu]').tap();
      await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
      await page.waitForTimeout(350);
      all.push(...await audit(page, `small ${theme} menu`, { phone: true }), ...await overflowFindings(page, 'menu'));
      expectClean(all);
    });
  });

  test.describe(`the landing page on a small phone, ${theme}`, () => {
    test.use({ storageState: { cookies: [], origins: [] }, viewport: SMALL_PHONE, hasTouch: true, isMobile: true });

    test('reads, and does not scroll sideways', async ({ page }) => {
      await openLanding(page, theme);
      expectClean([...await audit(page, `landing small ${theme}`, { phone: true }), ...await overflowFindings(page, 'landing')]);
    });
  });
}

test.describe('reduced motion', () => {
  test.use({ viewport: DESKTOP });

  test('nothing in the chrome keeps moving', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, IMAGE, 'light');
    await page.getByRole('button', { name: /^\+ Element/ }).first().click();
    await page.waitForTimeout(400);
    const all = report('reduced motion', [...await motionFindings(page)]);
    await expect(page.locator('canvas[data-playing]')).toHaveCount(0);
    expectClean(all);
  });

  /*
   * D-179: a notice still shows, as a status. Its rise also centred it,
   * so with motion reduced only its last frame — gone — showed.
   */
  test('a notice still shows, still, as a status', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, IMAGE, 'light');
    await page.evaluate(() => {
      (globalThis as unknown as { __motionStudio: { editor: { getState: () => { showToast: (m: string) => void } } } })
        .__motionStudio.editor.getState().showToast('Saved to this device.');
    });
    const toast = page.locator('[data-toast]');
    await expect(toast).toBeVisible();
    await page.waitForTimeout(300);
    expect(await toast.evaluate((el) => Number(getComputedStyle(el).opacity))).toBe(1);
    await expect(toast).toHaveAttribute('role', 'status');
    await expect(toast).toHaveText('Saved to this device.');
    expectClean(report('reduced motion notice', await motionFindings(page)));
  });
});

/*
 * The landing page and the account menu (D-175): the same audit, both themes,
 * on a computer and a phone. The landing page is for someone not signed in,
 * so it starts from nothing; its sections rise into place as they come on
 * screen, so the page is scrolled through first and every word is judged.
 */
async function openLanding(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript((t) => { localStorage.setItem('ms.theme', t); }, theme);
  await page.goto('/');
  await page.waitForSelector('.lp-hero');
  for (let y = 0; y < 14_000; y += 600) {
    await page.evaluate((top) => { window.scrollTo(0, top); }, y);
    await page.waitForTimeout(40);
  }
  await page.waitForSelector('[data-design-link]');
  await page.evaluate(() => { window.scrollTo(0, 0); });
  await page.waitForTimeout(900);
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`the landing page, ${theme}`, () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test('on a computer', async ({ page }) => {
      await page.setViewportSize(DESKTOP);
      await openLanding(page, theme);
      expectClean(await audit(page, `landing desktop ${theme}`, { focus: true }));
    });

    test('on a phone', async ({ page }) => {
      await page.setViewportSize(PHONE);
      await openLanding(page, theme);
      expectClean(await audit(page, `landing phone ${theme}`, { phone: true }));
    });
  });

  test.describe(`the account menu, ${theme}`, () => {
    test('on a computer', async ({ page }) => {
      await page.setViewportSize(DESKTOP);
      await open(page, IMAGE, theme);
      await page.getByRole('button', { name: 'Account' }).click();
      await expect(page.getByRole('dialog', { name: 'Account' })).toBeVisible();
      expectClean([...await audit(page, `account desktop ${theme}`), ...await trapFindings(page, 'Account')]);
    });

    test('on a phone', async ({ page }) => {
      await page.setViewportSize(PHONE);
      await open(page, IMAGE, theme);
      await page.getByRole('button', { name: 'Account' }).click();
      await expect(page.getByRole('dialog', { name: 'Account' })).toBeVisible();
      expectClean([...await audit(page, `account phone ${theme}`, { phone: true }), ...await trapFindings(page, 'Account')]);
    });
  });

  // An admin's menu (D-192): the Admin console item, the passkeys listed, a rename and a removal question.
  test.describe(`the admin's account menu and passkeys, ${theme}`, () => {
    test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });
    for (const [where, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
      test(where, async ({ page }) => {
        await page.setViewportSize(viewport);
        await fakeAdmin(page);
        await open(page, IMAGE, theme);
        await page.getByRole('button', { name: 'Account' }).click();
        const menu = page.getByRole('dialog', { name: 'Account' });
        await expect(menu.locator('[data-admin-console-link]')).toBeVisible();
        await menu.locator('[data-passkeys-toggle]').click();
        await expect(menu.locator('[data-passkey-row]')).toHaveCount(2);
        const phone = where === 'phone';
        const all: Finding[] = [...await audit(page, `admin menu ${where} ${theme}`, { phone }), ...await trapFindings(page, 'Account')];
        await menu.locator('[data-passkey-rename]').first().click();
        await expect(menu.locator('[data-passkey-name-field]')).toBeFocused();
        all.push(...await audit(page, `passkey rename ${where} ${theme}`, { phone }));
        await page.keyboard.press('Escape');
        await expect(menu).toBeVisible();
        await menu.locator('[data-passkey-remove]').first().click();
        await expect(menu.locator('[data-passkey-keep]')).toBeFocused();
        all.push(...await audit(page, `passkey remove ${where} ${theme}`, { phone }));
        expectClean(all);
      });
    }
  });

  // Pace beside Play (D-183): its window on a computer, its sheet on a phone, in Image and Video.
  test.describe(`the pace, ${theme}`, () => {
    test('on a computer', async ({ page }) => {
      await page.setViewportSize(DESKTOP);
      const all: Finding[] = [];
      for (const [mode, url] of [['image', IMAGE], ['video', VIDEO]] as const) {
        await open(page, url, theme);
        await page.locator('[data-pace-button]').first().click();
        await expect(page.getByRole('dialog', { name: 'Pace' })).toBeVisible();
        all.push(...await audit(page, `pace desktop ${theme} ${mode}`), ...await trapFindings(page, 'Pace'));
      }
      expectClean(all);
    });

    test('on a phone', async ({ page }) => {
      await page.setViewportSize(PHONE);
      const all: Finding[] = [];
      for (const [mode, url] of [['image', IMAGE], ['video', VIDEO]] as const) {
        await open(page, url, theme);
        await page.locator('[data-pace-button]').first().click();
        await expect(page.getByRole('dialog', { name: 'Pace' })).toBeVisible();
        all.push(...await audit(page, `pace phone ${theme} ${mode}`, { phone: true }), ...await trapFindings(page, 'Pace'));
      }
      expectClean(all);
    });
  });

  /*
   * Signed out (D-177): the account menu says so, and exporting a Pro design
   * asks to sign in first, in the shared question window.
   */
  test.describe(`signed out, ${theme}`, () => {
    test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

    for (const [where, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
      test(`the account menu and Sign in to export, ${where}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await open(page, '/?template=pop-blowout&aspect=1:1&frozen=3000', theme);
        const phone = where === 'phone';
        const all: Finding[] = [];
        await page.getByRole('button', { name: 'Account' }).click();
        await expect(page.getByRole('dialog', { name: 'Account' })).toContainText('Not signed in');
        all.push(...await audit(page, `account signed out ${where} ${theme}`, { phone }), ...await trapFindings(page, 'Account'));
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'Export', exact: true }).first().click();
        await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: 'Export image' }).click();
        await expect(page.getByRole('dialog', { name: 'Sign in to export' })).toBeVisible();
        await page.waitForTimeout(300);
        all.push(...await audit(page, `sign in to export ${where} ${theme}`, { phone }), ...await trapFindings(page, 'Sign in to export'));
        expectClean(all);
      });
    }
  });
}

/*
 * The pricing and order pages (D-188), signed out as a first visit is, in
 * both themes, on a computer and a phone: the plans, the team's size list
 * open, every question open, and the order placeholder. The contrast check
 * reads what is on screen, so each part is scrolled into view in turn.
 */
for (const theme of ['light', 'dark'] as const) {
  test.describe(`the pricing page, ${theme}`, () => {
    test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

    for (const [where, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
      test(`plans, team size, questions and the order page, ${where}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme: theme });
        await page.addInitScript((t) => { localStorage.setItem('ms.theme', t); }, theme);
        await page.goto('/pricing');
        await expect(page.locator('[data-pricing-loaded="true"]')).toBeAttached();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        const phone = where === 'phone';
        const all: Finding[] = [...await audit(page, `pricing ${where} ${theme}`, { phone, focus: true })];
        for (const plan of ['free', 'pro', 'team']) {
          await page.locator(`[data-plan="${plan}"]`).scrollIntoViewIfNeeded();
          all.push(...await audit(page, `pricing ${plan} ${where} ${theme}`, { phone }));
        }
        await page.locator('[data-team-size]').click();
        await page.locator('[data-team-option="custom"]').scrollIntoViewIfNeeded();
        all.push(...await audit(page, `pricing team size ${where} ${theme}`, { phone }));
        for (const summary of await page.locator('[data-faq] summary').all()) await summary.click();
        await page.locator('#faq-title').scrollIntoViewIfNeeded();
        all.push(...await audit(page, `pricing questions ${where} ${theme}`, { phone }));
        await page.goto('/order?plan=pro&billing=monthly&currency=USD');
        await expect(page.locator('[data-order-summary]')).toBeVisible();
        all.push(...await audit(page, `order ${where} ${theme}`, { phone, focus: true }));
        // Sent empty (D-190): the summary of what to fix, and each field marked and described by its error.
        await page.locator('[data-place-order]').click();
        await expect(page.locator('[data-error-summary] [role="alert"]')).toBeVisible();
        await expect(page.locator('[data-error-summary]')).toBeFocused();
        all.push(...await audit(page, `order errors ${where} ${theme}`, { phone }));
        expectClean(all);
      });
    }
  });
}

/*
 * The team console (D-190, D-204), as a team's owner, with members and an
 * invitation out, in both themes on a computer and a phone: each section in
 * turn, through its own address. The API is the stand-in in
 * tests/support/fakeTeam.ts; the real one is tested in tests/accounts/orders.spec.ts.
 */
for (const theme of ['light', 'dark'] as const) {
  test.describe(`the team console, ${theme}`, () => {
    test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

    for (const [where, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
      test(`overview, people, invitations, designs and plan, ${where}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme: theme });
        await page.addInitScript((t) => { localStorage.setItem('ms.theme', t); }, theme);
        await fakeTeamOwner(page);
        await page.goto('/team');
        await expect(page.locator('[data-seats-used]')).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        const phone = where === 'phone';
        const all: Finding[] = [...await audit(page, `team overview ${where} ${theme}`, { phone, focus: true })];
        for (const [section, ready] of [
          ['people', '[data-team-members]'],
          ['invitations', '[data-invite-email]'],
          ['designs', '[data-team-section="designs"]'],
          ['plan', '[data-team-renew]'],
        ] as const) {
          await page.locator(`[data-team-nav="${section}"]`).click();
          await expect(page.locator(ready)).toBeVisible();
          await expect(page.locator('[data-team-section-title]')).toBeFocused();
          all.push(...await audit(page, `team ${section} ${where} ${theme}`, { phone }));
        }
        expectClean(all);
      });

      // D-201: the company domain's DNS record and its lock, a member who can leave (and the confirm), and one the domain keeps on.
      test(`the company domain, and a member's view, ${where}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme: theme });
        await page.addInitScript((t) => { localStorage.setItem('ms.theme', t); }, theme);
        const phone = where === 'phone';
        const all: Finding[] = [];
        for (const domain of ['claimed', 'verified'] as const) {
          await page.unrouteAll();
          await fakeTeamOwner(page, { domain });
          await page.goto('/team/domain');
          await expect(page.locator('[data-team-domain]')).toBeVisible();
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          all.push(...await audit(page, `team domain ${domain} ${where} ${theme}`, { phone }));
        }
        for (const locked of [false, true]) {
          await page.unrouteAll();
          await fakeTeamMember(page, { locked });
          await page.goto('/team');
          await expect(page.locator('[data-team-member-view]')).toBeVisible();
          all.push(...await audit(page, `team member overview ${locked ? 'locked' : 'free'} ${where} ${theme}`, { phone }));
          await page.goto('/team/leave');
          await expect(page.locator('[data-team-leave-card]')).toBeVisible();
          if (!locked) await page.locator('[data-leave-team]').click();
          await expect(page.locator(locked ? '[data-team-locked]' : '[data-leave-confirm]')).toBeVisible();
          all.push(...await audit(page, `team member ${locked ? 'locked' : 'leaving'} ${where} ${theme}`, { phone }));
        }
        expectClean(all);
      });
    }
  });
}

/*
 * Signed in everywhere (D-204): the site's account menu open on the home
 * page, as a team owner who is also a platform admin; the profile page with
 * a name error and a picture; and the admin console's menu. Both themes, on
 * a computer and a phone. The calls are stand-ins (tests/support).
 */
for (const theme of ['light', 'dark'] as const) {
  test.describe(`signed in everywhere, ${theme}`, () => {
    test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

    for (const [where, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
      test(`the site's account menu and the profile page, ${where}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme: theme });
        await page.addInitScript((t) => { localStorage.setItem('ms.theme', t); sessionStorage.setItem('ms.home', '1'); }, theme);
        await fakeTeamOwner(page, { admin: true });
        await fakeProfile(page, 'owner', { name: 'Grace Example' });
        const phone = where === 'phone';
        await page.goto('/');
        await expect(page.locator('.lp-hero')).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await page.locator('[data-profile-button]').click();
        const menu = page.getByRole('dialog', { name: 'Account' });
        await expect(menu.locator('[data-account-place="admin"]')).toBeVisible();
        const all: Finding[] = [...await audit(page, `site menu ${where} ${theme}`, { phone }), ...await trapFindings(page, 'Account')];
        await page.keyboard.press('Escape');
        await expect(page.locator('[data-profile-button]')).toBeFocused();

        await page.goto('/account');
        await expect(page.locator('[data-profile-name]')).toHaveValue('Grace Example');
        all.push(...await audit(page, `profile ${where} ${theme}`, { phone, focus: true }));
        await page.locator('[data-profile-name]').fill('');
        await page.locator('[data-profile-save-name]').click();
        await expect(page.locator('[data-profile-name-error]')).toBeVisible();
        all.push(...await audit(page, `profile name error ${where} ${theme}`, { phone }));
        await page.locator('[data-profile-file]').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: FAKE_PICTURE_PNG });
        await expect(page.locator('[data-profile-remove]')).toBeVisible({ timeout: 10_000 });
        all.push(...await audit(page, `profile picture ${where} ${theme}`, { phone }));
        expectClean(all);
      });

      test(`the admin console's account menu, ${where}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme: theme });
        await page.addInitScript((t) => { localStorage.setItem('ms.theme', t); }, theme);
        await fakeAdmin(page);
        await page.goto('/admin');
        await expect(page.locator('[data-admin-console]')).toBeVisible({ timeout: 15_000 });
        // Inside the app shell (D-229): the profile's menu on a computer, the You sheet on a phone, with the same places.
        const name = where === 'phone' ? 'Your account' : 'Account';
        await page.locator(where === 'phone' ? '[data-shell-tab="you"]' : '[data-profile-button]').click();
        await expect(page.getByRole('dialog', { name }).locator('[data-account-place="admin"]')).toHaveAttribute('aria-current', 'page');
        expectClean([...await audit(page, `admin site menu ${where} ${theme}`, { phone: where === 'phone' }), ...await trapFindings(page, name)]);
      });
    }
  });
}

/*
 * Comments on a team design (D-202), as a viewer on the team, opened from a
 * mention's link: the side panel on a computer and the sheet on a phone, with
 * a pinned thread, a resolved one and the mention picker open; the view-only
 * banner; focus going back to the Comments button on close; and the account
 * menu's Mentions. The API is the stand-in in tests/support/fakeTeamDesigns.ts;
 * the real one is tested in tests/accounts/teamDesigns.spec.ts.
 */
type ProjectHandle = { __motionStudio: { editor: { getState: () => { project: Record<string, unknown> } } } };

for (const theme of ['light', 'dark'] as const) {
  test.describe(`comments on a team design, ${theme}`, () => {
    test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

    for (const [where, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
      test(where, async ({ page }) => {
        const phone = where === 'phone';
        await page.setViewportSize(viewport);
        const fake = await fakeTeamDesigns(page);
        await open(page, IMAGE, theme);
        // Grace's design is this one, served as hers.
        fake.serve(await page.evaluate(() => (globalThis as unknown as ProjectHandle).__motionStudio.editor.getState().project), SCHEMA_VERSION);
        await open(page, FAKE_DESIGN_LINK, theme);
        await expect(page.locator('[data-team-banner="view-only"]')).toContainText('View only. You can comment; make a copy to change it.');
        const panel = phone ? page.getByRole('dialog', { name: 'Comments' }) : page.locator('[data-comments-panel]');
        await expect(panel).toBeVisible();
        // The mention's comment, in view and focused.
        await expect(panel.locator('[data-comment-id="c1r"]')).toBeFocused();
        await panel.locator('[data-show-resolved]').check();
        const all: Finding[] = [...await audit(page, `comments ${where} ${theme}`, { phone, focus: !phone })];
        if (phone) all.push(...await trapFindings(page, 'Comments'));

        // The mention picker, by keyboard.
        const input = panel.locator('[data-comment-input]');
        await input.focus();
        await page.keyboard.type('Thanks @a');
        await expect(panel.locator('[data-mention-picker]')).toBeVisible();
        await expect(input).toHaveAttribute('aria-activedescendant', /person-0$/);
        all.push(...await audit(page, `mention picker ${where} ${theme}`, { phone }));
        await page.keyboard.press('Escape');
        await expect(panel.locator('[data-mention-picker]')).toHaveCount(0);

        // Closing gives focus back to the Comments button.
        await page.keyboard.press('Escape');
        await expect(panel).toHaveCount(0);
        await expect(page.locator('[data-comments-button]')).toBeFocused();

        // The account menu, with the Inbox (D-206) in place of D-202's Mentions;
        // the mentions themselves are audited on the Inbox below.
        await page.getByRole('button', { name: 'Account' }).click();
        const menu = page.getByRole('dialog', { name: 'Account' });
        await expect(menu.locator('[data-account-place="inbox"]')).toBeVisible();
        all.push(...await audit(page, `account menu ${where} ${theme}`, { phone }));
        expectClean(all);
      });
    }
  });
}

/*
/*
 * The Inbox (D-206), as a team owner, in both themes, on a computer and a
 * phone: the team chat, a direct message, Mentions and comments and the new
 * message picker; and the Inbox of someone on no team. The API is the stand-in
 * in tests/support/fakeMessages.ts; the real one is tested in
 * tests/accounts/teamMessages.spec.ts.
 */
for (const theme of ['light', 'dark'] as const) {
  test.describe(`the Inbox, ${theme}`, () => {
    test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

    for (const [where, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
      test(`team chat, a direct message and mentions, ${where}`, async ({ page }) => {
        const phone = where === 'phone';
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme: theme });
        await page.addInitScript((t) => { localStorage.setItem('ms.theme', t); }, theme);
        await fakeTeamOwner(page);
        await fakeMessages(page);
        await page.goto(phone ? '/inbox' : '/inbox?c=c-team');
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        const all: Finding[] = [];
        if (phone) {
          await expect(page.locator('[data-conversation-link="c-team"]')).toBeVisible();
          all.push(...await audit(page, `inbox list ${where} ${theme}`, { phone }));
          await page.locator('[data-conversation-link="c-team"]').click();
        }
        await expect(page.locator('[data-conversation="c-team"] [data-message-id]').first()).toBeVisible();
        all.push(...await audit(page, `inbox team chat ${where} ${theme}`, { phone, focus: !phone }));
        if (phone) await page.locator('[data-inbox-back]').click();
        await page.locator('[data-conversation-link="c-ada"]').click();
        await expect(page.locator('[data-conversation="c-ada"] [data-message-id]').first()).toBeVisible();
        all.push(...await audit(page, `inbox direct message ${where} ${theme}`, { phone }));
        if (phone) await page.locator('[data-inbox-back]').click();
        await page.locator('[data-inbox-mentions-link]').click();
        await expect(page.locator('[data-inbox-mentions] [data-mention-link]').first()).toBeVisible();
        all.push(...await audit(page, `inbox mentions ${where} ${theme}`, { phone }));
        if (phone) await page.locator('[data-inbox-back]').click();
        await page.locator('[data-new-message]').click();
        await expect(page.locator('[data-new-message-to]').first()).toBeVisible();
        all.push(...await audit(page, `inbox new message ${where} ${theme}`, { phone }));
        await page.keyboard.press('Escape');
        // A group (D-211), and its Edit group window.
        await page.locator('[data-conversation-link="c-launch"]').click();
        await expect(page.locator('[data-conversation="c-launch"] [data-message-event]').first()).toBeVisible();
        all.push(...await audit(page, `inbox group ${where} ${theme}`, { phone }));
        await page.locator('[data-manage-group]').click();
        await expect(page.getByRole('dialog', { name: 'Edit group' })).toBeVisible();
        all.push(...await audit(page, `inbox edit group ${where} ${theme}`, { phone }), ...await trapFindings(page, 'Edit group'));
        expectClean(all);
      });

      test(`not on a team, ${where}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme: theme });
        await page.addInitScript((t) => { localStorage.setItem('ms.theme', t); }, theme);
        await fakeAuth(page, { signedIn: true, email: 'solo@example.test' });
        await fakeNoTeamMessages(page);
        await page.goto('/inbox');
        await expect(page.locator('[data-inbox-no-team]')).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        expectClean(await audit(page, `inbox not on a team ${where} ${theme}`, { phone: where === 'phone' }));
      });
    }
  });
}

/*
 * The admin console (D-189), as an admin, in both themes, on a computer and
 * a phone: every section, an account's page and its Suspend window. The API
 * is the stand-in in tests/support/fakeAdmin.ts; the real one is tested in
 * tests/accounts/admin.spec.ts. And the Not found page that anyone else sees.
 */
async function openAdmin(page: Page, theme: 'light' | 'dark', hash: string): Promise<void> {
  await page.goto(`/admin${hash}`);
  await expect(page.locator('[data-admin-console]')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await expect(page.getByText('Loading…')).toHaveCount(0);
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`the admin console, ${theme}`, () => {
    test.describe.configure({ timeout: 240_000 });
    // No development stand-in account: the session comes from the fake service.
    test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

    for (const [where, viewport] of [['desktop', DESKTOP], ['phone', PHONE]] as const) {
      test(`every section, an account and the Suspend window, ${where}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme: theme });
        await page.addInitScript((t) => { localStorage.setItem('ms.theme', t); }, theme);
        await fakeAdmin(page);
        const phone = where === 'phone';
        const all: Finding[] = [];
        for (const hash of ['#overview', '#users', '#users/u2', '#users/u4', '#trials', '#pricing', '#calculator', '#audit', '#orders', '#orders/o1', '#orders/o2', '#security']) {
          await openAdmin(page, theme, hash);
          all.push(...await audit(page, `admin ${hash} ${where} ${theme}`, { phone, focus: hash === '#overview' }));
        }
        await openAdmin(page, theme, '#users/u2');
        await page.locator('[data-action="suspend"]').click();
        await expect(page.getByRole('dialog', { name: 'Suspend this account?' })).toBeVisible();
        all.push(...await audit(page, `admin suspend ${where} ${theme}`, { phone }), ...await trapFindings(page, 'Suspend this account?'));
        // An order's three windows (D-190): mark as paid and cancel, then refund on a paid one.
        await openAdmin(page, theme, '#orders/o1');
        await page.locator('[data-action="mark-paid"]').click();
        await expect(page.getByRole('dialog', { name: 'Mark as paid' })).toBeVisible();
        await page.locator('[data-confirm-paid]').click();
        await expect(page.locator('[data-paid-reference]')).toHaveAttribute('aria-invalid', 'true');
        all.push(...await audit(page, `admin mark paid ${where} ${theme}`, { phone }), ...await trapFindings(page, 'Mark as paid'));
        await page.keyboard.press('Escape');
        await page.locator('[data-action="cancel"]').click();
        all.push(...await audit(page, `admin cancel order ${where} ${theme}`, { phone }));
        await page.keyboard.press('Escape');
        await openAdmin(page, theme, '#orders/o2');
        await page.locator('[data-action="refund"]').click();
        await page.locator('[data-confirm-refund]').click();
        await expect(page.locator('[data-refund-reason]')).toHaveAttribute('aria-invalid', 'true');
        all.push(...await audit(page, `admin refund ${where} ${theme}`, { phone }), ...await trapFindings(page, 'Refund this order?'));
        await page.keyboard.press('Escape');
        // New recovery codes, shown once (D-189).
        await openAdmin(page, theme, '#security');
        await page.locator('[data-make-codes]').click();
        await page.getByRole('dialog', { name: 'Make new recovery codes?' }).getByRole('button', { name: 'Make codes' }).click();
        await expect(page.locator('[data-recovery-codes] li')).toHaveCount(10);
        all.push(...await audit(page, `admin codes shown ${where} ${theme}`, { phone }));
        expectClean(all);
      });
    }

    test('the passkey screens: signed in by a code, and in by a recovery code', async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((t) => { localStorage.setItem('ms.theme', t); }, theme);
      await fakeAdmin(page, { method: 'email-code' });
      await page.goto('/admin');
      await expect(page.locator('[data-admin-gate="passkey-required"]')).toBeVisible();
      const all = await audit(page, `admin passkey required ${theme}`, { focus: true });
      await page.unrouteAll();
      await fakeAdmin(page, { method: 'recovery', recoveryCodesLeft: 3 });
      await page.goto('/admin');
      await expect(page.locator('[data-admin-gate="new-passkey"]')).toBeVisible();
      all.push(...await audit(page, `admin new passkey ${theme}`));
      expectClean(all);
    });

    test('Not found, for anyone but an admin', async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((t) => { localStorage.setItem('ms.theme', t); }, theme);
      await fakeAdmin(page, { admin: false });
      await page.goto('/admin');
      await expect(page.locator('[data-not-found]')).toBeVisible();
      expectClean(await audit(page, `admin not found ${theme}`, { focus: true }));
    });
  });
}

/*
 * The legal pages (D-194): the same audit, both themes, on a computer (with
 * Tab through the page) and a phone, and at 320 pixels wide (WCAG 1.4.10)
 * with nothing scrolling sideways. They are for everyone, signed in or not.
 */
const LEGAL = ['/privacy', '/terms', '/cookies', '/refunds', '/accessibility'] as const;

async function openLegal(page: Page, path: string, theme: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript((t) => { localStorage.setItem('ms.theme', t); }, theme);
  await page.goto(path);
  await page.waitForSelector('[data-legal-page]');
  await page.waitForTimeout(300);
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`the legal pages, ${theme}`, () => {
    test.use({ storageState: { cookies: [], origins: [] } });

    test('on a computer', async ({ page }) => {
      await page.setViewportSize(DESKTOP);
      const all: Finding[] = [];
      for (const path of LEGAL) {
        await openLegal(page, path, theme);
        all.push(...await audit(page, `legal desktop ${theme} ${path}`, { focus: true }));
      }
      expectClean(all);
    });

    test('on a phone, and at 320 pixels wide', async ({ page }) => {
      const all: Finding[] = [];
      for (const path of LEGAL) {
        await page.setViewportSize(PHONE);
        await openLegal(page, path, theme);
        all.push(...await audit(page, `legal phone ${theme} ${path}`, { phone: true }), ...await overflowFindings(page, path));
        await page.setViewportSize({ width: 320, height: 640 });
        await page.waitForTimeout(150);
        all.push(...await overflowFindings(page, `${path} at 320`));
      }
      expectClean(all);
    });
  });
}
