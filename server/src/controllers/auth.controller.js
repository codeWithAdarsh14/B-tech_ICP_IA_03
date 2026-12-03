const env = require('../config/env');
const authService = require('../services/auth.service');
const { parseDurationToMs } = require('../utils/crypto.util');
const {
  issueCsrfTokenCookie,
  clearCsrfTokenCookie,
} = require('../middlewares/csrf.middleware');

function getRequestMeta(req) {
  return {
    ipAddress: req.ip || req.connection?.remoteAddress || null,
    userAgent: req.get('user-agent') || null,
  };
}

function getRefreshCookieOptions() {
  return {
    httpOnly: true,
    secure: env.security.cookieSecure,
    sameSite: env.security.cookieSameSite,
    path: '/api/v1/auth',
    maxAge: parseDurationToMs(env.jwt.refreshExpiresIn),
  };
}

function setSessionCookies(res, refreshToken) {
  res.cookie(env.security.refreshCookieName, refreshToken, getRefreshCookieOptions());
  return issueCsrfTokenCookie(res);
}

function clearSessionCookies(res) {
  res.clearCookie(env.security.refreshCookieName, {
    httpOnly: true,
    secure: env.security.cookieSecure,
    sameSite: env.security.cookieSameSite,
    path: '/api/v1/auth',
  });
  clearCsrfTokenCookie(res);
}

function formatTokenResponseData(req, result, csrfToken) {
  const cookieOnly = req.get('x-auth-transport') === 'cookie';
  const data = {
    user: result.user,
    accessToken: result.accessToken,
    tokenType: result.tokenType,
    expiresIn: result.expiresIn,
    csrfToken,
  };

  if (!cookieOnly) {
    data.refreshToken = result.refreshToken;
  }
  if (result.upgradedFromGuestId) {
    data.upgradedFromGuestId = result.upgradedFromGuestId;
  }
  return data;
}

async function register(req, res, next) {
  try {
    const result = await authService.registerUser({
      ...req.body,
      meta: getRequestMeta(req),
    });

    const csrfToken = setSessionCookies(res, result.refreshToken);

    res.status(201).json({
      success: true,
      message: 'Account registered successfully',
      data: formatTokenResponseData(req, result, csrfToken),
    });
  } catch (err) {
    next(err);
  }
}

async function login(req, res, next) {
  try {
    const result = await authService.loginUser({
      ...req.body,
      meta: getRequestMeta(req),
    });

    const csrfToken = setSessionCookies(res, result.refreshToken);

    res.status(200).json({
      success: true,
      message: 'Logged in successfully',
      data: formatTokenResponseData(req, result, csrfToken),
    });
  } catch (err) {
    next(err);
  }
}

async function logout(req, res, next) {
  try {
    const refreshToken =
      req.body?.refreshToken || req.cookies?.[env.security.refreshCookieName] || null;

    const result = await authService.logoutUser({
      refreshToken,
      authUser: req.user || null,
      allSessions: Boolean(req.body?.allSessions),
    });

    clearSessionCookies(res);

    res.status(200).json({
      success: true,
      message: result.message,
    });
  } catch (err) {
    next(err);
  }
}

async function refresh(req, res, next) {
  try {
    const refreshToken =
      req.body?.refreshToken || req.cookies?.[env.security.refreshCookieName] || null;

    const result = await authService.refreshAuthSession({
      refreshToken,
      meta: getRequestMeta(req),
    });

    const csrfToken = setSessionCookies(res, result.refreshToken);

    res.status(200).json({
      success: true,
      message: 'Session refreshed successfully',
      data: formatTokenResponseData(req, result, csrfToken),
    });
  } catch (err) {
    clearSessionCookies(res);
    next(err);
  }
}

async function createGuest(req, res, next) {
  try {
    const result = await authService.createGuestSession({
      username: req.body?.username,
      meta: getRequestMeta(req),
    });

    res.status(201).json({
      success: true,
      message: 'Guest session created successfully',
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

async function upgradeGuest(req, res, next) {
  try {
    const result = await authService.upgradeGuestSession({
      guestId: req.user.guestId,
      ...req.body,
      meta: getRequestMeta(req),
    });

    const csrfToken = setSessionCookies(res, result.refreshToken);

    res.status(201).json({
      success: true,
      message: 'Guest session upgraded to racer account successfully',
      data: formatTokenResponseData(req, result, csrfToken),
    });
  } catch (err) {
    next(err);
  }
}

async function forgotPassword(req, res, next) {
  try {
    const result = await authService.requestPasswordReset({
      email: req.body.email,
    });

    res.status(200).json({
      success: true,
      message: result.message,
      ...(result.resetToken ? { data: { resetToken: result.resetToken } } : {}),
    });
  } catch (err) {
    next(err);
  }
}

async function resetPassword(req, res, next) {
  try {
    const result = await authService.resetPassword({
      token: req.body.token,
      newPassword: req.body.newPassword,
    });

    clearSessionCookies(res);

    res.status(200).json({
      success: true,
      message: result.message,
    });
  } catch (err) {
    next(err);
  }
}

async function changePassword(req, res, next) {
  try {
    const result = await authService.changePassword({
      userId: req.user.userId,
      currentPassword: req.body.currentPassword,
      newPassword: req.body.newPassword,
      meta: getRequestMeta(req),
    });

    const csrfToken = setSessionCookies(res, result.refreshToken);

    res.status(200).json({
      success: true,
      message: result.message,
      data: formatTokenResponseData(req, result, csrfToken),
    });
  } catch (err) {
    next(err);
  }
}

async function getMe(req, res, next) {
  try {
    const profile = await authService.getCurrentSessionProfile(req.user);
    res.status(200).json({
      success: true,
      data: { user: profile },
    });
  } catch (err) {
    next(err);
  }
}

function getCsrfToken(_req, res) {
  const csrfToken = issueCsrfTokenCookie(res);
  res.status(200).json({
    success: true,
    data: { csrfToken },
  });
}

module.exports = {
  register,
  login,
  logout,
  refresh,
  createGuest,
  upgradeGuest,
  forgotPassword,
  resetPassword,
  changePassword,
  getMe,
  getCsrfToken,
};
