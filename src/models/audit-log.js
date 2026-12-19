import mongoose from 'mongoose';

const auditLogSchema = new mongoose.Schema(
  {
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    action: { type: String, required: true, maxlength: 100, index: true },
    resourceType: { type: String, required: true, maxlength: 80, index: true },
    resourceId: { type: String, default: null, maxlength: 100 },
    requestId: { type: String, required: true, maxlength: 64 },
    ipAddress: { type: String, maxlength: 64, default: '' },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

auditLogSchema.index({ createdAt: -1 });

export const AuditLog = mongoose.model('AuditLog', auditLogSchema);
