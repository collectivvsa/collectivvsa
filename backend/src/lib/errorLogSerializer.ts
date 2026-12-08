// How errors are logged: the standard error fields, minus those a database error carries that can quote
// stored values, such as the conflicting key on a duplicate. The web server and both background processes
// use it.
import { stdSerializers } from 'pino';

const PG_ERROR_FIELDS = [
  'detail',
  'where',
  'hint',
  'internalQuery',
  'internalPosition',
  'position',
  'schema',
  'table',
  'column',
  'dataType',
  'constraint',
] as const;

interface SerializedError {
  [key: string]: unknown;
  type: string;
  message: string;
  stack: string;
}

export function serializeErrorForLog(error: Error): SerializedError {
  const serialized = stdSerializers.err(error) as unknown as SerializedError;
  for (const field of PG_ERROR_FIELDS) {
    delete serialized[field];
  }
  return serialized;
}
