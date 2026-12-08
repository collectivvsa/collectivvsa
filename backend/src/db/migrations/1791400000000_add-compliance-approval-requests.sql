-- Adds requests for a legal-request approval, one row per request: the action, the target group, the case
-- reference, who asked and an expiry, under a short reference the approver looks up before approving.
-- Up Migration

-- The reference only names a request and authorizes nothing. Approving still takes the approver's own
-- id and secret.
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

-- The approver role may only read requests, every column but the id, and cannot file or cancel one.
-- Requests are filed by the legal-request tools on the owner connection.
grant select (reference, action, target, case_ref, requested_by, created_at, expires_at, cancelled_at)
  on compliance_approval_requests to cva_compliance_approver;

-- Down Migration
drop table if exists compliance_approval_requests;
