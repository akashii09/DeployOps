const mongoose = require('mongoose');
const { INCIDENT_SEVERITIES, INCIDENT_STATUSES } = require('../utils/constants');

/**
 * Incident model tracking production/staging outages or service degradations.
 * `assignedTo` and `deployment` are optional so incidents can be triaged
 * before an owner or triggering deployment is identified.
 */
const incidentSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Incident title is required'],
      trim: true,
      minlength: [5, 'Incident title must be at least 5 characters'],
      maxlength: [150, 'Incident title cannot exceed 150 characters'],
    },
    description: {
      type: String,
      required: [true, 'Incident description is required'],
      trim: true,
      minlength: [10, 'Incident description must be at least 10 characters'],
      maxlength: [3000, 'Incident description cannot exceed 3000 characters'],
    },
    service: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Service',
      required: [true, 'Service reference is required'],
    },
    deployment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Deployment',
      default: null,
    },
    severity: {
      type: String,
      required: [true, 'Incident severity is required'],
      enum: {
        values: INCIDENT_SEVERITIES,
        message: 'Severity must be one of: low, medium, high, critical',
      },
      default: 'medium',
    },
    status: {
      type: String,
      enum: {
        values: INCIDENT_STATUSES,
        message:
          'Status must be one of: open, acknowledged, investigating, resolved, closed',
      },
      default: 'open',
    },
    reportedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Reporter reference is required'],
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    startedAt: {
      type: Date,
      default: Date.now,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
    resolutionSummary: {
      type: String,
      trim: true,
      maxlength: [2000, 'Resolution summary cannot exceed 2000 characters'],
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

incidentSchema.pre('validate', function validateIncidentDates() {
  if (
    (this.status === 'resolved' || this.status === 'closed') &&
    !this.resolvedAt
  ) {
    this.resolvedAt = new Date();
  }

  if (this.startedAt && this.resolvedAt && this.resolvedAt < this.startedAt) {
    this.invalidate('resolvedAt', 'resolvedAt cannot be earlier than startedAt');
  }
});

incidentSchema.index({ service: 1, status: 1, createdAt: -1 });
incidentSchema.index({ status: 1, severity: 1, createdAt: -1 });
incidentSchema.index({ assignedTo: 1, status: 1 });
incidentSchema.index({ deployment: 1 });

const Incident = mongoose.model('Incident', incidentSchema);

module.exports = Incident;
