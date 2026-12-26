// Every setting the server reads from its environment, checked at start. In production it refuses to start
// with a setting that would weaken a protection, and the notes below say what each refusal protects.
import { parse as parseConnectionString } from 'pg-connection-string';
import { IMPLEMENTED_SMS_PROVIDERS } from './notifications/smsSender.js';
import { COUNTRY } from './countries/index.js';
export interface OAuthCredentials {
  clientId: string;
  clientSecret: string;
}

// The operator console's settings: its token-signing key, the AES-256-GCM key for operators' two-factor
// secrets, its database connection, the origins allowed to call it, the log view its request log reads and
// the hosting site whose downloads it shows.
export interface AdminConfig {
  jwtSigningSecret: Buffer;
  totpEncKey: Buffer;
  databaseUrl: string;
  frontendOrigins: string[];
  requestLogView: string | null;
  hostingSite: HostingSite | null;
}

export interface HostingSite {
  project: string;
  site: string;
}

// The hosting site whose hourly downloads the operator console shows, named as
// projects/<project>/sites/<site>. Any other shape stops the server from starting.
export function parseHostingSite(raw: string | undefined): HostingSite | null {
  const value = raw?.trim();
  if (!value) return null;
  const m = /^projects\/([a-z][a-z0-9-]{4,28}[a-z0-9])\/sites\/([a-z0-9-]{1,63})$/.exec(value);
  if (!m) throw new Error('HOSTING_SITE must name a hosting site as projects/<project>/sites/<site>.');
  return { project: m[1]!, site: m[2]! };
}

// The log view the operator console's request log reads, when one is set. A value not shaped like a log
// view's full name stops the server from starting.
export function parseRequestLogView(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (!/^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/locations\/[a-z0-9-]+\/buckets\/[A-Za-z0-9_-]+\/views\/[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error(
      'REQUEST_LOG_VIEW must be a log view\'s full name, projects/<project>/locations/<location>/buckets/<bucket>/views/<view>.',
    );
  }
  return value;
}

// Web Push settings. The public key and the subject are public values, and only the notification sender
// signs push messages.
export interface WebPushConfig {
  publicKey: string;
  privateKey: string | null;
  subject: string;
}

export type EmailProvider = 'console' | 'postmark' | 'ses';

export interface PostmarkConfig {
  serverToken: string;
  from: string;
  messageStream: string;
  broadcastStream: string;
}

export interface SesConfig {
  from: string;
  region: string;
}

export type KeyManagerProvider = 'dev' | 'gcp-kms';

// The production key store's project, and the master secret for identity fingerprints, which only the web
// server and the legal-request tools carry.
export interface GcpKmsConfig {
  projectId: string;
  identityHmacMaster: Buffer | null;
  keyName?: string;
}

export type CsamScannerProvider = 'noop' | 'photodna';

export const SMS_PROVIDERS = ['none', 'twilio'] as const;
export type SmsProvider = (typeof SMS_PROVIDERS)[number];

export interface NcmecReportingConfig {
  endpoint: string;
  credential: string;
}

export interface Config {
  nodeEnv: 'development' | 'test' | 'production';
  isDevelopment: boolean;
  isTest: boolean;
  isProduction: boolean;
  port: number;
  trustProxy: boolean | string;
  emailProvider: EmailProvider;
  digestEmailProvider: EmailProvider;
  postmark: PostmarkConfig | null;
  ses: SesConfig | null;
  keyManagerProvider: KeyManagerProvider;
  gcpKms: GcpKmsConfig | null;
  databaseUrl: string;
  notificationWorkerDatabaseUrl?: string;
  closeWorkerDatabaseUrl?: string;
  redisUrl: string;
  queuePrefix: string;
  jwtSigningSecret: Buffer | null;
  frontendOrigin: string;
  frontendOrigins: string[];
  operatorConsoleOrigin: string | null;
  closeGracePeriodMs: number;
  // How coarsely the roster and summary the organizers see move in time: they are served as of the start
  // of each window, five minutes by default, so reads within one window are identical.
  rosterVisibilityWindowMs: number;
  adminMetricsCacheSeconds: number;
  // A group with no organizer or co-organizer activity for this many days is closed and deleted, 14 by
  // default. A roster window that is not a whole number of five-minute steps is refused, since join times
  // are stored to that step.
  inactivityAutoDeleteDays: number;
  legalHoldDays: number;
  legalHoldRenewalDays: number;
  policyVersion: string;
  policyEffectiveDate: string | null;
  policyEffectiveTimeZone: string;
  policyTexts: Readonly<Record<string, string>>;
  inactivitySweepIntervalMs: number;
  pollCollapseSweepIntervalMs: number;
  googleOAuth: OAuthCredentials | null;
  microsoftOAuth: OAuthCredentials | null;
  admin: AdminConfig | null;
  complianceApproverDatabaseUrl: string | null;
  webPush: WebPushConfig | null;
  mediaUploadsEnabled: boolean;
  csamScanner: CsamScannerProvider;
  ncmecReporting: NcmecReportingConfig | null;
  smsNotificationsEnabled: boolean;
  professionalOrganizersEnabled: boolean;
  v313SealedSince: string | null;
  smsProvider: SmsProvider;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function requiredSecret(name: string, minBytes: number): Buffer {
  const buf = Buffer.from(required(name), 'hex');
  if (buf.length < minBytes) {
    throw new Error(`${name} must decode to at least ${minBytes} bytes of hex`);
  }
  return buf;
}

function optionalOAuthCredentials(envPrefix: string): OAuthCredentials | null {
  const clientId = process.env[`${envPrefix}_CLIENT_ID`];
  const clientSecret = process.env[`${envPrefix}_CLIENT_SECRET`];
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

function optionalWebPush(): WebPushConfig | null {
  const publicKey = process.env.WEB_PUSH_VAPID_PUBLIC_KEY;
  const privateKey = process.env.WEB_PUSH_VAPID_PRIVATE_KEY;
  const subject = process.env.WEB_PUSH_SUBJECT;
  return publicKey && subject ? { publicKey, privateKey: privateKey ?? null, subject } : null;
}

function optionalSecret(name: string, minBytes: number): Buffer | null {
  const raw = process.env[name];
  if (!raw) {
    return null;
  }
  const buf = Buffer.from(raw, 'hex');
  if (buf.length < minBytes) {
    throw new Error(`${name} must decode to at least ${minBytes} bytes of hex`);
  }
  return buf;
}

export const JOIN_TIME_STEP_MS = 5 * 60 * 1000;
export function rosterWindowEnv(): number {
  const ms = positiveIntEnv('ROSTER_VISIBILITY_WINDOW_MS', JOIN_TIME_STEP_MS);
  if (ms % JOIN_TIME_STEP_MS !== 0) {
    throw new Error(`ROSTER_VISIBILITY_WINDOW_MS must be a multiple of ${JOIN_TIME_STEP_MS} (five minutes), the step join times are stored to (got ${ms})`);
  }
  return ms;
}

function positiveIntEnv(name: string, def: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return def;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`${name} must be a positive number (got "${raw}")`);
  }
  return n;
}

// Outside production only: the operator console's connection is derived from the web server's, with the
// operator role's credentials swapped in.
function deriveDevAdminDatabaseUrl(apiUrl: string): string {
  const schemeEnd = apiUrl.indexOf('://');
  if (schemeEnd === -1) {
    throw new Error(
      'API_DATABASE_URL is not a Postgres connection URL, so no dev cva_admin connection can be derived ' +
        'from it. Set ADMIN_DATABASE_URL explicitly.',
    );
  }
  const authorityStart = schemeEnd + '://'.length;
  const delimiters = ['/', '?', '#']
    .map((c) => apiUrl.indexOf(c, authorityStart))
    .filter((i) => i !== -1);
  const authorityEnd = delimiters.length > 0 ? Math.min(...delimiters) : apiUrl.length;
  const authority = apiUrl.slice(authorityStart, authorityEnd);
  const at = authority.lastIndexOf('@');
  const hostPort = at === -1 ? authority : authority.slice(at + 1);
  const derived =
    apiUrl.slice(0, authorityStart) +
    'cva_admin:cva_admin_dev_password@' +
    hostPort +
    apiUrl.slice(authorityEnd);

  const role = parseConnectionString(derived).user;
  if (role !== 'cva_admin') {
    throw new Error(
      `Derived a dev admin connection that pg reads as ${JSON.stringify(role)} rather than cva_admin. ` +
        'Set ADMIN_DATABASE_URL explicitly rather than relying on the derive.',
    );
  }
  return derived;
}

// The role a connection string signs in as, read with the database driver's own parser. A string naming no
// role is refused.
function parseDbUsername(connectionString: string, label: string): string {
  const user = parseConnectionString(connectionString).user?.trim();
  if (!user) {
    throw new Error(
      `${label} names no role, so there is no way to verify which role it connects as. A Postgres ` +
        'connection string must carry its user — postgres://ROLE:password@host/db, or ' +
        'postgres://ROLE:password@/db?host=/cloudsql/PROJECT:REGION:INSTANCE for a Cloud SQL socket. ' +
        'Without one, pg connects as PGUSER or the OS account. ' +
        'See docs/infra-provisioning-runbook.md §2.4.',
    );
  }
  return user;
}

// Every job queue key carries this deployment's prefix, so two deployments sharing one Redis never take
// each other's jobs. A prefix with characters that would reshape the keys or match other keys is refused.
export function resolveQueuePrefix(rawPrefix: string | undefined, nodeEnv: string): string {
  const explicit = rawPrefix?.trim();
  if (!explicit) return `cva-${nodeEnv}`;
  if (!/^[A-Za-z0-9_-]+$/.test(explicit)) {
    throw new Error(
      `QUEUE_PREFIX must contain only letters, digits, '-' and '_' (got ${JSON.stringify(explicit)}). It becomes part of `
        + "every Redis key as `<prefix>:<queue>:...`, so ':' would reshape the keys and a glob metacharacter "
        + 'would make BullMQ match keys belonging to another deployment.',
    );
  }
  return explicit;
}

const VALID_NODE_ENVS = ['development', 'test', 'production'] as const;

export type Workload = 'api' | 'notification' | 'close' | 'compliance' | 'all';

// SHA-256 of the four policy documents as this release serves them, per language. A member's acceptance
// records the policy version, the language and this digest.
export const POLICY_TEXT_SHA256_DEFAULT: Readonly<Record<string, string>> = {
  en: '47867b2bd72e009ec631db0257ac10f6ba295c2fc25fa6729f4fb333d8a1a7af',
  es: 'c30e8fb068845d8f069b49df7b2298187bf5ccdb7ef0df6d6330ca4e55a84a6c',
};

export const POLICY_LANGUAGE_DEFAULT = 'en';

// Each allowed origin must be exact: a scheme, host and port, with no path, credentials or wildcard.
export function parseOriginList(raw: string, varName: string): string[] {
  const origins = raw
    .split(',')
    .map((entry) => entry.trim().replace(/\/+$/, ''))
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      let normalized: string;
      try {
        normalized = new URL(entry).origin;
      } catch {
        throw new Error(`${varName} entry '${entry}' is not a valid absolute origin (scheme://host[:port]).`);
      }
      if (normalized !== entry) {
        throw new Error(
          `${varName} entry '${entry}' is not a bare origin — use '${normalized}' (no path, no trailing slash, no credentials).`,
        );
      }
      if (normalized.includes('*')) {
        throw new Error(`${varName} entry '${entry}' contains a wildcard. CORS here is exact-match, so list each origin.`);
      }
      return normalized;
    })
    .filter((entry, index, all) => all.indexOf(entry) === index);
  if (origins.length === 0) {
    throw new Error(`${varName} must contain at least one origin.`);
  }
  return origins;
}

export function parsePolicyEffectiveDate(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(
      `POLICY_EFFECTIVE_DATE is "${value}" — expected a plain calendar date, YYYY-MM-DD, matching the `
        + 'form POLICY_VERSION uses. Leave it unset if counsel has not set an effective date.',
    );
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error(`POLICY_EFFECTIVE_DATE is "${value}" — not a real calendar date.`);
  }
  return value;
}

export function parsePolicyEffectiveTimeZone(raw: string | undefined): string {
  const value = raw?.trim() || COUNTRY.policyTimeZone;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
  } catch {
    throw new Error(
      `POLICY_EFFECTIVE_TIMEZONE is "${value}" — expected an IANA zone name such as `
        + `${COUNTRY.policyTimeZone}. Leave it unset for the default.`,
    );
  }
  return value;
}

function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(instant));
  const at = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  const asIfUtc = Date.UTC(at('year'), at('month') - 1, at('day'), at('hour') % 24, at('minute'), at('second'));
  return asIfUtc - instant;
}

function startOfDayUtc(date: string, timeZone: string): number {
  const utcMidnight = Date.parse(`${date}T00:00:00Z`);
  const guess = utcMidnight - zoneOffsetMs(utcMidnight, timeZone);
  return utcMidnight - zoneOffsetMs(guess, timeZone);
}

// Whether the current policy edition binds yet, decided by the server's clock from midnight in the
// configured time zone, so no device clock is involved.
export function isPolicyInEffect(
  effectiveDate: string | null,
  timeZone: string,
  now: Date = new Date(),
): boolean | null {
  if (effectiveDate === null) return null;
  return now.getTime() >= startOfDayUtc(effectiveDate, timeZone);
}

function parsePolicyTexts(raw: string): Record<string, string> {
  const texts: Record<string, string> = {};
  for (const entry of raw.split(',')) {
    const part = entry.trim();
    if (!part) continue;
    const match = /^([a-z]{2}):([0-9a-f]{64})$/.exec(part.toLowerCase());
    if (!match) {
      throw new Error(
        `POLICY_TEXT_SHA256 entry "${part}" is not <language>:<64 hex>. Expected one entry per `
          + 'published language, e.g. POLICY_TEXT_SHA256=en:77ca...,es:1f3b...',
      );
    }
    texts[match[1]!] = match[2]!;
  }
  if (Object.keys(texts).length === 0) {
    throw new Error('POLICY_TEXT_SHA256 is set but names no language. Unset it to use the built-in defaults.');
  }
  if (!texts[POLICY_LANGUAGE_DEFAULT]) {
    throw new Error(`POLICY_TEXT_SHA256 must include "${POLICY_LANGUAGE_DEFAULT}", the governing edition.`);
  }
  return texts;
}

// Reads the settings for one process. The web server, the notification sender and the closing process each
// get only their own database credential, and only the web server gets the token-signing secret, the
// sign-in provider secrets and the operator console settings.
export function loadConfig(workload: Workload = 'all'): Config {
  const rawNodeEnv = process.env.NODE_ENV ?? 'development';
  // Refuses to start when no environment is named but a production key store or mail provider is chosen,
  // since an unnamed environment would turn every production check off.
  if (process.env.NODE_ENV === undefined) {
    const prodOnly = [
      process.env.KEY_MANAGER === 'gcp-kms' ? 'KEY_MANAGER=gcp-kms' : null,
      process.env.EMAIL_PROVIDER && process.env.EMAIL_PROVIDER !== 'console' ? `EMAIL_PROVIDER=${process.env.EMAIL_PROVIDER}` : null,
    ].filter(Boolean);
    if (prodOnly.length > 0) {
      throw new Error(
        `NODE_ENV is unset but production-only providers are configured (${prodOnly.join(', ')}). ` +
          'Refusing to boot: an unset NODE_ENV defaults to development, which silently disables every ' +
          'production guard (secure cookies, the TRUST_PROXY requirement, the published POLICY_VERSION, ' +
          'the FRONTEND_ORIGIN check, the CONF-7 media interlock). Set NODE_ENV=production explicitly.',
      );
    }
  }
  // An unknown environment name is refused for the same reason.
  if (!(VALID_NODE_ENVS as readonly string[]).includes(rawNodeEnv)) {
    throw new Error(
      `Invalid NODE_ENV=${JSON.stringify(rawNodeEnv)} — must be one of ${VALID_NODE_ENVS.join(', ')}. ` +
        'Refusing to boot: an unrecognized value would silently disable production guards.',
    );
  }
  const nodeEnv = rawNodeEnv as Config['nodeEnv'];
  const isTest = nodeEnv === 'test';
  const isProduction = nodeEnv === 'production';
  const port = Number(process.env.PORT ?? 3000);
  const dbEnvVar =
    workload === 'notification'
      ? isTest
        ? 'TEST_NOTIFICATION_WORKER_DATABASE_URL'
        : 'NOTIFICATION_WORKER_DATABASE_URL'
      : workload === 'close'
        ? isTest
          ? 'TEST_CLOSE_WORKER_DATABASE_URL'
          : 'CLOSE_WORKER_DATABASE_URL'
        : isTest
          ? 'TEST_API_DATABASE_URL'
          : 'API_DATABASE_URL';
  const databaseUrl = required(dbEnvVar);

  const adminJwtSecret = optionalSecret('ADMIN_JWT_SIGNING_SECRET', 32);
  const adminTotpKey = optionalSecret('ADMIN_TOTP_ENC_KEY', 32);
  let adminBase: Omit<AdminConfig, 'frontendOrigins'> | null = null;
  const isApiWorkload = workload === 'api' || workload === 'all';
  if (isApiWorkload && adminJwtSecret && adminTotpKey) {
    const adminDatabaseUrl =
      process.env.ADMIN_DATABASE_URL ?? (isProduction ? databaseUrl : deriveDevAdminDatabaseUrl(databaseUrl));
    // In production the operator console must connect under its own database role, never the web server's,
    // since the grants that limit what the console can read belong to that role. The check compares the
    // roles the two connections sign in as.
    if (isProduction && (!process.env.ADMIN_DATABASE_URL || adminDatabaseUrl === databaseUrl)) {
      throw new Error(
        'ADMIN_DATABASE_URL must be set in production and must differ from API_DATABASE_URL, so the operator ' +
          'dashboard connects as the restricted cva_admin role (not cva_api). See docs/infra-provisioning-runbook.md §2.4.',
      );
    }
    if (isProduction) {
      const adminUser = parseDbUsername(adminDatabaseUrl, 'ADMIN_DATABASE_URL');
      const apiUser = parseDbUsername(databaseUrl, 'API_DATABASE_URL');
      if (adminUser === apiUser) {
        throw new Error(
          `ADMIN_DATABASE_URL connects as the same role as API_DATABASE_URL (${adminUser}). The operator ` +
            'dashboard must authenticate as the restricted cva_admin role — its blindness to identity/domain/' +
            'content is enforced by DB column grants, which do nothing if the connection is cva_api. ' +
            'See docs/infra-provisioning-runbook.md §2.4.',
        );
      }
    }
    adminBase = {
      jwtSigningSecret: adminJwtSecret,
      totpEncKey: adminTotpKey,
      databaseUrl: adminDatabaseUrl,
      requestLogView: parseRequestLogView(process.env.REQUEST_LOG_VIEW),
      hostingSite: parseHostingSite(process.env.HOSTING_SITE),
    };
  }

  const trustProxyRaw = process.env.TRUST_PROXY?.trim();
  // In production the web server must be told which proxy to trust. Unset, every client would share one
  // rate-limit bucket.
  if (isProduction && isApiWorkload && !trustProxyRaw) {
    throw new Error(
      'TRUST_PROXY must be set explicitly in production — the IP/CIDR allowlist of your ingress (e.g. ' +
        'your load balancer\'s egress range), or "false" for a direct-connect deploy. Leaving it unset ' +
        'silently collapses per-IP rate limiting into a single bucket. (Do NOT use "true" in production — ' +
        'it trusts every X-Forwarded-For hop and lets clients forge request.ip. A hop COUNT is no longer ' +
        'accepted at all: fastify removed it in 5.12.1 as spoofable, GHSA-3m5p-2c4r-xxw2.)' +
        ' ON CLOUD RUN the answer is `linklocal`: its front end connects from 169.254.169.126 and appends the real client IP LAST, so proxy-addr skips the trusted front end and stops at the client (measured 2026-09-07; see test/lib/trustProxyCloudRun.test.ts).',
    );
  }
  // Trusting every proxy hop is refused in production, however it is written, since a client could then
  // forge its address and get past the sign-in throttles and the operator two-factor lockout.
  const ALL_ROUTES_CIDRS = ['0.0.0.0/0', '::/0', '::ffff:0.0.0.0/0'];
  const trustProxyEntries = (trustProxyRaw ?? '').split(',').map((entry) => entry.trim().toLowerCase());
  if (isProduction && trustProxyEntries.some((entry) => ALL_ROUTES_CIDRS.includes(entry))) {
    throw new Error(
      'TRUST_PROXY contains an all-routes CIDR (0.0.0.0/0 or ::/0), which trusts every X-Forwarded-For hop — ' +
        'identical in effect to TRUST_PROXY=true, which is refused in production for the same reason: a client ' +
        'can forge request.ip and bypass the per-IP login throttle + admin TOTP lockout. Set the trusted proxy ' +
        'actual IP/CIDR range of your ingress.' +
        ' ON CLOUD RUN the answer is `linklocal`: its front end connects from 169.254.169.126 and appends the real client IP LAST, so proxy-addr skips the trusted front end and stops at the client (measured 2026-09-07; see test/lib/trustProxyCloudRun.test.ts).',
    );
  }
  if (isProduction && trustProxyRaw === 'true') {
    throw new Error(
      'TRUST_PROXY=true is unsafe in production: it trusts every X-Forwarded-For hop, letting a client ' +
        'forge request.ip and bypass the per-IP login throttle + admin TOTP lockout. Set it to the trusted ' +
        'IP/CIDR allowlist of your ingress — or "false" for a genuine direct-connect deploy.' +
        ' ON CLOUD RUN the answer is `linklocal`: its front end connects from 169.254.169.126 and appends the real client IP LAST, so proxy-addr skips the trusted front end and stops at the client (measured 2026-09-07; see test/lib/trustProxyCloudRun.test.ts).',
    );
  }
  // A proxy hop count is refused everywhere, since a client could pad the forwarded header and shift which
  // address the count lands on.
  if (trustProxyRaw && /^\d+$/.test(trustProxyRaw)) {
    throw new Error(
      `TRUST_PROXY=${trustProxyRaw} is a proxy HOP COUNT, which fastify removed in 5.12.1 as spoofable ` +
        '(GHSA-3m5p-2c4r-xxw2: a client can pad X-Forwarded-For and shift which address the count lands ' +
        'on). Set the IP/CIDR allowlist of your ingress instead — the only form that names a real trust ' +
        'boundary — or "false" for a direct-connect deploy. ("true" is refused in production for the same ' +
        'forged-request.ip reason.)' +
        ' ON CLOUD RUN the answer is `linklocal`: its front end connects from 169.254.169.126 and appends the real client IP LAST, so proxy-addr skips the trusted front end and stops at the client (measured 2026-09-07; see test/lib/trustProxyCloudRun.test.ts).',
    );
  }
  const trustProxy: boolean | string = !trustProxyRaw
    ? false
    : trustProxyRaw === 'true'
      ? true
      : trustProxyRaw === 'false'
        ? false
        : trustProxyRaw;

  const parseEmailProvider = (v: string | undefined): EmailProvider => {
    const p = v?.trim().toLowerCase();
    return p === 'postmark' || p === 'ses' || p === 'console' ? p : 'console';
  };
  const emailProvider = parseEmailProvider(process.env.EMAIL_PROVIDER);
  const digestEmailProvider = process.env.DIGEST_EMAIL_PROVIDER
    ? parseEmailProvider(process.env.DIGEST_EMAIL_PROVIDER)
    : emailProvider;
  const postmark: Config['postmark'] =
    process.env.POSTMARK_SERVER_TOKEN && process.env.POSTMARK_FROM
      ? {
          serverToken: process.env.POSTMARK_SERVER_TOKEN,
          from: process.env.POSTMARK_FROM,
          messageStream: process.env.POSTMARK_MESSAGE_STREAM?.trim() || 'outbound',
          broadcastStream: process.env.POSTMARK_BROADCAST_STREAM?.trim() || 'broadcast',
        }
      : null;
  const sesRegion = process.env.SES_REGION || process.env.AWS_REGION;
  const ses: Config['ses'] = process.env.SES_FROM && sesRegion ? { from: process.env.SES_FROM, region: sesRegion } : null;

  const keyManagerProvider: KeyManagerProvider = process.env.KEY_MANAGER?.trim() === 'gcp-kms' ? 'gcp-kms' : 'dev';
  let gcpKms: Config['gcpKms'] = null;
  // Only the web server and the legal-request tools read the master secret for identity fingerprints. With
  // the production key store it is required there, at least 32 bytes.
  if (process.env.GCP_PROJECT_ID) {
    const workloadDerivesIdentity = workload === 'api' || workload === 'all' || workload === 'compliance';
    let identityHmacMaster: Buffer | null = null;
    if (workloadDerivesIdentity) {
      if (process.env.IDENTITY_HMAC_MASTER) {
        identityHmacMaster = Buffer.from(process.env.IDENTITY_HMAC_MASTER, 'hex');
        if (identityHmacMaster.length < 32) {
          throw new Error('IDENTITY_HMAC_MASTER must decode to at least 32 bytes of hex.');
        }
      } else if (keyManagerProvider === 'gcp-kms') {
        throw new Error(
          'IDENTITY_HMAC_MASTER is required for the api/compliance/all workloads when KEY_MANAGER=gcp-kms (it derives the per-initiative identity-digest HMAC).',
        );
      }
    }
    gcpKms = { projectId: process.env.GCP_PROJECT_ID, identityHmacMaster, keyName: process.env.GCP_KMS_KEY_NAME };
  }

  const mediaUploadsEnabled = process.env.MEDIA_UPLOADS_ENABLED === 'true';
  const csamScanner: CsamScannerProvider = process.env.CSAM_SCANNER?.trim() === 'photodna' ? 'photodna' : 'noop';
  const ncmecReporting: NcmecReportingConfig | null =
    process.env.NCMEC_REPORT_ENDPOINT && process.env.NCMEC_REPORT_CREDENTIAL
      ? { endpoint: process.env.NCMEC_REPORT_ENDPOINT, credential: process.env.NCMEC_REPORT_CREDENTIAL }
      : null;
  // In production, photo and file uploads cannot be turned on unless a child-safety scanner and a
  // reporting channel are both configured.
  if (mediaUploadsEnabled && isProduction) {
    if (csamScanner === 'noop') {
      throw new Error(
        'MEDIA_UPLOADS_ENABLED=true requires a real CSAM_SCANNER in production (not the noop stub) — the child-safety interlock (CONF-7). Do not enable uploads without CSAM scanning + NCMEC reporting.',
      );
    }
    if (!ncmecReporting) {
      throw new Error(
        'MEDIA_UPLOADS_ENABLED=true requires NCMEC_REPORT_ENDPOINT + NCMEC_REPORT_CREDENTIAL in production — the child-safety interlock (CONF-7).',
      );
    }
  }

  const smsNotificationsEnabled = process.env.SMS_NOTIFICATIONS_ENABLED === 'true';
  const namedProvider = process.env.SMS_PROVIDER?.trim();
  const smsProvider: SmsProvider =
    (SMS_PROVIDERS as readonly string[]).includes(namedProvider ?? '') ? (namedProvider as SmsProvider) : 'none';
  // In production, text-message notifications cannot be turned on unless the server implements the
  // provider named.
  if (smsNotificationsEnabled && isProduction && !IMPLEMENTED_SMS_PROVIDERS.includes(smsProvider)) {
    const buildable = IMPLEMENTED_SMS_PROVIDERS.join(', ') || 'none implemented yet';
    throw new Error(
      `SMS_NOTIFICATIONS_ENABLED=true requires an SMS_PROVIDER that createSmsSender can actually build; '${smsProvider}' is not one of [${buildable}]. Every SMS digest would be silently skipped. Ship the sender before offering the opt-in.`,
    );
  }

  // In production, members cannot write to labor organizers until a published policy edition says
  // who reads those conversations.
  const professionalOrganizersEnabled = process.env.PROFESSIONAL_ORGANIZERS_ENABLED === 'true';
  if (professionalOrganizersEnabled && isProduction) {
    const refusal = professionalOrganizersRefusal(process.env.POLICY_VERSION?.trim() ?? '');
    if (refusal) throw new Error(refusal);
  }

  const frontendOriginRaw = process.env.FRONTEND_ORIGIN?.trim();
  // The member app's origins. The first is the one named in links and in the sign-in redirect.
  const frontendOrigins = parseOriginList(frontendOriginRaw || 'http://localhost:5173', 'FRONTEND_ORIGIN');
  const frontendOrigin = frontendOrigins[0]!;
  const adminOriginRaw = process.env.ADMIN_FRONTEND_ORIGIN?.trim();
  // In production the operator console's origins must be set on their own, so the member app's origin can
  // never call /admin with credentials.
  if (adminBase && isProduction && !adminOriginRaw) {
    throw new Error(
      'ADMIN_FRONTEND_ORIGIN must be set in production: it is the CORS allow-list for /admin/*, and '
        + 'without it the operator API accepts credentialed requests from the member app origin, which '
        + 'can then read an operator access token out of /admin/refresh. Set it to the operator console '
        + 'origin only, never the member app.',
    );
  }
  const admin: AdminConfig | null = adminBase
    ? {
        ...adminBase,
        frontendOrigins: adminOriginRaw
          ? parseOriginList(adminOriginRaw, 'ADMIN_FRONTEND_ORIGIN')
          : frontendOrigins,
      }
    : null;

  const localhostEntry = frontendOrigins.find((entry) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(entry));
  // In production the member app's origins must be set, and none may be a local address.
  if (isProduction && (!frontendOriginRaw || localhostEntry)) {
    throw new Error(
      'FRONTEND_ORIGIN must be set to the deployed frontend origin in production — it backs CORS and the SSO ' +
        `redirect_uri, and ${!frontendOriginRaw ? 'the localhost default' : `the localhost entry '${localhostEntry}'`} would silently break both.`,
    );
  }

  const queuePrefix = resolveQueuePrefix(process.env.QUEUE_PREFIX, nodeEnv);

  const policyTextsRaw = process.env.POLICY_TEXT_SHA256?.trim();
  const policyTexts = policyTextsRaw ? parsePolicyTexts(policyTextsRaw) : POLICY_TEXT_SHA256_DEFAULT;
  const policyVersion = process.env.POLICY_VERSION?.trim() || '2026-12-10';
  // In production a draft policy version is refused, since every acceptance a member records names this
  // version.
  if (isProduction && policyVersion.startsWith('draft-')) {
    throw new Error(
      `POLICY_VERSION is "${policyVersion}" — refusing to boot in production with a draft/placeholder policy ` +
        'version. Set it to the real published Terms/Privacy version that consent records will anchor to.',
    );
  }

  // Wherever the web server is deployed, the moment sealed messages went on must be set, so the history
  // routes check every app against the server's own moment.
  const v313SealedSince = parseSealedSince(process.env.V313_SEALED_SINCE);
  const deployed = isProduction || process.env.K_SERVICE !== undefined || process.env.CLOUD_RUN_JOB !== undefined;
  const refused = isApiWorkload ? sealedSinceRefusal({ deployed, v313SealedSince }) : null;
  if (refused) throw new Error(refused);
  const policyEffectiveDate = parsePolicyEffectiveDate(process.env.POLICY_EFFECTIVE_DATE ?? '2026-12-10');
  const policyEffectiveTimeZone = parsePolicyEffectiveTimeZone(process.env.POLICY_EFFECTIVE_TIMEZONE);

  return {
    nodeEnv,
    isDevelopment: nodeEnv === 'development',
    isTest,
    isProduction: nodeEnv === 'production',
    port,
    trustProxy,
    emailProvider,
    digestEmailProvider,
    postmark,
    ses,
    keyManagerProvider,
    gcpKms,
    databaseUrl,
    notificationWorkerDatabaseUrl:
      workload === 'all'
        ? required(isTest ? 'TEST_NOTIFICATION_WORKER_DATABASE_URL' : 'NOTIFICATION_WORKER_DATABASE_URL')
        : undefined,
    closeWorkerDatabaseUrl:
      workload === 'all'
        ? required(isTest ? 'TEST_CLOSE_WORKER_DATABASE_URL' : 'CLOSE_WORKER_DATABASE_URL')
        : undefined,
    redisUrl: required(isTest ? 'TEST_REDIS_URL' : 'REDIS_URL'),
    queuePrefix,
    jwtSigningSecret: isApiWorkload ? requiredSecret('JWT_SIGNING_SECRET', 32) : null,
    frontendOrigin,
    frontendOrigins,
    operatorConsoleOrigin: process.env.ADMIN_FRONTEND_ORIGIN?.trim()
      ? (parseOriginList(process.env.ADMIN_FRONTEND_ORIGIN.trim(), 'ADMIN_FRONTEND_ORIGIN')[0] ?? null)
      : null,
    closeGracePeriodMs: isTest ? 0 : 30_000,
    rosterVisibilityWindowMs: isTest ? 0 : rosterWindowEnv(),
    adminMetricsCacheSeconds: isTest ? 0 : positiveIntEnv('ADMIN_METRICS_CACHE_SECONDS', 60),
    inactivityAutoDeleteDays: positiveIntEnv('INACTIVITY_AUTODELETE_DAYS', 14),
    legalHoldDays: positiveIntEnv('LEGAL_HOLD_DAYS', 90),
    legalHoldRenewalDays: positiveIntEnv('LEGAL_HOLD_RENEWAL_DAYS', 90),
    policyVersion,
    policyEffectiveDate,
    policyEffectiveTimeZone,
    policyTexts,
    inactivitySweepIntervalMs: positiveIntEnv('INACTIVITY_SWEEP_INTERVAL_MS', 60 * 60 * 1000),
    pollCollapseSweepIntervalMs: positiveIntEnv('POLL_COLLAPSE_SWEEP_INTERVAL_MS', 15 * 60 * 1000),
    googleOAuth: isApiWorkload ? optionalOAuthCredentials('GOOGLE_OAUTH') : null,
    microsoftOAuth: isApiWorkload ? optionalOAuthCredentials('MICROSOFT_OAUTH') : null,
    admin,
    complianceApproverDatabaseUrl: process.env.COMPLIANCE_APPROVER_DATABASE_URL?.trim() || null,
    webPush: optionalWebPush(),
    mediaUploadsEnabled,
    csamScanner,
    ncmecReporting,
    smsNotificationsEnabled,
    smsProvider,
    professionalOrganizersEnabled,
    v313SealedSince,
  };
}

export const PROFESSIONAL_ORGANIZERS_POLICY_VERSION: string | null = null;

export function professionalOrganizersRefusal(policyVersion: string, coveredSince: string | null = PROFESSIONAL_ORGANIZERS_POLICY_VERSION): string | null {
  if (coveredSince === null) {
    return 'PROFESSIONAL_ORGANIZERS_ENABLED=true is refused in production: no approved policy edition covers labor organizers yet (PROFESSIONAL_ORGANIZERS_POLICY_VERSION is null).';
  }
  return policyVersion >= coveredSince
    ? null
    : `PROFESSIONAL_ORGANIZERS_ENABLED=true needs POLICY_VERSION ${coveredSince} or later; it is "${policyVersion}".`;
}

const MOMENT_WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/;

export function parseSealedSince(raw: string | undefined): string | null {
  if (raw === undefined || raw === '') return null;
  if (!MOMENT_WITH_OFFSET.test(raw) || Number.isNaN(Date.parse(raw))) {
    throw new Error(`V313_SEALED_SINCE must be an ISO moment with its offset written out (as 2026-12-01T17:00:00Z); got "${raw}".`);
  }
  return new Date(raw).toISOString();
}

export function sealedSinceRefusal(c: { deployed: boolean; v313SealedSince: string | null }): string | null {
  if (c.deployed && c.v313SealedSince === null) {
    return 'Sealed messages need V313_SEALED_SINCE, the moment they went on, the same as the bundle\'s VITE_V313_SEALED_SINCE.';
  }
  return null;
}
