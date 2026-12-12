// Starts the demo before the app draws anything: the recorded group for the visitor's language, the demo's
// clock, and the in-browser server, which takes every request meant for the API.
import { API_BASE_URL } from '../api/client';
import { startDemoClock } from './clock';
import { loadRecording, type DemoRecording } from './recording';
import { createDemoServer, type DemoServer } from './server';
import { demoSimulation } from './actions';
import { DEMO_MISS_CODE, DEMO_MISS_EVENT } from './missEvent';

let current: DemoRecording | null = null;

export function demoRecording(): DemoRecording | null {
  return current;
}

export async function installDemo(lang: string): Promise<DemoServer | null> {
  const recording = await loadRecording(lang);
  if (!recording) return null;
  current = recording;
  startDemoClock(recording.capturedAt);
  const server = createDemoServer(recording, demoSimulation(recording));
  const realFetch = globalThis.fetch.bind(globalThis);

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(API_BASE_URL)) return realFetch(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const authorization = headers.get('Authorization');
    const answer = server.handle({
      method: (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase(),
      path: url.slice(API_BASE_URL.length) || '/',
      token: authorization?.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : null,
      body: typeof init?.body === 'string' ? init.body : null,
    });
    if ((answer.response as { error?: unknown } | null)?.error === DEMO_MISS_CODE) window.dispatchEvent(new Event(DEMO_MISS_EVENT));
    await new Promise((resolve) => setTimeout(resolve, 40));
    if (answer.status === 204 || answer.response === null) return new Response(null, { status: answer.status });
    return new Response(JSON.stringify(answer.response), {
      status: answer.status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  (globalThis as { __cvaDemo?: DemoServer }).__cvaDemo = server;
  return server;
}
