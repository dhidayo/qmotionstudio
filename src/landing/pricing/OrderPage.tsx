import { useEffect, useMemo, useState } from 'react';
import { normaliseReference } from '@/orders/order';
import type { PublicOrder, PublicPayment } from '@/orders/api';
import { Footer } from '../Landing';
import { OrderConfirmation } from './OrderConfirmation';
import { OrderForm } from './OrderForm';
import { OrderNotFound } from './OrderNotFound';
import '../landing.css';
import './pricing.css';
import './order.css';
import { BRAND } from '@/brand';
import { SiteHeader } from './SiteHeader';

/**
 * `/order` (D-190): the order form, and once an order is placed, its
 * confirmation at `/order?ref=QMS-7K4P2`.
 *
 * Orders are by hand until a payment gateway exists: the buyer chooses a
 * plan, agrees to the terms, and gets a reference and how to pay by bank
 * transfer; an admin marks the order paid in the console, which starts the
 * plan. Ordering needs an account, so a signed-out buyer signs in first and
 * keeps every choice. The server works the price out again and never takes
 * the page's figure.
 */
export function OrderPage(): React.JSX.Element {
  const asked = useMemo(() => new URLSearchParams(location.search).get('ref'), []);
  const initialRef = useMemo(() => normaliseReference(asked ?? ''), [asked]);
  const [placed, setPlaced] = useState<{ order: PublicOrder; payment: PublicPayment } | null>(null);
  const reference = placed?.order.reference ?? initialRef;

  useEffect(() => {
    document.title = reference === null ? `Order · ${BRAND.name}` : `Order ${reference} · ${BRAND.name}`;
  }, [reference]);

  return (
    <div className="lp pr" data-order-page>
      <a href="#main" className="lp-skip">Skip to content</a>
      <SiteHeader page="order" />
      <main id="main" tabIndex={-1}>
        {/* A reference that is not one at all is not found (D-231), never the order form under its address. */}
        {reference === null && asked !== null && asked.trim() !== ''
          ? <OrderNotFound reference={asked.trim().slice(0, 40)} />
          : reference === null
          ? (
            <OrderForm
              onPlaced={(result) => {
                history.replaceState(history.state, '', `/order?ref=${encodeURIComponent(result.order.reference)}`);
                setPlaced(result);
                window.scrollTo({ top: 0 });
              }}
            />
          )
          : <OrderConfirmation reference={reference} known={placed} />}
      </main>
      <Footer page="order" />
    </div>
  );
}
