import { useEffect, useState } from 'react';

import { Button } from '../../components/ui/button.js';
import { usePanel } from '../../panel-context.js';
import type { FileView } from './api.js';

/**
 * A photo or a voice note. Its link expires, so each time it is opened asks for one (D-97). A
 * photo opens by itself; a voice note, when somebody wants to hear it.
 */
export function MessageFile({ messageId, isImage }: { messageId: string; isImage: boolean }) {
  const { api } = usePanel();
  const [isAsked, setIsAsked] = useState(isImage);
  const [url, setUrl] = useState<string | null>(null);
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(() => {
    if (!isAsked) {
      return;
    }
    let isOver = false;
    api.get<FileView>(`conversations/files/${messageId}`).then(
      (file) => {
        if (!isOver) {
          setUrl(file.url);
        }
      },
      () => {
        if (!isOver) {
          fail();
        }
      },
    );
    return () => {
      isOver = true;
    };
  }, [api, messageId, isAsked]);

  /** The next touch asks for another link. */
  const fail = () => {
    setUrl(null);
    setHasFailed(true);
    setIsAsked(false);
  };

  if (!isAsked) {
    return (
      <>
        {hasFailed && <p role="alert">No se pudo abrir.</p>}
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setHasFailed(false);
            setIsAsked(true);
          }}
        >
          {hasFailed ? 'Intentar otra vez' : 'Oír la nota de voz'}
        </Button>
      </>
    );
  }
  if (url === null) {
    return <p>Abriendo…</p>;
  }
  return isImage ? (
    <img
      className="max-h-[60vh] max-w-full"
      src={url}
      alt="Foto que envió el cliente"
      referrerPolicy="no-referrer"
      onError={fail}
    />
  ) : (
    <audio
      className="max-w-full"
      src={url}
      controls
      autoPlay
      aria-label="Nota de voz del cliente"
      onError={fail}
    />
  );
}
