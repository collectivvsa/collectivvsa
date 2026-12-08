-- Adds a member's display settings in the group (language, light or dark, and theme) so they follow the
-- member to each device. One value encrypted under the group's content key, empty until the member
-- chooses.
-- Up Migration

alter table participants add column display_settings_enc bytea;

-- Only the web server may read or set it. The operator console and the notification sender cannot.
grant select (display_settings_enc), update (display_settings_enc) on participants to cva_api;

-- Down Migration

revoke select (display_settings_enc), update (display_settings_enc) on participants from cva_api;
alter table participants drop column display_settings_enc;
