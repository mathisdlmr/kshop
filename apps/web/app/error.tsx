'use client'; // Required by Next.js for this file.

import { useEffect } from 'react';

export default function ErrorPage() {
  // The failure is often short: try again without waiting for a click.
  useEffect(() => {
    const timer = setTimeout(() => location.reload(), 5_000);
    return () => clearTimeout(timer);
  }, []);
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
