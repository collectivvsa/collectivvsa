-- Up Migration

create table post_agreements (
  post_id        uuid not null references posts(id) on delete cascade,
  participant_id uuid not null references participants(id) on delete cascade,
  created_at     timestamptz not null default now(),
  primary key (post_id, participant_id)
);

create index post_agreements_post_id_idx on post_agreements (post_id);

grant select, insert, delete on post_agreements to cva_api;

-- Down Migration

revoke all privileges on post_agreements from cva_api;
drop table post_agreements;
