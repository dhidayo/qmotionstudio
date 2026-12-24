import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchPlans, type PlansPayload } from '@/plans/api';
import { DEFAULT_CATALOGUE, type Billing } from '@/plans/catalogue';
import { BASE_CURRENCY, availableCurrencies, currencyFromLocales, rateFor } from '@/plans/currency';
import { rememberBilling, rememberCurrency, rememberedBilling, rememberedCurrency } from '@/plans/preferences';

/**
 * The pricing pages' shared state (D-188): the catalogue and today's rates
 * from the server, and the visitor's currency and billing, remembered in
 * this browser. Until the server answers, and wherever it cannot, the
 * default prices in US dollars.
 */
export type PlansState = {
  readonly payload: PlansPayload;
  readonly loaded: boolean;
  /** The currency prices are shown in: the chosen one when today's rates can price it, US dollars otherwise. */
  readonly currency: string;
  readonly setCurrency: (code: string) => void;
  readonly billing: Billing;
  readonly setBilling: (billing: Billing) => void;
};

/** How long this page keeps the price list it fetched: going between Pricing and the order form asks once. */
export const PLANS_KEEP_MS = 5 * 60_000;
let kept: { readonly at: number; readonly payload: Promise<PlansPayload> } | null = null;

/** The price list, fetched at most once in `PLANS_KEEP_MS`. A fallback answer (the server could not be reached) is never kept. */
export function sharedPlans(now = Date.now()): Promise<PlansPayload> {
  if (kept !== null && now - kept.at < PLANS_KEEP_MS) return kept.payload;
  const payload = fetchPlans();
  const entry = { at: now, payload };
  kept = entry;
  void payload.then((next) => { if (next.rates === null && kept === entry) kept = null; });
  return payload;
}

/** For tests: forget the kept price list. */
export function forgetPlans(): void {
  kept = null;
}

export function usePlans(): PlansState {
  const [payload, setPayload] = useState<PlansPayload>({ catalogue: DEFAULT_CATALOGUE, rates: null, ratesStale: false });
  const [loaded, setLoaded] = useState(false);
  const [chosen, setChosen] = useState<string | null>(() => rememberedCurrency());
  const [billing, setBillingState] = useState<Billing>(() => rememberedBilling() ?? 'monthly');

  useEffect(() => {
    let alive = true;
    void sharedPlans().then((next) => {
      if (!alive) return;
      setPayload(next);
      setLoaded(true);
    });
    return () => { alive = false; };
  }, []);

  const currency = useMemo(() => {
    const wanted = chosen ?? currencyFromLocales(navigator.languages.length > 0 ? navigator.languages : [navigator.language], payload.rates);
    const offered = availableCurrencies(payload.rates).some((c) => c.code === wanted);
    return offered && rateFor(payload.rates, wanted) !== null ? wanted : BASE_CURRENCY;
  }, [chosen, payload.rates]);

  const setCurrency = useCallback((code: string) => {
    setChosen(code);
    rememberCurrency(code);
  }, []);

  const setBilling = useCallback((next: Billing) => {
    setBillingState(next);
    rememberBilling(next);
  }, []);

  return { payload, loaded, currency, setCurrency, billing, setBilling };
}

/** Where an order button goes: the order form (D-190), with the choice in the address. */
export function orderHref(choice: { readonly plan: 'pro' | 'team'; readonly billing: Billing; readonly currency: string; readonly seats?: number; readonly custom?: boolean }): string {
  const params = new URLSearchParams({ plan: choice.plan, billing: choice.billing, currency: choice.currency });
  if (choice.seats !== undefined) params.set('seats', String(choice.seats));
  if (choice.custom === true) params.set('custom', '1');
  return `/order?${params.toString()}`;
}
