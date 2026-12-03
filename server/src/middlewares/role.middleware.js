const { ROLES, ACCOUNT_STATUS } = require('../constants/auth.constants');
const { UnauthorizedError, ForbiddenError } = require('../utils/errors');

/**
 * Role-based authorization middleware factory.
 * Supports `roleMiddleware('ADMIN')`, `roleMiddleware('RACER', 'ADMIN')`,
 * or `roleMiddleware(['RACER', 'ADMIN'])`.
 *
 * Also enforces account status & ban checks on every protected route.
 *
 * @param {...(string|string[])} roles
 */
function roleMiddleware(...roles) {
  const allowedRoles = roles.flat().filter(Boolean);

  return (req, _res, next) => {
    if (!req.user) {
      return next(new UnauthorizedError('Authentication required', 'UNAUTHORIZED'));
    }

    if (req.user.isBanned || req.user.status === ACCOUNT_STATUS.BANNED) {
      return next(new ForbiddenError('This account has been banned.', 'ACCOUNT_BANNED'));
    }

    if (!req.user.isGuest && req.user.status && req.user.status !== ACCOUNT_STATUS.ACTIVE) {
      return next(
        new ForbiddenError('Account is suspended or inactive.', 'ACCOUNT_SUSPENDED')
      );
    }

    if (allowedRoles.length > 0 && !allowedRoles.includes(req.user.role)) {
      return next(
        new ForbiddenError(
          'You do not have permission to perform this action',
          'INSUFFICIENT_PERMISSIONS'
        )
      );
    }

    return next();
  };
}

/**
 * Convenience middleware restricting access strictly to ADMIN accounts.
 */
const requireAdmin = roleMiddleware(ROLES.ADMIN);

/**
 * Convenience middleware allowing registered RACER and ADMIN accounts (blocking GUEST).
 */
const requireRacerOrAdmin = roleMiddleware(ROLES.RACER, ROLES.ADMIN);

/**
 * Middleware verifying resource ownership (or ADMIN override).
 * @param {string|((req: import('express').Request) => string|Promise<string>)} ownerResolver
 *   Either a req.params key name (e.g. 'userId') or a function returning the resource owner ID.
 */
function requireOwnershipOrAdmin(ownerResolver = 'userId') {
  return async (req, _res, next) => {
    try {
      if (!req.user) {
        throw new UnauthorizedError('Authentication required', 'UNAUTHORIZED');
      }

      if (req.user.isBanned || req.user.status === ACCOUNT_STATUS.BANNED) {
        throw new ForbiddenError('This account has been banned.', 'ACCOUNT_BANNED');
      }

      if (req.user.role === ROLES.ADMIN) {
        return next();
      }

      const ownerId =
        typeof ownerResolver === 'function'
          ? await ownerResolver(req)
          : req.params?.[ownerResolver];

      if (!ownerId || String(req.user.userId) !== String(ownerId)) {
        throw new ForbiddenError(
          'You do not have permission to access this resource',
          'OWNERSHIP_REQUIRED'
        );
      }

      return next();
    } catch (err) {
      return next(err);
    }
  };
}

roleMiddleware.roleMiddleware = roleMiddleware;
roleMiddleware.requireAdmin = requireAdmin;
roleMiddleware.requireRacerOrAdmin = requireRacerOrAdmin;
roleMiddleware.requireOwnershipOrAdmin = requireOwnershipOrAdmin;

module.exports = roleMiddleware;
