/**
 * In-memory-only client session token holder for Server Demo / Email-Password auth.
 * Strictly avoids localStorage and sessionStorage to protect Bearer tokens from XSS persistence.
 */

let inMemoryBearerToken: string | null = null;

export function setInMemorySessionToken(token: string | null): void {
  inMemoryBearerToken = token;
}

export function getInMemorySessionToken(): string | null {
  return inMemoryBearerToken;
}

export function clearInMemorySessionToken(): void {
  inMemoryBearerToken = null;
}

export function isServerSessionActive(): boolean {
  return Boolean(inMemoryBearerToken);
}
