import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="wrap message">
      <h1>Cette page n’existe pas</h1>
      <Link className="btn" href="/cards">
        Voir les cartes
      </Link>
    </div>
  );
}
