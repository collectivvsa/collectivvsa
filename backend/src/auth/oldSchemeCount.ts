// Counts the accounts still on the old sign-in scheme, and those that would have no way back to the new
// one, in one read-only snapshot. It reports totals only and names no group, member or credential.
import type { Pool, PoolClient } from 'pg';

export interface OldSchemeCount {
  memberAccounts: number;
  organizerCredentials: number;
  oldWayCodes: { members: number; organizers: number };
  formerOrganizersOnOldKey: number;
  noWayBack: { members: number; organizerSeats: number; organizerCredentials: number; formerOrganizers: number; total: number };
  initiativesWithNoWayBack: number;
  newSchemeWithoutKeyPair: number;
  inFlight: { handoverOffers: number; returnRequests: number };
}

// Runs in a read-only transaction that is always rolled back, so the database refuses any write made
// through it.
export async function withReadOnlySnapshot<T>(pool: Pool, use: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin transaction isolation level repeatable read read only');
    return await use(client);
  } finally {
    await client.query('rollback').catch(() => undefined);
    client.release();
  }
}

const DEFINITIONS = `
  live as (select id from initiatives where status <> 'closing'),
  member_reset as (
    select p.id from participants p
     where not p.is_organizer
       and p.username_hash_digest is not null
       and (p.username_hash_enc is not null or p.username_enc is not null)
       and p.notify_email and p.notify_email_enc is not null
  ),
  organizer_reset as (
    select initiative_id from organizer_contacts where notify_email and notify_email_enc is not null
  ),
  live_credentials as (
    select oc.id, oc.initiative_id, oc.participant_id, oc.key_scheme,
           (oc.key_scheme = 'derived'
             or (oc.participant_id is not null and exists (select 1 from organizer_reset r where r.initiative_id = oc.initiative_id)))
             as has_way_back
      from organizer_credentials oc join live l on l.id = oc.initiative_id
     where oc.revoked_at is null
  ),
  old_members as (
    select p.id, p.initiative_id, p.is_organizer,
           case when p.is_organizer
                then exists (select 1 from live_credentials c where c.participant_id = p.id and c.has_way_back)
                else exists (select 1 from member_reset r where r.id = p.id) end as has_way_back
      from participants p join live l on l.id = p.initiative_id
     where p.password_hash is not null and p.password_salt is null
  ),
  old_credentials as (select * from live_credentials where key_scheme = 'raw'),
  former_on_old_key as (
    select p.id, p.initiative_id, exists (select 1 from member_reset r where r.id = p.id) as has_way_back
      from participants p join live l on l.id = p.initiative_id
     where p.password_hash is null and p.former_organizer_at is not null and not p.is_organizer
       and exists (select 1 from organizer_credentials oc where oc.participant_id = p.id and oc.revoked_at is not null)
       and not exists (
         select 1 from organizer_credentials oc
          where oc.participant_id = p.id and oc.revoked_at is not null and oc.key_scheme = 'derived'
       )
  ),
  stranded as (
    select initiative_id from old_members where not has_way_back
    union all select initiative_id from old_credentials where not has_way_back
    union all select initiative_id from former_on_old_key where not has_way_back
  )`;

interface CountRow {
  member_accounts: number;
  organizer_credentials: number;
  member_codes: number;
  organizer_codes: number;
  former_on_old_key: number;
  stranded_members: number;
  stranded_seats: number;
  stranded_credentials: number;
  stranded_former: number;
  stranded_initiatives: number;
  without_key_pair: number;
  offers: number;
  returns: number;
}

export async function countOldSchemeAccounts(pool: Pool): Promise<OldSchemeCount> {
  const row = await withReadOnlySnapshot(pool, async (client) => {
    const { rows } = await client.query<CountRow>(
      `with ${DEFINITIONS}
       select
         (select count(*) from old_members)::int as member_accounts,
         (select count(*) from old_credentials)::int as organizer_credentials,
         (select count(*) from participants p join live l on l.id = p.initiative_id
           where p.recovery_selector is not null and p.private_key_by_recovery is null)::int as member_codes,
         (select count(*) from live_credentials c join organizer_credentials oc on oc.id = c.id
           where oc.recovery_selector is not null and oc.private_key_by_recovery is null)::int as organizer_codes,
         (select count(*) from former_on_old_key)::int as former_on_old_key,
         (select count(*) from old_members where not has_way_back and not is_organizer)::int as stranded_members,
         (select count(*) from old_members where not has_way_back and is_organizer)::int as stranded_seats,
         (select count(*) from old_credentials where not has_way_back)::int as stranded_credentials,
         (select count(*) from former_on_old_key where not has_way_back)::int as stranded_former,
         (select count(distinct initiative_id) from stranded)::int as stranded_initiatives,
         (select count(*) from participants p join live l on l.id = p.initiative_id
           where p.password_salt is not null and p.public_key is null)::int as without_key_pair,
         (select count(*) from organizer_handover_offers o join live l on l.id = o.initiative_id
           where o.status = 'offered' and o.outgoing_password_hash is not null and o.outgoing_password_salt is null)::int as offers,
         (select count(*) from organizer_returns r join live l on l.id = r.initiative_id
           where r.status in ('awaiting_proof', 'pending') and r.pending_password_hash is not null
             and r.pending_password_salt is null)::int as returns`,
    );
    return rows[0]!;
  });
  const noWayBack = {
    members: row.stranded_members,
    organizerSeats: row.stranded_seats,
    organizerCredentials: row.stranded_credentials,
    formerOrganizers: row.stranded_former,
    total: row.stranded_members + row.stranded_seats + row.stranded_credentials + row.stranded_former,
  };
  return {
    memberAccounts: row.member_accounts,
    organizerCredentials: row.organizer_credentials,
    oldWayCodes: { members: row.member_codes, organizers: row.organizer_codes },
    formerOrganizersOnOldKey: row.former_on_old_key,
    noWayBack,
    initiativesWithNoWayBack: row.stranded_initiatives,
    newSchemeWithoutKeyPair: row.without_key_pair,
    inFlight: { handoverOffers: row.offers, returnRequests: row.returns },
  };
}

export function formatOldSchemeCount(count: OldSchemeCount): string[] {
  const line = (label: string, n: number) => `  ${label.padEnd(62, '.')} ${n}`;
  const { noWayBack } = count;
  return [
    'Accounts still on the old sign-in scheme (stage 7b of the switch retirement):',
    line('member accounts on the old scheme', count.memberAccounts),
    line('organizer credentials on the old scheme (live)', count.organizerCredentials),
    line('unspent old-way recovery codes, members', count.oldWayCodes.members),
    line('unspent old-way recovery codes, organizers', count.oldWayCodes.organizers),
    line('former organizers with no member login and only an old key', count.formerOrganizersOnOldKey),
    'With NO way back once the old scheme is removed:',
    line('members (an email reset is not possible)', noWayBack.members),
    line("the organizer's own member password (their key has no way back)", noWayBack.organizerSeats),
    line('organizer credentials (no organizer email for a reset)', noWayBack.organizerCredentials),
    line('former organizers (no email reset on their member row)', noWayBack.formerOrganizers),
    line('TOTAL accounts with no way back', noWayBack.total),
    line('initiatives those accounts are in', count.initiativesWithNoWayBack),
    'Can sign in, but hold no key to open sealed messages with (not a gate):',
    line('members on the new scheme with no key pair', count.newSchemeWithoutKeyPair),
    'In flight (not accounts; each lapses on its own):',
    line('handover offers holding an old-scheme password', count.inFlight.handoverOffers),
    line('return requests holding an old-scheme password', count.inFlight.returnRequests),
    noWayBack.total === 0
      ? 'VERDICT: SAFE. No account would lose its last way back. The API may move.'
      : `VERDICT: DO NOT MOVE THE API. ${noWayBack.total} account(s) would have no way back.`,
  ];
}
