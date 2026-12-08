// Shared rules for which posts count as visible to members.

// The condition that a post is not withheld under a copyright notice, used by the reads members see.
export function notWithheld(alias: string): string {
  return `${alias}.withheld_at is null`;
}

// Whether a member has a post in a channel that is not withheld under a copyright notice. The members
// list, the Data tab and @mentions use it to decide whether an ordinary member's username is shown.
export function hasVisiblePost(memberAlias: string, audienceSql: string): string {
  return `exists (
    select 1 from posts po
     where po.author_participant_id = ${memberAlias}.id
       and po.audience = ${audienceSql}
       and ${notWithheld('po')}
  )`;
}
