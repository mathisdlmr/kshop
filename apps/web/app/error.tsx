'use client'; // Required by Next.js for this file.

export default function ErrorPage() {
  return (
    <div className="wrap message">
      <h1>La boutique ne répond pas</h1>
      <p>Réessayez dans un instant.</p>
      {/* A plain link reloads the whole page. */}
      <a className="btn" href="">
        Réessayer
      </a>
    </div>
  );
}
