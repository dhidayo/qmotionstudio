import { describe, expect, it } from 'vitest';
import { sitePage } from './boot';

describe('which of the site’s pages an address is (D-188, D-231)', () => {
  it('knows each page of the site', () => {
    expect(sitePage('/')).toBe('home');
    expect(sitePage('/index.html')).toBe('home');
    expect(sitePage('/home')).toBe('portal');
    expect(sitePage('/pricing/')).toBe('pricing');
    expect(sitePage('/order')).toBe('order');
    expect(sitePage('/team')).toBe('team');
    expect(sitePage('/team/people')).toBe('team');
    expect(sitePage('/admin')).toBe('admin');
    expect(sitePage('/account')).toBe('account');
    expect(sitePage('/inbox')).toBe('inbox');
    expect(sitePage('/help')).toBe('help');
    expect(sitePage('/help/')).toBe('help');
  });

  it('calls any other address "Page not found", never the landing page', () => {
    for (const path of ['/nowhere', '/studoi', '/pricing/extra', '/admin/elsewhere', '/home/x', '/helpme']) {
      expect(sitePage(path), path).toBe('notfound');
    }
  });

  it('leaves unknown team sections to the team console, which says they are not found', () => {
    expect(sitePage('/team/nope')).toBe('team');
  });
});
