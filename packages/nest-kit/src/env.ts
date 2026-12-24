// Reads a variable that must be set, so that a service stops at startup if it is missing.
export function env(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

export function envNumber(name: string) {
  const value = Number(env(name));
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} is "${env(name)}", it must be a positive number`);
  }
  return value;
}
