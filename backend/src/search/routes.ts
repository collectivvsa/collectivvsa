// The search routes. A search term travels in the request body, never the address, and no search history
// is kept. A search may also come without a term: the member's app is then sent the batch's plain texts
// and matches them itself.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { teamThreadLink } from '../participants/answerLink.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import { isLead } from '../auth/lead.js';
import { canReadVerified, verifiedChatStanding } from '../auth/verified.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { DATA_PAGE_SIZE } from '../initiatives/dataInventory.js';
import { searchDataCategory } from './dataCategory.js';
import { SEARCH_LIMITS } from '../lib/rateLimits.js';
import { findInitiativeById } from '../initiatives/repository.js';
import { handleForViewer, reportThreadBelongsTo } from '../support/repository.js';
import {
  SEARCH_MAX_QUERY,
  SEARCH_MIN_QUERY,
  searchDocuments,
  searchPosts,
  searchSupportThread,
  searchTeamThread,
  type SearchCursor,
  type SearchPage,
} from './repository.js';

type Scope = 'feed' | 'room' | 'verified' | 'documents' | 'support' | 'professional' | 'reportThread' | 'team' | 'teamThread';

// Each member's searches draw on a rate limit kept in Redis for a few minutes, which holds a count and a
// time, never a term.
export function registerSearchRoutes(app: FastifyInstance, config: Config): void {
  const searchRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'search', limits: SEARCH_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  // Searches one place the member may read, a batch at a time. The organizers' room and other members'
  // conversations with the organizing team are for the organizers only, the Verified chat for its readers,
  // and a support or report thread must be the caller's own.
  app.post<{
    Params: { id: string };
    Body: { scope: Scope; query?: string; cursor?: SearchCursor; handle?: string };
  }>(
    '/initiatives/:id/search',
    {
      schema: {
        body: {
          type: 'object',
          required: ['scope'],
          additionalProperties: false,
          properties: {
            scope: { type: 'string', enum: ['feed', 'room', 'verified', 'documents', 'support', 'professional', 'reportThread', 'team', 'teamThread'] },
            handle: { type: 'string', maxLength: 64 },
            query: { type: 'string', minLength: SEARCH_MIN_QUERY, maxLength: SEARCH_MAX_QUERY },
            cursor: {
              type: 'object',
              required: ['createdAt', 'id'],
              additionalProperties: false,
              properties: {
                createdAt: { type: 'string', format: 'date-time' },
                id: { type: 'string', maxLength: 64 },
              },
            },
          },
        },
      },
      preHandler: [requireAuth(config), searchRateLimit],
    },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.initiativeId !== request.params.id) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      const initiative = await findInitiativeById(app.db, request.params.id, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      const { scope, cursor } = request.body;
      const query = request.body.query ?? null;
      if (query === null && (scope === 'support' || scope === 'professional' || scope === 'reportThread')) {
        reply.code(400);
        return { error: 'query_required' };
      }
      const decrypt = (blob: Buffer) => app.keyManager.unwrapDek(initiative.contentDekRef, blob);

      let page: SearchPage;
      switch (scope) {
        case 'room': {
          if (!(await isLead(app.db, auth, initiative.id))) {
            reply.code(403);
            return { error: 'leads_only' };
          }
          page = await searchPosts(app.db, { initiativeId: initiative.id, audience: 'leads', query, cursor: cursor ?? null }, decrypt);
          break;
        }
        case 'verified': {
          if (!(await canReadVerified(app.db, app.keyManager, auth, initiative.id))) {
            reply.code(403);
            return { error: 'verified_only' };
          }
          page = await searchPosts(app.db, { initiativeId: initiative.id, audience: 'verified', query, cursor: cursor ?? null }, decrypt);
          break;
        }
        case 'feed':
          page = await searchPosts(app.db, { initiativeId: initiative.id, audience: 'all', query, cursor: cursor ?? null }, decrypt);
          break;
        case 'documents':
          page = await searchDocuments(
            app.db,
            {
              initiativeId: initiative.id,
              query,
              includeVerified: await canReadVerified(app.db, app.keyManager, auth, initiative.id),
              cursor: cursor ?? null,
            },
            decrypt,
          );
          break;
        case 'support':
        case 'professional': {
          const handle = await handleForViewer(app.db, {
            initiativeId: initiative.id,
            ownerRole: auth.role === 'participant' ? 'participant' : 'organizer',
            participantId: auth.role === 'participant' ? auth.subjectId : null,
            viewerParticipantId: await memberParticipantId(app.db, auth, auth.initiativeId),
            kind: scope === 'professional' ? 'professional' : 'member',
          }, app.keyManager);
          page = handle
            ? await searchSupportThread(app.db, { handle, query: query!, cursor: cursor ?? null }, decrypt)
            : { matches: [], scanned: 0, scannedBackTo: null, cursor: null };
          break;
        }
        case 'reportThread': {
          const handle = request.body.handle;
          if (!handle) {
            reply.code(400);
            return { error: 'handle_required' };
          }
          const mine = await reportThreadBelongsTo(app.db, handle, {
            initiativeId: initiative.id,
            ownerRole: auth.role === 'participant' ? 'participant' : 'organizer',
            participantId: auth.role === 'participant' ? auth.subjectId : null,
            viewerParticipantId: await memberParticipantId(app.db, auth, auth.initiativeId),
          }, app.keyManager);
          if (!mine) {
            reply.code(403);
            return { error: 'not_your_thread' };
          }
          page = await searchSupportThread(app.db, { handle, query: query!, cursor: cursor ?? null }, decrypt);
          break;
        }
        case 'team': {
          const me = await memberParticipantId(app.db, auth, initiative.id);
          page = me
            ? await searchTeamThread(app.db, { initiativeId: initiative.id, memberId: me, memberLink: await teamThreadLink(app.db, app.keyManager, me), query, cursor: cursor ?? null }, decrypt)
            : { matches: [], scanned: 0, scannedBackTo: null, cursor: null };
          break;
        }
        case 'teamThread': {
          if (!(await isLead(app.db, auth, initiative.id))) {
            reply.code(403);
            return { error: 'leads_only' };
          }
          const handle = request.body.handle;
          if (!handle) {
            reply.code(400);
            return { error: 'handle_required' };
          }
          const { rows } = await app.db.query<{ id: string }>('select id from participants where initiative_id = $1 and handle = $2', [initiative.id, handle]);
          page = rows[0]
            ? await searchTeamThread(app.db, { initiativeId: initiative.id, memberId: rows[0].id, memberLink: await teamThreadLink(app.db, app.keyManager, rows[0].id), query, cursor: cursor ?? null }, decrypt)
            : { matches: [], scanned: 0, scannedBackTo: null, cursor: null };
          break;
        }
      }
      return page;
    },
  );

  // Searches one section of the member's Data tab by walking the pages that tab shows this member, so it
  // finds only what the tab would show them.
  app.post<{
    Params: { id: string };
    Body: { category: string; query: string; resume?: string };
  }>(
    '/initiatives/:id/data/search',
    {
      schema: {
        body: {
          type: 'object',
          required: ['category', 'query'],
          additionalProperties: false,
          properties: {
            category: { type: 'string', maxLength: 64 },
            query: { type: 'string', minLength: SEARCH_MIN_QUERY, maxLength: SEARCH_MAX_QUERY },
            resume: { type: 'string', maxLength: 256 },
          },
        },
      },
      preHandler: [requireAuth(config), searchRateLimit],
    },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.initiativeId !== request.params.id || (auth.role !== 'organizer' && auth.role !== 'participant')) {
        reply.code(403);
        return { error: 'members_only' };
      }
      const initiative = await findInitiativeById(app.db, request.params.id, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      const page = await searchDataCategory(
        app.db,
        initiative,
        { role: auth.role, subjectId: auth.subjectId, participantId: await memberParticipantId(app.db, auth, initiative.id), isLead: await isLead(app.db, auth, initiative.id), verifiedChat: await verifiedChatStanding(app.db, app.keyManager, auth, initiative.id), totalsWindowMs: config.rosterVisibilityWindowMs },
        {
          category: request.body.category,
          query: request.body.query,
          resume: request.body.resume ?? null,
          pageLimit: DATA_PAGE_SIZE,
        },
        config.mediaUploadsEnabled,
        app.keyManager,
      );
      if (!page) {
        reply.code(404);
        return { error: 'unknown_category' };
      }
      return page;
    },
  );
}
