/* Immediate family on the person page. AGPL-3.0-only. */
import type { PersonDetailQuery } from '../../generated/graphql';
import { enumLabel } from '../../lib/genealogy';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
import { birthLabel, Portrait } from '../tree2d/PersonCard';
import type { FamilyIndex } from '../tree2d/directory';
import type { TreePerson } from '../tree2d/layout';
import { personName } from './ui';

export type Roster = { people: ReadonlyMap<string, TreePerson>; families: FamilyIndex };
type Person = PersonDetailQuery['person'];
type Relative = Person['unions'][number]['partners'][number];

// Keep each group distinct, including child-only groups. The relationship
// on a child belongs to this family and may be different in another group.
export function ProfileFamily({ person, people, families, openPerson, openUnion }: Roster & {
  person: Person;
  openPerson(id: string, origin: HTMLButtonElement): void;
  openUnion(id: string): void;
}) {
  const { t, lang } = useI18n();
  const fr = lang === 'fr';
  const siblings = [...families.forPerson(person.id).siblings].map(id => people.get(id))
    .filter((p): p is TreePerson => !!p);
  function row(relative: Relative, detail?: string) {
    const person = people.get(relative.id);
    const description = [birthLabel(person?.birthDate, fr), detail].filter(Boolean).join(' · ');
    return <button type="button" className="profile-relative" key={relative.id} data-relative={relative.id}
      onClick={event => openPerson(relative.id, event.currentTarget)}>
      {person && <Portrait person={person} />}
      <span>{personName(relative)}{description && <small>{description}</small>}</span>
      <Icon name="next" />
    </button>;
  }
  return <section className="profile-family" data-part="family">
    <h3 tabIndex={-1}>{fr ? 'Famille' : 'Family'}</h3>
    {!!person.parentUnions.length && <section>
      <h4>{t('parentsLabel')}</h4>
      {person.parentUnions.length > 1 && <p className="record-muted">
        {fr ? 'Plusieurs groupes parentaux sont enregistrés. Dans les graphiques, utilisez « Groupes parentaux » pour changer de branche.' :
          'More than one set of parents is recorded. In Pedigree or Fan, choose Parent groups to switch branches.'}
      </p>}
      {person.parentUnions.map((u, index) => <div key={u.id} className="record-family">
        <div className="record-people">{u.partners.map(p => row(p))}</div>
        <button type="button" className="record-union" onClick={() => openUnion(u.id)}>
          <Icon name="connect" />{fr ? 'Voir l’union' : 'View union'}{person.parentUnions.length > 1 && ' ' + (index + 1)}
        </button>
      </div>)}
    </section>}
    {!!person.unions.length && <section>
      <h4>{fr ? 'Partenaires et enfants' : 'Partners and children'}</h4>
      {person.unions.map(u => (
        <div key={u.id} className="record-family">
          <div className="record-people">{u.partners.filter(p => p.id !== person.id).map(p => row(p))}</div>
          <button type="button" className="record-union" onClick={() => openUnion(u.id)}>
            <Icon name="connect" />
            {[enumLabel('unionType', u.type, lang), ...u.events.filter(e => e.type === 'MARRIAGE' && e.dateValue)
              .map(e => e.dateValue)].join(' · ')}
          </button>
          {!!u.children.length && <div className="record-children">
            <h5>{t('childrenLabel')}</h5>
            {u.children.map(({ person, pedigree }) => row(person, enumLabel('pedigree', pedigree, lang)))}
          </div>}
        </div>
      ))}
    </section>}
    {!!siblings.length && <section>
      <h4>{fr ? 'Frères et sœurs' : 'Siblings'}</h4>
      <div className="record-people">{siblings.map(p => row(p))}</div>
    </section>}
    {!person.parentUnions.length && !person.unions.length && !siblings.length && <p className="record-muted">
      {fr ? 'Aucun proche enregistré.' : 'No immediate relatives recorded.'}
    </p>}
  </section>;
}
