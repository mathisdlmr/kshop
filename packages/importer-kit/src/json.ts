// Some sites refuse the requests of a program that does not say its name.
export const USER_AGENT = 'card-importer/1.0';

export async function getJson<T>(url: string): Promise<T> {
  const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json' };
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}
