// Goes through the real pages of Keycloak, as a browser would. Returns the cookies to send to the
// shop. The accounts that exist are those of deploy/local/keycloak-users.json.
export function login(shop: string, email: string, password: string) {
  return enter(shop, email, password, false);
}

export function register(shop: string, email: string, password: string) {
  return enter(shop, email, password, true);
}

async function enter(shop: string, email: string, password: string, isNew: boolean) {
  // The shop and Keycloak are both on localhost, and cookies ignore the port: one list is enough.
  const cookies = new Map<string, string>();

  const toKeycloak = await visit(`${shop}/auth/login`);
  let page = await visit(toKeycloak.headers.get('location')!);
  const form = new URLSearchParams({ username: email, password });
  if (isNew) {
    page = await visit(await findUrl(page, /href="([^"]+\/registration[^"]+)"/));
    form.set('password-confirm', password);
    form.set('email', email);
    form.set('firstName', 'Test');
    form.set('lastName', 'Test');
  }
  const toShop = await visit(await findUrl(page, /action="([^"]+)"/), form);
  const callback = toShop.headers.get('location');
  if (!callback) throw new Error(`Keycloak refused ${email}, HTTP ${toShop.status}`);
  await visit(callback);
  if (!cookies.has('access_token')) throw new Error(`the shop refused ${email}`);
  return header();

  async function visit(url: string, body?: URLSearchParams) {
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { cookie: header() },
      body,
      redirect: 'manual', // fetch would lose the cookies
      signal: AbortSignal.timeout(10_000),
    });
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
    return response;
  }

  async function findUrl(page: Response, pattern: RegExp) {
    const found = pattern.exec(await page.text())?.[1];
    if (!found) throw new Error(`${pattern} not found in the page, HTTP ${page.status}`);
    return new URL(found.replaceAll('&amp;', '&'), page.url).href;
  }

  function header() {
    return [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
}

// With the administrator of docker-compose.yaml.
export async function deleteAccount(email: string) {
  const keycloak = 'http://localhost:8081';
  const { access_token } = await call(`${keycloak}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: 'kshop',
      password: 'kshop',
    }),
  }).then((response) => response.json());
  const headers = { authorization: `Bearer ${access_token}` };
  const users = `${keycloak}/admin/realms/kshop/users`;
  const found = await call(`${users}?exact=true&email=${email}`, { headers });
  for (const { id } of await found.json()) {
    await call(`${users}/${id}`, { method: 'DELETE', headers });
  }

  async function call(url: string, init: RequestInit) {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${url}: HTTP ${response.status}`);
    return response;
  }
}
