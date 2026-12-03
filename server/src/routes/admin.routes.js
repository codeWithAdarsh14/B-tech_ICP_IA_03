const express = require('express');
const adminController = require('../controllers/admin.controller');
const authMiddleware = require('../middlewares/auth.middleware');
const roleMiddleware = require('../middlewares/role.middleware');
const { ROLES } = require('../constants/auth.constants');
const {
  adminUsersQuerySchema,
  adminBanUserSchema,
  adminUpdateStatusSchema,
  adminUpdateRoleSchema,
  objectIdParamSchema,
  validateRequest,
} = require('../validations/auth.validation');

const router = express.Router();

// Enforce authentication and ADMIN role on all admin routes
router.use(authMiddleware, roleMiddleware(ROLES.ADMIN));

router.get(
  '/users',
  validateRequest(adminUsersQuerySchema, 'query'),
  adminController.getUsers
);

router.get(
  '/users/:userId',
  validateRequest(objectIdParamSchema, 'params'),
  adminController.getUserById
);

router.patch(
  '/users/:userId/ban',
  validateRequest(objectIdParamSchema, 'params'),
  validateRequest(adminBanUserSchema, 'body'),
  adminController.banUser
);

router.patch(
  '/users/:userId/unban',
  validateRequest(objectIdParamSchema, 'params'),
  adminController.unbanUser
);

router.patch(
  '/users/:userId/status',
  validateRequest(objectIdParamSchema, 'params'),
  validateRequest(adminUpdateStatusSchema, 'body'),
  adminController.updateUserStatus
);

router.patch(
  '/users/:userId/role',
  validateRequest(objectIdParamSchema, 'params'),
  validateRequest(adminUpdateRoleSchema, 'body'),
  adminController.updateUserRole
);

router.get('/audit-logs', adminController.getAuditLogs);

module.exports = router;
