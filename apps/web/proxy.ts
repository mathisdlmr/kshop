import { type NextRequest, NextResponse } from 'next/server';

// Sends /api to the gateway, so that the browser talks to a single origin. On the cluster, the
// Ingress does it before Next.js sees the request.
export function proxy({ nextUrl }: NextRequest) {
  return NextResponse.rewrite(new URL(nextUrl.pathname + nextUrl.search, process.env.GATEWAY_URL));
}

export const config = { matcher: '/api/:path*' };
