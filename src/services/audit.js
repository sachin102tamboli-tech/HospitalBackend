import { AuditLog } from '../models/audit-log.js';

export async function recordAudit(req, {
  actorId = req.user?.id ?? null,
  action,
  resourceType,
  resourceId = null,
  metadata = {}
}) {
  await AuditLog.create({
    actorId,
    action,
    resourceType,
    resourceId,
    requestId: req.requestId,
    ipAddress: req.ip,
    metadata
  });
}
