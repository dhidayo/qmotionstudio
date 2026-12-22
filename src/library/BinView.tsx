/**
 * The Bin's place in the library (D-219), until the Bin itself (2.3)
 * replaces this file.
 */
export default function BinView(): React.JSX.Element {
  return (
    <div className="hm-empty lib-empty" data-library-bin>
      <p className="lib-empty-title">The Bin is coming soon</p>
      <p className="hm-quiet">Designs you move to the Bin will wait here for a while, so you can bring them back.</p>
    </div>
  );
}
