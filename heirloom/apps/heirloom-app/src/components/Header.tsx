/* Heritage standalone. AGPL-3.0-only. */
import bookTree from '../../public/favicon.svg?raw';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { useTheme, type Preference } from '../lib/theme';
import { displayName } from '../lib/genealogy';
import type { TreePerson } from './tree2d/layout';
import { Portrait } from './tree2d/PersonCard';

const shape = {
  locate: 'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M12 1v5M12 18v5M1 12h5m12 0h5M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  timeline: 'M5 3v18M3 6h4m-4 6h4m-4 6h4M11 6h10M11 12h6M11 18h8',
  hint: 'M4 20c1-5 5-10 11-12M6 15C2 6 12 4 20 3c0 10-3 17-12 15',
  home: 'M3 10 12 3l9 7v10H3V10Zm6 10v-7h6v7',
  sources: 'M6 3h12v18H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM4 19a2 2 0 0 1 2-2h12M8 7h6M8 10h4',
  download: 'M12 3v12M7 10l5 5 5-5M4 16v4h16v-4',
  upload: 'M12 15V3M7 8l5-5 5 5M4 16v4h16v-4',
  code: 'M7 7l-5 5 5 5M17 7l5 5-5 5M14 4l-4 16',
  bookmark: 'M6 3h12v18l-6-4-6 4V3Z',
  guide: 'M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1v14',
  family: 'M8 4a3 3 0 1 0 0 6 3 3 0 1 0 0-6M2 20v-2a6 5 0 1 1 12 0v2M15 4a3 3 0 1 1 0 6M17 13q5 1 5 5v2',
  pedigree: 'M2 10h5v4H2zM16 3h6v4h-6zM16 17h6v4h-6zM7 12h4V5h5M11 12v7h5',
  places: 'M19 10c0 5-7 12-7 12S5 15 5 10a7 7 0 1 1 14 0ZM15 10a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
  connect: 'M3 5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M16 19a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M8 5h9a3.5 3.5 0 0 1 0 7H7a3.5 3.5 0 1 0 0 7h9',
  next: 'm9 5 7 7-7 7',
  user: 'M12 3a4 4 0 1 0 0 8 4 4 0 1 0 0-8M4 21v-2a8 6 0 0 1 16 0v2',
  plus: 'M5 12h14M12 5v14',
  revisions: 'M3 4v6h6M3 10a9 9 0 1 1 1 7M12 7v5l3 2',
  back: 'M10 5 4 11l6 6M4 11h10a6 6 0 0 1 6 6v2',
  check: 'M4 12l5 5L20 6',
  close: 'M6 6l12 12M6 18 18 6',
  expand: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  restore: 'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5',
  more: 'M4 12a.9.9 0 1 0 1.8 0 .9.9 0 1 0-1.8 0M11 12a.9.9 0 1 0 1.8 0 .9.9 0 1 0-1.8 0M18 12a.9.9 0 1 0 1.8 0 .9.9 0 1 0-1.8 0',
  tree: 'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4m-6 4v-4h12v4',
  light: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1M7.5 12a4.5 4.5 0 1 0 9 0 4.5 4.5 0 1 0-9 0',
  dark: 'M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12z',
  system: 'M3 4h18v13H3zM12 17v4M8 21h8',
  language: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20ZM2 12h20M12 2c5 5 5 15 0 20-5-5-5-15 0-20Z',
  left: 'M20 12H4m7-7-7 7 7 7',
  down: 'm6 9 6 6 6-6',
  menu: 'M3 6h18M3 12h18M3 18h18',
  fan: 'M3 17a9 9 0 1 1 18 0zM12 17V8M6 11l6 6 6-6',
  search: 'M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0M15 15l6 6',
};
export function Icon({ name }: { name: keyof typeof shape }) {
  return <svg className="family-icon" aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor"
    strokeWidth="1.75" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d={shape[name]} /></svg>;
}

// The mark and favicon use the same drawing. Pin its palette to the
// family's appearance setting, even when the OS theme is different.
function markURL(dark: boolean) {
  const image = bookTree.replace('<svg ', `<svg class="${dark ? 'dark' : 'light'}" `);
  return 'data:image/svg+xml,' + encodeURIComponent(image);
}

const dayMark = markURL(false);
const nightMark = markURL(true);

export function Mark() {
  const { dark } = useTheme();
  const src = dark ? nightMark : dayMark;
  useEffect(() => {
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (icon) icon.href = src;
  }, [src]);
  return <img src={src} alt="" width="36" height="36" />;
}

export function Header({ inTree, children, self, onSelf }: {
  inTree: boolean; children?: React.ReactNode; self?: TreePerson; onSelf?: () => void;
}) {
  const { lang, setLang, t } = useI18n();
  const { mode, choose } = useTheme();
  const { user, status, logout } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [signoutError, setSignoutError] = useState(false);
  const fr = lang === 'fr';
  const { key, pathname } = useLocation();
  useEffect(() => { dialog.current?.close(); }, [key]);
  const trees = fr ? 'Arbres familiaux' : 'Family trees';
  const modes = { light: fr ? 'Clair' : 'Light', system: fr ? 'Système' : 'System', dark: fr ? 'Sombre' : 'Dark' };
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const entry = status?.setupRequired ? '/signup' : '/login';
  async function signout() {
    if (signingOut) return;
    setSigningOut(true);
    setSignoutError(false);
    try {
      await logout();
      window.location.replace('/login');
    } catch {
      setSignoutError(true);
      setSigningOut(false);
    }
  }

  return (
    <header className="family-header">
      <div>
        {inTree ? children : <Link to={user ? '/trees' : '/'} className="family-brand"><Mark />Heritage</Link>}
        <nav aria-label={fr ? 'Navigation principale' : 'Main navigation'}>
          {!user && pathname !== entry && <Link to={entry}>{status?.setupRequired ? t('createInstance') : t('login')}</Link>}
          <button type="button" className="family-menu" aria-label={fr ? 'Ouvrir le menu' : 'Open menu'}
            title={fr ? 'Compte et apparence' : 'Account and appearance'} aria-haspopup="dialog"
            onClick={event => { event.currentTarget.focus({ preventScroll: true }); dialog.current?.showModal(); }}>
            {self ? <Portrait key={self.id} person={self} /> : <Icon name="user" />}
            <Icon name="down" />
          </button>
        </nav>
      </div>
      <dialog className="family-search family-account" ref={dialog} aria-labelledby="main-menu"
        onClick={e => { if (e.target === dialog.current) dialog.current.close(); }}>
        <div>
          <div className="family-row"><h2 id="main-menu">Heritage</h2>
            <button type="button" aria-label={t('close')} onClick={() => dialog.current?.close()}><Icon name="close" /></button>
          </div>
          <div className="family-results" onClick={e => { if ((e.target as Element).closest('a')) dialog.current?.close(); }}>
            {self && onSelf && <button type="button" className="my-profile"
              onClick={() => { dialog.current?.close(); onSelf(); }}>
              <Portrait person={self} />
              <span><strong>{displayName(self)}</strong><small>{fr ? 'Mon profil' : 'My profile'}</small></span>
              <Icon name="next" />
            </button>}
            {user && <Link to="/trees"><Icon name="tree" />{trees}</Link>}
            {user && <Link to="/account"><Icon name="user" />{fr ? 'Compte' : 'Account'}</Link>}
            {user?.role === 'ADMIN' && <Link to="/administration"><Icon name="family" />{fr ? 'Personnes et accès' : 'People & access'}</Link>}
            <label className="family-mode">
              <Icon name={mode} />{fr ? 'Apparence' : 'Appearance'}<span aria-hidden="true">{modes[mode]}</span><Icon name="down" />
              <select aria-label={fr ? 'Apparence' : 'Appearance'} value={mode}
                onChange={e => choose(e.currentTarget.value as Preference)}>
                {(['light','system','dark'] as const).map(value => <option key={value} value={value}>{modes[value]}</option>)}
              </select>
            </label>
            <label className="family-mode">
              <Icon name="language" />{fr ? 'Langue' : 'Language'}<span aria-hidden="true">{fr ? 'Français' : 'English'}</span><Icon name="down" />
              <select aria-label={fr ? 'Langue' : 'Language'} value={lang}
                onChange={event => setLang(event.currentTarget.value === 'fr' ? 'fr' : 'en')}>
                <option value="en" lang="en">English</option>
                <option value="fr" lang="fr">Français</option>
              </select>
            </label>
            {user && <button type="button" className="heirloom-signout" disabled={signingOut} onClick={() => void signout()}>
              {signingOut ? t('submitting') : fr ? 'Déconnexion' : 'Sign out'}
            </button>}
            {signoutError && <p role="alert" className="px-2 py-1 text-sm text-red-700 dark:text-red-300">
              {fr ? 'Déconnexion impossible. Réessayez.' : 'Could not sign out. Try again.'}
            </p>}
          </div>
        </div>
      </dialog>
    </header>
  );
}
