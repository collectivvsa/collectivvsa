-- Up Migration

alter table participants add column display_settings_enc bytea;

grant select (display_settings_enc), update (display_settings_enc) on participants to cva_api;

-- Down Migration

revoke select (display_settings_enc), update (display_settings_enc) on participants from cva_api;
alter table participants drop column display_settings_enc;
