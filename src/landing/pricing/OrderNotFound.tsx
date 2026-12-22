/**
 * An order reference this account does not have, or one that is not a
 * reference at all (D-231): said plainly as "not found", with the ways on,
 * rather than an empty "Your order" or the order form under the wrong address.
 */
export function OrderNotFound({ reference }: { readonly reference: string }): React.JSX.Element {
  return (
    <section className="lp-wrap pr-hero of" aria-labelledby="order-title" data-order-confirmation="not-found">
      <p className="lp-eyebrow">Order {reference}</p>
      <h1 id="order-title" className="lp-display lp-display--sm">Order not found</h1>
      <p className="lp-lede">
        There is no order with that reference on this account. Check the reference in your email, or sign in with the
        account that placed the order.
      </p>
      <div className="lp-actions">
        <a href="/pricing" className="ui-btn ui-btn--primary lp-cta" data-order-not-found="pricing">Pricing</a>
        <a href="/home" className="ui-btn ui-btn--secondary lp-cta" data-order-not-found="home">Home</a>
      </div>
    </section>
  );
}
