/* Heirloom Family, 2026-12-28. AGPL-3.0-only. */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
import { normalize } from './directory';
import { GuideCover, GuidePractice } from './GuidePractice';
import { guideTopics, type Chapter } from './guideTopics';
import type { TreeAccess } from './TreeIdentity';
import './guide.css';

function text(value: string) {
  return value.split('**').map((part, i) => i % 2 ? <strong key={i}>{part}</strong> : part);
}

// Ignore conversational filler so “How do I add a relative?” and
// “Comment ajouter un proche ?” match the same topics as the short labels.
const filler = new Set(('a an are can do does for how i in is my of on the to what where ' +
  'au aux ce comment dans de des du en je la le les ma mes mon ou pour qu sur un une').split(' '));

function Context({ view, fr, canEdit }: { view?: string; fr: boolean; canEdit: boolean }) {
  const tips: Record<string, string> = fr ? {
    family: '**Famille** regroupe les proches. Sélectionnez une personne pour l’examiner, puis choisissez **Centrer** pour suivre sa branche.',
    tree: 'Dans **Arbre**, faites glisser un espace vide. **Tout** affiche toutes les branches. Sélectionnez une branche pour l’agrandir.',
    fan: 'Dans **Éventail**, sélectionnez un petit secteur pour l’agrandir. **Liste des ancêtres** affiche les noms complets.',
    pedigree: 'Dans **Lignée**, suivez les parents vers la droite. Pour voir les autres groupes de parents, ouvrez **Groupes parentaux** si le bouton apparaît.',
    places: 'Dans **Lieux**, ouvrez un événement pour vérifier le nom d’origine. Un même lieu peut avoir plusieurs orthographes.',
  } : {
    family: '**Family** groups close relatives. Pick a person to preview them, then choose **Center** to explore their branch.',
    tree: 'In **Tree**, drag a blank area to move around. **Fit** shows the whole tree. Select a branch to zoom in.',
    fan: 'In **Fan**, select a small segment to enlarge it. **Ancestor list** gives you the full names.',
    pedigree: 'In **Pedigree**, follow the parents to the right. If **Parent groups** appears, open it to see other recorded parents.',
    places: 'In **Places**, open an event to check the original wording. One place may have several spellings.',
  };
  if (!view || !Object.hasOwn(tips, view) || (!canEdit && view === 'places')) return null;
  return <p className="guide-context">{text(tips[view])}</p>;
}

// A small visual key teaches the shape of each chart before a visitor changes views.
function Layouts() {
  const fr = useI18n().lang === 'fr';
  const frames = [
    [fr ? 'Famille' : 'Family', fr ? 'Proches' : 'Close relatives',
      'M26 14H54M40 14V28M16 37V28H64V37M40 28V37', [26, 14], [54, 14], [16, 37], [40, 37], [64, 37]],
    [fr ? 'Arbre' : 'Tree', fr ? 'Branches' : 'All branches',
      'M10 8H27M53 8H70M19 8V24H61V8M40 24V40', [40, 40], [10, 8], [27, 8], [53, 8], [70, 8], [19, 24], [61, 24]],
    [fr ? 'Lignée' : 'Pedigree', fr ? 'Ancêtres' : 'Ancestors',
      'M9 24H22V13H37M22 24V35H37M37 13H53V6H70M53 13V18H70M37 35H53V30H70M53 35V42H70',
      [9, 24], [37, 13], [37, 35], [70, 6], [70, 18], [70, 30], [70, 42]],
    [fr ? 'Éventail' : 'Fan', fr ? 'Générations' : 'Generations', '', [40, 39]],
  ] as const;
  return <div className="guide-layouts">{frames.map(([label, description, rail, center, ...cards]) =>
    <div key={label}>
      <svg viewBox="0 0 80 48" aria-hidden="true">
        {rail ? <>
          <path d={rail} fill="none" stroke="var(--node)" strokeWidth="1.6" />
          {cards.map(([x, y]) => <rect key={x + '-' + y} x={x - 4} y={y - 5} width="8" height="10" rx="2"
            fill="var(--panel)" stroke="var(--node)" strokeWidth="1.6" />)}
          <rect x={center[0] - 5} y={center[1] - 6} width="10" height="12" rx="2" fill="currentColor" />
        </> : <>
          <path d="M11 39a29 29 0 0 1 58 0" stroke="var(--node)" strokeWidth="11" strokeDasharray="21.2 2.25" fill="none" />
          <path d="M24 39a16 16 0 0 1 32 0" stroke="var(--marriage, var(--guide-gold))" strokeWidth="11"
            strokeDasharray="24 2" fill="none" />
          <path d="M32 39a8 8 0 0 1 16 0Z" fill="currentColor"/>
        </>}
      </svg>
      <strong>{label}</strong><small>{description}</small>
    </div>)}</div>;
}

function Lesson({ topic }: { topic: Chapter['topics'][number] }) {
  return <details name="tree-guide" onToggle={event => {
    const item = event.currentTarget;
    if (!item.open) return;
    const body = item.closest('section')!;
    // Opening one disclosure can collapse a different one above it. Keep the
    // chosen heading visible even if this lesson is taller than the viewport.
    const rect = item.getBoundingClientRect();
    const bounds = body.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) body.scrollTop += rect.top - bounds.top - 6;
  }}>
    <summary><Icon name={topic.icon} /><span>{topic.title}</span><Icon name="down" /></summary>
    <div className="guide-lesson">
      {topic.showLayouts && <Layouts />}
      {topic.caution && <p className="guide-caution">{text(topic.caution)}</p>}
      <ol>{topic.steps.map((step, i) => <li key={i}>{text(step)}</li>)}</ol>
      {topic.tip && <p className="guide-aside">{text(topic.tip)}</p>}
    </div>
  </details>;
}

type Props = {
  access: TreeAccess;
  reference?: boolean;
  view?: string;
  initialPractice?: boolean;
  onFind?: () => void;
  onClose: () => void;
};

export function TreeGuide({ access, reference, view, initialPractice = false, onFind, onClose }: Props) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [practice, setPractice] = useState(initialPractice);
  const [query, setQuery] = useState('');
  const chapters = useMemo(() => guideTopics(fr, access), [fr, access]);
  const search = (normalize(query).match(/[\p{L}\p{N}]+/gu) ?? []).filter(word => !filler.has(word));
  const coverTerms = fr ? 'exercice arbre fictif famille tutoriel commencer debutant naissance august reed' :
    'practice tree fictional family tutorial walkthrough getting started beginner birth august reed';
  const matches = chapters.map(chapter => ({
    ...chapter,
    topics: chapter.topics.filter(topic => {
      const index = normalize([chapter.heading, topic.title, topic.terms, topic.tip, topic.caution, ...topic.steps].join(' ').replaceAll('**', ''));
      return search.every(word => index.includes(word));
    }),
  })).filter(chapter => chapter.topics.length);
  const offerPractice = !search.length || (!matches.length && search.every(word => coverTerms.includes(word)));
  const count = matches.reduce((total, chapter) => total + chapter.topics.length, 0);
  const searchLabel = fr ? 'Rechercher dans le guide' : 'Search the guide';

  useLayoutEffect(() => {
    const el = dialog.current!;
    const trigger = el.closest('.heirloom')?.querySelector<HTMLButtonElement>('.family-more, .guide-open');
    el.showModal();
    el.querySelector<HTMLElement>('#practice-title')?.focus({ preventScroll: true });
    return () => {
      el.close();
      // A menu that opened the guide may have been removed from the focus order.
      if (document.activeElement === document.body && trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
  }, [query]);

  return <dialog ref={dialog} className="family-search tree-guide" aria-labelledby="tree-guide-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === dialog.current) onClose(); }}>
    <header className="family-row">
      <h2 id="tree-guide-title"><Icon name="guide" />{fr ? 'Guide de l’arbre' : 'Tree guide'}</h2>
      <button type="button" onClick={onClose}>{t('close')}</button>
    </header>
    {practice ? <GuidePractice fr={fr} inTree={!!view} onFind={onFind} onClose={onClose} onTopics={() => {
      setPractice(false);
      requestAnimationFrame(() => dialog.current?.querySelector<HTMLButtonElement>('.guide-cover button')?.focus());
    }} /> : <>
      <label className="guide-field">
        <Icon name="search" />
        <input ref={field} type="search" value={query} autoComplete="off" spellCheck={false} maxLength={120}
          aria-label={searchLabel} placeholder={searchLabel} onChange={e => setQuery(e.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || !['Enter', 'ArrowDown'].includes(event.key)) return;
            event.preventDefault();
            const first = body.current?.querySelector('summary');
            if (event.key === 'Enter' && first && count === 1) first.closest('details')!.open = true;
            first?.focus();
          }} />
      </label>
      <section ref={body} className="guide-topics" aria-label={fr ? 'Sujets' : 'Topics'}>
        {offerPractice && <GuideCover fr={fr} onStart={() => { setQuery(''); setPractice(true); }} />}
        {!search.length && <>
          <Context view={view} fr={fr} canEdit={access !== 'VIEWER'} />
          <p className="guide-role">{access === 'VIEWER'
            ? fr ? 'Vous avez accès en lecture seule aux arbres partagés avec vous.' :
              'You have read-only access to trees shared with you.'
            : access === 'CONTRIBUTOR'
              ? fr ? 'Le rôle d’éditeur vous permet d’ajouter et de modifier des fiches dans les arbres où ce rôle vous a été attribué.' :
                'The Editor role lets you add and edit records in trees where you have that role.'
            : reference
              ? fr ? 'Vous consultez l’arbre de référence. Ouvrez l’arbre en cours pour faire des ajouts.' :
                'You’re in the reference tree. Open the working tree to make additions.'
              : fr ? 'Chaque arbre conserve ses propres modifications.' : 'Changes stay in the tree you edit.'}{' '}
            <a className="guide-link" target="_blank" rel="noopener noreferrer"
              href={`https://tools.battersby.ca/heritage/docs/${fr ? 'fr/' : ''}${view ? 'explore/' : ''}`}>
              {fr ? 'Consulter la documentation en ligne' : 'Read the online documentation'}
            </a>
          </p>
        </>}
        <p role="status" className="guide-results">
          {!offerPractice && (count ? (fr ? count + (count > 1 ? ' sujets' : ' sujet') :
            count + (count === 1 ? ' topic' : ' topics')) : (fr ? 'Aucun sujet trouvé.' : 'No matching topics.'))}
        </p>
        {search.length > 0 && !count && !offerPractice && <p className="guide-empty">
          {fr ? 'Essayez un mot comme « photo », « parenté » ou « zoom ».' :
            'Try one word like “photo”, “connection” or “zoom”.'}
        </p>}
        {search.length > 0 && !count && <button type="button" className="guide-link"
          onClick={() => { setQuery(''); field.current?.focus(); }}>
          {fr ? 'Afficher tous les sujets' : 'Show all topics'}
        </button>}
        {matches.map(chapter => <div className="guide-chapter" key={chapter.heading}>
          <h3>{chapter.heading}</h3>
          {chapter.topics.map(topic => <Lesson key={topic.title} topic={topic} />)}
        </div>)}
      </section>
    </>}
  </dialog>;
}
