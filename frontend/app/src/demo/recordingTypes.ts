// The shape of the demo's recorded group: each request the app made, whose session it was in, and the
// server's answer, with the fictional accounts the demo signs in with.
export type DemoSession = 'anonymous' | 'member' | 'organizer';

export interface RecordedExchange {
  session: DemoSession;
  method: string;
  path: string;
  body: string | null;
  status: number;
  response: unknown;
}

export interface DemoRecording {
  version: 1;
  lang: string;
  capturedAt: string;
  initiativeId: string;
  member: { username: string; password: string };
  organizer: { key: string };
  exchanges: RecordedExchange[];
}
