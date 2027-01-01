const languages = document.getElementById('languages');
const mark = document.getElementById('mark');
const offline = location.protocol === 'file:';
const icon = document.createElement('link');
mark.src = offline ? '../application/apps/heritage-app/public/favicon.svg' : '/favicon.svg';
mark.hidden = false;
icon.rel = 'icon';
icon.href = mark.src;
document.head.append(icon);

const system = matchMedia('(prefers-color-scheme: dark)');
function palette() {
  let theme = 'system';
  try {
    const stored = localStorage.getItem('heritage-theme');
    theme = stored !== null ? stored || 'system' : localStorage.getItem('heirloom-theme') || 'system';
  } catch { /* File URLs can block storage. */ }
  document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'system' && system.matches));
}
palette();
system.addEventListener('change', palette);

function setLanguage() {
  const fr = location.hash === '#fr' || (location.hash !== '#en' && navigator.language.startsWith('fr'));
  const lang = fr ? 'fr' : 'en';
  document.documentElement.lang = lang;
  languages.setAttribute('aria-label', fr ? 'Langue' : 'Language');
  for (const link of languages.querySelectorAll('a')) {
    if (link.lang === lang) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  }
  for (const lesson of document.querySelectorAll('article')) {
    lesson.hidden = lesson.lang !== lang;
    lesson.querySelector('.action').hidden = offline;
    if (!lesson.hidden) document.title = lesson.querySelector('h1').textContent + ' · Heritage';
  }
}

languages.hidden = false;
window.addEventListener('hashchange', setLanguage);
setLanguage();
