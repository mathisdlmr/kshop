'use client'; // Runs in the browser: it remembers the first images.

import { useState } from 'react';

// The cards of the banner. The server chooses others each time it renders the page, and it does so
// every 1.5 seconds while an order is in progress (AutoRefresh): keep those of the first time.
export function Fan({ images }: { images: string[] }) {
  const [kept] = useState(images);
  return (
    <div className="fan">
      {kept.map((image, index) => (
        <img key={index} src={image} width="600" height="825" alt="" />
      ))}
    </div>
  );
}
