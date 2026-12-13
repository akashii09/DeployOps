const mongoose = require('mongoose');
const {
  TIMELINE_EVENT_TYPES,
  INCIDENT_STATUSES,
} = require('../utils/constants');

/**
 * IncidentTimeline model stored in its own collection to keep incident feeds
 * scalable and easy to paginate in chronological order.
 */
const incidentTimelineSchema = new mongoose.Schema(
  {
    incident: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Incident',
      required: [true, 'Incident reference is required'],
    },
    eventType: {
      type: String,
      required: [true, 'Timeline event type is required'],
      enum: {
        values: TIMELINE_EVENT_TYPES,
        message: 'Invalid timeline event type',
      },
    },
    message: {
      type: String,
      required: [true, 'Timeline message is required'],
      trim: true,
      minlength: [1, 'Timeline message cannot be empty'],
      maxlength: [2000, 'Timeline message cannot exceed 2000 characters'],
    },
    author: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    previousStatus: {
      type: String,
      enum: {
        values: INCIDENT_STATUSES,
        message:
          'previousStatus must be one of: open, acknowledged, investigating, resolved, closed',
      },
      default: null,
    },
    newStatus: {
      type: String,
      enum: {
        values: INCIDENT_STATUSES,
        message:
          'newStatus must be one of: open, acknowledged, investigating, resolved, closed',
      },
      default: null,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
  }
);

incidentTimelineSchema.pre('validate', function validateStatusTransition() {
  if (this.eventType === 'status_change' && !this.newStatus) {
    this.invalidate(
      'newStatus',
      'newStatus is required when eventType is status_change'
    );
  }

  if (
    this.previousStatus &&
    this.newStatus &&
    this.previousStatus === this.newStatus
  ) {
    this.invalidate(
      'newStatus',
      'newStatus must differ from previousStatus for a status transition'
    );
  }
});

incidentTimelineSchema.index({ incident: 1, createdAt: 1 });
incidentTimelineSchema.index({ author: 1, createdAt: -1 });

const IncidentTimeline = mongoose.model(
  'IncidentTimeline',
  incidentTimelineSchema
);

module.exports = IncidentTimeline;
