import { Icon } from './icon';

export function Stock({ available }: { available: number }) {
  if (available === 0) {
    return (
      <span className="stock out">
        <Icon name="cross" />
        Épuisée
      </span>
    );
  }
  if (available === 1) {
    return (
      <span className="stock low">
        <Icon name="low" />
        Dernier exemplaire
      </span>
    );
  }
  return (
    <span className="stock">
      <Icon name="check" />
      {available} en stock
    </span>
  );
}
