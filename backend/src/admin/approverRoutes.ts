// The approval screen for actions that need two people. An approver enters a reference, reads what it
// asks for and approves it under their own account. Operators may open it too, but only an active
// approver's approval is recorded.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { requireAdmin } from './authenticate.js';
import { adminStanding } from './repository.js';
import { findOpenApprovalRequest } from '../compliance/approvalRequests.js';
import {
  countDistinctApprovalsAsApprover,
  recordAuthorizationByAccount,
  REQUIRED_APPROVALS,
  MAX_APPROVAL_TTL_HOURS,
} from '../compliance/authorizations.js';

export async function registerApproverRoutes(app: FastifyInstance, config: Config): Promise<void> {
  if (!config.admin) return;
  const authGate = requireAdmin(config.admin);

  // Tells the page whether the signed-in account is an active approver.
  app.get('/admin/approvals/me', { preHandler: authGate }, async (request, reply) => {
    const approverDb = request.server.approverDb;
    const adminDb = request.server.adminDb;
    if (!approverDb || !adminDb) {
      reply.code(503);
      return { error: 'approval_surface_unavailable' };
    }
    const { rows } = await approverDb.query<{ label: string }>(
      `select label from compliance_approvers
        where admin_account_id = $1 and revoked_at is null`,
      [request.admin!.adminId],
    );
    const standing = await adminStanding(adminDb, request.admin!.adminId);
    return {
      role: standing.role ?? null,
      approverLabel: rows[0]?.label ?? null,
    };
  });

  // Shows what a reference asks for: the action, the group's ID, the case reference, who filed it, its
  // times and the approvals so far. An unknown, expired or cancelled reference gets the same refusal.
  app.post<{ Body: { reference?: string } }>(
    '/admin/approvals/lookup',
    { preHandler: authGate },
    async (request, reply) => {
      const approverDb = request.server.approverDb;
      if (!approverDb) {
        reply.code(503);
        return { error: 'approval_surface_unavailable' };
      }
      const reference = request.body?.reference?.trim().toLowerCase();
      if (!reference) {
        reply.code(400);
        return { error: 'reference_required' };
      }
      const found = await findOpenApprovalRequest(approverDb, reference);
      if (!found) {
        reply.code(404);
        return { error: 'request_not_found' };
      }
      const have = await countDistinctApprovalsAsApprover(approverDb, {
        action: found.action,
        target: found.target,
        caseRef: found.caseRef,
      });
      return {
        reference: found.reference,
        action: found.action,
        target: found.target,
        caseRef: found.caseRef,
        requestedBy: found.requestedBy,
        createdAt: found.createdAt.toISOString(),
        expiresAt: found.expiresAt.toISOString(),
        approvalsSoFar: have,
        approvalsRequired: REQUIRED_APPROVALS,
      };
    },
  );

  // Records the signed-in approver's approval of the matter the reference names, never one named in
  // the request body. It expires with the request, or after seven days at most. The database function
  // that records it finds the approver from the signed-in account and refuses one that is not active.
  app.post<{ Body: { reference?: string } }>(
    '/admin/approvals/approve',
    { preHandler: authGate },
    async (request, reply) => {
      const approverDb = request.server.approverDb;
      if (!approverDb) {
        reply.code(503);
        return { error: 'approval_surface_unavailable' };
      }
      const reference = request.body?.reference?.trim().toLowerCase();
      if (!reference) {
        reply.code(400);
        return { error: 'reference_required' };
      }
      const found = await findOpenApprovalRequest(approverDb, reference);
      if (!found) {
        reply.code(404);
        return { error: 'request_not_found' };
      }
      const ceiling = new Date(Date.now() + MAX_APPROVAL_TTL_HOURS * 3_600_000);
      const expiresAt = new Date(Math.min(found.expiresAt.getTime(), ceiling.getTime()));

      const adminDb = request.server.adminDb;
      if (!adminDb) {
        reply.code(503);
        return { error: 'approval_surface_unavailable' };
      }

      try {
        await recordAuthorizationByAccount(adminDb, {
          adminAccountId: request.admin!.adminId,
          action: found.action,
          target: found.target,
          caseRef: found.caseRef,
          expiresAt: expiresAt.toISOString(),
        });
      } catch (err) {
        if ((err as { code?: string }).code === '28000') {
          reply.code(403);
          return { error: 'not_an_active_approver' };
        }
        throw err;
      }

      const have = await countDistinctApprovalsAsApprover(approverDb, {
        action: found.action,
        target: found.target,
        caseRef: found.caseRef,
      });
      return {
        recorded: true,
        approvalsSoFar: have,
        approvalsRequired: REQUIRED_APPROVALS,
        expiresAt: expiresAt.toISOString(),
      };
    },
  );
}
