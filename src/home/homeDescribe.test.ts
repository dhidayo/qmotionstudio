import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@/document/types';

const written: string[] = [];
vi.mock('@/persist/db', () => ({
  writeProject: vi.fn((entry: { project: Project }) => { written.push(`project:${entry.project.id}`); return Promise.resolve(); }),
  writeLastOpened: vi.fn((id: string) => { written.push(`last:${id}`); return Promise.resolve(); }),
}));

const { useAi } = await import('@/ai/status');
const { DescribeBox, EXAMPLES, HomeDescribe, describeCredits } = await import('./HomeDescribe');
const { openMadeDesign } = await import('./openMadeDesign');

const features = { design: true, caption: true, change: true };
const credits = { used: 0, allowance: 30, remaining: 30, resetsAt: Date.UTC(2027, 0, 1), costs: { design: 10, caption: 1, change: 3, subtitles: 1 } };

afterEach(() => { useAi.setState({ status: { enabled: false } }); written.length = 0; });

describe('Describe your design on Home (D-241)', () => {
  it('shows only while signed in and AI is on', () => {
    expect(describeCredits(true, { enabled: false })).toBeNull();
    expect(describeCredits(true, { enabled: true, signedIn: false, features })).toBeNull();
    expect(describeCredits(false, { enabled: true, signedIn: true, features, credits })).toBeNull();
    expect(describeCredits(true, { enabled: true, signedIn: true, features, credits })).toBe(credits);
    // The admin's switch for Describe your design (D-242) hides the box too.
    expect(describeCredits(true, { enabled: true, signedIn: true, features: { ...features, design: false }, credits })).toBeNull();
    // Before the answer comes, AI reads as off: Home draws nothing new.
    expect(renderToStaticMarkup(createElement(HomeDescribe, { signedIn: true }))).toBe('');
  });

  it('shows the box, three examples and the cost while signed in and AI is on', () => {
    const html = renderToStaticMarkup(createElement(DescribeBox, { credits }));
    expect(html).toContain('What do you want to make?');
    expect(html).toContain('Describe your design');
    for (const text of EXAMPLES) expect(html).toContain(text);
    expect(html).toContain('uses 10 credits of your 30 credits');
    // The Describe window itself is not drawn, nor fetched, until the button is pressed.
    expect(html).not.toContain('data-describe-design');
  });

  it('keeps the examples the owner asked for', () => {
    expect(EXAMPLES).toEqual(['A Friday bread offer', 'Our new opening hours', 'A birthday wish for a customer']);
  });

  it('saves the picked design, makes it the last opened, then opens it in the studio', async () => {
    const went: string[] = [];
    await openMadeDesign({ id: 'prj_ai1' } as Project, (href) => { went.push(href); });
    expect(written).toEqual(['project:prj_ai1', 'last:prj_ai1']);
    expect(went).toEqual(['/studio?project=prj_ai1']);
  });
});
