import pino from 'pino';
import { serializeErrorForLog } from './errorLogSerializer.js';

export function createWorkerLogger(name: string): pino.Logger {
  return pino({
    name,
    level: process.env.LOG_LEVEL ?? 'info',
    serializers: { err: serializeErrorForLog },
  });
}
