import { describe, expect, it } from 'vitest';
import {
  COMMENT_MAX, bodyParts, canDeleteComment, canEditTeamDesign, canResolve, canUnshare, cleanBody, designLink, mentionIds,
  parseDesignLink, pinWords, plainBody,
} from './teamDesigns';

describe('team design rules (D-202)', () => {
  it('reads mentions as ids, once each, and draws them as names in plain text', () => {
    const body = 'Hi <@u1>, see <@u2> and <@u1> again. <b>not html</b>';
    expect(mentionIds(body)).toEqual(['u1', 'u2']);
    expect(bodyParts('<@u1> ok').map((p) => p.kind)).toEqual(['mention', 'text']);
    expect(plainBody(body, (id) => (id === 'u1' ? 'Ada' : 'Grace'))).toBe('Hi @Ada, see @Grace and @Ada again. <b>not html</b>');
  });

  it('says where a comment is pinned', () => {
    expect(pinWords(1, 4200)).toBe('Scene 2 · 0:04');
    expect(pinWords(0, 72_000)).toBe('Scene 1 · 1:12');
    expect(pinWords(null, null)).toBe('The whole design');
  });

  it('cleans what is typed, and holds it to 2,000 characters', () => {
    expect(cleanBody('  hello\r\nthere \u0007 ')).toEqual({ ok: true, body: 'hello\nthere' });
    expect(cleanBody('   ').ok).toBe(false);
    expect(cleanBody(42).ok).toBe(false);
    expect(cleanBody('x'.repeat(COMMENT_MAX)).ok).toBe(true);
    expect(cleanBody('x'.repeat(COMMENT_MAX + 1))).toEqual({ ok: false, message: 'A comment can be up to 2,000 characters.' });
  });

  it('gives each role what D-201’s table says', () => {
    expect(canEditTeamDesign('viewer', false)).toBe(false);
    expect(canEditTeamDesign('viewer', true)).toBe(true);
    expect(['owner', 'admin', 'editor'].every((r) => canEditTeamDesign(r as 'editor', false))).toBe(true);
    expect(canResolve('viewer', false)).toBe(false);
    expect(canResolve('viewer', true)).toBe(true);
    expect(canResolve('editor', false)).toBe(true);
    expect(canDeleteComment('editor', false)).toBe(false);
    expect(canDeleteComment('admin', false)).toBe(true);
    expect(canUnshare('editor', false)).toBe(false);
    expect(canUnshare(null, true)).toBe(true);
    expect(canUnshare('owner', false)).toBe(true);
  });

  it('makes and reads the studio address of a design and comment, and nothing else', () => {
    const link = designLink('https://studio.example.test/', 'owner1', 'proj-1', 'c-1');
    expect(link).toBe('https://studio.example.test/studio?design=owner1.proj-1&comment=c-1');
    expect(parseDesignLink(new URL(link).search)).toEqual({ ownerId: 'owner1', projectId: 'proj-1', commentId: 'c-1' });
    expect(parseDesignLink('?design=../x')).toBeNull();
    expect(parseDesignLink('?design=a.b&comment=<script>')).toEqual({ ownerId: 'a', projectId: 'b', commentId: null });
  });
});
