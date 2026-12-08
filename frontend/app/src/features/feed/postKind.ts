// Decides a post's kind (poll, label, reply, event record, update or message) from the post alone, so
// every reader sees the same kind. A sealed label counts only once it opens on this device.
import type { Post } from '../../api/types';
import type { MessageKind } from './MessageRow';
import { postLabelOf } from '../../crypto/postLabel';

export function postKind(post: Post): MessageKind {
  if (post.type === 'poll') return 'poll';
  const label = postLabelOf(post);
  if (label === 'management') return 'management';
  if (label === 'win') return 'win';
  if (label === 'whyIn') return 'whyIn';
  if (post.replyTo) return 'reply';
  if (post.strikeEvent) return 'strike';
  if (post.meetingEvent || post.roomMeeting) return 'meeting';
  if (post.testEvent) return 'test';
  if (post.automated) return 'update';
  return post.notify ? 'update' : 'message';
}
