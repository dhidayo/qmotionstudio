/**
 * An intersection observer looks again once what holds its target has moved
 * into place (D-179).
 *
 * A sheet rises into place as it opens, carrying its cards and tiles with it.
 * The observer's first look can be taken while the sheet is still below the
 * screen, and a transform run by the compositor does not always bring it a
 * second one: the cards on screen stayed still where they should play. So
 * when a `transform` transition ends on anything that contains the target,
 * the target is observed afresh, which reports where it is now.
 *
 * Returns the cleanup, to call beside `observer.disconnect()`.
 */
export function lookAgainWhenSettled(observer: IntersectionObserver, target: Element): () => void {
  const settled = (event: TransitionEvent): void => {
    if (event.propertyName !== 'transform' || !(event.target instanceof Node) || !event.target.contains(target)) return;
    observer.unobserve(target);
    observer.observe(target);
  };
  document.addEventListener('transitionend', settled);
  return () => { document.removeEventListener('transitionend', settled); };
}
