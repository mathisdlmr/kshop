import type { NextConfig } from 'next';

const config: NextConfig = {
  // Gathers what the server needs in .next/standalone, for the image (see Dockerfile).
  output: 'standalone',
};

export default config;
