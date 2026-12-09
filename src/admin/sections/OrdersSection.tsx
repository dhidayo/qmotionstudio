import { PageTitle } from '../ui';

/** Orders (D-189): a place for D-190's orders. Nothing is shown until there are real ones. */
export function OrdersSection(): React.JSX.Element {
  return (
    <>
      <PageTitle>Orders</PageTitle>
      <section className="adm-panel" data-orders-placeholder>
        <h2 className="adm-h2">Orders arrive with D-190</h2>
        <p className="adm-note">
          Checkout, payments and invoices come in the next piece of work. Paid plans and custom quotes will be listed here then.
          Until then, change a plan by hand under Users, and save custom quotes in the calculator.
        </p>
      </section>
    </>
  );
}
