-- Lets the web server change the label on a blocked address and nothing else on it, so an organizer's app
-- can re-seal a plain label with the room key. The address's digest and date cannot be changed.
-- Up Migration

grant update (label_enc) on initiative_email_blocklist to cva_api;

-- Down Migration

revoke update (label_enc) on initiative_email_blocklist from cva_api;
