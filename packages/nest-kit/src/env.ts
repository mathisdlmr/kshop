// Reads a variable that must be set, so that a service stops at startup if it is missing.
export function env(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
