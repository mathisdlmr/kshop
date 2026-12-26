// Logs in through the real page of Keycloak, as a browser would. Returns the cookies to send to the
// shop. The accounts are those of deploy/local/keycloak-realm.json.
export async function login(shop: string, email: string, password: string) {
  // The shop and Keycloak are both on localhost, and cookies ignore the port: one list is enough.
  const cookies = new Map<string, string>();

  const toKeycloak = await visit(`${shop}/auth/login`);
  const page = await visit(toKeycloak.headers.get('location')!);
  const action = /action="([^"]+)"/.exec(await page.text())?.[1];
  if (!action) throw new Error(`no login form, HTTP ${page.status}`);

  const form = new URLSearchParams({ username: email, password });
  const toShop = await visit(action.replaceAll('&amp;', '&'), form);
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

  function header() {
    return [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
}
