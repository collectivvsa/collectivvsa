// In the demo: the group's description, workforce size, industry, joining settings, areas, join blocklist,
// co-organizer invitations and the in-person check, each shown until a reload and sent nowhere.
import type { DemoAction, DemoOverlay } from '../server';
import { INVITE_CODE_ALPHABET, INVITE_ENDING_LENGTH, formatInviteCode } from '../../auth/signInIdentifier';
import { bare, isObject, newId, ok, parseBody, text, type DemoContext, type DemoModule, type Json } from './kit';

const SUMMARY = /^\/initiatives\/[^/]+$/;
const UNIT_SIZE = /^\/initiatives\/[^/]+\/estimated-unit-size$/;
const INDUSTRY = /^\/initiatives\/[^/]+\/industry$/;
const JOINING = /^\/initiatives\/[^/]+\/joining$/;
const CODE_CHANGE = /^\/initiatives\/([^/]+)\/invite-code\/change$/;
const JOIN_QR = /^\/initiatives\/([^/]+)\/join-qr$/;
const AREAS = /^\/initiatives\/[^/]+\/areas$/;
const MY_AREA = /^\/initiatives\/[^/]+\/areas\/mine$/;
const BLOCKLIST = /^\/initiatives\/[^/]+\/email-blocklist$/;
const BLOCKLIST_ENTRY = /^\/initiatives\/[^/]+\/email-blocklist\/([^/]+)$/;
const CO_ORGANIZERS = /^\/initiatives\/[^/]+\/co-organizers(\/revoke)?$/;
const VERIFY = /^\/initiatives\/[^/]+\/members\/([^/]+)\/verified$/;
const VERIFIED = /^\/initiatives\/[^/]+\/verified$/;
const PARTICIPANTS = /^\/initiatives\/[^/]+\/participants$/;
const MEMBERS = /^\/initiatives\/[^/]+\/members$/;
const LEADS = /^\/initiatives\/[^/]+\/leads$/;
const HISTORY_DONE = /^\/initiatives\/[^/]+\/history\/done$/;
const CO_ORGANIZER_ACK = /^\/initiatives\/[^/]+\/co-organizers\/ack$/;

const CODE_IS_ENOUGH_ON =
  'The organizer now lets people join with the invite code alone. Anyone who has the code can join and read everything here, including earlier posts.';
const CODE_IS_ENOUGH_OFF =
  'Joining with the invite code alone is off again. New members need to confirm workplace access. Members who joined with the code stay.';

const INVITE_CODE_CHANGED =
  'The organizer changed the invite code. Flyers, QR codes and links with the old one no longer let anyone join. Everyone already here stays and signs in as before. The organizing team has the new code.';

export function groupModule(ctx: DemoContext): DemoModule {
  const summary: Json = {};
  const recordedSummary = (): Json => {
    for (const session of ['organizer', 'member'] as const) {
      const found = ctx.lastAnswer(session, (p) => SUMMARY.test(p));
      if (isObject(found)) return found;
    }
    return {};
  };
  const summaryNow = (): Json => ({ ...recordedSummary(), ...summary });

  const description: DemoAction = (request, session) => {
    if (request.method !== 'PATCH' || !SUMMARY.test(bare(request.path)) || session !== 'organizer') return null;
    const body = parseBody(request);
    const sealed = text(body, 'descriptionSealed');
    const plain = text(body, 'description');
    summary.description = sealed ?? (plain === '' ? null : plain);
    summary.descriptionSealed = sealed !== null;
    return ok({ description: summary.description, ...(sealed ? { descriptionSealed: true } : {}) });
  };

  const unitSize: DemoAction = (request, session) => {
    if (request.method !== 'PATCH' || !UNIT_SIZE.test(bare(request.path)) || session !== 'organizer') return null;
    const n = parseBody(request).estimatedUnitSize;
    summary.estimatedUnitSize = typeof n === 'number' && n > 0 ? n : null;
    return ok({ estimatedUnitSize: summary.estimatedUnitSize });
  };

  const industry: DemoAction = (request, session) => {
    if (request.method !== 'PATCH' || !INDUSTRY.test(bare(request.path)) || session !== 'organizer') return null;
    summary.industry = text(parseBody(request), 'industry');
    return ok({ industry: summary.industry });
  };

  const joining: DemoAction = (request, session) => {
    if (request.method !== 'PATCH' || !JOINING.test(bare(request.path)) || session !== 'organizer') return null;
    const body = parseBody(request);
    const before = summaryNow();
    for (const field of ['codeIsEnough', 'codeJoinPaused', 'postingConfirmedOnly'] as const) {
      if (typeof body[field] === 'boolean') summary[field] = body[field];
    }
    const after = summaryNow();
    if (typeof body.codeIsEnough === 'boolean' && body.codeIsEnough !== (before.codeIsEnough === true)) {
      const notice = ctx.newPost(session, 'posts', { content: body.codeIsEnough ? CODE_IS_ENOUGH_ON : CODE_IS_ENOUGH_OFF, automated: true, authorKey: null });
      if (notice) ctx.addPost(session, 'posts', notice);
    }
    return ok({ codeIsEnough: after.codeIsEnough === true, codeJoinPaused: after.codeJoinPaused === true, postingConfirmedOnly: after.postingConfirmedOnly === true });
  };

  let inviteEnding: string | null = null;
  let codeChanges = 0;
  const changeCode: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !CODE_CHANGE.test(bare(request.path)) || session !== 'organizer') return null;
    if (codeChanges >= 3) return ok({ error: 'invite_code_change_limit' }, 429);
    codeChanges += 1;
    inviteEnding = Array.from({ length: INVITE_ENDING_LENGTH }, () => INVITE_CODE_ALPHABET[Math.floor(Math.random() * INVITE_CODE_ALPHABET.length)]).join('');
    summary.inviteCodeChanged = true;
    const notice = ctx.newPost(session, 'posts', { content: INVITE_CODE_CHANGED, automated: true, authorKey: null });
    if (notice) ctx.addPost(session, 'posts', notice);
    return ok({ inviteEnding });
  };
  const joinQrOverlay: DemoOverlay = (request, _session, response) => {
    const id = JOIN_QR.exec(bare(request.path))?.[1];
    if (!id || inviteEnding === null || !isObject(response)) return response;
    const joinUrl = typeof response.joinUrl === 'string' ? response.joinUrl.replace(/\/join\/.*$/, `/join/${formatInviteCode(id, inviteEnding)}`) : response.joinUrl;
    return { ...response, joinUrl, inviteEnding };
  };

  const summaryOverlay: DemoOverlay = (request, _session, response) => {
    if (!SUMMARY.test(bare(request.path)) || !isObject(response) || Object.keys(summary).length === 0) return response;
    return { ...response, ...summary };
  };

  let areas: Json[] | null = null;
  let building: unknown = null;
  const mine = new Map<string, string | null>();
  const saveAreas: DemoAction = (request, session) => {
    if (request.method !== 'PUT' || !AREAS.test(bare(request.path)) || session !== 'organizer') return null;
    const body = parseBody(request);
    if (!Array.isArray(body.areas)) return null;
    areas = body.areas.filter(isObject).map((a) => {
      const sealed = text(a, 'nameSealed');
      return { id: text(a, 'id') ?? newId(), name: sealed ?? text(a, 'name') ?? '', estimate: typeof a.estimate === 'number' ? a.estimate : null, ...(sealed ? { nameSealed: true } : {}) };
    });
    building = body.building === 'office' ? 'office' : 'factory';
    return ok({ areas: structuredClone(areas), building });
  };
  const chooseArea: DemoAction = (request, session) => {
    if (request.method !== 'PUT' || !MY_AREA.test(bare(request.path)) || session === 'anonymous') return null;
    const areaId = text(parseBody(request), 'areaId');
    mine.set(session, areaId);
    return ok({ mine: areaId });
  };
  const areasOverlay: DemoOverlay = (request, session, response) => {
    if (!AREAS.test(bare(request.path)) || !isObject(response)) return response;
    const out: Json = { ...response };
    if (areas) {
      const ids = new Set(areas.map((a) => a.id));
      const counts = new Map((Array.isArray(response.coverage) ? response.coverage.filter(isObject) : []).map((c) => [c.areaId, c.count]));
      out.areas = structuredClone(areas);
      out.coverage = areas.map((a) => ({ areaId: a.id, count: counts.get(a.id) ?? null }));
      out.building = building;
      if (Array.isArray(response.teamless)) out.teamless = response.teamless.filter((id) => ids.has(id));
      if (typeof out.mine === 'string' && !ids.has(out.mine)) out.mine = null;
    }
    if (mine.has(session)) out.mine = mine.get(session);
    return out;
  };

  const blocked: Json[] = [];
  const unblocked = new Set<string>();
  const block: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !BLOCKLIST.test(bare(request.path)) || session !== 'organizer') return null;
    const body = parseBody(request);
    const email = (text(body, 'email') ?? '').trim().toLowerCase();
    const domain = String(summaryNow().domain ?? '').toLowerCase();
    if (!domain || !email.endsWith(`@${domain}`)) return ok({ error: 'domain_mismatch' }, 400);
    const sealed = text(body, 'labelSealed');
    blocked.push({ id: newId(), label: sealed ?? text(body, 'label'), labelSealed: sealed !== null, createdAt: ctx.now() });
    return ok({ added: true });
  };
  const unblock: DemoAction = (request, session) => {
    const m = request.method === 'DELETE' ? BLOCKLIST_ENTRY.exec(bare(request.path)) : null;
    if (!m || session !== 'organizer') return null;
    unblocked.add(m[1]!);
    return ok({ removed: true });
  };
  const blocklistOverlay: DemoOverlay = (request, _session, response) => {
    if (!BLOCKLIST.test(bare(request.path)) || !isObject(response) || !Array.isArray(response.entries)) return response;
    const entries = [...response.entries.filter(isObject), ...structuredClone(blocked)].filter((e) => !unblocked.has(e.id as string));
    return { ...response, entries };
  };

  const coState = new Map<string, 'pending' | 'none'>();
  const coOrganizers: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? CO_ORGANIZERS.exec(bare(request.path)) : null;
    if (!m || session !== 'organizer') return null;
    const handle = text(parseBody(request), 'handle');
    if (!handle) return null;
    const state = m[1] ? 'none' : 'pending';
    coState.set(handle, state);
    return ok({ handle, state });
  };
  const leadsOverlay: DemoOverlay = (request, _session, response) => {
    if (coState.size === 0 || !isObject(response)) return response;
    const p = bare(request.path);
    if (PARTICIPANTS.test(p) && Array.isArray(response.participants)) {
      for (const r of response.participants) if (isObject(r) && typeof r.handle === 'string' && coState.has(r.handle)) r.coOrganizerState = coState.get(r.handle);
    } else if (MEMBERS.test(p) && Array.isArray(response.members)) {
      for (const r of response.members) if (isObject(r) && typeof r.handle === 'string' && coState.get(r.handle) === 'none') r.isCoOrganizer = false;
    } else if (LEADS.test(p) && Array.isArray(response.leads)) {
      const gone = (l: unknown) => isObject(l) && isObject(l.name) && coState.get(String(l.name.handle)) === 'none';
      return { ...response, leads: response.leads.filter((l) => !gone(l)) };
    }
    return response;
  };

  const verified = new Map<string, boolean>();
  const verify: DemoAction = (request, session) => {
    const m = request.method === 'POST' ? VERIFY.exec(bare(request.path)) : null;
    if (!m || session !== 'organizer') return null;
    const value = parseBody(request).verified === true;
    verified.set(decodeURIComponent(m[1]!), value);
    return ok({ verified: value, verifiedAt: value ? ctx.now() : null });
  };
  const verifiedOverlay: DemoOverlay = (request, _session, response) => {
    if (verified.size === 0 || !VERIFIED.test(bare(request.path)) || !isObject(response) || !Array.isArray(response.members)) return response;
    const members = new Set(response.members.filter((h): h is string => typeof h === 'string'));
    for (const [handle, value] of verified) {
      if (value) members.add(handle);
      else members.delete(handle);
    }
    return { ...response, members: [...members] };
  };

  // The made-up group began with sealed messages on, so an organizer's app asking to mark its history
  // sealed is answered yes, as the server would answer it.
  const historyDone: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !HISTORY_DONE.test(bare(request.path)) || session === 'anonymous') return null;
    return ok({ done: true });
  };

  // Closing the note about a co-organizer's answer to an invitation keeps it closed until a reload.
  const coOrganizerAck: DemoAction = (request, session) => {
    if (request.method !== 'POST' || !CO_ORGANIZER_ACK.test(bare(request.path)) || session !== 'organizer') return null;
    return ok({ acknowledged: true });
  };

  return {
    actions: [description, unitSize, industry, joining, changeCode, saveAreas, chooseArea, block, unblock, coOrganizers, verify, historyDone, coOrganizerAck],
    overlays: [summaryOverlay, joinQrOverlay, areasOverlay, blocklistOverlay, leadsOverlay, verifiedOverlay],
  };
}
