'use strict';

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
const {
  resolveExpressRouter,
  sendError,
  UnauthorizedError,
  ForbiddenError,
} = require('../utils/member4.helpers');
const { resolveAuthMiddlewares } = require('../services/admin.service');
const { createAdminController } = require('../controllers/admin.controller');

/**
 * Fail-closed admin guard:
 * - Never trusts frontend-supplied flags (req.body.isAdmin, headers, query).
 * - Requires req.user populated by verified authentication middleware.
 * - Requires role === 'ADMIN' / 'admin' or isAdmin === true on the authenticated user record.
 */
function enforceAuthenticatedAdmin(req, res, next) {
  if (!req.user) {
    return sendError(res, new UnauthorizedError('Authentication required'));
  }
  if (req.user.isBanned === true || req.user.isDeleted === true || req.user.isActive === false) {
    return sendError(res, new ForbiddenError('Account is not permitted to access admin resources'));
  }
  const hasAdminRole =
    String(req.user.role || '').toUpperCase() === ROLES.ADMIN || req.user.isAdmin === true;
  if (!hasAdminRole) {
    return sendError(res, new ForbiddenError('Forbidden: administrator role required'));
  }
  return next();
}

/**
 * Registers unified admin routes:
 *  - User management & audit logs (Member 3):
 *      GET    /users
 *      GET    /users/:userId
 *      PATCH  /users/:userId/ban
 *      PATCH  /users/:userId/unban
 *      PATCH  /users/:userId/status
 *      PATCH  /users/:userId/role
 *      GET    /audit-logs
 *  - Dashboard & anti-cheat flag review (Member 4):
 *      GET    /dashboard
 *      GET    /flags
 *      GET    /flags/:flagId
 *      PATCH  /flags/:flagId/review
 *      PATCH  /flags/:flagId/resolve
 *      PATCH  /flags/:flagId/dismiss
 */
function createAdminRouter(deps = {}) {
  const router = resolveExpressRouter(deps.express);
  const controller = deps.controller || createAdminController(deps);
  const resolvedAuth = resolveAuthMiddlewares(deps);

  if (typeof resolvedAuth.authMiddleware === 'function') {
    router.use(resolvedAuth.authMiddleware);
  } else {
    router.use(authMiddleware);
  }

  if (typeof resolvedAuth.adminMiddleware === 'function') {
    router.use(resolvedAuth.adminMiddleware);
  } else if (!deps.authMiddleware) {
    router.use(roleMiddleware(ROLES.ADMIN));
  }

  // Always enforce fail-closed verified req.user admin check as defense-in-depth
  router.use(enforceAuthenticatedAdmin);

  // Member 3: User management & audit logs
  router.get(
    '/users',
    validateRequest(adminUsersQuerySchema, 'query'),
    controller.getUsers
  );
  router.get(
    '/users/:userId',
    validateRequest(objectIdParamSchema, 'params'),
    controller.getUserById
  );
  router.patch(
    '/users/:userId/ban',
    validateRequest(objectIdParamSchema, 'params'),
    validateRequest(adminBanUserSchema, 'body'),
    controller.banUser
  );
  router.patch(
    '/users/:userId/unban',
    validateRequest(objectIdParamSchema, 'params'),
    controller.unbanUser
  );
  router.patch(
    '/users/:userId/status',
    validateRequest(objectIdParamSchema, 'params'),
    validateRequest(adminUpdateStatusSchema, 'body'),
    controller.updateUserStatus
  );
  router.patch(
    '/users/:userId/role',
    validateRequest(objectIdParamSchema, 'params'),
    validateRequest(adminUpdateRoleSchema, 'body'),
    controller.updateUserRole
  );
  router.get('/audit-logs', controller.getAuditLogs);

  // Member 4: Admin dashboard & flag review
  router.get('/dashboard', controller.getDashboardOverview);
  router.get('/rooms', controller.listRooms);
  router.get('/races', controller.listCompletedRaces);
  router.get('/flags', controller.listFlags);
  router.get('/flags/:flagId', controller.getFlagById);
  router.patch('/flags/:flagId/review', controller.reviewFlag);
  router.patch('/flags/:flagId/resolve', controller.resolveFlag);
  router.patch('/flags/:flagId/dismiss', controller.dismissFlag);

  return router;
}

const defaultRouter = createAdminRouter();
defaultRouter.createAdminRouter = createAdminRouter;
defaultRouter.enforceAuthenticatedAdmin = enforceAuthenticatedAdmin;

module.exports = defaultRouter;
