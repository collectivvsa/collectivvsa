// Every rate limit and its size. Limits on joining and signing in are generous per IP address, because
// coworkers often share one, and tighter per account or email address.
import type { TokenBucketLimits } from './rateLimiter.js';

export const EMAIL_START_LIMITS: TokenBucketLimits = { capacity: 300, refillPerSecond: 300 / 60 };

export const RECOVERY_LINK_SUBJECT_LIMITS: TokenBucketLimits = { capacity: 6, refillPerSecond: 6 / 3600 };

export const EMAIL_START_RECIPIENT_LIMITS: TokenBucketLimits = { capacity: 10, refillPerSecond: 10 / 600 };

export const EMAIL_CONFIRM_LIMITS: TokenBucketLimits = { capacity: 30, refillPerSecond: 30 / 600 };

export const LOGIN_LIMITS: TokenBucketLimits = { capacity: 20, refillPerSecond: 20 / 300 };

export const LOGIN_ACCOUNT_LIMITS: TokenBucketLimits = { capacity: 12, refillPerSecond: 12 / 300 };
export const LOGIN_IP_VOLUME_LIMITS: TokenBucketLimits = { capacity: 300, refillPerSecond: 5 };

export const SSO_START_LIMITS: TokenBucketLimits = { capacity: 300, refillPerSecond: 300 / 60 };

export const MASS_INVITE_INITIATIVE_LIMITS: TokenBucketLimits = { capacity: 2200, refillPerSecond: 2200 / 86_400 };

export const SIGNUP_IP_LIMITS: TokenBucketLimits = { capacity: 300, refillPerSecond: 300 / 60 };
export const SIGNUP_IDENTITY_LIMITS: TokenBucketLimits = { capacity: 20, refillPerSecond: 20 / 600 };

export const CONSOLE_CREDENTIAL_LIMITS: TokenBucketLimits = { capacity: 10, refillPerSecond: 10 / 900 };

export const WRITE_LIMITS: TokenBucketLimits = { capacity: 120, refillPerSecond: 120 / 60 };

// The operator console's request log, per operator: 20 reads, then one every three seconds, so one
// operator cannot spend the whole project's allowance of log reads.
export const REQUEST_LOG_LIMITS: TokenBucketLimits = { capacity: 20, refillPerSecond: 20 / 60 };

export const ORGANIZER_BROADCAST_LIMITS: TokenBucketLimits = { capacity: 15, refillPerSecond: 15 / 300 };

export const OPERATOR_BROADCAST_LIMITS: TokenBucketLimits = { capacity: 10, refillPerSecond: 10 / 3600 };

export const REPORT_LIMITS: TokenBucketLimits = { capacity: 30, refillPerSecond: 30 / 86_400 };

export const ROSTER_READ_LIMITS: TokenBucketLimits = { capacity: 120, refillPerSecond: 120 / 60 };

// Searches are limited per member rather than per IP address, so one heavy searcher cannot lock out
// colleagues on the same network.
export const SEARCH_LIMITS: TokenBucketLimits = { capacity: 60, refillPerSecond: 60 / 300 };

// A fresh check-in code can be issued at most three times a day, which limits handing one person a new
// code to watch the count change.
export const CHECKIN_ROTATE_LIMITS: TokenBucketLimits = { capacity: 3, refillPerSecond: 3 / 86_400 };

export const INVITE_CODE_CHANGE_LIMITS: TokenBucketLimits = { capacity: 3, refillPerSecond: 3 / 86_400 };

export const PUBLIC_SUMMARY_LIMITS: TokenBucketLimits = { capacity: 120, refillPerSecond: 120 / 60 };

export const DRAFT_LIMITS: TokenBucketLimits = { capacity: 20, refillPerSecond: 20 / 600 };

export const SUPPORT_AVATAR_LIMITS: TokenBucketLimits = { capacity: 120, refillPerSecond: 120 / 60 };

// The limits for joining with the code and vouching. The record a vouch signing request leaves holds a
// keyed hash of the IP address and expires within 51 minutes of the last request.
export const IN_PERSON_CREATE_IP_LIMITS: TokenBucketLimits = { capacity: 3, refillPerSecond: 3 / 86_400 };
export const OPEN_JOIN_IP_LIMITS: TokenBucketLimits = { capacity: 30, refillPerSecond: 30 / 3600 };
export const VOUCH_CODES_PER_LEAD_LIMITS: TokenBucketLimits = { capacity: 30, refillPerSecond: 30 / 86_400 };
export const VOUCH_SIGN_IP_LIMITS: TokenBucketLimits = { capacity: 50, refillPerSecond: 1 / 60 };
