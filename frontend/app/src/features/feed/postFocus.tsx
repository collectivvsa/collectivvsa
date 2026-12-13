// After an event is marked completed or cancelled, the dashboard opens the chat its record was posted in
// and takes the reader to that record.
import { createContext, useCallback, useContext, useRef, useState } from 'react';
import type { Post } from '../../api/types';

export type PostFocusChannel = 'feed' | 'verified';

export interface PostFocus {
  id: string;
  createdAt: string;
  channel: PostFocusChannel;
  nonce: number;
}

export type ShowPost = (post: Pick<Post, 'id' | 'createdAt'>, channel: PostFocusChannel) => void;

const ShowPostContext = createContext<ShowPost | null>(null);

export const ShowPostProvider = ShowPostContext.Provider;

export function useShowPost(): ShowPost | null {
  return useContext(ShowPostContext);
}

export function usePostFocus(openFeed: () => void): {
  focus: PostFocus | null;
  show: ShowPost;
  done: (nonce: number) => void;
} {
  const [focus, setFocus] = useState<PostFocus | null>(null);
  const counter = useRef(0);
  const show = useCallback<ShowPost>(
    (post, channel) => {
      openFeed();
      counter.current += 1;
      setFocus({ id: post.id, createdAt: post.createdAt, channel, nonce: counter.current });
    },
    [openFeed],
  );
  const done = useCallback((nonce: number) => setFocus((prev) => (prev && prev.nonce === nonce ? null : prev)), []);
  return { focus, show, done };
}
