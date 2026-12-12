import { describe, expect, it } from 'vitest';
import { SECURITY_CHECK, SECURITY_CHECK_MESSAGE, answerProblem, explain, thrownProblem } from './api';

const ORIGIN = 'https://stovida.example.test';
const json = { ok: true, status: 200, contentType: 'application/json; charset=utf-8', redirected: false, url: `${ORIGIN}/api/auth/get-session` };

describe('an answer that is not the account service’s own (D-204)', () => {
  it('accepts the service’s JSON, refusals included', () => {
    expect(answerProblem(json, ORIGIN)).toBeNull();
    expect(answerProblem({ ...json, ok: false, status: 400 }, ORIGIN)).toBeNull();
  });

  it('calls a page that is not JSON the security check', () => {
    expect(answerProblem({ ...json, contentType: 'text/html' }, ORIGIN)).toEqual({ status: 200, code: SECURITY_CHECK });
    expect(answerProblem({ ...json, ok: false, status: 403, contentType: 'text/html' }, ORIGIN)).toEqual({ status: 403, code: SECURITY_CHECK });
    expect(answerProblem({ ...json, contentType: '' }, ORIGIN)?.code).toBe(SECURITY_CHECK);
  });

  it('calls a redirect away from this site the security check, even when it answers JSON', () => {
    const away = { ...json, redirected: true, url: 'https://login.example.test/cdn-cgi/access/login' };
    expect(answerProblem(away, ORIGIN)).toEqual({ status: 0, code: SECURITY_CHECK });
    expect(answerProblem({ ...json, url: 'not a url' }, ORIGIN)?.code).toBe(SECURITY_CHECK);
    expect(answerProblem({ ...json, status: 0, ok: false, url: '' }, ORIGIN)?.code).toBe(SECURITY_CHECK);
  });

  it('in development, says no service is running when Vite answers with its page', () => {
    expect(answerProblem({ ...json, contentType: 'text/html' }, ORIGIN, true)).toEqual({ status: 503, code: 'UNREACHABLE' });
    // A redirect is still the security check.
    expect(answerProblem({ ...json, contentType: 'text/html', redirected: true }, ORIGIN, true)?.code).toBe(SECURITY_CHECK);
  });

  it('tells a request that threw while online from one made offline', () => {
    expect(thrownProblem(true)).toEqual({ status: 0, code: SECURITY_CHECK });
    expect(thrownProblem(false)).toEqual({ status: 0, code: 'OFFLINE' });
  });

  it('says to reload the page for the security check', () => {
    expect(SECURITY_CHECK_MESSAGE).toBe("The site's security check needs refreshing. Reload the page, then try again.");
    expect(explain(0, SECURITY_CHECK)).toBe(SECURITY_CHECK_MESSAGE);
    expect(explain(403, SECURITY_CHECK)).toBe(SECURITY_CHECK_MESSAGE);
    expect(explain(0, '')).toBe('We could not reach the account service. Try again in a moment.');
  });
});
