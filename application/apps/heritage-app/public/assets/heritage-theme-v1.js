/* Modified 2026-12-26 for the private family browser. AGPL-3.0-only. */
// Synchronous and same-origin so the browser paints the saved palette before React loads.
(() => {
  let mode;
  try {
    mode = localStorage.getItem('heritage-theme');
    if (mode === null) mode = localStorage.getItem('heirloom-theme');
  } catch {}
  if (mode !== 'system' && mode !== 'dark') mode = 'light';
  const dark = mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  const root = document.documentElement;
  root.dataset.preference = mode;
  root.classList.toggle('dark', dark);
  document.querySelector('meta[name=theme-color]').content = dark ? '#111a26' : '#f8f5ef';
})();
