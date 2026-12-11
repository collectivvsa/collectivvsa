// Answers to meetings of the organizing team in the organizers' room. Each of the organizers answers yes
// or no, and the organizers see every answer by name. An answer is stored under the member's keyed
// fingerprint for that meeting, and the server works out whose it is to show the name.
import type { Pool, PoolClient } from 'pg';
import { pageUsernameDecrypter, sealedNameOf, type SealedName, type UsernameDecryptor } from '../participants/username.js';
import { adoptLegacyRow, answerLinkKey, answerSeat, ownersOfLinks, seatLink, type AnswerKeyManager } from '../participants/answerLink.js';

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

export async function resolvedRoomAnswers(
  db: Queryable,
  km: AnswerKeyManager,
  contentDekRef: string,
  postIds: string[],
): Promise<Array<{ postId: string; participantId: string; answer: RoomAnswer; answeredAt: Date }>> {
  if (postIds.length === 0) return [];
  const { rows } = await db.query<{ post_id: string; initiative_id: string; participant_id: string | null; member_link: string | null; answer: RoomAnswer; answered_at: Date }>(
    `select post_id, initiative_id, participant_id, member_link, answer, answered_at from room_meeting_answers
      where post_id = any($1::uuid[])
      order by answered_at, coalesce(member_link, participant_id::text)`,
    [postIds],
  );
  const fingerprinted = rows.filter((r) => r.member_link !== null);
  const owners = new Map<string, string>();
  if (fingerprinted.length > 0) {
    const key = await answerLinkKey(km, contentDekRef);
    for (const initiativeId of new Set(fingerprinted.map((r) => r.initiative_id))) {
      const found = await ownersOfLinks(
        db,
        key,
        initiativeId,
        'room',
        fingerprinted.filter((r) => r.initiative_id === initiativeId).map((r) => ({ scope: r.post_id, link: r.member_link! })),
      );
      for (const [k, v] of found) owners.set(k, v);
    }
  }
  const out: Array<{ postId: string; participantId: string; answer: RoomAnswer; answeredAt: Date }> = [];
  for (const r of rows) {
    const participantId = r.participant_id ?? owners.get(`${r.post_id}:${r.member_link}`);
    if (participantId) out.push({ postId: r.post_id, participantId, answer: r.answer, answeredAt: r.answered_at });
  }
  return out;
}

export async function roomAnswersForPosts(
  db: Queryable,
  km: UsernameDecryptor & AnswerKeyManager,
  contentDekRef: string,
  postIds: string[],
): Promise<Map<string, RoomMeetingAnswer[]>> {
  const out = new Map<string, RoomMeetingAnswer[]>();
  const answers = await resolvedRoomAnswers(db, km, contentDekRef, postIds);
  if (answers.length === 0) return out;
  const { rows: members } = await db.query<{ id: string; handle: string; username_enc: Buffer | null; username_sealed: Buffer | null; username_hash_enc: Buffer | null }>(
    'select id, handle, username_enc, username_sealed, username_hash_enc from participants where id = any($1::uuid[])',
    [[...new Set(answers.map((a) => a.participantId))]],
  );
  const byId = new Map(members.map((m) => [m.id, m]));
  const decrypt = pageUsernameDecrypter(km, contentDekRef);
  for (const a of answers) {
    const m = byId.get(a.participantId);
    if (!m) continue;
    const list = out.get(a.postId) ?? [];
    list.push({
      participantId: a.participantId,
      handle: m.handle,
      name: (await decrypt(m.username_enc)) ?? m.handle,
      sealedName: await sealedNameOf(km, contentDekRef, m.handle, m.username_sealed, m.username_hash_enc),
      answer: a.answer,
      answeredAt: a.answeredAt.toISOString(),
    });
    out.set(a.postId, list);
  }
  return out;
}

export async function setRoomAnswer(
  client: Queryable,
  postId: string,
  initiativeId: string,
  participantId: string,
  answer: RoomAnswer,
  km: AnswerKeyManager,
): Promise<void> {
  const seat = await answerSeat(client, km, participantId);
  if (!seat || seat.initiativeId !== initiativeId) return;
  await adoptLegacyRow(client, seat, 'room', postId);
  await client.query(
    `insert into room_meeting_answers (post_id, initiative_id, member_link, answer)
     values ($1, $2, $3, $4)
     on conflict (post_id, member_link) do update set answer = excluded.answer, answered_at = now()`,
    [postId, initiativeId, seatLink(seat, 'room', postId), answer],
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
