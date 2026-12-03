'use strict';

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
 * - Requires role === 'admin' or isAdmin === true on the authenticated user record.
 */
function enforceAuthenticatedAdmin(req, res, next) {
  if (!req.user) {
    return sendError(res, new UnauthorizedError('Authentication required'));
  }
  if (req.user.isBanned === true || req.user.isDeleted === true || req.user.isActive === false) {
    return sendError(res, new ForbiddenError('Account is not permitted to access admin resources'));
  }
  const hasAdminRole = req.user.role === 'admin' || req.user.isAdmin === true;
  if (!hasAdminRole) {
    return sendError(res, new ForbiddenError('Forbidden: administrator role required'));
  }
  return next();
}

/**
 * Registers admin dashboard and flag review routes:
 *  - GET    /dashboard
 *  - GET    /flags
 *  - GET    /flags/:flagId
 *  - PATCH  /flags/:flagId/review
 *  - PATCH  /flags/:flagId/resolve
 *  - PATCH  /flags/:flagId/dismiss
 */
function createAdminRouter(deps = {}) {
  const router = resolveExpressRouter(deps.express);
  const controller = deps.controller || createAdminController(deps);
  const resolvedAuth = resolveAuthMiddlewares(deps);

  // 1. Run existing JWT authentication middleware if provided/available
  if (typeof resolvedAuth.authMiddleware === 'function') {
    router.use(resolvedAuth.authMiddleware);
  }

  // 2. Run existing admin middleware if provided/available
  if (typeof resolvedAuth.adminMiddleware === 'function') {
    router.use(resolvedAuth.adminMiddleware);
  }

  // 3. Always enforce fail-closed verified req.user admin check as defense-in-depth
  router.use(enforceAuthenticatedAdmin);

  router.get('/dashboard', controller.getDashboardOverview);
  router.get('/flags', controller.listFlags);
  router.get('/flags/:flagId', controller.getFlagById);
  router.patch('/flags/:flagId/review', controller.reviewFlag);
  router.patch('/flags/:flagId/resolve', controller.resolveFlag);
  router.patch('/flags/:flagId/dismiss', controller.dismissFlag);

  return router;
}

module.exports = {
  enforceAuthenticatedAdmin,
  createAdminRouter,
};
