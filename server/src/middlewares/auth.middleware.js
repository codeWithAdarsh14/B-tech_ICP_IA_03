const authService = require('../services/auth.service');
const { ROLES } = require('../constants/auth.constants');
const { UnauthorizedError, ForbiddenError } = require('../utils/errors');

/**
 * Primary Express authentication middleware.
 * Verifies Bearer JWT access token via shared auth.service and attaches req.user.
 */
async function authMiddleware(req, _res, next) {
  try {
    const token = authService.extractBearerToken(req.headers.authorization);
    if (!token) {
      throw new UnauthorizedError(
        'Missing or malformed Authorization Bearer token',
        'TOKEN_MISSING'
      );
    }

    const authUser = await authService.verifyAccessToken(token);
    req.user = authUser;
    req.auth = authUser;
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Optional authentication middleware.
 * Attaches req.user when a valid Bearer token is provided; sets req.user = null when absent.
 * Still rejects malformed or invalid tokens if Authorization header is supplied.
 */
async function optionalAuthMiddleware(req, _res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      req.user = null;
      req.auth = null;
      return next();
    }

    const token = authService.extractBearerToken(authHeader);
    if (!token) {
      throw new UnauthorizedError('Malformed Authorization header', 'TOKEN_MISSING');
    }

    const authUser = await authService.verifyAccessToken(token);
    req.user = authUser;
    req.auth = authUser;
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Ensures req.user is present and not banned.
 */
function requireAuthenticated(req, _res, next) {
  if (!req.user) {
    return next(new UnauthorizedError('Authentication required', 'UNAUTHORIZED'));
  }
  if (req.user.isBanned) {
    return next(new ForbiddenError('This account has been banned.', 'ACCOUNT_BANNED'));
  }
  return next();
}

/**
 * Rejects GUEST sessions for endpoints restricted to permanent registered accounts.
 */
function requireRegisteredUser(req, _res, next) {
  if (!req.user) {
    return next(new UnauthorizedError('Authentication required', 'UNAUTHORIZED'));
  }
  if (req.user.isGuest || req.user.role === ROLES.GUEST) {
    return next(
      new ForbiddenError(
        'Registered account required for this action',
        'REGISTERED_ACCOUNT_REQUIRED'
      )
    );
  }
  return next();
}

/**
 * Shared Socket.IO handshake authentication middleware.
 * Team modules can attach `io.use(socketAuthMiddleware)` without duplicating JWT logic.
 */
async function socketAuthMiddleware(socket, next) {
  try {
    const authToken =
      socket.handshake?.auth?.token ||
      authService.extractBearerToken(socket.handshake?.headers?.authorization);

    if (!authToken) {
      const err = new UnauthorizedError('Socket authentication token required', 'TOKEN_MISSING');
      err.data = { code: err.code };
      return next(err);
    }

    const authUser = await authService.verifyAccessToken(authToken);
    socket.user = authUser;
    socket.data = socket.data || {};
    socket.data.user = authUser;
    return next();
  } catch (err) {
    err.data = { code: err.code || 'UNAUTHORIZED', message: err.message };
    return next(err);
  }
}

// Support both `const authMiddleware = require(...)` and `const { authMiddleware, ... } = require(...)`
authMiddleware.authMiddleware = authMiddleware;
authMiddleware.optionalAuthMiddleware = optionalAuthMiddleware;
authMiddleware.requireAuthenticated = requireAuthenticated;
authMiddleware.requireRegisteredUser = requireRegisteredUser;
authMiddleware.socketAuthMiddleware = socketAuthMiddleware;

module.exports = authMiddleware;
