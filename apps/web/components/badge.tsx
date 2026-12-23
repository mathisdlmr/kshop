import type { Product } from '../lib/api';
import { getBadge, getTheme } from '../lib/theme';

const SHAPES = {
  circle: <circle cx="6" cy="6" r="4.5" />,
  diamond: <path d="M6 0l5 6-5 6-5-6z" />,
  star: <path d="M6 .3l1.7 3.7 4 .5-3 2.7.8 4L6 9.2l-3.5 2 .8-4-3-2.7 4-.5z" />,
};

export async function Badge({ product }: { product: Product }) {
  const badge = getBadge(await getTheme(), product.attributes);
  if (!badge) return null;
  return (
    <span className={`badge ${badge.tone}`}>
      <svg viewBox="0 0 12 12" aria-hidden="true">
        {SHAPES[badge.shape]}
      </svg>
      {badge.label}
    </span>
  );
}
