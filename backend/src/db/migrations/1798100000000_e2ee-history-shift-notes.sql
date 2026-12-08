-- Lets the web server replace a strike shift's encrypted details, so an organizer's app can re-seal a note
-- kept plain in the group's history. Under a legal hold the hold guard refuses the change.
-- Up Migration

grant update (shift_enc) on strike_shifts to cva_api;

-- Down Migration

revoke update (shift_enc) on strike_shifts from cva_api;
