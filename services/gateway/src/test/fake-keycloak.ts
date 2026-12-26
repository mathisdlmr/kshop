import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

const REALM = '/realms/kshop';
const PUBLIC_URL = 'http://keycloak.example/realms/kshop'; // only the browser would use it
export const CUSTOMER = { sub: 'user-1', email: 'user@example.com' };
export const ADMIN = {
  sub: 'user-2',
  email: 'admin@example.com',
  realm_access: { roles: ['admin'] },
};

type Answer = (params: URLSearchParams, response: ServerResponse) => unknown;

// Signs tokens like Keycloak, and answers to the calls of the gateway.
export async function startKeycloak() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const { privateKey: otherKey } = await generateKeyPair('RS256');

  const token = (
    claims: object = CUSTOMER,
    { expiresIn = '5m', forged = false, iss = PUBLIC_URL, aud = 'gateway' } = {},
  ) =>
    new SignJWT({ iss, aud, ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: 'key' })
      .setExpirationTime(expiresIn)
      .sign(forged ? otherKey : privateKey);

  const calls: { endpoint: string; params: Record<string, string> }[] = [];
  const keycloak = {
    token,
    calls, // what the gateway asked for
    // Tests replace it to refuse or to break.
    answer: (async (_params, response) => {
      const tokens = { access_token: await token(), refresh_token: 'refresh-2' };
      response.end(JSON.stringify({ ...tokens, expires_in: 300, refresh_expires_in: 1800 }));
    }) as Answer,
    close: () => server.close(),
  };

  const server = createServer(async (request, response) => {
    const endpoint = request.url!.replace(`${REALM}/protocol/openid-connect/`, '');
    if (endpoint === 'certs') {
      const key = { ...(await exportJWK(publicKey)), kid: 'key', alg: 'RS256', use: 'sig' };
      return response.end(JSON.stringify({ keys: [key] }));
    }
    let body = '';
    for await (const chunk of request) body += chunk;
    const params = new URLSearchParams(body);
    calls.push({ endpoint, params: Object.fromEntries(params) });
    await keycloak.answer(params, response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const { port } = server.address() as AddressInfo;
  Object.assign(process.env, {
    KEYCLOAK_URL: PUBLIC_URL,
    KEYCLOAK_INTERNAL_URL: `http://127.0.0.1:${port}${REALM}`,
    KEYCLOAK_CLIENT_SECRET: 'secret',
    SHOP_URL: 'http://shop.example',
  });
  return keycloak;
}
