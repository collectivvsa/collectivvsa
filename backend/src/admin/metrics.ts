// The operator console's usage figures: counts across all groups only, never a row for one group, its
// title or domain, or any member's identity or contact.
import type { Pool } from 'pg';

export interface InitiativeActivity {
  gatheringOnly: number;
  strikeScheduled: number;
  strikeUnderway: number;
  meetingScheduled: number;
  unionDriveActive: number;
  existingUnion: number;
}

export interface InitiativeMetrics {
  total: number;
  createdLast24h: number;
  createdLast7d: number;
  withExistingUnion: number;
  unionDrivesStarted: number;
  nearingAutoDelete: number;
  activity: InitiativeActivity;
  byVerificationMethod: Record<string, number>;
  byIndustry: Record<string, number>;
}

export interface ParticipantMetrics {
  total: number;
  newLast24h: number;
  newLast7d: number;
  notifyOptIn: Record<'none' | 'email' | 'phone', number>;
  organizerSeats: number;
  accountsEver: number;
}

export interface CoOrganizerMetrics {
  initiativesWithCoOrganizers: number;
  accepted: number;
  pending: number;
  declined: number;
}

export interface EngagementMetrics {
  posts: number;
  polls: number;
  strikesScheduled: number;
  meetingsScheduled: number;
  strikeCommitments: number;
  meetingCommitments: number;
  pledges: number;
}

export interface UsageMetrics {
  initiatives: InitiativeMetrics;
  participants: ParticipantMetrics;
  coOrganizers: CoOrganizerMetrics;
  engagement: EngagementMetrics;
  generatedAt: string;
}

// Group counts, through the operator console's database role. Frozen groups and groups under a legal
// hold are counted like any other, since that role cannot see either state. Counts by sign-in method,
// industry and union status are running totals, which a group's closing does not reduce.
async function getInitiativeMetrics(db: Pool, inactivityDays: number): Promise<InitiativeMetrics> {
  const warnDays = Math.max(0, inactivityDays - 3);

  const [{ rows: totalsRows }, { rows: counterRows }] = await Promise.all([
    db.query<{
      total: number;
      created_24h: number;
      created_7d: number;
      nearing_delete: number;
      strike_scheduled: number;
      strike_underway: number;
      meeting_scheduled: number;
      gathering_only: number;
    }>(
      `select
         count(*)::int as total,
         count(*) filter (where created_at >= now() - interval '1 day')::int as created_24h,
         count(*) filter (where created_at >= now() - interval '7 days')::int as created_7d,
         count(*) filter (
           where (strike_date is null or strike_date <= now())
             and (meeting_date is null or meeting_date <= now())
             and greatest(
                   last_organizer_activity_at,
                   coalesce(strike_date, 'epoch'::timestamptz),
                   coalesce(meeting_date, 'epoch'::timestamptz)
                 ) < now() - make_interval(days => $1)
         )::int as nearing_delete,
         count(*) filter (where strike_date is not null and strike_date > now())::int as strike_scheduled,
         count(*) filter (where strike_date is not null and strike_date <= now())::int as strike_underway,
         count(*) filter (where meeting_date is not null)::int as meeting_scheduled,
         count(*) filter (where strike_date is null and meeting_date is null)::int as gathering_only
       from initiatives`,
      [warnDays],
    ),
    db.query<{ dimension: string; key: string; count: string }>(
      'select dimension, key, count from initiative_metric_counters',
    ),
  ]);

  const byVerificationMethod: Record<string, number> = {};
  const byIndustry: Record<string, number> = {};
  let withExistingUnion = 0;
  let unionDrivesStarted = 0;
  for (const r of counterRows) {
    const n = Number(r.count);
    if (r.dimension === 'verification_method') byVerificationMethod[r.key] = n;
    else if (r.dimension === 'industry') byIndustry[r.key] = n;
    else if (r.dimension === 'flag' && r.key === 'has_existing_union') withExistingUnion = n;
    else if (r.dimension === 'flag' && r.key === 'union_drive_started') unionDrivesStarted = n;
  }

  const t = totalsRows[0];
  return {
    total: t?.total ?? 0,
    createdLast24h: t?.created_24h ?? 0,
    createdLast7d: t?.created_7d ?? 0,
    withExistingUnion,
    unionDrivesStarted,
    nearingAutoDelete: t?.nearing_delete ?? 0,
    activity: {
      gatheringOnly: t?.gathering_only ?? 0,
      strikeScheduled: t?.strike_scheduled ?? 0,
      strikeUnderway: t?.strike_underway ?? 0,
      meetingScheduled: t?.meeting_scheduled ?? 0,
      unionDriveActive: unionDrivesStarted,
      existingUnion: withExistingUnion,
    },
    byVerificationMethod,
    byIndustry,
  };
}

// Member and co-organizer counts, through the web server's database role, because the operator
// console's role cannot read who is an organizer. It returns totals only: members, new members,
// notification choices, organizer seats, co-organizer states and member accounts ever made.
async function getParticipantMetrics(apiDb: Pool): Promise<{ participants: ParticipantMetrics; coOrganizers: CoOrganizerMetrics }> {
  const { rows } = await apiDb.query<{
    total: number;
    organizer_seats: number;
    new_24h: number;
    new_7d: number;
    notify_none: number;
    notify_email: number;
    notify_phone: number;
    co_accepted: number;
    co_pending: number;
    co_declined: number;
    co_initiatives: number;
    accounts_ever: number;
  }>(
    `select
       count(*) filter (where not is_organizer)::int as total,
       count(*) filter (where is_organizer)::int as organizer_seats,
       count(*) filter (where not is_organizer and joined_at >= now() - interval '1 day')::int as new_24h,
       count(*) filter (where not is_organizer and joined_at >= now() - interval '7 days')::int as new_7d,
       count(*) filter (where not is_organizer and not notify_email and not notify_phone)::int as notify_none,
       count(*) filter (where not is_organizer and notify_email)::int as notify_email,
       count(*) filter (where not is_organizer and notify_phone)::int as notify_phone,
       count(*) filter (where co_organizer_state = 'accepted')::int as co_accepted,
       count(*) filter (where co_organizer_state = 'pending')::int as co_pending,
       count(*) filter (where co_organizer_state = 'declined')::int as co_declined,
       count(distinct initiative_id) filter (where co_organizer_state = 'accepted')::int as co_initiatives,
       (select coalesce(sum(count), 0)::int from initiative_metric_counters where dimension = 'account' and key = 'member') as accounts_ever
     from participants`,
  );
  const r = rows[0];
  return {
    participants: {
      total: r?.total ?? 0,
      newLast24h: r?.new_24h ?? 0,
      newLast7d: r?.new_7d ?? 0,
      notifyOptIn: {
        none: r?.notify_none ?? 0,
        email: r?.notify_email ?? 0,
        phone: r?.notify_phone ?? 0,
      },
      organizerSeats: r?.organizer_seats ?? 0,
      accountsEver: r?.accounts_ever ?? 0,
    },
    coOrganizers: {
      initiativesWithCoOrganizers: r?.co_initiatives ?? 0,
      accepted: r?.co_accepted ?? 0,
      pending: r?.co_pending ?? 0,
      declined: r?.co_declined ?? 0,
    },
  };
}

// Counts of posts, polls ever made, strike and meeting dates, commitments and pledges across all
// groups.
async function getEngagementMetrics(db: Pool): Promise<EngagementMetrics> {
  const { rows } = await db.query<{
    posts: number;
    polls: number;
    strikes_scheduled: number;
    meetings_scheduled: number;
    strike_commitments: number;
    meeting_commitments: number;
    pledges: number;
  }>(
    `select
       (select count(*)::int from posts) as posts,
       (select coalesce(sum(count), 0)::int from initiative_metric_counters where dimension = 'post_type' and key = 'poll') as polls,
       (select count(*)::int from initiatives where strike_date is not null) as strikes_scheduled,
       (select count(*)::int from initiatives where meeting_date is not null) as meetings_scheduled,
       (select count(*)::int from strike_commitments) as strike_commitments,
       (select count(*)::int from meeting_commitments) as meeting_commitments,
       (select count(*)::int from authorization_pledges) as pledges`,
  );
  const r = rows[0];
  return {
    posts: r?.posts ?? 0,
    polls: r?.polls ?? 0,
    strikesScheduled: r?.strikes_scheduled ?? 0,
    meetingsScheduled: r?.meetings_scheduled ?? 0,
    strikeCommitments: r?.strike_commitments ?? 0,
    meetingCommitments: r?.meeting_commitments ?? 0,
    pledges: r?.pledges ?? 0,
  };
}

export async function getUsageMetrics(db: Pool, apiDb: Pool, inactivityDays: number): Promise<UsageMetrics> {
  const [initiatives, members, engagement] = await Promise.all([
    getInitiativeMetrics(db, inactivityDays),
    getParticipantMetrics(apiDb),
    getEngagementMetrics(db),
  ]);
  return {
    initiatives,
    participants: members.participants,
    coOrganizers: members.coOrganizers,
    engagement,
    generatedAt: new Date().toISOString(),
  };
}
