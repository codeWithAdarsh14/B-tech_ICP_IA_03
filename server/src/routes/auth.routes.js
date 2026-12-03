const express = require('express');
const authController = require('../controllers/auth.controller');
const authMiddleware = require('../middlewares/auth.middleware');
const roleMiddleware = require('../middlewares/role.middleware');
const { verifyCsrfForCookieAuth } = require('../middlewares/csrf.middleware');
const { createAuthRateLimiters } = require('../middlewares/rateLimit.middleware');
const { ROLES } = require('../constants/auth.constants');
const {
  registerSchema,
  loginSchema,
  logoutSchema,
  refreshSchema,
  guestSessionSchema,
  guestUpgradeSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  changePasswordSchema,
  validateRequest,
} = require('../validations/auth.validation');

/**
 * Builds the authentication router with configurable rate limiters.
 */
function createAuthRouter(rateLimitOverrides = {}) {
  const router = express.Router();
  const limiters = createAuthRateLimiters(rateLimitOverrides);

  // Public authentication endpoints
  router.post(
    '/register',
    limiters.registerLimiter,
    validateRequest(registerSchema),
    authController.register
  );

  router.post(
    '/login',
    limiters.loginLimiter,
    validateRequest(loginSchema),
    authController.login
  );

  router.post(
    '/logout',
    authMiddleware.optionalAuthMiddleware,
    verifyCsrfForCookieAuth,
    validateRequest(logoutSchema),
    authController.logout
  );

  router.post(
    '/refresh',
    limiters.refreshLimiter,
    verifyCsrfForCookieAuth,
    validateRequest(refreshSchema),
    authController.refresh
  );

  router.post(
    '/guest',
    limiters.guestLimiter,
    validateRequest(guestSessionSchema),
    authController.createGuest
  );

  router.post(
    '/forgot-password',
    limiters.passwordResetLimiter,
    validateRequest(forgotPasswordSchema),
    authController.forgotPassword
  );

  router.post(
    '/reset-password',
    limiters.passwordResetLimiter,
    validateRequest(resetPasswordSchema),
    authController.resetPassword
  );

  // Protected endpoints
  router.post(
    '/change-password',
    authMiddleware,
    authMiddleware.requireRegisteredUser,
    validateRequest(changePasswordSchema),
    authController.changePassword
  );

  router.post(
    '/guest/upgrade',
    authMiddleware,
    roleMiddleware(ROLES.GUEST),
    validateRequest(guestUpgradeSchema),
    authController.upgradeGuest
  );

  router.get('/me', authMiddleware, authController.getMe);
  router.get('/csrf-token', authController.getCsrfToken);

  return router;
}

const defaultRouter = createAuthRouter();
defaultRouter.createAuthRouter = createAuthRouter;

module.exports = defaultRouter;
