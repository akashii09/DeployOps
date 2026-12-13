const mongoose = require('mongoose');
const {
  AUDIT_ACTOR_TYPES,
  AUDIT_TARGET_MODELS,
} = require('../utils/constants');

const APPEND_ONLY_ERROR =
  'AuditLog entries are append-only and cannot be modified or deleted';

/**
 * AuditLog model stored in a separate append-only collection.
 * `actor` may be null when an action is triggered automatically by the system.
 */
const auditLogSchema = new mongoose.Schema(
  {
    actor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      immutable: true,
    },
    actorType: {
      type: String,
      enum: {
        values: AUDIT_ACTOR_TYPES,
        message: 'Actor type must be one of: user, system',
      },
      default: function defaultActorType() {
        return this.actor ? 'user' : 'system';
      },
      immutable: true,
    },
    action: {
      type: String,
      required: [true, 'Audit action is required'],
      trim: true,
      uppercase: true,
      minlength: [2, 'Audit action must be at least 2 characters'],
      maxlength: [100, 'Audit action cannot exceed 100 characters'],
      immutable: true,
    },
    targetModel: {
      type: String,
      required: [true, 'Target model is required'],
      enum: {
        values: AUDIT_TARGET_MODELS,
        message: 'Invalid audit target model',
      },
      immutable: true,
    },
    targetId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
      immutable: true,
    },
    status: {
      type: String,
      enum: {
        values: ['success', 'failure'],
        message: 'Audit status must be success or failure',
      },
      default: 'success',
      immutable: true,
    },
    ipAddress: {
      type: String,
      trim: true,
      maxlength: [45, 'IP address cannot exceed 45 characters'],
      default: null,
      immutable: true,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
      immutable: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

auditLogSchema.pre('validate', function validateActorConsistency() {
  if (!this.actor && this.actorType === 'user') {
    this.invalidate(
      'actor',
      'actor is required when actorType is user (use system for null actor)'
    );
  }
  if (this.actor && this.actorType === 'system') {
    this.invalidate(
      'actorType',
      'actorType cannot be system when an actor User ID is provided'
    );
  }
});

// Enforce append-only behavior at the application/Mongoose layer.
auditLogSchema.pre('save', function preventAuditMutation() {
  if (!this.isNew) {
    throw new Error(APPEND_ONLY_ERROR);
  }
});

const blockedMutationOps = [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'findOneAndReplace',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
];

auditLogSchema.pre(blockedMutationOps, function blockAuditWrite() {
  throw new Error(APPEND_ONLY_ERROR);
});

auditLogSchema.pre(
  'deleteOne',
  { document: true, query: false },
  function blockAuditDocDelete() {
    throw new Error(APPEND_ONLY_ERROR);
  }
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ actor: 1, createdAt: -1 });
auditLogSchema.index({ targetModel: 1, targetId: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });

const AuditLog = mongoose.model('AuditLog', auditLogSchema);

module.exports = AuditLog;
