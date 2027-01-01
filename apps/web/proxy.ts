import { type NextRequest, NextResponse } from 'next/server';

// Runs before Next.js answers.
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // Sends /api to the gateway, so that the browser talks to a single origin. On the cluster, the
  // Ingress does it before Next.js sees the request.
  if (pathname.startsWith('/api/')) {
    return NextResponse.rewrite(new URL(pathname + search, process.env.GATEWAY_URL));
  }

  const response = NextResponse.next();
  // The access token lives 5 minutes. The gateway gives a new one, but a page cannot pass it on to
  // the browser: only this file can.
  if (request.cookies.has('refresh_token') && !request.cookies.has('access_token')) {
    for (const cookie of await renewSession(request)) response.headers.append('set-cookie', cookie);
  }
  return response;
}

async function renewSession(request: NextRequest) {
  try {
    const answer = await fetch(`${process.env.GATEWAY_URL}/api/auth/me`, {
      headers: { cookie: request.headers.get('cookie')! },
      signal: AbortSignal.timeout(5_000),
    });
    return answer.headers.getSetCookie(); // empty cookies if the session is over
  } catch (error) {
    console.warn('session not renewed:', error);
    return [];
  }
}

// Every page, and /api.
export const config = {
  matcher: [
    '/',
    '/admin',
    '/auctions/:path*',
    '/cards',
    '/cart',
    '/collection/:path*',
    '/orders',
    '/products/:path*',
    '/api/:path*',
  ],
};
