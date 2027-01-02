// The demo's server, which runs in the visitor's browser: it answers each request the app makes from the
// recorded group, keeps the demo session the way a sign-in cookie would, and sends nothing anywhere.
import type { DemoRecording, DemoSession, RecordedExchange } from './recording';
import { DEMO_MISS_CODE } from './missEvent';

export interface DemoRequest {
  method: string;
  path: string;
  token: string | null;
  body: string | null;
}

export type DemoAction = (request: DemoRequest, session: DemoSession) => { status: number; response: unknown } | null;

export type DemoOverlay = (request: DemoRequest, session: DemoSession, response: unknown) => unknown;

export interface DemoSimulation {
  actions: DemoAction[];
  overlays: DemoOverlay[];
  fallbacks?: DemoAction[];
}

const LOGIN = /^\/auth\/(participant|organizer)\/login$/;
const REFRESH = /^\/auth\/(participant|organizer)\/refresh$/;
const LOGOUT = /^\/auth\/(participant|organizer)\/logout$/;
const asked = (path: string): string => {
  const bare = path.split('?')[0]!;
  return LOGIN.test(bare) || REFRESH.test(bare) ? bare : path;
};
const ISO_IN_QUERY = /(=)\d{4}-\d{2}-\d{2}T[0-9:.]+Z?/g;

export function maskTimes(path: string): string {
  const q = path.indexOf('?');
  return q === -1 ? path : path.slice(0, q) + path.slice(q).replace(ISO_IN_QUERY, '$1<time>');
}

function accessTokenIn(response: unknown): string | null {
  const token = (response as { accessToken?: unknown } | null)?.accessToken;
  return typeof token === 'string' ? token : null;
}

export interface DemoServer {
  handle(request: DemoRequest): { status: number; response: unknown };
  misses: DemoRequest[];
}

export function createDemoServer(recording: DemoRecording, simulation: DemoSimulation = { actions: [], overlays: [] }): DemoServer {
  const { actions, overlays, fallbacks = [] } = simulation;
  const exact = new Map<string, RecordedExchange>();
  const byPath = new Map<string, RecordedExchange>();
  const byMasked = new Map<string, RecordedExchange>();
  const tokens = new Map<string, DemoSession>();
  for (const x of recording.exchanges) {
    const path = asked(x.path);
    exact.set(`${x.session} ${x.method} ${path} ${x.body ?? ''}`, x);
    byPath.set(`${x.session} ${x.method} ${path}`, x);
    byMasked.set(`${x.session} ${x.method} ${maskTimes(path)}`, x);
    const token = accessTokenIn(x.response);
    if (token && x.session !== 'anonymous') tokens.set(token, x.session);
  }

  let cookie: DemoSession | null = null;
  const misses: DemoRequest[] = [];

  function find(sessions: DemoSession[], request: DemoRequest): RecordedExchange | undefined {
    const path = asked(request.path);
    for (const s of sessions) {
      const hit =
        exact.get(`${s} ${request.method} ${path} ${request.body ?? ''}`) ??
        byPath.get(`${s} ${request.method} ${path}`) ??
        byMasked.get(`${s} ${request.method} ${maskTimes(path)}`);
      if (hit) return hit;
    }
    return undefined;
  }

  function handle(request: DemoRequest): { status: number; response: unknown } {
    const bare = request.path.split('?')[0]!;
    const fromToken = request.token ? tokens.get(request.token) : undefined;
    const session: DemoSession = fromToken ?? cookie ?? 'anonymous';

    if (LOGOUT.test(bare)) {
      cookie = null;
      return { status: 204, response: null };
    }
    if (REFRESH.test(bare)) {
      if (!cookie) return { status: 401, response: { error: 'no_session' } };
      const hit = find([cookie], request);
      if (hit) return { status: hit.status, response: hit.response };
    }

    for (const action of actions) {
      const answer = action(request, session);
      if (!answer) continue;
      if (request.method !== 'GET' || answer.status >= 300) return answer;
      let response = answer.response;
      for (const overlay of overlays) response = overlay(request, session, response);
      return { status: answer.status, response };
    }

    const order: DemoSession[] =
      session === 'anonymous' ? ['anonymous', 'member', 'organizer'] : [session, 'anonymous'];
    const hit = find(order, request);
    if (hit) {
      if (LOGIN.test(bare) && hit.status < 300 && hit.session !== 'anonymous') cookie = hit.session;
      let response: unknown = hit.response === null ? null : structuredClone(hit.response);
      if (hit.status < 300 && request.method === 'GET') {
        for (const overlay of overlays) response = overlay(request, session, response);
      }
      return { status: hit.status, response };
    }
    for (const fallback of fallbacks) {
      const answer = fallback(request, session);
      if (!answer) continue;
      let response = answer.response;
      if (request.method === 'GET' && answer.status < 300) for (const overlay of overlays) response = overlay(request, session, response);
      return { status: answer.status, response };
    }
    misses.push(request);
    if (import.meta.env.DEV) console.warn('[demo] not recorded:', request.method, request.path);
    return { status: 404, response: { error: DEMO_MISS_CODE } };
  }

  return { handle, misses };
}
