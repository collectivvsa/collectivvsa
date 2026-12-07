-- Up Migration

grant update (shift_enc) on strike_shifts to cva_api;

-- Down Migration

revoke update (shift_enc) on strike_shifts from cva_api;
