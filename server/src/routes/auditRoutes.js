const express = require('express');
const { z } = require('zod');
const {
  AUDIT_ACTOR_TYPES,
  AUDIT_TARGET_MODELS,
} = require('../utils/constants');
const { authenticate } = require('../middleware/authMiddleware');
const { authorize } = require('../middleware/rbacMiddleware');
const { validateQuery } = require('../middleware/validateRequest');
const { listAuditLogs } = require('../controllers/auditController');

const router = express.Router();

const objectIdRegex = /^[a-fA-F0-9]{24}$/;
const isoDateRegex =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/;

function isValidIsoCalendarDate(value) {
  if (!isoDateRegex.test(value)) {
    return false;
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return false;
  }

  // Prevent YYYY-MM-DD calendar rollovers such as 2026-02-30.
  const datePart = value.slice(0, 10);
  const [year, month, day] = datePart.split('-').map(Number);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return (
      parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() + 1 === month &&
      parsed.getUTCDate() === day
    );
  }

  // For full ISO timestamps, verify the pre-timezone calendar date itself exists.
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() + 1 === month &&
    probe.getUTCDate() === day
  );
}

const dateParamSchema = z
  .string()
  .trim()
  .refine(isValidIsoCalendarDate, {
    message: 'Date filter must be a valid ISO-8601 date or timestamp',
  })
  .transform((value) => new Date(value));

const positiveIntParamSchema = (label, { min, max }) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, `${label} must be an integer`)
    .transform((value) => Number.parseInt(value, 10))
    .refine((value) => value >= min && (max === undefined || value <= max), {
      message:
        max === undefined
          ? `${label} must be at least ${min}`
          : `${label} must be between ${min} and ${max}`,
    });

const listAuditLogsQuerySchema = z
  .object({
    page: positiveIntParamSchema('page', { min: 1 }).optional().default(1),
    limit: positiveIntParamSchema('limit', { min: 1, max: 100 })
      .optional()
      .default(20),
    action: z
      .string()
      .trim()
      .min(1, 'action cannot be empty')
      .max(100, 'action cannot exceed 100 characters')
      .transform((value) => value.toUpperCase())
      .optional(),
    targetModel: z.enum(AUDIT_TARGET_MODELS).optional(),
    targetId: z
      .string()
      .regex(objectIdRegex, 'Invalid targetId format')
      .optional(),
    actor: z.string().regex(objectIdRegex, 'Invalid actor ID format').optional(),
    actorType: z.enum(AUDIT_ACTOR_TYPES).optional(),
    status: z.enum(['success', 'failure']).optional(),
    from: dateParamSchema.optional(),
    to: dateParamSchema.optional(),
    sortBy: z
      .enum(['createdAt', 'action', 'targetModel', 'status'])
      .optional()
      .default('createdAt'),
    sortOrder: z.enum(['asc', 'desc']).optional().default('desc'),
  })
  .strict()
  .refine((data) => !(data.from && data.to && data.from > data.to), {
    path: ['from'],
    message: 'from date must be earlier than or equal to to date',
  });

// All audit log endpoints are strictly read-only and restricted to Admins.
router.use(authenticate);

router.get(
  '/',
  authorize('admin'),
  validateQuery(listAuditLogsQuerySchema),
  listAuditLogs
);

module.exports = router;
