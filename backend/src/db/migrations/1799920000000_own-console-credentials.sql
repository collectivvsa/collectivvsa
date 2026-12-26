-- Whether a console account's password and authenticator secret were chosen by the person who holds it, and a
-- counter that ends every session started with the ones before.
-- Up Migration

-- When the holder last chose their own. Empty means the temporary ones are still in use, and the console then opens
-- nothing but the screen that replaces them.
alter table admin_accounts add column credentials_own_at timestamptz;

-- Goes up by one whenever either is replaced. A session carries the number it was started under, and one with an
-- older number is refused.
alter table admin_accounts add column credential_generation integer not null default 0;
alter table admin_refresh_tokens add column credential_generation integer not null default 0;

-- Down Migration

alter table admin_refresh_tokens drop column credential_generation;
alter table admin_accounts drop column credential_generation;
alter table admin_accounts drop column credentials_own_at;
