/**
 * A visitor's own choices on the pricing page (D-188), kept in this browser
 * only. Storage can be refused (a private window), so every read and write
 * is guarded and the page works without it.
 */

const CURRENCY_KEY = 'ms.currency';
const BILLING_KEY = 'ms.billing';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered this time; the choice still holds on this page.
  }
}

export function rememberedCurrency(): string | null {
  const code = read(CURRENCY_KEY);
  return code !== null && /^[A-Z]{3}$/.test(code) ? code : null;
}

export function rememberCurrency(code: string): void {
  write(CURRENCY_KEY, code);
}

export function rememberedBilling(): 'monthly' | 'yearly' | null {
  const billing = read(BILLING_KEY);
  return billing === 'monthly' || billing === 'yearly' ? billing : null;
}

export function rememberBilling(billing: 'monthly' | 'yearly'): void {
  write(BILLING_KEY, billing);
}
