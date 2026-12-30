/* Heritage. AGPL-3.0-only. */
import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PersonDetailQuery } from '../../generated/graphql';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
import { CopyMark, personText, reportName, useRecordCopy, type Catalogue } from './RecordCopy';

type Paper = typeof import('./RecordReport').default;
type Person = PersonDetailQuery['person'];

export function RecordTools({ person, sources }: { person: Person; sources?: Catalogue }) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const { copy, fallback } = useRecordCopy();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [paper, setPaper] = useState<{ Report: Paper; family: boolean }>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = fr ? 'Options' : 'More';
  const title = fr ? 'Copier et imprimer' : 'Copy and print';
  useLayoutEffect(() => {
    const dialog = menu.current;
    if (!dialog || !open) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);
  function close() {
    menu.current?.close();
    setOpen(false);
    setPaper(undefined);
    trigger.current?.focus({ preventScroll: true });
  }
  async function preview(family: boolean) {
    const owner = menu.current;
    setPending(true);
    setFailed(false);
    try {
      const { default: Report } = await import('./RecordReport');
      if (!owner?.open) return;
      close();
      setPaper({ Report, family });
    } catch {
      setFailed(true);
    } finally { setPending(false); }
  }
  return <>
    <button type="button" className="profile-copy" aria-label={label + ' · ' + title} aria-haspopup="dialog" ref={trigger}
      onClick={event => { event.currentTarget.focus({ preventScroll: true }); setOpen(true); }}>
      <Icon name="more" /><span>{label}</span>
    </button>
    {createPortal(<>
      {open && <dialog ref={menu} aria-label={title} className="output-menu" onCancel={event => { event.preventDefault(); close(); }}>
        <header><h3>{title}</h3>
          <button type="button" aria-label={t('close')} onClick={close}><Icon name="close" /></button></header>
        <p>{reportName(person, lang)}</p>
        <button type="button" onClick={() => {
          close();
          void copy(trigger.current!, personText(person, sources, lang), fr ? 'Détails de la personne copiés' : 'Person details copied');
        }}><CopyMark />{fr ? 'Copier les détails de la personne' : 'Copy person details'}</button>
        <button type="button" disabled={pending} onClick={() => void preview(false)}>
          <Icon name="user" />{fr ? 'Imprimer la fiche individuelle' : 'Print individual profile'}
        </button>
        {!!(person.unions.length || person.parentUnions.length) &&
          <button type="button" disabled={pending} onClick={() => void preview(true)}>
            <Icon name="family" />{fr ? 'Imprimer la fiche familiale' : 'Print family group sheet'}
          </button>}
        {failed && <p role="alert">{fr ? 'Aperçu indisponible. Réessayez.' : 'Preview unavailable. Try again.'}</p>}
      </dialog>}
      {paper && <paper.Report person={person} sources={sources} family={paper.family} onClose={close} />}
    </>, document.body)}
    {fallback && createPortal(<div className="record-profile">{fallback}</div>, document.body)}
  </>;
}
