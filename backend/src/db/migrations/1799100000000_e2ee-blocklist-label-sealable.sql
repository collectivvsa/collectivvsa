-- Up Migration

grant update (label_enc) on initiative_email_blocklist to cva_api;

-- Down Migration

revoke update (label_enc) on initiative_email_blocklist from cva_api;
