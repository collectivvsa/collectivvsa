// In the demo: a member's or the organizer's display name, emblem, picture and notification choices, how
// known a member wants to be, and naming a coworker they would go to, each shown until a reload.
import type { DemoAction, DemoOverlay } from '../server';
import type { DemoSession } from '../recording';
import { bare, eachObject, isObject, ok, parseBody, text, type DemoContext, type DemoModule, type Json } from './kit';

const ORGANIZER_NAME = /^\/initiatives\/[^/]+\/organizer-username$/;
const MEMBER_NAME = /^\/participants\/me\/username$/;
const NAME_COPIES = /^\/initiatives\/[^/]+\/me\/username-sealed$/;
const ORGANIZER_EMBLEM = /^\/initiatives\/[^/]+\/organizer-emblem$/;
const MEMBER_EMBLEM = /^\/participants\/me\/emblem$/;
const ORGANIZER_AVATAR = /^\/initiatives\/[^/]+\/avatar$/;
const MEMBER_AVATAR = /^\/participants\/me\/avatar$/;
const ORGANIZER_NOTIFY = /^\/initiatives\/[^/]+\/organizer-notify-preference$/;
const MEMBER_NOTIFY = /^\/participants\/me\/notify-preference$/;
const SELF = /^\/participants\/me$/;
const SUMMARY = /^\/initiatives\/[^/]+$/;
const LADDER = /^\/initiatives\/[^/]+\/ladder$/;
const TRUST = /^\/initiatives\/[^/]+\/trust$/;
const TRUST_ONE = /^\/initiatives\/[^/]+\/trust\/([^/]+)$/;
const DISPLAY = /^\/initiatives\/[^/]+\/display-settings$/;

const TRUST_MAX = 3;

interface Look {
  nameHash?: string;
  nameSelf?: string;
  nameSealed?: string;
  emblem?: string | null;
  avatar?: string;
  notify?: Json;
}

export function settingsModule(ctx: DemoContext): DemoModule {
  const looks = new Map<DemoSession, Look>();
  const look = (session: DemoSession): Look => looks.get(session) ?? (looks.set(session, {}), looks.get(session)!);
  const handleOf = (session: DemoSession) => String(ctx.recordedSelf(session).handle ?? '');

  const rename: DemoAction = (request, session) => {
    const p = bare(request.path);
    const asOrganizer = request.method === 'PATCH' && ORGANIZER_NAME.test(p) && session === 'organizer';
    const asMember = request.method === 'PATCH' && MEMBER_NAME.test(p) && session !== 'anonymous';
    if (!asOrganizer && !asMember) return null;
    const body = parseBody(request);
    const hash = text(body, 'usernameHash');
    const self = text(body, 'usernameSelf');
    if (!hash || !self) return null;
    Object.assign(look(session), { nameHash: hash, nameSelf: self, nameSealed: undefined });
    return ok(asOrganizer ? { organizerUsername: null } : { username: null });
  };
  const nameCopies: DemoAction = (request, session) => {
    if (request.method !== 'PUT' || !NAME_COPIES.test(bare(request.path)) || session === 'anonymous') return null;
    const body = parseBody(request);
    const mine = look(session);
    const hash = text(body, 'hash');
    const current = mine.nameHash ?? ctx.recordedSelf(session).nameHash;
    if (hash && current && hash !== current) return ok({ error: 'name_changed' }, 409);
    if (text(body, 'sealed')) mine.nameSealed = text(body, 'sealed')!;
    if (text(body, 'self')) mine.nameSelf = text(body, 'self')!;
    return ok(null, 204);
  };

  const emblem: DemoAction = (request, session) => {
    const p = bare(request.path);
    if (request.method !== 'PATCH') return null;
    if (ORGANIZER_EMBLEM.test(p) && session === 'organizer') {
      look(session).emblem = text(parseBody(request), 'emblem');
      return ok({ organizerEmblem: look(session).emblem });
    }
    if (MEMBER_EMBLEM.test(p) && session === 'member') {
      look(session).emblem = text(parseBody(request), 'emblem');
      return ok({ emblem: look(session).emblem });
    }
    return null;
  };
  const avatar: DemoAction = (request, session) => {
    const p = bare(request.path);
    const fits = request.method === 'PATCH' && ((ORGANIZER_AVATAR.test(p) && session === 'organizer') || (MEMBER_AVATAR.test(p) && session === 'member'));
    if (!fits) return null;
    const value = text(parseBody(request), 'avatar');
    if (!value) return null;
    look(session).avatar = value;
    return ok({ avatar: value });
  };

  const notifyNow = (session: DemoSession, recorded: Json): Json => ({
    notifyEmail: recorded.notifyEmail === true,
    notifyEmailDigests: recorded.notifyEmailDigests !== false,
    notifyPhone: recorded.notifyPhone === true,
    notifyLang: recorded.notifyLang ?? null,
    ...(look(session).notify ?? {}),
  });
  const recordedNotify = (session: DemoSession): Json => {
    const pref = ctx.lastAnswer(session, (p) => ORGANIZER_NOTIFY.test(p));
    return isObject(pref) ? pref : ctx.recordedSelf(session);
  };
  const notify: DemoAction = (request, session) => {
    const p = bare(request.path);
    const fits = request.method === 'PATCH' && ((ORGANIZER_NOTIFY.test(p) && session === 'organizer') || (MEMBER_NOTIFY.test(p) && session === 'member'));
    if (!fits) return null;
    const body = parseBody(request);
    const change: Json = { ...(look(session).notify ?? {}) };
    if (body.notifyEmail !== undefined) change.notifyEmail = typeof body.notifyEmail === 'string' && body.notifyEmail !== '';
    if (body.notifyPhone !== undefined) change.notifyPhone = typeof body.notifyPhone === 'string' && body.notifyPhone !== '';
    if (typeof body.notifyEmailDigests === 'boolean') change.notifyEmailDigests = body.notifyEmailDigests;
    if (body.notifyLang !== undefined) change.notifyLang = body.notifyLang;
    look(session).notify = change;
    return ok(notifyNow(session, recordedNotify(session)));
  };

  const level = new Map<DemoSession, number>();
  const ladder: DemoAction = (request, session) => {
    if (request.method !== 'PUT' || !LADDER.test(bare(request.path)) || session === 'anonymous') return null;
    const next = parseBody(request).level;
    if (typeof next !== 'number') return null;
    level.set(session, next);
    return ok({ level: next });
  };
  const ladderOverlay: DemoOverlay = (request, session, response) => {
    if (!level.has(session) || !LADDER.test(bare(request.path)) || !isObject(response)) return response;
    const next = level.get(session)!;
    const was = typeof response.mine === 'number' ? response.mine : null;
    const totals = Array.isArray(response.totals) ? [...response.totals] : null;
    if (totals && was !== next) {
      if (was !== null && typeof totals[was] === 'number') totals[was] = Math.max(0, (totals[was] as number) - 1);
      if (typeof totals[next] === 'number') totals[next] = (totals[next] as number) + 1;
    }
    return { ...response, mine: next, ...(totals ? { totals } : {}) };
  };

  const named = new Map<DemoSession, Json[]>();
  const withdrawn = new Map<DemoSession, Set<string>>();
  const memberBy = (session: DemoSession, hash: string | null, handle: string | null): Json | null => {
    let found: Json | null = null;
    for (const x of ctx.recording.exchanges) {
      if (x.session !== session || x.method !== 'GET') continue;
      eachObject(x.response, (o) => {
        if (found || typeof o.handle !== 'string' || typeof o.sealed !== 'string') return;
        if ((hash && o.hash === hash) || (handle && o.handle === handle)) found = o;
      });
    }
    return found;
  };
  const trustNow = (session: DemoSession, recorded: unknown[]): Json[] => {
    const gone = withdrawn.get(session) ?? new Set<string>();
    return [...recorded.filter(isObject), ...(named.get(session) ?? [])].filter((t) => !gone.has(String(t.handle)));
  };
  const recordedTrust = (session: DemoSession): unknown[] => {
    const t = ctx.lastAnswer(session, (p) => TRUST.test(p));
    return isObject(t) && Array.isArray(t.mine) ? t.mine : [];
  };
  const nameTrusted: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !TRUST.test(bare(request.path)) || session === 'anonymous') return null;
    const body = parseBody(request);
    const person = memberBy(session, text(body, 'nameHash'), text(body, 'handle'));
    if (!person) return ok({ error: 'trust_member_not_found' }, 404);
    if (person.handle === handleOf(session)) return ok({ error: 'trust_self' }, 400);
    const current = trustNow(session, recordedTrust(session));
    if (current.some((t) => t.handle === person.handle)) return ok({ named: true });
    if (current.length >= TRUST_MAX) return ok({ error: 'trust_limit', limit: TRUST_MAX }, 400);
    withdrawn.get(session)?.delete(String(person.handle));
    named.set(session, [...(named.get(session) ?? []), { handle: person.handle, name: person.handle, sealedName: structuredClone(person), createdAt: ctx.now() }]);
    return ok({ named: true });
  };
  const withdrawTrusted: DemoAction = (request, session) => {
    const m = request.method === 'DELETE' ? TRUST_ONE.exec(bare(request.path)) : null;
    if (!m || session === 'anonymous') return null;
    const handle = decodeURIComponent(m[1]!);
    if (!withdrawn.has(session)) withdrawn.set(session, new Set());
    withdrawn.get(session)!.add(handle);
    named.set(session, (named.get(session) ?? []).filter((t) => t.handle !== handle));
    return ok({ withdrawn: true });
  };
  const trustOverlay: DemoOverlay = (request, session, response) => {
    if (!TRUST.test(bare(request.path)) || !isObject(response) || !Array.isArray(response.mine)) return response;
    if (!named.has(session) && !withdrawn.has(session)) return response;
    return { ...response, mine: trustNow(session, response.mine) };
  };

  const lookOverlay: DemoOverlay = (request, session, response) => {
    const mine = looks.get(session);
    if (!mine || session === 'anonymous') return response;
    const me = handleOf(session);
    const p = bare(request.path);
    if (SELF.test(p) && isObject(response)) {
      if (mine.nameHash) Object.assign(response, { nameHash: mine.nameHash, nameSelf: mine.nameSelf });
      if (mine.emblem !== undefined) response.emblem = mine.emblem;
      if (mine.avatar) response.avatar = mine.avatar;
      if (mine.notify) Object.assign(response, mine.notify);
    }
    if (NAME_COPIES.test(p) && isObject(response) && mine.nameHash) {
      Object.assign(response, { hash: mine.nameHash, self: mine.nameSelf ?? response.self, sealed: mine.nameSealed ?? null, hasName: true });
    }
    if (ORGANIZER_NOTIFY.test(p) && isObject(response) && mine.notify) Object.assign(response, mine.notify);
    if (SUMMARY.test(p) && isObject(response) && session === 'organizer') {
      if (mine.emblem !== undefined) response.organizerEmblem = mine.emblem;
      if (mine.avatar) response.organizerAvatar = mine.avatar;
    }
    eachObject(response, (o) => {
      if (mine.nameHash && o.handle === me && typeof o.hash === 'string' && 'sealed' in o) {
        o.hash = mine.nameHash;
        if (mine.nameSealed) o.sealed = mine.nameSealed;
      }
      const byMe = o.handle === me || o.authorHandle === me || o.memberHandle === me || (isObject(o.authorName) && o.authorName.handle === me);
      if (!byMe) return;
      if (mine.emblem !== undefined) {
        if ('emblem' in o && o.handle === me) o.emblem = mine.emblem;
        if ('authorEmblem' in o) o.authorEmblem = mine.emblem;
      }
      if (mine.avatar) {
        if ('avatar' in o && o.handle === me) o.avatar = mine.avatar;
        if ('authorAvatar' in o) o.authorAvatar = mine.avatar;
        if ('memberAvatar' in o) o.memberAvatar = mine.avatar;
      }
    });
    return response;
  };

  // Light or dark, theme and language, kept with the visitor's demo account as with a real one, until a reload.
  const display = new Map<DemoSession, Json>();
  const saveDisplay: DemoAction = (request, session) => {
    if (request.method !== 'PUT' || !DISPLAY.test(bare(request.path)) || session === 'anonymous') return null;
    const body = parseBody(request);
    const settings = { language: body.language ?? null, mode: body.mode ?? null, theme: body.theme ?? null };
    display.set(session, settings);
    return ok({ settings: structuredClone(settings) });
  };
  const displayOverlay: DemoOverlay = (request, session, response) => {
    const saved = display.get(session);
    if (!saved || !DISPLAY.test(bare(request.path))) return response;
    return { settings: structuredClone(saved) };
  };

  return {
    actions: [rename, nameCopies, emblem, avatar, notify, ladder, nameTrusted, withdrawTrusted, saveDisplay],
    overlays: [lookOverlay, ladderOverlay, trustOverlay, displayOverlay],
  };
}
