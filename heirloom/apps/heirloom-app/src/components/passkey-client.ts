// Added 2026-12-29. AGPL-3.0-only.
export const accountButtonClass =
  'min-h-10 rounded-xl border border-stone-300 px-3.5 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--sand)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--teal)] disabled:cursor-not-allowed disabled:opacity-50 dark:border-stone-600';

export class PasskeyRequestError extends Error {
  constructor(public readonly status: number) {
    super('Passkey request failed');
  }
}

export async function passkeyRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api/auth/passkeys' + path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  if (!response.ok) throw new PasskeyRequestError(response.status);
  return response.json() as Promise<T>;
}

export function postPasskey<T>(path: string, body: unknown): Promise<T> {
  return passkeyRequest<T>(path, { method: 'POST', body: JSON.stringify(body) });
}
