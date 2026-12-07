import type { Config } from '../config.js';

export type ErrorTags = Record<string, string | number | boolean>;

let capture: ((err: unknown, tags?: ErrorTags) => void) | null = null;
let flushFn: (() => Promise<void>) | null = null;

export async function initErrorReporter(config: Config, component: string): Promise<void> {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn || capture) return;
  const Sentry = await import('@sentry/node');
  Sentry.init({
    dsn,
    environment: config.nodeEnv,
    release: process.env.SENTRY_RELEASE,
    tracesSampleRate: 0,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: false, response: false },
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      stackFrameVariables: false,
      databaseQueryData: false,
      frameContextLines: 5,
    },
    initialScope: { tags: { component } },
    beforeSend(event) {
      delete event.request;
      delete event.user;
      return event;
    },
  });
  capture = (err, tags) => {
    Sentry.captureException(err, tags ? { tags } : undefined);
  };
  flushFn = async () => {
    await Sentry.flush(2000).catch(() => undefined);
  };
}

export function reportError(err: unknown, tags?: ErrorTags): void {
  capture?.(err, tags);
}

export async function flushErrorReporter(): Promise<void> {
  await flushFn?.();
}
