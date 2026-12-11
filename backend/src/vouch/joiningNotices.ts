// The two automatic feed notices posted when the organizer turns joining with the invite code alone on or
// off.
import { insertPost } from '../posts/repository.js';

const CODE_IS_ENOUGH_ON_ANNOUNCEMENT =
  'The organizer now lets people join with the invite code alone. Anyone who has the code can join and read everything here, including earlier posts.';
const CODE_IS_ENOUGH_OFF_ANNOUNCEMENT =
  'Joining with the invite code alone is off again. New members need to confirm workplace access. Members who joined with the code stay.';

type Client = Parameters<typeof insertPost>[0];
type KeyManager = Parameters<typeof insertPost>[2];

const insertJoiningNotice = (client: Client, initiativeId: string, content: string, km: KeyManager) =>
  insertPost(
    client,
    {
      initiativeId,
      type: 'update',
      content,
      question: null,
      options: null,
      closesAt: null,
      authorType: 'organizer',
      authorParticipantId: null,
      notify: true,
      automated: true,
    },
    km,
  );

export const insertCodeIsEnoughOnNotice = (client: Client, initiativeId: string, km: KeyManager) =>
  insertJoiningNotice(client, initiativeId, CODE_IS_ENOUGH_ON_ANNOUNCEMENT, km);

export const insertCodeIsEnoughOffNotice = (client: Client, initiativeId: string, km: KeyManager) =>
  insertJoiningNotice(client, initiativeId, CODE_IS_ENOUGH_OFF_ANNOUNCEMENT, km);
