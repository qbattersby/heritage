/* Decorative, bundled photographs. These do not describe a person's history.
   Morning tree by Simon Wilkes, Loch Shiel by Dianne Hines. Unsplash License.
   https://unsplash.com/photos/py3Uw1QbK6A and https://unsplash.com/photos/NRByNPrwbT0 */
import morning from './morning-tree.webp';
import loch from './loch-shiel.webp';
import morningSmall from './morning-tree-compact.webp';
import lochSmall from './loch-shiel-compact.webp';

export function Landscape({ reference }: { reference: boolean }) {
  const [compact, wide] = reference ? [lochSmall, loch] : [morningSmall, morning];
  return <img className="heritage-landscape" data-loch={reference || undefined} alt=""
    src={compact} srcSet={compact + ' 1100w, ' + wide + ' 1800w'} sizes="(max-width: 810px) 100vw, 52vw"
    decoding="async" draggable={false} />;
}
