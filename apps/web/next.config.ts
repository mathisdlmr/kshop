import type { NextConfig } from 'next';

const config: NextConfig = {
  // For local use only. On the cluster, the Ingress sends /api to the gateway before Next.js
  // sees it, so the browser always talks to a single origin.
  async rewrites() {
    return [{ source: '/api/:path*', destination: 'http://localhost:4001/api/:path*' }];
  },
};

export default config;
