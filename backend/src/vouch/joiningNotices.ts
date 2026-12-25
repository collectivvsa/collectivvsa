// The automatic feed notices about joining: when the organizer turns joining with the invite code alone on or
// off, and when the organizer changes the invite code. None of them shows the code.
import { insertPost } from '../posts/repository.js';

const CODE_IS_ENOUGH_ON_ANNOUNCEMENT =
  'The organizer now lets people join with the invite code alone. Anyone who has the code can join and read everything here, including earlier posts.';
const CODE_IS_ENOUGH_OFF_ANNOUNCEMENT =
  'Joining with the invite code alone is off again. New members need to confirm workplace access. Members who joined with the code stay.';

const INVITE_CODE_CHANGED_ANNOUNCEMENT =
  'The organizer changed the invite code. Flyers, QR codes and links with the old one no longer let anyone join. Everyone already here stays and signs in as before. The organizing team has the new code.';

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

export const insertInviteCodeChangedNotice = (client: Client, initiativeId: string, km: KeyManager) =>
  insertJoiningNotice(client, initiativeId, INVITE_CODE_CHANGED_ANNOUNCEMENT, km);

export const insertCodeIsEnoughOffNotice = (client: Client, initiativeId: string, km: KeyManager) =>
  insertJoiningNotice(client, initiativeId, CODE_IS_ENOUGH_OFF_ANNOUNCEMENT, km);
