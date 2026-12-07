-- Up Migration

alter table organizer_credentials
  add column key_scheme text not null default 'raw',
  add column private_key_by_key text,
  add column private_key_by_recovery text;

alter table organizer_credentials add constraint organizer_credentials_key_scheme_known
  check (key_scheme in ('raw', 'derived'));
alter table organizer_credentials add constraint organizer_credentials_locked_key_shape
  check ((private_key_by_key is null or private_key_by_key ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$')
     and (private_key_by_recovery is null or private_key_by_recovery ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'));
alter table organizer_credentials add constraint organizer_credentials_locked_key_is_derived
  check ((private_key_by_key is null and private_key_by_recovery is null) or key_scheme = 'derived');

alter table organizer_handover_offers
  add column outgoing_password_salt text,
  add column outgoing_private_key_by_password text;
alter table organizer_handover_offers add constraint organizer_handover_offers_outgoing_key_shape
  check ((outgoing_password_salt is null or outgoing_password_salt ~ '^[A-Za-z0-9_-]{22}$')
     and (outgoing_private_key_by_password is null or outgoing_private_key_by_password ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'));
alter table organizer_handover_offers add constraint organizer_handover_offers_outgoing_key_whole
  check ((outgoing_private_key_by_password is null or outgoing_password_salt is not null)
     and (outgoing_password_salt is null or outgoing_password_hash is not null));
alter table organizer_handover_offers drop constraint organizer_handover_offers_secret_only_while_open;
alter table organizer_handover_offers add constraint organizer_handover_offers_secret_only_while_open
  check (status = 'offered'
         or (outgoing_password_hash is null and outgoing_password_salt is null and outgoing_private_key_by_password is null));

alter table organizer_returns
  add column pending_password_salt text,
  add column pending_private_key_by_password text;
alter table organizer_returns add constraint organizer_returns_pending_key_shape
  check ((pending_password_salt is null or pending_password_salt ~ '^[A-Za-z0-9_-]{22}$')
     and (pending_private_key_by_password is null or pending_private_key_by_password ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'));
alter table organizer_returns add constraint organizer_returns_pending_key_whole
  check ((pending_private_key_by_password is null or pending_password_salt is not null)
     and (pending_password_salt is null or pending_password_hash is not null));
alter table organizer_returns drop constraint organizer_returns_secrets_only_while_live;
alter table organizer_returns add constraint organizer_returns_secrets_only_while_live
  check (status in ('awaiting_proof', 'pending')
         or (pending_password_hash is null and link_token is null and link_selector is null and link_verifier_hash is null
             and pending_password_salt is null and pending_private_key_by_password is null));

-- Down Migration

alter table organizer_returns drop constraint organizer_returns_secrets_only_while_live;
alter table organizer_returns drop constraint organizer_returns_pending_key_whole;
alter table organizer_returns drop constraint organizer_returns_pending_key_shape;
alter table organizer_returns drop column pending_private_key_by_password;
alter table organizer_returns drop column pending_password_salt;
alter table organizer_returns add constraint organizer_returns_secrets_only_while_live
  check (status in ('awaiting_proof', 'pending') or (pending_password_hash is null and link_token is null
         and link_selector is null and link_verifier_hash is null));

alter table organizer_handover_offers drop constraint organizer_handover_offers_secret_only_while_open;
alter table organizer_handover_offers drop constraint organizer_handover_offers_outgoing_key_whole;
alter table organizer_handover_offers drop constraint organizer_handover_offers_outgoing_key_shape;
alter table organizer_handover_offers drop column outgoing_private_key_by_password;
alter table organizer_handover_offers drop column outgoing_password_salt;
alter table organizer_handover_offers add constraint organizer_handover_offers_secret_only_while_open
  check (status = 'offered' or outgoing_password_hash is null);

alter table organizer_credentials drop constraint organizer_credentials_locked_key_is_derived;
alter table organizer_credentials drop constraint organizer_credentials_locked_key_shape;
alter table organizer_credentials drop constraint organizer_credentials_key_scheme_known;
alter table organizer_credentials drop column private_key_by_recovery;
alter table organizer_credentials drop column private_key_by_key;
alter table organizer_credentials drop column key_scheme;
