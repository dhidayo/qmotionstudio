/**
 * Where a buyer sends money (D-190), from the Worker's settings, never code.
 *
 * The owner puts the real bank details in the secret `PAYMENT_DETAILS`, as
 * JSON with one entry for each currency we take transfers in: pounds,
 * Canadian dollars, naira and US dollars. `.dev.vars.example` shows the shape
 * with placeholders. Until an entry is complete and has no placeholder left
 * in it, the order page and the emails say "Payment details will be sent to
 * you by email within one working day" instead, so a buyer never sees a
 * made-up account number.
 *
 * {
 *   "GBP": { "bankName": "…", "accountName": "…", "accountNumber": "…", "sortCode": "…" },
 *   "USD": { "bankName": "…", "accountName": "…", "iban": "…", "swift": "…" },
 *   …
 * }
 */

/** The currencies with an account of their own. Any other currency pays into the US dollar account. */
export const PAYMENT_CURRENCIES = ['GBP', 'CAD', 'NGN', 'USD'] as const;
export type PaymentCurrency = (typeof PAYMENT_CURRENCIES)[number];

export type BankDetails = {
  readonly bankName: string;
  readonly accountName: string;
  readonly accountNumber?: string;
  readonly iban?: string;
  readonly sortCode?: string;
  readonly swift?: string;
};

export type PaymentDetails = Readonly<Partial<Record<PaymentCurrency, BankDetails>>>;

/** What `.dev.vars.example` holds: the shape, with every value clearly a placeholder. */
export const PAYMENT_DETAILS_PLACEHOLDER: Readonly<Record<PaymentCurrency, Required<Pick<BankDetails, 'bankName' | 'accountName'>> & BankDetails>> = {
  GBP: { bankName: 'PLACEHOLDER_GBP_BANK_NAME', accountName: 'PLACEHOLDER_GBP_ACCOUNT_NAME', accountNumber: 'PLACEHOLDER_GBP_ACCOUNT_NUMBER', sortCode: 'PLACEHOLDER_GBP_SORT_CODE' },
  CAD: { bankName: 'PLACEHOLDER_CAD_BANK_NAME', accountName: 'PLACEHOLDER_CAD_ACCOUNT_NAME', accountNumber: 'PLACEHOLDER_CAD_ACCOUNT_NUMBER', swift: 'PLACEHOLDER_CAD_SWIFT' },
  NGN: { bankName: 'PLACEHOLDER_NGN_BANK_NAME', accountName: 'PLACEHOLDER_NGN_ACCOUNT_NAME', accountNumber: 'PLACEHOLDER_NGN_ACCOUNT_NUMBER', sortCode: 'PLACEHOLDER_NGN_SORT_CODE' },
  USD: { bankName: 'PLACEHOLDER_USD_BANK_NAME', accountName: 'PLACEHOLDER_USD_ACCOUNT_NAME', iban: 'PLACEHOLDER_USD_IBAN', swift: 'PLACEHOLDER_USD_SWIFT' },
};

/** Said instead of details that are missing or still placeholders. */
export const DETAILS_TO_FOLLOW = 'Payment details will be sent to you by email within one working day.';

const FIELDS = ['bankName', 'accountName', 'accountNumber', 'iban', 'sortCode', 'swift'] as const;

/** A value that is not real yet: empty, a placeholder, or the example shape's own words. */
export function isPlaceholder(value: string): boolean {
  const v = value.trim();
  return v === '' || /placeholder|changeme|example|^x+$|^0+$|^[-\s0]+$|[<>{}]/i.test(v);
}

/** One currency's details, when they are complete and real; otherwise null. */
function realDetails(value: unknown): BankDetails | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const field of FIELDS) {
    const text = v[field];
    if (text === undefined || text === null || text === '') continue;
    if (typeof text !== 'string' || text.length > 120 || isPlaceholder(text)) return null;
    out[field] = text.trim();
  }
  if (out['bankName'] === undefined || out['accountName'] === undefined) return null;
  if (out['accountNumber'] === undefined && out['iban'] === undefined) return null;
  if (out['sortCode'] === undefined && out['swift'] === undefined) return null;
  return out as BankDetails;
}

/**
 * The setting, read. Entries that are incomplete or still placeholders are
 * left out, so they read as "to follow". Throws only on text that is not
 * JSON at all, which the Worker's settings check reports (server/config.ts).
 */
export function parsePaymentDetails(text: string | undefined): PaymentDetails {
  if (text === undefined || text.trim() === '') return {};
  const parsed = JSON.parse(text) as unknown;
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('PAYMENT_DETAILS must be a JSON object, one entry a currency.');
  const out: Partial<Record<PaymentCurrency, BankDetails>> = {};
  for (const code of PAYMENT_CURRENCIES) {
    const details = realDetails((parsed as Record<string, unknown>)[code]);
    if (details !== null) out[code] = details;
  }
  return out;
}

/** The account a buyer paying in `currency` uses: their own currency's, or the US dollar one. */
export function paymentCurrencyFor(currency: string): PaymentCurrency {
  return (PAYMENT_CURRENCIES as readonly string[]).includes(currency) ? currency as PaymentCurrency : 'USD';
}

export type PaymentInstructions =
  | { readonly ready: true; readonly currency: PaymentCurrency; readonly details: BankDetails }
  | { readonly ready: false; readonly currency: PaymentCurrency; readonly message: string };

export function instructionsFor(currency: string, details: PaymentDetails): PaymentInstructions {
  const pay = paymentCurrencyFor(currency);
  const found = details[pay];
  return found === undefined ? { ready: false, currency: pay, message: DETAILS_TO_FOLLOW } : { ready: true, currency: pay, details: found };
}

/** The details as labelled lines, in the order a banking app asks for them. */
export function detailLines(details: BankDetails): { readonly label: string; readonly value: string }[] {
  const lines: { label: string; value: string }[] = [
    { label: 'Bank', value: details.bankName },
    { label: 'Account name', value: details.accountName },
  ];
  if (details.accountNumber !== undefined) lines.push({ label: 'Account number', value: details.accountNumber });
  if (details.iban !== undefined) lines.push({ label: 'IBAN', value: details.iban });
  if (details.sortCode !== undefined) lines.push({ label: 'Sort code', value: details.sortCode });
  if (details.swift !== undefined) lines.push({ label: 'SWIFT', value: details.swift });
  return lines;
}
