const express = require('express');
const { authenticate } = require('../middleware/authMiddleware');
const { authorize } = require('../middleware/rbacMiddleware');
const { listDevelopers } = require('../controllers/userController');

const router = express.Router();

// User directory endpoints require authentication and Admin privileges.
router.use(authenticate);

router.get('/developers', authorize('admin'), listDevelopers);

module.exports = router;
