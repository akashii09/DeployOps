const express = require('express');
const { z } = require('zod');
const { ENVIRONMENTS } = require('../utils/constants');
const { authenticate } = require('../middleware/authMiddleware');
const { authorize } = require('../middleware/rbacMiddleware');
const { validateQuery } = require('../middleware/validateRequest');
const { getDashboardSummary } = require('../controllers/dashboardController');

const router = express.Router();

const recentLimitSchema = z
  .string()
  .trim()
  .regex(/^\d+$/, 'recentLimit must be an integer between 1 and 20')
  .transform((value) => Number.parseInt(value, 10))
  .refine((value) => value >= 1 && value <= 20, {
    message: 'recentLimit must be between 1 and 20',
  });

const dashboardSummaryQuerySchema = z
  .object({
    environment: z.enum(ENVIRONMENTS).optional(),
    recentLimit: recentLimitSchema.optional().default(5),
  })
  .strict();

router.use(authenticate);

router.get(
  '/summary',
  authorize('admin', 'developer', 'viewer'),
  validateQuery(dashboardSummaryQuerySchema),
  getDashboardSummary
);

module.exports = router;
