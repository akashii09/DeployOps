const express = require('express');
const { z } = require('zod');
const { ENVIRONMENTS, DEPLOYMENT_STATUSES } = require('../utils/constants');
const { authenticate } = require('../middleware/authMiddleware');
const { authorize } = require('../middleware/rbacMiddleware');
const {
  validateBody,
  validateQuery,
  validateParams,
} = require('../middleware/validateRequest');
const {
  createDeployment,
  listDeployments,
  getDeployment,
  updateDeploymentStatus,
} = require('../controllers/deploymentController');

const router = express.Router();

const objectIdRegex = /^[a-fA-F0-9]{24}$/;
const versionRegex = /^[a-zA-Z0-9][a-zA-Z0-9._+-]*$/;
const commitShaRegex = /^[a-fA-F0-9]{7,40}$/;

const deploymentIdParamSchema = z.object({
  id: z.string().regex(objectIdRegex, 'Invalid deployment ID format'),
});

// Client-supplied environment, initiatedBy, and status are accepted-and-ignored
// by the service layer, while startedAt, finishedAt, and arbitrary fields are rejected.
const createDeploymentSchema = z
  .object({
    service: z.string().regex(objectIdRegex, 'Invalid service ID format'),
    version: z
      .string()
      .trim()
      .min(1, 'Version cannot be empty')
      .max(64, 'Version cannot exceed 64 characters')
      .regex(
        versionRegex,
        'Version may only contain letters, numbers, dots, underscores, pluses, and hyphens'
      ),
    commitSha: z
      .string()
      .trim()
      .regex(
        commitShaRegex,
        'Commit SHA must be a 7 to 40 character hexadecimal string'
      )
      .transform((value) => value.toLowerCase()),
    branch: z
      .string()
      .trim()
      .min(1, 'Branch name cannot be empty')
      .max(120, 'Branch name cannot exceed 120 characters')
      .optional(),
    releaseNotes: z
      .string()
      .trim()
      .max(1000, 'Release notes cannot exceed 1000 characters')
      .optional(),
    environment: z.any().optional(),
    initiatedBy: z.any().optional(),
    status: z.any().optional(),
  })
  .strict();

const updateDeploymentStatusSchema = z
  .object({
    status: z.enum(DEPLOYMENT_STATUSES),
  })
  .strict();

const listDeploymentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  service: z.string().regex(objectIdRegex, 'Invalid service ID format').optional(),
  environment: z.enum(ENVIRONMENTS).optional(),
  status: z.enum(DEPLOYMENT_STATUSES).optional(),
  initiatedBy: z
    .string()
    .regex(objectIdRegex, 'Invalid initiatedBy ID format')
    .optional(),
  sortBy: z
    .enum([
      'createdAt',
      'updatedAt',
      'startedAt',
      'finishedAt',
      'status',
      'environment',
      'version',
    ])
    .default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

// All deployment routes require authentication
router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'developer', 'viewer'),
  validateQuery(listDeploymentsQuerySchema),
  listDeployments
);

router.get(
  '/:id',
  authorize('admin', 'developer', 'viewer'),
  validateParams(deploymentIdParamSchema),
  getDeployment
);

router.post(
  '/',
  authorize('admin', 'developer'),
  validateBody(createDeploymentSchema),
  createDeployment
);

router.patch(
  '/:id/status',
  authorize('admin', 'developer'),
  validateParams(deploymentIdParamSchema),
  validateBody(updateDeploymentStatusSchema),
  updateDeploymentStatus
);

module.exports = router;
