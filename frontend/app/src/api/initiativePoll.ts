// How often both dashboards ask for the group's summary again while open.
import { ApiError } from './client';
export const INITIATIVE_POLL_INTERVAL_MS = 15_000;

// When the group's summary answers that there is no such group, the dashboard stops asking for it and
// closes its live connection.
export function summaryGone(state: { status: string; data?: unknown; error?: unknown }): boolean {
  if (state.status === 'success') return state.data == null;
  return state.status === 'error' && state.error instanceof ApiError && state.error.status === 404;
}

export const summaryPoll = (q: { state: { status: string; data?: unknown; error?: unknown } }): number | false =>
  summaryGone(q.state) ? false : INITIATIVE_POLL_INTERVAL_MS;
