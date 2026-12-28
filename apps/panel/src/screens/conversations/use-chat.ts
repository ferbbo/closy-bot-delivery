import { useEffect, useState } from 'react';

import { useLive, usePanel } from '../../panel-context.js';
import { type Reading, useLiveRead } from '../orders/use-live-read.js';
import type { ChatView, ConversationView, ThreadPageView } from './api.js';

/** No alert says that a message of ours went out, or that another tablet wrote it. */
const CHAT_REPEAT_MS = 5_000;
const LIST_REPEAT_MS = 15_000;

type LiveReading<T> = Reading<T> & { reload: () => Promise<void> };

/** The ones that need somebody. It is read behind the other screens too, because it sounds. */
export function useConversations(isSeen: boolean): LiveReading<ConversationView[]> {
  const reading = useLiveRead<ConversationView[]>('conversations');
  const { reload } = reading;
  useLive((event) => {
    if (event.kind === 'alert' && 'conversationId' in event.alert) {
      void reload();
    }
  });
  useRepeat(reload, isSeen ? LIST_REPEAT_MS : null);
  return reading;
}

interface Chat extends LiveReading<ChatView> {
  /** Everything read so far, from the oldest. */
  thread: ThreadPageView;
  /** It fails like any other call to the API. */
  readOlder: () => Promise<void>;
}

/** An open chat. The API gives the last messages each time; the ones above stay on the screen. */
export function useChat(conversationId: string): Chat {
  const { api } = usePanel();
  const path = `conversations/${conversationId}`;
  const reading = useLiveRead<ChatView>(path);
  const { data, reload } = reading;
  const [thread, setThread] = useState<ThreadPageView>({ messages: [], hasOlder: false });
  const [lastPage, setLastPage] = useState<ThreadPageView | null>(null);
  if (data && data.thread !== lastPage) {
    setLastPage(data.thread);
    setThread(joined(thread, data.thread));
  }

  useLive((event) => {
    if (
      event.kind === 'alert' &&
      'conversationId' in event.alert &&
      event.alert.conversationId === conversationId
    ) {
      void reload();
    }
  });
  useRepeat(reload, CHAT_REPEAT_MS);

  const readOlder = async () => {
    const before = thread.messages[0]?.id;
    if (before === undefined) {
      return;
    }
    const page = await api.get<ThreadPageView>(`${path}/messages?before=${before}`);
    setThread((current) =>
      // Unless the thread started over while it was reading.
      current.messages[0]?.id === before
        ? { messages: [...page.messages, ...current.messages], hasOlder: page.hasOlder }
        : current,
    );
  };

  return { ...reading, thread, readOlder };
}

/** What was already read, with the last page as it is now. */
function joined(known: ThreadPageView, page: ThreadPageView): ThreadPageView {
  const inPage = new Set(page.messages.map(({ id }) => id));
  const above = known.messages.filter(({ id }) => !inPage.has(id));
  // A tablet that slept for long may have missed more than a page: starting over leaves no hole.
  const isNext = above.length < known.messages.length;
  return isNext && above.length > 0
    ? { messages: [...above, ...page.messages], hasOlder: known.hasOlder }
    : page;
}

function useRepeat(work: () => Promise<void>, everyMs: number | null): void {
  useEffect(() => {
    if (everyMs === null) {
      return;
    }
    const repeat = window.setInterval(() => void work(), everyMs);
    return () => {
      window.clearInterval(repeat);
    };
  }, [work, everyMs]);
}
