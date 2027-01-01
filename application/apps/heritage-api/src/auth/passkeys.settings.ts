// Added 2026-12-29. AGPL-3.0-only.
export function passkeySettings() {
  if ((process.env.HERITAGE_MODE ?? process.env.HEIRLOOM_MODE) !== 'standalone' ||
      process.env.HERITAGE_PASSKEYS === 'off') return;
  const configured = process.env.FRONTEND_URL;
  if (!configured) return;
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    return;
  }
  if (configured !== url.origin) return;
  const secure = url.protocol === 'https:';
  if (!secure && !(url.protocol === 'http:' && url.hostname === 'localhost' && url.port)) return;
  return { origin: url.origin, rpID: url.hostname, secure };
}

export type PasskeySettings = NonNullable<ReturnType<typeof passkeySettings>>;
