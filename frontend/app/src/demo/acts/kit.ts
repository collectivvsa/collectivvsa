// What the demo's acted-out actions share: reading the recorded group, finding a post as it reads now,
// and adding the posts the server would have written.
import type { DemoRecording, DemoSession } from '../recording';
import type { DemoAction, DemoOverlay, DemoRequest } from '../server';

export type Json = Record<string, unknown>;

export type Channel = 'posts' | 'room/posts' | 'verified/posts';
export const AUDIENCE: Record<Channel, string> = { posts: 'all', 'room/posts': 'leads', 'verified/posts': 'verified' };

export function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseBody(request: DemoRequest): Json {
  if (!request.body) return {};
  try {
    const parsed: unknown = JSON.parse(request.body);
    return isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function eachObject(value: unknown, visit: (o: Json) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) eachObject(item, visit);
  } else if (isObject(value)) {
    visit(value);
    for (const item of Object.values(value)) eachObject(item, visit);
  }
}

export const bare = (path: string) => path.split('?')[0]!;
export const queryOf = (path: string) => new URLSearchParams(path.split('?')[1] ?? '');

export function hasCursor(path: string): boolean {
  const q = path.indexOf('?');
  return q !== -1 && /(?:^|[?&])(before|after)/i.test(path.slice(q));
}

export const text = (body: Json, key: string): string | null => (typeof body[key] === 'string' ? (body[key] as string) : null);

export interface DemoModule {
  actions?: DemoAction[];
  overlays?: DemoOverlay[];
  fallbacks?: DemoAction[];
}

export interface DemoContext {
  recording: DemoRecording;
  lastAnswer(session: DemoSession, test: (path: string) => boolean): unknown;
  recordedSelf(session: DemoSession): Json;
  postNow(session: DemoSession, id: string): Json | null;
  newPost(session: DemoSession, channel: Channel, fields: Json): Json | null;
  addPost(session: DemoSession, channel: Channel, post: Json): void;
  overlaid(request: DemoRequest, session: DemoSession, response: unknown): unknown;
  now(): string;
  read(session: DemoSession, path: string): unknown;
  opened: Map<string, string>;
}

export const QUIET_READ = 'demo-quiet-read';

export const newId = () => crypto.randomUUID();

export const ok = (response: unknown, status = 200) => ({ status, response });
