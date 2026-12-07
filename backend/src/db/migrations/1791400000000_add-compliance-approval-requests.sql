-- Up Migration

create table compliance_approval_requests (
  id           uuid primary key default gen_random_uuid(),
  reference    text not null unique,
  action       text not null,
  target       text not null,
  case_ref     text not null,
  requested_by text,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  cancelled_at timestamptz
);

create index compliance_approval_requests_open_idx
  on compliance_approval_requests (reference)
  where cancelled_at is null;

grant select (reference, action, target, case_ref, requested_by, created_at, expires_at, cancelled_at)
  on compliance_approval_requests to cva_compliance_approver;

-- Down Migration
drop table if exists compliance_approval_requests;
