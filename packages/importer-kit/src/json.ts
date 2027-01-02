// Some sites refuse the requests of a program that does not say its name.
export const USER_AGENT = 'card-importer/1.0';

// With a body, it is sent in a POST: some sources search this way.
export async function getJson<T>(url: string, body?: object): Promise<T> {
  const method = body ? 'POST' : 'GET';
  const response = await fetch(url, {
    method,
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`${method} ${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}
