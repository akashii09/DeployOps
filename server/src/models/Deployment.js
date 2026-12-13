const mongoose = require('mongoose');
const { ENVIRONMENTS, DEPLOYMENT_STATUSES } = require('../utils/constants');

/**
 * Deployment model recording a release attempt for a Service.
 * When connected to MongoDB, pre-validation verifies that the deployment's
 * environment matches its referenced Service's environment.
 */
const deploymentSchema = new mongoose.Schema(
  {
    service: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Service',
      required: [true, 'Service reference is required'],
    },
    environment: {
      type: String,
      required: [true, 'Environment is required'],
      enum: {
        values: ENVIRONMENTS,
        message: 'Environment must be one of: development, staging, production',
      },
    },
    version: {
      type: String,
      required: [true, 'Version is required'],
      trim: true,
      minlength: [1, 'Version cannot be empty'],
      maxlength: [64, 'Version cannot exceed 64 characters'],
      match: [
        /^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/,
        'Version may only contain letters, numbers, dots, underscores, pluses, and hyphens',
      ],
    },
    commitSha: {
      type: String,
      required: [true, 'Commit SHA is required'],
      trim: true,
      lowercase: true,
      match: [
        /^[a-f0-9]{7,40}$/,
        'Commit SHA must be a 7 to 40 character hexadecimal string',
      ],
    },
    branch: {
      type: String,
      trim: true,
      maxlength: [120, 'Branch name cannot exceed 120 characters'],
      default: 'main',
    },
    status: {
      type: String,
      enum: {
        values: DEPLOYMENT_STATUSES,
        message:
          'Status must be one of: pending, in_progress, successful, failed',
      },
      default: 'pending',
    },
    initiatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Initiating user is required'],
    },
    releaseNotes: {
      type: String,
      trim: true,
      maxlength: [1000, 'Release notes cannot exceed 1000 characters'],
      default: '',
    },
    startedAt: {
      type: Date,
      default: null,
    },
    finishedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

deploymentSchema.pre('validate', async function validateDeploymentConsistency() {
  if (this.startedAt && this.finishedAt && this.finishedAt < this.startedAt) {
    this.invalidate('finishedAt', 'finishedAt cannot be earlier than startedAt');
  }

  // Enforce Service-environment match when a live database connection is available.
  if (mongoose.connection.readyState === 1 && this.service && this.environment) {
    const targetService = await mongoose
      .model('Service')
      .findById(this.service)
      .select('environment')
      .lean();

    if (!targetService) {
      this.invalidate('service', 'Referenced service does not exist');
    } else if (targetService.environment !== this.environment) {
      this.invalidate(
        'environment',
        `Deployment environment (${this.environment}) must match Service environment (${targetService.environment})`
      );
    }
  }
});

deploymentSchema.index({ service: 1, createdAt: -1 });
deploymentSchema.index({ environment: 1, status: 1, createdAt: -1 });
deploymentSchema.index({ initiatedBy: 1, createdAt: -1 });

const Deployment = mongoose.model('Deployment', deploymentSchema);

module.exports = Deployment;
