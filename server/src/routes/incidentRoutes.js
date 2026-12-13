const express = require('express');
const { z } = require('zod');
const {
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
} = require('../utils/constants');
const { authenticate } = require('../middleware/authMiddleware');
const { authorize } = require('../middleware/rbacMiddleware');
const {
  validateBody,
  validateQuery,
  validateParams,
} = require('../middleware/validateRequest');
const {
  createIncident,
  listIncidents,
  getIncident,
  updateIncident,
  updateIncidentStatus,
  addIncidentComment,
  linkDeployment,
} = require('../controllers/incidentController');

const router = express.Router();

const objectIdRegex = /^[a-fA-F0-9]{24}$/;

const incidentIdParamSchema = z.object({
  id: z.string().regex(objectIdRegex, 'Invalid incident ID format'),
});

const createIncidentSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(5, 'Incident title must be at least 5 characters')
      .max(150, 'Incident title cannot exceed 150 characters'),
    description: z
      .string()
      .trim()
      .min(10, 'Incident description must be at least 10 characters')
      .max(3000, 'Incident description cannot exceed 3000 characters'),
    service: z.string().regex(objectIdRegex, 'Invalid service ID format'),
    deployment: z
      .string()
      .regex(objectIdRegex, 'Invalid deployment ID format')
      .nullable()
      .optional(),
    severity: z.enum(INCIDENT_SEVERITIES).default('medium'),
    assignedTo: z
      .string()
      .regex(objectIdRegex, 'Invalid assignee ID format')
      .nullable()
      .optional(),
  })
  .strict();

const listIncidentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  service: z.string().regex(objectIdRegex, 'Invalid service ID format').optional(),
  severity: z.enum(INCIDENT_SEVERITIES).optional(),
  status: z.enum(INCIDENT_STATUSES).optional(),
  assignedTo: z
    .string()
    .regex(objectIdRegex, 'Invalid assignee ID format')
    .optional(),
  reportedBy: z
    .string()
    .regex(objectIdRegex, 'Invalid reporter ID format')
    .optional(),
  search: z
    .string()
    .trim()
    .max(100)
    .transform((value) => (value.length > 0 ? value : undefined))
    .optional(),
  sortBy: z
    .enum([
      'createdAt',
      'updatedAt',
      'startedAt',
      'resolvedAt',
      'severity',
      'status',
      'title',
    ])
    .default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

const updateIncidentSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(5, 'Incident title must be at least 5 characters')
      .max(150, 'Incident title cannot exceed 150 characters')
      .optional(),
    description: z
      .string()
      .trim()
      .min(10, 'Incident description must be at least 10 characters')
      .max(3000, 'Incident description cannot exceed 3000 characters')
      .optional(),
    severity: z.enum(INCIDENT_SEVERITIES).optional(),
    assignedTo: z
      .string()
      .regex(objectIdRegex, 'Invalid assignee ID format')
      .nullable()
      .optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

const updateIncidentStatusSchema = z
  .object({
    status: z.enum(INCIDENT_STATUSES),
    resolutionSummary: z
      .string()
      .trim()
      .max(2000, 'Resolution summary cannot exceed 2000 characters')
      .optional(),
    message: z
      .string()
      .trim()
      .min(1, 'Timeline message cannot be empty')
      .max(2000, 'Timeline message cannot exceed 2000 characters')
      .optional(),
  })
  .strict();

const addCommentSchema = z
  .object({
    message: z
      .string()
      .trim()
      .min(1, 'Comment message cannot be empty')
      .max(2000, 'Comment message cannot exceed 2000 characters'),
  })
  .strict();

const linkDeploymentSchema = z
  .object({
    deploymentId: z
      .string()
      .regex(objectIdRegex, 'Invalid deployment ID format'),
  })
  .strict();

// All incident routes require authentication
router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'developer', 'viewer'),
  validateQuery(listIncidentsQuerySchema),
  listIncidents
);

router.get(
  '/:id',
  authorize('admin', 'developer', 'viewer'),
  validateParams(incidentIdParamSchema),
  getIncident
);

router.post(
  '/',
  authorize('admin', 'developer'),
  validateBody(createIncidentSchema),
  createIncident
);

router.patch(
  '/:id',
  authorize('admin', 'developer'),
  validateParams(incidentIdParamSchema),
  validateBody(updateIncidentSchema),
  updateIncident
);

router.patch(
  '/:id/status',
  authorize('admin', 'developer'),
  validateParams(incidentIdParamSchema),
  validateBody(updateIncidentStatusSchema),
  updateIncidentStatus
);

router.post(
  '/:id/comments',
  authorize('admin', 'developer'),
  validateParams(incidentIdParamSchema),
  validateBody(addCommentSchema),
  addIncidentComment
);

router.post(
  '/:id/link-deployment',
  authorize('admin', 'developer'),
  validateParams(incidentIdParamSchema),
  validateBody(linkDeploymentSchema),
  linkDeployment
);

module.exports = router;
