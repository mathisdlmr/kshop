import { status } from '@grpc/grpc-js';
import { env } from '@kshop/nest-kit';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const CLIENT_ID = 'gateway';
const TIMEOUT_MS = 3_000; // less than the 5 seconds that web gives to the gateway

export interface Tokens {
  access_token: string; // proves who the user is, for 5 minutes
  expires_in: number; // seconds
  refresh_token: string; // gives new tokens, as long as the session lasts
  refresh_expires_in: number;
}

export interface User {
  id: string;
  email: string;
  isAdmin: boolean;
}

// Every call to Keycloak. The login itself is explained in the README.
@Injectable()
export class Keycloak {
  // The address for the browser, also written in every token.
  private readonly publicUrl = env('KEYCLOAK_URL');
  // The same server, as the gateway reaches it.
  private readonly internalUrl = `${env('KEYCLOAK_INTERNAL_URL')}/protocol/openid-connect`;
  private readonly secret = env('KEYCLOAK_CLIENT_SECRET');
  private readonly callbackUrl = `${env('SHOP_URL')}/api/auth/callback`;
  // Downloaded at the first use, and again when a token has an unknown key: checking a token does
  // not need Keycloak.
  private readonly publicKeys = createRemoteJWKSet(new URL(`${this.internalUrl}/certs`), {
    timeoutDuration: TIMEOUT_MS,
    cacheMaxAge: Infinity,
  });

  loginUrl(state: string, codeChallenge: string) {
    const query = new URLSearchParams({
      client_id: CLIENT_ID,
      response_type: 'code',
      scope: 'openid',
      redirect_uri: this.callbackUrl,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    return `${this.publicUrl}/protocol/openid-connect/auth?${query}`;
  }

  async exchangeCode(code: string, codeVerifier: string): Promise<Tokens> {
    const response = await this.post('token', {
      grant_type: 'authorization_code',
      code,
      code_verifier: codeVerifier,
      redirect_uri: this.callbackUrl,
    });
    return (await response.json()) as Tokens;
  }

  async refresh(refreshToken: string): Promise<Tokens> {
    const response = await this.post('token', {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    return (await response.json()) as Tokens;
  }

  async endSession(refreshToken: string) {
    await this.post('logout', { refresh_token: refreshToken });
  }

  // Fails if the token was not signed by Keycloak, was made for something else, or has expired.
  async verify(accessToken: string): Promise<User> {
    const { payload } = await jwtVerify(accessToken, this.publicKeys, {
      issuer: this.publicUrl,
      audience: CLIENT_ID,
      algorithms: ['RS256'],
      requiredClaims: ['sub', 'email', 'exp'],
    });
    const { sub, email, realm_access } = payload as {
      sub: string;
      email: string;
      realm_access?: { roles: string[] };
    };
    return { id: sub, email, isAdmin: realm_access?.roles.includes('admin') ?? false };
  }

  private async post(endpoint: string, params: Record<string, string>) {
    const url = `${this.internalUrl}/${endpoint}`;
    const response = await fetch(url, {
      method: 'POST',
      body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: this.secret, ...params }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch((error) => {
      throw unavailable(`POST ${url}: ${error.cause ?? error}`);
    });
    if (response.ok) return response;

    const reason = `POST ${url}: HTTP ${response.status} ${await response.text()}`;
    if (response.status >= 500) throw unavailable(reason);
    // The code or the refresh token is too old, or was already used.
    if (reason.includes('"invalid_grant"')) throw new UnauthorizedException('log in again');
    throw new Error(reason); // our settings are wrong
  }
}

// ErrorFilter turns it into a 503, as when a service is down.
function unavailable(message: string) {
  return Object.assign(new Error(message), { code: status.UNAVAILABLE });
}
