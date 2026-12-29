/* Modified 2026-12-27 for the private family browser. AGPL-3.0-only. */
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useMutation } from '@apollo/client/react';
import { useRef, useState } from 'react';
import { icons } from '../../lib/icons';
import { OriginalFile, PhotoItem, PhotoViewer, usePreviews, type Gallery } from './RecordMedia';
import type { MediaType } from '../../generated/graphql';
import { useI18n } from '../../lib/i18n';
import { LINK_MEDIA, UNLINK_MEDIA } from './operations';
import { ghostButton, Section } from './ui';

export interface MediaItem {
  id: string;
  type: MediaType;
  filePath: string;
  mimeType: string;
  title?: string | null;
  links: { id: string; personId?: string | null }[];
}

const REFETCH = ['PersonDetail'];

// Media attached to a person: upload a file, then it is linked here.
export function MediaList({
  treeId,
  gallery: navigation,
  personId,
  media,
  isAdmin,
  onChange,
  onError,
}: {
  treeId: string;
  gallery: Gallery;
  personId: string;
  media: MediaItem[];
  isAdmin: boolean;
  onChange(): void;
  onError(): void;
}) {
  const gallery = usePreviews(navigation);
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [unlinkMedia] = useMutation(UNLINK_MEDIA, { refetchQueries: REFETCH });
  const [linkMedia] = useMutation(LINK_MEDIA, { refetchQueries: REFETCH });

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('treeId', treeId);
      form.append('title', file.name);
      const response = await fetch('/api/media/upload', {
        method: 'POST',
        credentials: 'include',
        body: form,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const created = (await response.json()) as { id: string };
      await linkMedia({ variables: { input: { mediaId: created.id, personId } } });
      onChange();
    } catch {
      onError();
    } finally {
      setUploading(false);
    }
  };

  return (
    <Section
      title={t('mediaLabel')}
      action={
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className={ghostButton}
        >
          {uploading ? (
            t('uploading')
          ) : (
            <>
              <FontAwesomeIcon icon={icons.plus} className="mr-1" />
              {t('uploadMedia')}
            </>
          )}
        </button>
      }
    >
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void upload(file);
          event.target.value = '';
        }}
      />
      {media.length === 0 ? (
        <p className="text-sm text-stone-400 dark:text-stone-500">
          {t('noMedia')}
        </p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {media.map((item, index) => {
            const link = item.links.find((l) => l.personId === personId);
            const isImage = item.type === 'IMAGE';
            const title = item.title?.trim() || (isImage ? 'Photo ' : t('mediaLabel') + ' ') + (index + 1);
            return (
              <div
                key={item.id}
                className="record-attachment flex items-center gap-2.5 rounded-xl bg-stone-50 p-2 text-sm dark:bg-stone-800/70"
              >
                {isImage ? <PhotoItem id={item.id} title={title} gallery={gallery} /> :
                  <OriginalFile item={item} title={title} />}
                {link && isAdmin && (
                  <button
                    type="button"
                    onClick={() =>
                      void unlinkMedia({ variables: { id: link.id } })
                        .then(onChange)
                        .catch(onError)
                    }
                    className={ghostButton}
                  >
                    {t('unlink')}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {gallery.photoId && <PhotoViewer media={media} gallery={gallery} />}
    </Section>
  );
}
