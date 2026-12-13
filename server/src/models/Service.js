const mongoose = require('mongoose');
const { ENVIRONMENTS } = require('../utils/constants');

/**
 * Service model representing a deployable cloud application or microservice.
 * Service names are unique within each environment.
 */
const serviceSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Service name is required'],
      trim: true,
      minlength: [2, 'Service name must be at least 2 characters'],
      maxlength: [80, 'Service name cannot exceed 80 characters'],
      match: [
        /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/,
        'Service name must start with a letter or number and use only letters, numbers, dots, underscores, or hyphens',
      ],
    },
    description: {
      type: String,
      trim: true,
      maxlength: [500, 'Description cannot exceed 500 characters'],
      default: '',
    },
    environment: {
      type: String,
      required: [true, 'Environment is required'],
      enum: {
        values: ENVIRONMENTS,
        message: 'Environment must be one of: development, staging, production',
      },
    },
    repositoryUrl: {
      type: String,
      trim: true,
      match: [/^https?:\/\/.+/, 'Repository URL must start with http:// or https://'],
    },
    healthCheckUrl: {
      type: String,
      trim: true,
      match: [/^https?:\/\/.+/, 'Health check URL must start with http:// or https://'],
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Service owner is required'],
    },
  },
  {
    timestamps: true,
  }
);

// Enforce unique service names per environment (e.g., auth-api in staging vs production).
serviceSchema.index({ name: 1, environment: 1 }, { unique: true });
serviceSchema.index({ environment: 1, isActive: 1 });
serviceSchema.index({ owner: 1 });

const Service = mongoose.model('Service', serviceSchema);

module.exports = Service;
