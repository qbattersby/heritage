// Heritage, 2026-12-30. AGPL-3.0-only.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useI18n } from '../../lib/i18n';
import { useAuth } from '../../lib/auth';
import './printed-text.css';

// Re-encode a bounded copy from the decoded gallery image. This applies the
// browser's orientation and strips metadata without fetching the photo again.
async function snapshot(photo: HTMLImageElement) {
  const w = photo.naturalWidth, h = photo.naturalHeight;
  if (!w || !h || !photo.complete) throw Error();
  const scale = Math.min(1, 2600 / Math.max(w, h), Math.sqrt(4_000_000 / (w * h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error();
  try {
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw Error();
    return await blob.arrayBuffer();
  } finally {
    canvas.width = canvas.height = 0;
  }
}

type Props = { tree?: string; media: string; title: string; image: RefObject<HTMLImageElement | null>; edited: RefObject<boolean>; done(): void };
type Job = { worker?: Worker; timer?: number };
export default function PrintedText({ tree, media, title, image, edited, done }: Props) {
  const fr = useI18n().lang === 'fr';
  const [language, setLanguage] = useState(fr ? 'fra' : 'eng');
  const [progress, setProgress] = useState<number>();
  const [text, setText] = useState('');
  const [notice, setNotice] = useState('');
  const active = useRef<Job | null>(null);
  const focus = useRef<HTMLSelectElement>(null);
  const output = useRef<HTMLTextAreaElement>(null);
  const { user } = useAuth();
  const endpoint = tree ? '/api/trees/' + encodeURIComponent(tree) + '/transcriptions/' + encodeURIComponent(media) : '';
  const [saved, setSaved] = useState<{ version: number; text: string; language: string; editorName?: string; updatedAt?: string }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [revision, reload] = useState(0);
  const loading = !!endpoint && !saved && !error;
  const busy = progress !== undefined || saving || loading;
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!endpoint) return;
    const active = new AbortController();
    controller.current = active;
    const timeout = setTimeout(() => active.abort(), 15000);
    let mounted = true;
    void fetch(endpoint, { signal: active.signal, cache: 'no-store', redirect: 'error' }).then(async response => {
      if (!response.ok) throw Error();
      const { value } = await response.json();
      if (!mounted) return;
      setSaved(value ?? { version: 0, text: '', language: '' });
      if (value && !edited.current && !output.current?.value) { setText(value.text); setLanguage(value.language); }
    }).catch(() => {
      if (mounted) setError(fr ? 'Lecture du texte partagé impossible.' : 'Couldn’t load shared text.');
    }).finally(() => clearTimeout(timeout));
    return () => { mounted = false; clearTimeout(timeout); controller.current?.abort(); };
  }, [endpoint, revision, edited]);

  async function save() {
    if (!saved || !user || busy || !endpoint || !text.trim()) return;
    const active = new AbortController();
    controller.current = active;
    const timeout = setTimeout(() => active.abort(), 20000);
    setSaving(true); setNotice(''); setError('');
    try {
      const result = await fetch(endpoint, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: active.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor: user.id, language, text, version: saved.version }),
      });
      if (result.status === 409) {
        setError(fr ? 'Une autre version existe. Téléchargez votre texte avant de rouvrir la photo.' :
          'Someone else saved changes. Download your text before reopening the photo.');
        return;
      }
      if (!result.ok) throw Error();
      const { value } = await result.json();
      if (active.signal.aborted) return;
      setSaved(value);
      edited.current = false;
      setNotice(fr ? 'Transcription partagée enregistrée.' : 'Shared transcription saved.');
    } catch {
      setError(fr ? 'Enregistrement non confirmé. Conservez une copie.' : 'Save unconfirmed. Keep a copy.');
    } finally { clearTimeout(timeout); setSaving(false); }
  }
  function stop() {
    active.current?.worker?.terminate();
    window.clearTimeout(active.current?.timer);
    active.current = null;
  }
  useLayoutEffect(() => {
    focus.current?.focus({ preventScroll: true });
    return stop;
  }, []);

  async function read() {
    if (active.current) return;
    if ((edited.current || (saved?.version && text)) && !window.confirm(fr ? 'Remplacer vos corrections ?' : 'Replace your corrections?')) return;
    const job: Job = {};
    active.current = job;
    setProgress(0);
    setNotice('');
    const finish = (message: string) => {
      if (job !== active.current) return;
      stop();
      setProgress(undefined);
      setNotice(message);
    };
    const fail = () => finish(fr ? 'Lecture impossible. Vérifiez la photo et réessayez.' :
      'Couldn’t read this image. Check the photo and try again.');
    job.timer = window.setTimeout(() => finish(fr ? 'Délai dépassé. Essayez une image plus simple.' :
      'Time limit reached. Try a simpler image.'), 60000);
    try {
      if (!image.current) return fail();
      const pixels = await snapshot(image.current);
      if (job !== active.current) return;
      const worker = job.worker = new Worker('/assets/ocr-worker.js');
      worker.onerror = fail;
      worker.onmessageerror = fail;
      worker.onmessage = ({ data }) => {
        if (job !== active.current) return;
        if (typeof data.percent === 'number') return setProgress(Math.round(data.percent));
        if (typeof data.text !== 'string') return fail();
        if (!data.text) return finish(fr ? 'Aucun texte imprimé détecté.' : 'No printed text detected.');
        edited.current = false;
        setText(data.text);
        finish(fr ? 'Vérifiez les noms et les dates sur l’image.' : 'Check names and dates against the image.');
      };
      worker.postMessage({ language, image: pixels }, [pixels]);
    } catch { fail(); }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      if (output.current?.value !== text) return;
      edited.current = false;
      setNotice(fr ? 'Texte copié.' : 'Text copied.');
    } catch {
      if (output.current?.value !== text) return;
      output.current.select();
      setNotice(fr ? 'Copiez le texte sélectionné.' : 'Copy the selected text.');
    }
  }
  function download() {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const stem = title.normalize('NFC').replace(/\.(?:jpe?g|png|gif|webp|tiff?|bmp|avif)$/i, '')
      .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^-+|-+$/g, '');
    link.download = 'transcription-' + (Array.from(stem).slice(0, 50).join('') || 'image') + '.txt';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    edited.current = false;
  }
  return <section className="printed-text" aria-labelledby="printed-title">
    <div>
      <h4 id="printed-title">{fr ? 'Texte imprimé' : 'Printed text'}</h4>
      <button type="button" onClick={done}>{fr ? 'Terminer' : 'Done'}</button>
    </div>
    {endpoint ? <p>{fr ? 'Lecture sur cet appareil. Seul le texte enregistré est partagé avec les éditeurs de cet arbre.' :
      'Read on this device. Only saved text is shared with this tree’s editors.'}</p> : <p>{fr ? 'La lecture se fait sur cet appareil. Le texte reste ici jusqu’à la fermeture.' :
      'Reading happens on this device. Text is cleared when you close this panel.'}</p>}
    <div>
      <select ref={focus} aria-label={fr ? 'Langue du document' : 'Document language'} value={language} disabled={saving || progress !== undefined} aria-disabled={loading}
        onChange={e => !loading && setLanguage(e.target.value)}>
        <option value="eng">{fr ? 'Anglais' : 'English'}</option>
        <option value="fra">{fr ? 'Français' : 'French'}</option>
      </select>
      <button type="button" className="printed-start" disabled={loading || saving} onClick={progress !== undefined ? () => {
        stop(); setProgress(undefined); setNotice(fr ? 'Lecture annulée.' : 'Reading cancelled.');
      } : read}>{progress !== undefined ? (fr ? 'Annuler' : 'Cancel') : (fr ? 'Lire l’image' : 'Read image')}</button>
    </div>
    {!!error && <p role="alert">{error} {!saved && <button type="button" disabled={busy} onClick={() => {
      setError(''); reload(n => n + 1);
    }}>{fr ? 'Réessayer' : 'Try again'}</button>}</p>}
    <p role="status">{loading ? (fr ? 'Chargement…' : 'Loading…') : saving ? (fr ? 'Enregistrement…' : 'Saving…') : progress !== undefined ? (fr ? 'Lecture…' : 'Reading…') + (progress ? ' ' + progress + '%' : '') : notice}</p>
    {!!saved?.version && <p>{[fr ? 'Texte partagé' : 'Shared text', saved.editorName,
      saved.updatedAt && new Date(saved.updatedAt).toLocaleDateString(fr ? 'fr-CA' : 'en-CA')].filter(Boolean).join(' · ')}</p>}
    <label>Transcription
      <textarea autoComplete="off" spellCheck={false} ref={output} value={text} rows={6} readOnly={busy} placeholder={fr ? 'Relisez et corrigez le texte ici.' :
        'Review and correct the text here.'} onChange={e => {
          setText(e.target.value); edited.current = true; setNotice('');
        }} />
    </label>
    {endpoint && text.length > 20000 && <p role="alert">{fr ?
      'Limite de partage de 20 000 caractères. Téléchargez la transcription complète.' :
      'Sharing is limited to 20,000 characters. Download the full transcription.'}</p>}
    <div>
      {endpoint && <button type="button" className="printed-start share-text" disabled={busy || !saved ||
        !text.trim() || text.length > 20000 || (saved.text === text && saved.language === language)} onClick={save}>
        {fr ? 'Enregistrer et partager' : 'Save and share'}</button>}
      <button type="button" disabled={busy || !text.trim()} onClick={copy}>{fr ? 'Copier' : 'Copy'}</button>
      <button type="button" disabled={busy || !text.trim()} onClick={download}>
        {fr ? 'Télécharger .txt' : 'Download .txt'}</button>
    </div>
  </section>;
}
