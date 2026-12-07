export function notWithheld(alias: string): string {
  return `${alias}.withheld_at is null`;
}

export function hasVisiblePost(memberAlias: string, audienceSql: string): string {
  return `exists (
    select 1 from posts po
     where po.author_participant_id = ${memberAlias}.id
       and po.audience = ${audienceSql}
       and ${notWithheld('po')}
  )`;
}
