const express = require('express');
const { z } = require('zod');
const { ENVIRONMENTS } = require('../utils/constants');
const { authenticate } = require('../middleware/authMiddleware');
const { authorize } = require('../middleware/rbacMiddleware');
const {
  validateBody,
  validateQuery,
  validateParams,
} = require('../middleware/validateRequest');
const {
  createService,
  listServices,
  getService,
  updateService,
  deactivateService,
} = require('../controllers/serviceController');

const router = express.Router();

const objectIdRegex = /^[a-fA-F0-9]{24}$/;
const serviceNameRegex = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const httpUrlRegex = /^https?:\/\/.+/;

const serviceIdParamSchema = z.object({
  id: z.string().regex(objectIdRegex, 'Invalid service ID format'),
});

const createServiceSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Service name must be at least 2 characters')
      .max(80, 'Service name cannot exceed 80 characters')
      .regex(
        serviceNameRegex,
        'Service name must start with a letter or number and use only letters, numbers, dots, underscores, or hyphens'
      ),
    description: z
      .string()
      .trim()
      .max(500, 'Description cannot exceed 500 characters')
      .optional(),
    environment: z.enum(ENVIRONMENTS),
    repositoryUrl: z
      .string()
      .trim()
      .regex(httpUrlRegex, 'Repository URL must start with http:// or https://')
      .optional(),
    healthCheckUrl: z
      .string()
      .trim()
      .regex(httpUrlRegex, 'Health check URL must start with http:// or https://')
      .optional(),
    isActive: z.boolean().optional(),
    owner: z
      .string()
      .regex(objectIdRegex, 'Invalid owner ID format')
      .optional(),
  })
  .strict();

const updateServiceSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Service name must be at least 2 characters')
      .max(80, 'Service name cannot exceed 80 characters')
      .regex(
        serviceNameRegex,
        'Service name must start with a letter or number and use only letters, numbers, dots, underscores, or hyphens'
      )
      .optional(),
    description: z
      .string()
      .trim()
      .max(500, 'Description cannot exceed 500 characters')
      .optional(),
    environment: z.enum(ENVIRONMENTS).optional(),
    repositoryUrl: z
      .string()
      .trim()
      .regex(httpUrlRegex, 'Repository URL must start with http:// or https://')
      .optional(),
    healthCheckUrl: z
      .string()
      .trim()
      .regex(httpUrlRegex, 'Health check URL must start with http:// or https://')
      .optional(),
    owner: z
      .string()
      .regex(objectIdRegex, 'Invalid owner ID format')
      .optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

const listServicesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  search: z
    .string()
    .trim()
    .max(100)
    .transform((value) => (value.length > 0 ? value : undefined))
    .optional(),
  environment: z.enum(ENVIRONMENTS).optional(),
  isActive: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  sortBy: z
    .enum(['createdAt', 'updatedAt', 'name', 'environment'])
    .default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

// All service routes require authentication
router.use(authenticate);

router.get(
  '/',
  authorize('admin', 'developer', 'viewer'),
  validateQuery(listServicesQuerySchema),
  listServices
);

router.get(
  '/:id',
  authorize('admin', 'developer', 'viewer'),
  validateParams(serviceIdParamSchema),
  getService
);

router.post(
  '/',
  authorize('admin', 'developer'),
  validateBody(createServiceSchema),
  createService
);

router.patch(
  '/:id',
  authorize('admin', 'developer'),
  validateParams(serviceIdParamSchema),
  validateBody(updateServiceSchema),
  updateService
);

router.patch(
  '/:id/deactivate',
  authorize('admin', 'developer'),
  validateParams(serviceIdParamSchema),
  deactivateService
);

module.exports = router;
