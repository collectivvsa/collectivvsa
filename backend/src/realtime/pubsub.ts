// The realtime hub on each web server. It relays a group's events from Redis to that group's open sockets,
// each only to sockets whose standing matches the event's audience. The audience tag itself is never sent.
import { Redis } from 'ioredis';
import type { WebSocket } from 'ws';
import type { SubjectRole } from '../auth/jwt.js';
import { reportError } from '../lib/errorReporter.js';
import { logConnectionErrors } from '../lib/connectionErrors.js';

export function initiativeChannel(initiativeId: string): string {
  return `initiative:${initiativeId}:events`;
}

export const DISCONNECT_SUBJECT_CHANNEL = 'realtime:disconnect-subject';

export const SUBJECT_EVENT_CHANNEL = 'realtime:subject-event';

export type RealtimeEvent =
  | { type: 'post_created'; post: unknown }
  | { type: 'post_updated'; post: unknown }
  | { type: 'post_deleted'; postId: string }
  | { type: 'post_restored'; postId: string; createdAt: string; audience: 'all' | 'leads' | 'verified' }
  | { type: 'documents_changed'; documentId: string }
  | { type: 'post_changed'; postId: string; createdAt: string; audience: 'all' | 'leads' | 'verified' }
  | { type: 'group_keys_renewed' }
  | { type: 'poll_tally_updated'; postId: string; tally: unknown; responded?: number }
  | { type: 'post_agreement_updated'; postId: string; count: number }
  | { type: 'post_organizer_agreement_updated'; postId: string; organizerAgreed: boolean }
  | { type: 'checkin_count_updated'; checkedInCount: number }
  | { type: 'strike_commitment_updated'; count: number }
  | { type: 'meeting_commitment_updated'; count: number }
  | { type: 'pledge_commitment_updated'; count: number }
  | { type: 'verified_changed' }
  | { type: 'self_changed' }
  | { type: 'team_changed' }
  | { type: 'checkin_code_changed' };

export interface SubjectEnvelope {
  subjectId: string;
  event: Extract<RealtimeEvent, { type: 'self_changed' }>;
}

// Who an event may reach: everyone in the group, one sign-in role, the organizers, or the Verified chat.
export type RealtimeAudience = SubjectRole | 'all' | 'lead' | 'verified';

export interface RealtimeEnvelope {
  audience: RealtimeAudience;
  event: RealtimeEvent;
}

// What the hub keeps per socket: the role and generation from the signed token, and the standing read at
// connection.
interface SocketIdentity {
  role: SubjectRole;
  lead: boolean;
  verified: boolean;
  gen: number;
}

export interface LiveSubject {
  subjectId: string;
  role: SubjectRole;
  gen: number;
}

export class RealtimeHub {
  private readonly subscriber: Redis;
  private readonly clientsByInitiative = new Map<string, Map<WebSocket, SocketIdentity>>();
  private readonly socketsBySubject = new Map<string, Map<WebSocket, SocketIdentity>>();
  private readonly subscriptions = new Map<string, Promise<void>>();
  private closed = false;

  constructor(redisUrl: string) {
    this.subscriber = logConnectionErrors(new Redis(redisUrl), 'realtime subscriber');
    this.subscriber.subscribe(DISCONNECT_SUBJECT_CHANNEL, SUBJECT_EVENT_CHANNEL).catch((err: unknown) => {
      if (this.closed) return;
      reportError(err);
    });
    this.subscriber.on('message', (channel: string, message: string) => {
      if (channel === DISCONNECT_SUBJECT_CHANNEL) {
        const { subjectId } = JSON.parse(message) as { subjectId: string };
        this.disconnectSubject(subjectId);
        return;
      }
      if (channel === SUBJECT_EVENT_CHANNEL) {
        const { subjectId, event } = JSON.parse(message) as SubjectEnvelope;
        this.sendToSubject(subjectId, event);
        return;
      }
      const clients = this.clientsByInitiative.get(channelToInitiativeId(channel));
      if (!clients) {
        return;
      }
      const { audience, event } = JSON.parse(message) as RealtimeEnvelope;
      const payload = JSON.stringify(event);
      // 'lead' reaches the organizer and accepted co-organizers, 'verified' reaches them and verified
      // members, and a role reaches sockets signed in with that role.
      for (const [socket, identity] of clients) {
        const wanted = audience === 'all'
          || (audience === 'lead'
            ? identity.lead
            : audience === 'verified'
              ? identity.lead || identity.verified
              : audience === identity.role);
        if (!wanted) {
          continue;
        }
        if (socket.readyState === socket.OPEN) {
          socket.send(payload);
        }
      }
    });
  }

  async addClient(initiativeId: string, socket: WebSocket, identity: SocketIdentity, subjectId: string): Promise<void> {
    let pending = this.subscriptions.get(initiativeId);
    if (!pending) {
      pending = this.subscriber.subscribe(initiativeChannel(initiativeId)).then(() => undefined);
      this.subscriptions.set(initiativeId, pending);
      pending.catch(() => this.subscriptions.delete(initiativeId));
    }
    await pending;
    let clients = this.clientsByInitiative.get(initiativeId);
    if (!clients) {
      clients = new Map();
      this.clientsByInitiative.set(initiativeId, clients);
    }
    clients.set(socket, identity);
    let subjectSockets = this.socketsBySubject.get(subjectId);
    if (!subjectSockets) {
      subjectSockets = new Map();
      this.socketsBySubject.set(subjectId, subjectSockets);
    }
    subjectSockets.set(socket, identity);
  }

  async removeClient(initiativeId: string, socket: WebSocket, subjectId: string): Promise<void> {
    const subjectSockets = this.socketsBySubject.get(subjectId);
    if (subjectSockets) {
      subjectSockets.delete(socket);
      if (subjectSockets.size === 0) {
        this.socketsBySubject.delete(subjectId);
      }
    }
    const clients = this.clientsByInitiative.get(initiativeId);
    if (!clients) {
      return;
    }
    clients.delete(socket);
    if (clients.size === 0) {
      this.clientsByInitiative.delete(initiativeId);
      this.subscriptions.delete(initiativeId);
      await this.subscriber.unsubscribe(initiativeChannel(initiativeId));
    }
  }

  liveSubjects(): LiveSubject[] {
    const seen = new Set<string>();
    const out: LiveSubject[] = [];
    for (const [subjectId, sockets] of this.socketsBySubject) {
      for (const identity of sockets.values()) {
        const key = `${subjectId}:${identity.gen}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ subjectId, role: identity.role, gen: identity.gen });
      }
    }
    return out;
  }

  // Closes every socket whose account is gone, or whose credential generation or standing differs from the
  // database's.
  closeSupersededSockets(current: Map<string, { gen: number; lead: boolean; verified: boolean }>): number {
    let closed = 0;
    for (const [subjectId, sockets] of this.socketsBySubject) {
      const live = current.get(subjectId);
      for (const [socket, identity] of [...sockets]) {
        if (live !== undefined && live.gen === identity.gen && live.lead === identity.lead && live.verified === identity.verified) continue;
        if (socket.readyState === socket.OPEN || socket.readyState === socket.CONNECTING) {
          socket.close(4401, 'session_revoked');
          closed += 1;
        }
      }
    }
    return closed;
  }

  // Closes all of one account's sockets on this web server.
  disconnectSubject(subjectId: string): void {
    const sockets = this.socketsBySubject.get(subjectId);
    if (!sockets) {
      return;
    }
    for (const socket of [...sockets.keys()]) {
      if (socket.readyState === socket.OPEN || socket.readyState === socket.CONNECTING) {
        socket.close(4401, 'session_revoked');
      }
    }
  }

  // Sends one event to one account's open sockets on this web server, and to nobody else.
  sendToSubject(subjectId: string, event: SubjectEnvelope['event']): void {
    const sockets = this.socketsBySubject.get(subjectId);
    if (!sockets) return;
    const payload = JSON.stringify(event);
    for (const socket of sockets.keys()) {
      if (socket.readyState === socket.OPEN) socket.send(payload);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    this.subscriber.disconnect();
  }
}

function channelToInitiativeId(channel: string): string {
  return channel.slice('initiative:'.length, -':events'.length);
}
