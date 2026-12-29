/* Heirloom Family, 2026-12-28. AGPL-3.0-only. */
import { useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../Header';
// Photograph by Noha Badawi. https://unsplash.com/photos/cTLtj39gfdg (Unsplash License).
import desk from './archive-desk.webp';
import { CardFace } from './PersonCard';
import { normalize } from './directory';

// Only fictional examples. No account, tree or media data enters the lesson.
// Even the example cards with the real card face never request photographs.
const people = [
  { year: 1960, variant: 2, partner: 'Diana Willow' },
  { year: 1930, variant: 0, partner: 'Émilie Porter' },
];

export function GuideCover({ fr, onStart }: { fr: boolean; onStart: () => void }) {
  return <div className="guide-cover">
    <img src={desk} className="guide-art" alt="" />
    <div className="guide-cover-copy">
      <span className="guide-kicker">{fr ? 'Exercice en 4 étapes' : '4-step walkthrough'}</span>
      <h3>{fr ? 'Quel August Reed ?' : 'Which August Reed?'}</h3>
      <p>{fr ? 'Un père et son fils portent le même nom. Retrouvez le bon acte de naissance dans une famille fictive.' :
        'A father and son share a name. Follow one clue to the right birth record in a fictional family.'}</p>
      <button type="button" className="family-primary" onClick={onStart}>
        {fr ? 'Essayer l’arbre fictif' : 'Try the practice tree'}
      </button>
    </div>
  </div>;
}

function PracticeSearch({ fr, onMatch }: { fr: boolean; onMatch: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [hint, setHint] = useState(false);
  const words = normalize(query.trim()).split(/\s+/);
  const matches = people.filter(p => words.every(word => normalize('August Reed ' + p.year).includes(word)));
  function choose(year: number) {
    if (year === 1930) onMatch();
    else setHint(true);
  }
  return <>
    <label className="guide-field">
      <Icon name="search" />
      <input type="search" ref={input} value={query} autoComplete="off" spellCheck={false} maxLength={80}
        aria-label={fr ? 'Rechercher une personne' : 'Find person'}
        placeholder={fr ? 'Nom ou année de naissance' : 'Name or birth year'}
        onChange={e => { setQuery(e.target.value); setHint(false); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); results.current?.querySelector('button')?.focus(); }
          if (e.key === 'Enter' && matches.length === 1) { e.preventDefault(); choose(matches[0].year); }
        }} />
    </label>
    <div className="guide-matches" ref={results} onKeyDown={event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const rows = Array.from(event.currentTarget.querySelectorAll('button'));
      const pos = rows.indexOf(event.target as HTMLButtonElement);
      event.preventDefault();
      if (pos === 0 && event.key === 'ArrowUp') input.current?.focus();
      else rows[pos + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }}>
      {matches.map(p => <button key={p.year} type="button" onClick={() => choose(p.year)}>
        <span className="guide-photo"><span aria-hidden="true" className="portrait-monogram" data-ink={p.variant}>AR</span></span>
        <span><strong>August Reed</strong> <span>{p.year}</span>
          <small>{fr ? 'Avec ' : 'Partner of '}{p.partner}</small>
        </span>
        <Icon name="down" />
      </button>)}
    </div>
    <div role="status">
      {!hint && matches.length === people.length && <p className="guide-sandbox">
        {fr ? 'Cette famille est fictive. L’exercice ne modifie aucun arbre.' :
          'These people are fictional. Nothing you do here changes a tree.'}
      </p>}
      {hint && <p className="guide-aside">{fr ? 'Celui-ci est le conjoint de Diana. Cherchez son père, né en 1930.' :
        'This August is Diana’s partner. Look for his father, born in 1930.'}</p>}
      {!matches.length && <p className="guide-aside">{fr ? 'Aucun résultat. Essayez le nom Reed.' :
        'No matches. Try the surname Reed.'}</p>}
    </div>
    {matches.length < people.length && <button type="button" className="guide-link"
      onClick={() => { setQuery(''); setHint(false); input.current?.focus(); }}>
      {fr ? 'Afficher les deux personnes' : 'Show both people'}
    </button>}
  </>;
}

function PracticeBranch({ fr }: { fr: boolean }) {
  return <div className="guide-branch">
    <div className="guide-pair">
      <div className="person-card" aria-current="true">
        <CardFace person={{ id: 'practice-h', firstName: 'August', lastName: 'Reed', sex: 'MALE',
          birthDate: '14 MAR 1930', deceased: true }} />
      </div>
      <span aria-hidden="true"><i /></span>
      <div className="person-card">
        <CardFace person={{ id: 'practice-i', firstName: 'Émilie', lastName: 'Porter', sex: 'FEMALE',
          birthDate: '1931' }} />
      </div>
    </div>
    <div className="guide-child">
      <span className="guide-photo"><span aria-hidden="true" className="portrait-monogram" data-ink="2">AR</span></span>
      <span><strong>August Reed</strong><small>{fr ? 'Fils · 1960' : 'Son · 1960'}</small></span>
    </div>
  </div>;
}

function PracticeSource({ fr, onOpen }: { fr: boolean; onOpen: () => void }) {
  return <div className="guide-record">
    <div className="guide-identity">
      <span className="guide-photo"><span aria-hidden="true" className="portrait-monogram" data-ink="0">AR</span></span>
      <span><strong>August Reed</strong><small>1930 – 2006</small></span>
    </div>
    <div className="guide-event">
      <div><strong>{fr ? 'Naissance' : 'Birth'}</strong><time dateTime="1930-03-14">{fr ? '14 mars 1930' : '14 Mar 1930'}</time></div>
      <p>Montréal, Québec, Canada</p>
      <button type="button" onClick={onOpen}>
        <Icon name="guide" />
        <span><strong>Meadow register</strong><small>Notes</small></span>
        <Icon name="down" />
      </button>
      <small>{fr ? 'Page 12, ligne 9' : 'Page 12, line 9'}</small>
    </div>
  </div>;
}

function Register({ fr }: { fr: boolean }) {
  return <figure className="guide-ledger">
    <figcaption><span>Meadow register</span><small>{fr ? 'Extrait fictif' : 'Fictional excerpt'}</small></figcaption>
    <div className="guide-ledger-title">
      <strong>{fr ? 'Naissances de 1930' : 'Births, 1930'}</strong>
      <span>Page 12</span>
    </div>
    <div className="guide-ledger-row">
      <span>{fr ? 'Ligne 9' : 'Line 9'}</span>
      <div><strong>August Reed</strong><span>{fr ? '14 mars 1930' : '14 March 1930'}</span><span>Montréal</span></div>
    </div>
  </figure>;
}

export function GuidePractice({ fr, onTopics, onFind, inTree, onClose }: {
  fr: boolean; inTree: boolean; onTopics: () => void; onFind?: () => void; onClose: () => void;
}) {
  const [step, setStep] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const steps = fr ? [
    ['Repérez le conjoint d’Émilie', 'Recherchez Reed. Lequel des deux August partage sa vie avec Émilie Porter ?'],
    ['Ouvrez le profil d’August', 'Le père est né en 1930. Choisissez Profil pour vérifier la date.'],
    ['Vérifiez la source', 'Sous Naissance, ouvrez Meadow register pour lire la note. Repérez la page et la ligne indiquées.'],
    ['Retrouvez votre branche', 'Page 12, ligne 9, la date et le lieu concordent. Choisissez Retour à l’arbre.'],
    ['C’est le bon August', 'Le nom d’Émilie vous a permis de vérifier la naissance du père dans le registre.'],
  ] : [
    ['Find Émilie’s partner', 'Search for Reed. Which August is listed with Émilie Porter?'],
    ['Open August’s profile', 'You found the father, born in 1930. Choose Profile to check where his birth date came from.'],
    ['Check the source', 'Under Birth, open Meadow register to read the note. Look for the page and line number.'],
    ['Return to the branch', 'Page 12, line 9 gives the birth date and place. Choose Back to tree to return to August.'],
    ['You found the right August', 'You used Émilie’s name to find the father and checked his birth in the register.'],
  ];
  const done = step === steps.length - 1;
  useLayoutEffect(() => {
    const title = heading.current!;
    title.closest('section')!.scrollTop = 0;
    title.focus({ preventScroll: true });
  }, [step]);
  return <section className="guide-practice" aria-labelledby="practice-title">
    <div className="guide-instructions">
      <div className="guide-progress">
        <span className="guide-kicker">{fr ? 'Arbre fictif' : 'Practice tree'}</span>
        <span id="practice-count">{done ? (fr ? 'Exercice terminé' : 'Complete') :
          (fr ? 'Étape ' + (step + 1) + ' sur 4' : 'Step ' + (step + 1) + ' of 4')}</span>
      </div>
      <div className="guide-steps" aria-hidden="true">
        {[0, 1, 2, 3].map(n => <span data-active={n <= step || undefined} key={n} />)}
      </div>
      <h3 ref={heading} id="practice-title" tabIndex={-1} aria-describedby="practice-count practice-task">{steps[step][0]}</h3>
      <p id="practice-task">{steps[step][1]}</p>
    </div>
    <div className="guide-demo" key={step}>
      {step === 0 && <PracticeSearch fr={fr} onMatch={() => setStep(1)} />}
      {(step === 1 || done) && <PracticeBranch fr={fr} />}
      {step === 2 && <PracticeSource fr={fr} onOpen={() => setStep(3)} />}
      {step === 3 && <Register fr={fr} />}
    </div>
    {step === 1 && <button type="button" className="family-primary guide-next" onClick={() => setStep(2)}>
      {fr ? 'Profil' : 'Profile'}
    </button>}
    {step === 3 && <button type="button" className="family-primary guide-next" onClick={() => setStep(4)}>
      <Icon name="left" />{fr ? 'Retour à l’arbre' : 'Back to tree'}
    </button>}
    {done && <button className="family-primary guide-next" type="button"
      onClick={onFind ?? onClose} aria-haspopup={onFind ? 'dialog' : undefined}>
      {onFind ? <><Icon name="search" />{fr ? 'Rechercher' : 'Find person'}</>
        : inTree ? (fr ? 'Retour à l’arbre' : 'Back to tree') : (fr ? 'Choisir un arbre' : 'Choose a tree')}
    </button>}
    <div className="guide-practice-links">
      {step > 0 && <button type="button" className="guide-link" onClick={() => setStep(done ? 0 : step - 1)}>
        {done ? (fr ? 'Recommencer' : 'Start over') : (fr ? 'Étape précédente' : 'Previous step')}
      </button>}
      <button type="button" className="guide-link" onClick={onTopics}>
        {fr ? 'Tous les sujets' : 'All topics'}
      </button>
    </div>
  </section>;
}
