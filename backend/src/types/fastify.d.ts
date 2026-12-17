// What the web server carries for its routes: database pools, Redis, the key manager, senders, queues, and
// the signed-in caller of each request.
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { ApiKeyManager, NotificationWorkerKeyManager } from '../secrets/keyManager.js';
import type { EmailSender } from '../notifications/emailSender.js';
import type { AccessTokenClaims } from '../auth/jwt.js';
import type { RealtimeHub } from '../realtime/pubsub.js';
import type { CheckinBroadcastThrottle } from '../realtime/checkinBroadcastThrottle.js';
import type { CoalescingBroadcaster } from '../realtime/coalescingBroadcaster.js';
import type { Queue } from 'bullmq';
import type { NotificationDigestJobData } from '../notifications/queue.js';
import type { CloseInitiativeJobData } from '../deletion/queue.js';
import type { PollCollapseJobData } from '../posts/pollCollapseQueue.js';
import type { ErrorCounter } from '../admin/errorCounter.js';
import type { RequestHours } from '../admin/requestHours.js';
import type { AdminAccessTokenClaims } from '../admin/jwt.js';
import type { ContentScanner } from '../posts/contentScanner.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: Pool;
    adminDb?: Pool;
    approverDb?: Pool;
    errorCounter: ErrorCounter;
    requestHours: RequestHours;
    redis: Redis;
    // The web server's key manager: it may encrypt, decrypt and derive under a group's keys, and never
    // destroy one.
    keyManager: ApiKeyManager & NotificationWorkerKeyManager;
    emailSender: EmailSender;
    contentScanner: ContentScanner;
    realtimeHub: RealtimeHub;
    checkinBroadcastThrottle: CheckinBroadcastThrottle;
    realtimeCountThrottle: CoalescingBroadcaster;
    notificationQueue: Queue<NotificationDigestJobData>;
    closeInitiativeQueue: Queue<CloseInitiativeJobData>;
    pollCollapseQueue: Queue<PollCollapseJobData>;
  }

  interface FastifyRequest {
    auth?: AccessTokenClaims;
    admin?: AdminAccessTokenClaims;
  }
}
