/* Heirloom Family, 2026-12-28. AGPL-3.0-only. */
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { lazy, Suspense, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import type { PersonDetailQuery } from '../../generated/graphql';
import { displayName, enumLabel } from '../../lib/genealogy';
import { useI18n } from '../../lib/i18n';
import { icons, MEDIA_ICON } from '../../lib/icons';
import { Icon } from '../Header';
import { PortraitFallback } from '../tree2d/PersonCard';
import { PhotoStage } from './PhotoStage';
import './record-media.css';

const PrintedText = lazy(() => import('./PrintedText').catch(() => ({ default: ReadingUnavailable })));
function ReadingUnavailable() {
  return <p className="photo-reading-status" role="alert">{useI18n().lang === 'fr' ?
    'Lecture indisponible. Rechargez la page.' : 'Text reader unavailable. Reload the page.'}</p>;
}

type Person = PersonDetailQuery['person'];
type Item = Pick<Person['media'][number], 'id' | 'type'> & { title?: string | null };
export type Gallery = { editorTree?: string; photoId: string | null; onPhoto(id: string | null): void };

// Share failed previews only within this open record. If the full photo
// loads on a retry, its thumbnail and portrait can both be restored.
export function usePreviews(navigation: Gallery) {
  const [missing, setMissing] = useState(() => new Set<string>());
  function mark(id: string, failed: boolean) {
    if (missing.has(id) === failed) return;
    setMissing(previous => {
      const next = new Set(previous);
      if (failed) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  return { ...navigation, missing, mark };
}
type Previews = ReturnType<typeof usePreviews>;

const fileUrl = (id: string) => '/api/media/' + encodeURIComponent(id) + '/file';
function launch(e: MouseEvent<HTMLButtonElement>, gallery: Gallery, id: string) {
  // Safari does not always focus a button on click. Give the modal a
  // consistent return target before it moves focus into the top layer.
  e.currentTarget.focus({ preventScroll: true });
  gallery.onPhoto(id);
}

export function Portrait({ person, gallery }: { person: Person; gallery: Previews }) {
  const { t } = useI18n();
  const photo = person.photoMediaId;
  return photo && !gallery.missing.has(photo)
    ? <button type="button" className="record-portrait" aria-label={t('profilePhoto')} aria-haspopup="dialog"
        onClick={e => launch(e, gallery, photo)}>
        <img src={fileUrl(photo)} alt={displayName(person)} decoding="async" onError={() => gallery.mark(photo, true)} />
      </button>
    : <span className="record-portrait" aria-hidden="true"><PortraitFallback person={person} /></span>;
}

export function PhotoItem({ id, title, gallery }: { id: string; title: string; gallery: Previews }) {
  const { lang } = useI18n();
  return <button className="record-photo-item" type="button" aria-haspopup="dialog" aria-label={title}
    title={title} onClick={e => launch(e, gallery, id)}>
    <span className="record-thumbnail">
      {gallery.missing.has(id) ? <span>{lang === 'fr' ? 'Aperçu indisponible' : 'Preview unavailable'}</span> :
        <img loading="lazy" decoding="async" src={fileUrl(id)} alt="" onError={() => gallery.mark(id, true)} />}
    </span>
    <span className="record-photo-caption">{title}</span>
  </button>;
}

export function OriginalFile({ item, title }: { item: Pick<Item, 'id' | 'type'>; title: string }) {
  const { lang } = useI18n();
  return <a className="record-file" href={fileUrl(item.id)} target="_blank" rel="noopener noreferrer">
    <span className="record-file-icon"><FontAwesomeIcon icon={MEDIA_ICON[item.type] ?? icons.book} /></span>
    <span>{title}
      <small>{lang === 'fr' ? 'Ouvrir l’original (nouvel onglet)' : 'Open original (new tab)'}</small>
    </span>
  </a>;
}

export function Media({ media, gallery }: { media: Item[]; gallery: Previews }) {
  const { lang, t } = useI18n();
  const photos = media.filter(item => item.type === 'IMAGE');
  const files = media.filter(item => item.type !== 'IMAGE');
  return <section className="record-media" data-part="media">
    <h3 tabIndex={-1}>{t('mediaLabel')}</h3>
    {!!photos.length && <ul className="record-photos">
      {photos.map((file, i) => <li key={file.id}>
        <PhotoItem id={file.id} gallery={gallery} title={file.title?.trim() || 'Photo ' + (i + 1)} />
      </li>)}
    </ul>}
    {!!files.length && <ul className="record-files">
      {files.map((file, i) => <li key={file.id}>
        <OriginalFile item={file} title={file.title?.trim() || enumLabel('mediaType', file.type, lang) + ' ' + (i + 1)} />
      </li>)}
    </ul>}
  </section>;
}

export function PhotoViewer({ gallery, media, portraitId }: {
  gallery: Previews; media: Item[]; portraitId?: string | null;
}) {
  const { lang, t } = useI18n();
  const fr = lang === 'fr';
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const readerButton = useRef<HTMLButtonElement>(null);
  const edited = useRef(false);
  const [reading, setReading] = useState(false);
  const [photoId, setPhotoId] = useState(gallery.photoId);
  // Resolve the saved selection only against this authorized record. No
  // media URL, title, or person identifier is put in history.state.
  const photos = media.filter(item => item.type === 'IMAGE');
  const pictures = photos.map((file, i) => ({
    id: file.id, title: file.title?.trim() || 'Photo ' + (i + 1),
  }));
  if (portraitId && !pictures.some(item => item.id === portraitId))
    pictures.unshift({ id: portraitId, title: t('profilePhoto') });
  const index = pictures.findIndex(file => file.id === photoId);
  const current = pictures[index];
  const multiple = pictures.length > 1;
  function turn(step: number) {
    if (!multiple || reading) return;
    const next = pictures[(index + step + pictures.length) % pictures.length].id;
    setPhotoId(next);
    gallery.onPhoto(next);
  }
  function canLeave() {
    return !edited.current || window.confirm(fr ? 'Abandonner les corrections du texte ?' : 'Discard your text corrections?');
  }
  function toggleReader() {
    if (reading && !canLeave()) return;
    edited.current = false;
    if (reading) readerButton.current?.focus({ preventScroll: true });
    setReading(!reading);
  }
  const close = () => { if (canLeave()) gallery.onPhoto(null); };
  useLayoutEffect(() => {
    const modal = dialog.current!;
    const drawer = modal.closest('aside');
    const top = drawer?.scrollTop;
    modal.showModal();
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      modal.close();
      if (drawer && top != null) drawer.scrollTop = top;
    };
  }, []);
  return <dialog ref={dialog} className="photo-viewer" data-reading={reading || undefined} aria-labelledby="photo-title"
    onCancel={event => { event.preventDefault(); if (reading) toggleReader(); else close(); }}
    onClick={event => { if (event.target === dialog.current) close(); }}
    onKeyDown={event => {
      if (reading || event.altKey || event.metaKey || event.ctrlKey || event.defaultPrevented) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        turn(event.key === 'ArrowLeft' ? -1 : 1);
      }
    }}>
    <header>
      <div aria-live="polite" aria-atomic="true">
        <h3 id="photo-title" title={current?.title}>{current?.title ?? (fr ? 'Photo indisponible' : 'Photo unavailable')}</h3>
        {current && multiple && <small>{index + 1}{fr ? ' sur ' : ' of '}{pictures.length}</small>}
      </div>
      {current && <button type="button" ref={readerButton} aria-expanded={reading} onClick={toggleReader}
        aria-label={fr ? 'Lire le texte (OCR)' : 'Read text (OCR)'}>
        <span>{fr ? 'Lire le texte' : 'Read text'}</span><span>OCR</span>
      </button>}
      {current && <a href={fileUrl(current.id)} target="_blank" rel="noopener noreferrer">
        {fr ? 'Original' : 'Open original'}<span className="sr-only">{fr ? ' (nouvel onglet)' : ' (new tab)'}</span>
      </a>}
      <button type="button" ref={closeButton} aria-label={t('close')} title={t('close')} onClick={close}><Icon name="close" /></button>
    </header>
    {current && <PhotoStage image={image} src={fileUrl(current.id)} title={current.title} closeButton={closeButton}
      onLoaded={() => gallery.mark(current.id, false)} turn={multiple && !reading ? turn : undefined} />}
    {current && reading && <Suspense fallback={<p className="photo-reading-status" role="status">{fr ? 'Chargement…' : 'Loading…'}</p>}>
      <PrintedText key={current.id} tree={gallery.editorTree} media={current.id} title={current.title} image={image} edited={edited} done={toggleReader} />
    </Suspense>}
  </dialog>;
}
