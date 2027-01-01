/* Heirloom Family, 2026-12-28. AGPL-3.0-only. */
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../lib/auth';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';
import './map-lookup.css';

type Location = { value: string; address?: boolean; locality?: boolean; label?: string };

export function MapLookup({ value, address = false, locality = false, label }: Location) {
  const { user } = useAuth();
  const fr = useI18n().lang === 'fr';
  const [review, setReview] = useState<{ host: Element; text: string; label?: string } | null>(null);
  if (user?.role !== 'ADMIN' || !value.trim()) return <>{value}</>;

  return <>
    <button type="button" className="map-lookup" aria-haspopup="dialog"
      aria-description={fr ? 'Vérifier avant de chercher dans Google Maps' : 'Review before searching Google Maps'}
      onClick={event => {
        // A pointer click in Safari may leave focus on the previous control.
        event.currentTarget.focus({ preventScroll: true });
        setReview({ host: event.currentTarget.closest('.heritage') ?? document.body, text: value, label });
      }}><Icon name="places" /><span>{label ?? value}</span></button>
    {review && createPortal(
      <MapReview value={review.text} label={review.label} address={address} locality={locality} close={() => setReview(null)} />,
      review.host,
    )}
  </>;
}

function MapReview({ value, address, locality, label, close }: Location & { close(): void }) {
  const fr = useI18n().lang === 'fr';
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    cancel.current?.focus({ preventScroll: true });
    return () => modal.close();
  }, []);

  // Keep the URL out of links, prefetchers and history until the owner confirms.
  const url = new URL('https://www.google.com/maps/search/?api=1');
  url.searchParams.set('query', value);
  const tooLong = url.href.length > 2048;
  return <dialog ref={dialog} className="map-review" aria-labelledby={id + '-title'}
    aria-describedby={id + '-detail'} onCancel={event => { event.preventDefault(); close(); }}>
    <h2 id={id + '-title'}>
      <Icon name="places" />
      {locality ? (fr ? 'Localité sur la carte' : 'Mapped locality') : address ? (fr ? 'Adresse enregistrée' : 'Recorded address') : (fr ? 'Lieu enregistré' : 'Recorded place')}
    </h2>
    <div id={id + '-detail'} className="map-review-detail" tabIndex={tooLong ? 0 : undefined}>
      {label && label !== value && <p>{fr ? 'Sur la carte' : 'Shown on map'} · {label}</p>}
      {label && label !== value && <strong>{fr ? 'Texte à rechercher dans Google Maps' : 'Text to search in Google Maps'}</strong>}
      <bdi>{value}</bdi>
      <p>{tooLong
        ? (fr ? 'Ce texte est trop long pour Google Maps. Copiez la partie à rechercher.' :
          'This text is too long for Google Maps. Copy the part you want to look up.')
        : (fr ? 'Seul ce texte sera envoyé à Google dans un nouvel onglet. Street View est disponible dans les zones couvertes.' :
          'Opening a new tab sends only this text to Google. Look for Street View where available.')}</p>
    </div>
    <div className="map-review-actions">
      <button ref={cancel} type="button" onClick={close}>{fr ? 'Annuler' : 'Cancel'}</button>
      {!tooLong && <button type="button" data-map-open onClick={event => {
        if (!event.isTrusted) return;
        window.open(url.href, '_blank', 'noopener,noreferrer');
        close();
      }}>{fr ? 'Ouvrir dans Google Maps' : 'Open in Google Maps'}</button>}
    </div>
  </dialog>;
}
