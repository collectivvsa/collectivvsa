// Answers to meetings of the organizing team in the organizers' room. Each of the organizers answers yes
// or no, and the organizers see every answer by name.
import type { Pool, PoolClient } from 'pg';
import { pageUsernameDecrypter, sealedNameOf, type SealedName, type UsernameDecryptor } from '../participants/username.js';

type Queryable = Pool | PoolClient;

export type RoomAnswer = 'yes' | 'no';

export interface RoomMeetingAnswer {
  participantId: string;
  handle: string;
  name: string;
  sealedName: SealedName | null;
  answer: RoomAnswer;
  answeredAt: string;
}

export async function roomAnswersForPosts(
  db: Queryable,
  km: UsernameDecryptor,
  contentDekRef: string,
  postIds: string[],
): Promise<Map<string, RoomMeetingAnswer[]>> {
  const out = new Map<string, RoomMeetingAnswer[]>();
  if (postIds.length === 0) return out;
  const { rows } = await db.query<{ post_id: string; participant_id: string; handle: string; username_enc: Buffer | null; username_sealed: Buffer | null; username_hash_enc: Buffer | null; answer: RoomAnswer; answered_at: Date }>(
    `select a.post_id, a.participant_id, p.handle, p.username_enc, p.username_sealed, p.username_hash_enc, a.answer, a.answered_at
       from room_meeting_answers a join participants p on p.id = a.participant_id
      where a.post_id = any($1::uuid[])
      order by a.answered_at, a.participant_id`,
    [postIds],
  );
  const decrypt = pageUsernameDecrypter(km, contentDekRef);
  for (const r of rows) {
    const list = out.get(r.post_id) ?? [];
    list.push({
      participantId: r.participant_id,
      handle: r.handle,
      name: (await decrypt(r.username_enc)) ?? r.handle,
      sealedName: await sealedNameOf(km, contentDekRef, r.handle, r.username_sealed, r.username_hash_enc),
      answer: r.answer,
      answeredAt: r.answered_at.toISOString(),
    });
    out.set(r.post_id, list);
  }
  return out;
}

export async function setRoomAnswer(client: Queryable, postId: string, initiativeId: string, participantId: string, answer: RoomAnswer): Promise<void> {
  await client.query(
    `insert into room_meeting_answers (post_id, initiative_id, participant_id, answer)
     values ($1, $2, $3, $4)
     on conflict (post_id, participant_id) do update set answer = excluded.answer, answered_at = now()`,
    [postId, initiativeId, participantId, answer],
  );
}

// What is sent: the meeting, each answer with the handle and name but not the member ID, and the reader's
// own answer.
export function wireRoomMeeting<T extends { at: string; mode: string; where: string }>(meeting: T, answers: RoomMeetingAnswer[], viewerParticipantId: string | null) {
  return {
    ...meeting,
    answers: answers.map((a) => ({ handle: a.handle, name: a.name, sealedName: a.sealedName, answer: a.answer })),
    mine: answers.find((a) => a.participantId === viewerParticipantId)?.answer ?? null,
  };
}
