const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const env = require('../config/env');
const User = require('../models/User');
const GuestSession = require('../models/GuestSession');
const RefreshToken = require('../models/RefreshToken');
const AuditLog = require('../models/AuditLog');
const {
  ROLES,
  REGISTERED_ROLES,
  ACCOUNT_STATUS,
  TOKEN_TYPES,
  REVOCATION_REASONS,
  AUDIT_ACTIONS,
} = require('../constants/auth.constants');
const {
  hashToken,
  generateRandomToken,
  generateUUID,
  parseDurationToMs,
} = require('../utils/crypto.util');
const {
  BadRequestError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
} = require('../utils/errors');

const DUMMY_BCRYPT_HASH =
  '$2b$10$CwTycUXWue0Thq9StjUM0uJ8hT8vB8q1w/7H6r0v9N7kE4O6z7K2y';

function extractBearerToken(authHeader) {
  if (typeof authHeader !== 'string') return null;
  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
    return null;
  }
  return parts[1];
}

function signAccessTokenForUser(user, familyId) {
  const payload = {
    sub: user._id.toString(),
    sid: familyId,
    username: user.username,
    role: user.role,
    isGuest: false,
    tv: user.tokenVersion ?? 0,
    tokenType: TOKEN_TYPES.ACCESS,
    jti: generateUUID(),
  };

  return jwt.sign(payload, env.jwt.accessSecret, {
    expiresIn: env.jwt.accessExpiresIn,
    issuer: env.jwt.issuer,
    audience: env.jwt.audience,
  });
}

function signAccessTokenForGuest(guestSession) {
  const payload = {
    sub: guestSession.guestId,
    username: guestSession.username,
    role: ROLES.GUEST,
    isGuest: true,
    sessionId: guestSession.guestId,
    tokenType: TOKEN_TYPES.ACCESS,
    jti: generateUUID(),
  };

  return jwt.sign(payload, env.jwt.accessSecret, {
    expiresIn: env.jwt.guestExpiresIn,
    issuer: env.jwt.issuer,
    audience: env.jwt.audience,
  });
}

function signRefreshToken(user, familyId) {
  const payload = {
    sub: user._id.toString(),
    fid: familyId,
    tv: user.tokenVersion ?? 0,
    tokenType: TOKEN_TYPES.REFRESH,
    jti: generateUUID(),
  };

  return jwt.sign(payload, env.jwt.refreshSecret, {
    expiresIn: env.jwt.refreshExpiresIn,
    issuer: env.jwt.issuer,
    audience: env.jwt.audience,
  });
}

async function createRefreshSession(user, { familyId = generateUUID(), parentTokenHash = null, meta = {} } = {}) {
  const rawRefreshToken = signRefreshToken(user, familyId);
  const tokenHash = hashToken(rawRefreshToken);
  const expiresAt = new Date(Date.now() + parseDurationToMs(env.jwt.refreshExpiresIn));

  await RefreshToken.create({
    userId: user._id,
    tokenHash,
    familyId,
    parentTokenHash,
    ipAddress: meta.ipAddress || null,
    userAgent: meta.userAgent || null,
    expiresAt,
  });

  return {
    rawRefreshToken,
    tokenHash,
    familyId,
    expiresAt,
  };
}

async function issueAuthTokensForUser(user, meta = {}) {
  const refreshSession = await createRefreshSession(user, { familyId: generateUUID(), meta });
  const accessToken = signAccessTokenForUser(user, refreshSession.familyId);

  return {
    accessToken,
    refreshToken: refreshSession.rawRefreshToken,
    tokenType: 'Bearer',
    expiresIn: env.jwt.accessExpiresIn,
    refreshExpiresAt: refreshSession.expiresAt,
  };
}

async function revokeTokenFamily(familyId, reason) {
  await RefreshToken.updateMany(
    { familyId, isRevoked: false },
    {
      $set: {
        isRevoked: true,
        revokedAt: new Date(),
        revokedReason: reason,
      },
    }
  );
}

async function revokeAllUserSessions(userId, reason, incrementTokenVersion = true) {
  const now = new Date();
  await RefreshToken.updateMany(
    { userId, isRevoked: false },
    {
      $set: {
        isRevoked: true,
        revokedAt: now,
        revokedReason: reason,
      },
    }
  );

  if (incrementTokenVersion) {
    await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
  }
}

async function createAuditLog({ actorId, action, targetType, targetId, details = {}, meta = {} }) {
  try {
    return await AuditLog.create({
      actorId: actorId || null,
      action,
      targetType,
      targetId: String(targetId),
      details,
      ipAddress: meta.ipAddress || null,
      userAgent: meta.userAgent || null,
    });
  } catch (err) {
    console.error('[AuditLog] Failed to persist audit entry:', err.message);
    return null;
  }
}

function generateDefaultGuestUsername() {
  return `Guest_${generateRandomToken(3).toUpperCase()}`;
}

async function consumeGuestSession(guestSession, userId) {
  return GuestSession.findOneAndUpdate(
    {
      _id: guestSession._id,
      isActive: true,
      isBanned: false,
      upgradedToUserId: null,
      expiresAt: { $gt: new Date() },
    },
    {
      $set: {
        isActive: false,
        upgradedToUserId: userId,
        upgradedAt: new Date(),
      },
    },
    { new: true }
  );
}

async function registerUser({ username, email, password, avatar = null, role, guestToken, meta = {} }) {
  if (role !== undefined && role !== ROLES.RACER) {
    throw new ForbiddenError(
      'Public registration cannot assign privileged roles',
      'ROLE_REGISTRATION_FORBIDDEN'
    );
  }

  const normalizedEmail = email.trim().toLowerCase();
  const normalizedUsernameLower = username.trim().toLowerCase();

  const existingUser = await User.findOne({
    $or: [{ email: normalizedEmail }, { usernameLower: normalizedUsernameLower }],
  }).lean();

  if (existingUser) {
    if (existingUser.email === normalizedEmail) {
      throw new ConflictError('An account with this email already exists', 'EMAIL_IN_USE');
    }
    throw new ConflictError('Username is already taken', 'USERNAME_TAKEN');
  }

  let verifiedGuestSession = null;
  if (guestToken) {
    const guestContext = await verifyAccessToken(guestToken);
    if (!guestContext.isGuest) {
      throw new BadRequestError('Provided guestToken is not a valid guest session', 'INVALID_GUEST_TOKEN');
    }
    verifiedGuestSession = await GuestSession.findOne({
      guestId: guestContext.guestId,
      isActive: true,
      isBanned: false,
      upgradedToUserId: null,
      expiresAt: { $gt: new Date() },
    });
    if (!verifiedGuestSession) {
      throw new ConflictError('Guest session has already been upgraded', 'GUEST_ALREADY_UPGRADED');
    }
  }

  const passwordHash = await bcrypt.hash(password, env.security.bcryptSaltRounds);

  let user;
  try {
    user = await User.create({
      username: username.trim(),
      usernameLower: normalizedUsernameLower,
      email: normalizedEmail,
      passwordHash,
      role: ROLES.RACER,
      avatar: avatar || null,
      status: ACCOUNT_STATUS.ACTIVE,
      isBanned: false,
      lastLoginAt: new Date(),
    });
  } catch (err) {
    if (err && err.code === 11000) {
      const duplicateField = err.keyPattern?.email ? 'EMAIL_IN_USE' : 'USERNAME_TAKEN';
      const msg =
        duplicateField === 'EMAIL_IN_USE'
          ? 'An account with this email already exists'
          : 'Username is already taken';
      throw new ConflictError(msg, duplicateField);
    }
    throw err;
  }

  const guestSessionForRollback = verifiedGuestSession;
  try {
    if (verifiedGuestSession) {
      const consumedGuest = await consumeGuestSession(verifiedGuestSession, user._id);
      if (!consumedGuest) {
        throw new ConflictError(
          'Guest session has already been upgraded',
          'GUEST_ALREADY_UPGRADED'
        );
      }
      verifiedGuestSession = consumedGuest;
    }

    const tokens = await issueAuthTokensForUser(user, meta);

    return {
      user: user.toSafeJSON(),
      upgradedFromGuestId: verifiedGuestSession ? verifiedGuestSession.guestId : null,
      ...tokens,
    };
  } catch (error) {
    // Registration spans user, optional guest, and refresh-token documents.
    // Compensate if token/session issuance fails so a 500 cannot strand an
    // account that the user cannot use or retry registering.
    const rollbackOperations = [
      RefreshToken.deleteMany({ userId: user._id }),
      User.deleteOne({ _id: user._id }),
    ];
    if (guestSessionForRollback) {
      rollbackOperations.push(
        GuestSession.updateOne(
          { _id: guestSessionForRollback._id, upgradedToUserId: user._id },
          {
            $set: {
              isActive: true,
              upgradedToUserId: null,
              upgradedAt: null,
            },
          }
        )
      );
    }

    const rollbackResults = await Promise.allSettled(rollbackOperations);
    const rollbackErrors = rollbackResults
      .filter((result) => result.status === 'rejected')
      .map((result) => result.reason?.name || 'Error');
    if (rollbackErrors.length > 0) {
      console.error(
        `[Auth] Registration rollback incomplete (${rollbackErrors.join(', ')}).`
      );
    }
    throw error;
  }
}

async function loginUser({ email, username, identifier, password, meta = {} }) {
  const rawIdentifier = (identifier || email || username || '').trim();
  if (!rawIdentifier) {
    throw new BadRequestError('Email or username is required', 'MISSING_CREDENTIALS');
  }

  const isEmail = rawIdentifier.includes('@');
  const query = isEmail
    ? { email: rawIdentifier.toLowerCase() }
    : { usernameLower: rawIdentifier.toLowerCase() };

  const user = await User.findOne(query).select('+passwordHash +tokenVersion +banReason');

  if (!user) {
    await bcrypt.compare(password, DUMMY_BCRYPT_HASH);
    throw new UnauthorizedError('Invalid credentials', 'INVALID_CREDENTIALS');
  }

  const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
  if (!isPasswordValid) {
    throw new UnauthorizedError('Invalid credentials', 'INVALID_CREDENTIALS');
  }

  const accessCheck = user.checkAccountAccess();
  if (!accessCheck.allowed) {
    throw new ForbiddenError(accessCheck.message, accessCheck.code);
  }

  user.lastLoginAt = new Date();
  await user.save();

  const tokens = await issueAuthTokensForUser(user, meta);

  return {
    user: user.toSafeJSON(),
    ...tokens,
  };
}

async function verifyRefreshToken(refreshToken) {
  if (!refreshToken || typeof refreshToken !== 'string') {
    throw new UnauthorizedError('Refresh token is required', 'REFRESH_TOKEN_MISSING');
  }

  let decoded;
  try {
    decoded = jwt.verify(refreshToken, env.jwt.refreshSecret, {
      issuer: env.jwt.issuer,
      audience: env.jwt.audience,
      algorithms: ['HS256'],
    });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw new UnauthorizedError('Refresh token has expired', 'REFRESH_TOKEN_EXPIRED');
    }
    throw new UnauthorizedError('Invalid refresh token', 'INVALID_REFRESH_TOKEN');
  }

  if (decoded.tokenType !== TOKEN_TYPES.REFRESH || !decoded.sub || !decoded.fid) {
    throw new UnauthorizedError('Invalid refresh token payload', 'INVALID_REFRESH_TOKEN');
  }

  const tokenHash = hashToken(refreshToken);
  const existingRecord = await RefreshToken.findOne({ tokenHash });

  if (!existingRecord) {
    throw new UnauthorizedError('Refresh session not found', 'INVALID_REFRESH_TOKEN');
  }

  if (existingRecord.isRevoked) {
    await revokeTokenFamily(existingRecord.familyId, REVOCATION_REASONS.REUSE_DETECTED);
    throw new UnauthorizedError(
      'Refresh token reuse detected. All sessions in this family have been revoked.',
      'REFRESH_TOKEN_REUSE_DETECTED'
    );
  }

  if (
    existingRecord.familyId !== decoded.fid ||
    existingRecord.userId.toString() !== String(decoded.sub)
  ) {
    await revokeTokenFamily(existingRecord.familyId, REVOCATION_REASONS.REUSE_DETECTED);
    throw new UnauthorizedError('Invalid refresh token session', 'INVALID_REFRESH_TOKEN');
  }

  if (existingRecord.expiresAt <= new Date()) {
    await RefreshToken.updateOne(
      { _id: existingRecord._id },
      {
        $set: {
          isRevoked: true,
          revokedAt: new Date(),
          revokedReason: REVOCATION_REASONS.LOGOUT,
        },
      }
    );
    throw new UnauthorizedError('Refresh token has expired', 'REFRESH_TOKEN_EXPIRED');
  }

  const user = await User.findById(existingRecord.userId).select('+tokenVersion');
  if (!user) {
    await revokeTokenFamily(existingRecord.familyId, REVOCATION_REASONS.ADMIN_ACTION);
    throw new UnauthorizedError('Account not found', 'INVALID_REFRESH_TOKEN');
  }

  const accessCheck = user.checkAccountAccess();
  if (!accessCheck.allowed) {
    await revokeAllUserSessions(user._id, REVOCATION_REASONS.USER_BANNED, false);
    throw new ForbiddenError(accessCheck.message, accessCheck.code);
  }

  if ((user.tokenVersion ?? 0) !== (decoded.tv ?? 0)) {
    await revokeTokenFamily(existingRecord.familyId, REVOCATION_REASONS.PASSWORD_CHANGED);
    throw new UnauthorizedError('Session has been invalidated', 'SESSION_INVALIDATED');
  }

  return {
    decoded,
    existingRecord,
    tokenHash,
    user,
  };
}

async function refreshAuthSession({ refreshToken, meta = {} }) {
  const { existingRecord, tokenHash, user } = await verifyRefreshToken(refreshToken);

  const nextRefreshSession = await createRefreshSession(user, {
    familyId: existingRecord.familyId,
    parentTokenHash: tokenHash,
    meta,
  });

  const rotated = await RefreshToken.findOneAndUpdate(
    { _id: existingRecord._id, isRevoked: false },
    {
      $set: {
        isRevoked: true,
        revokedAt: new Date(),
        revokedReason: REVOCATION_REASONS.ROTATED,
        replacedByTokenHash: nextRefreshSession.tokenHash,
      },
    },
    { new: true }
  );

  if (!rotated) {
    await revokeTokenFamily(existingRecord.familyId, REVOCATION_REASONS.REUSE_DETECTED);
    throw new UnauthorizedError(
      'Refresh token reuse detected. Session family revoked.',
      'REFRESH_TOKEN_REUSE_DETECTED'
    );
  }

  const accessToken = signAccessTokenForUser(user, existingRecord.familyId);

  return {
    user: user.toSafeJSON(),
    accessToken,
    refreshToken: nextRefreshSession.rawRefreshToken,
    tokenType: 'Bearer',
    expiresIn: env.jwt.accessExpiresIn,
    refreshExpiresAt: nextRefreshSession.expiresAt,
  };
}

async function logoutUser({ refreshToken, authUser = null, allSessions = false } = {}) {
  if (authUser?.isGuest && authUser.guestId) {
    await GuestSession.updateOne(
      { guestId: authUser.guestId },
      { $set: { isActive: false, lastActiveAt: new Date() } }
    );
    return { message: 'Guest session ended successfully' };
  }

  if (allSessions && authUser?.userId) {
    await revokeAllUserSessions(authUser.userId, REVOCATION_REASONS.LOGOUT_ALL, true);
    return { message: 'All active sessions revoked successfully' };
  }

  if (refreshToken) {
    const tokenHash = hashToken(refreshToken);
    const record = await RefreshToken.findOne({ tokenHash });
    if (record) {
      if (authUser?.userId && record.userId.toString() !== authUser.userId) {
        throw new ForbiddenError('Cannot revoke another user session', 'FORBIDDEN');
      }
      await revokeTokenFamily(record.familyId, REVOCATION_REASONS.LOGOUT);
    }
  }

  return { message: 'Logged out successfully' };
}

async function createGuestSession({ username, meta = {} } = {}) {
  const guestId = `guest_${generateUUID()}`;
  const guestUsername = username ? username.trim() : generateDefaultGuestUsername();
  const expiresAt = new Date(Date.now() + parseDurationToMs(env.jwt.guestExpiresIn));

  const guestSession = await GuestSession.create({
    guestId,
    username: guestUsername,
    role: ROLES.GUEST,
    isActive: true,
    isBanned: false,
    ipAddress: meta.ipAddress || null,
    userAgent: meta.userAgent || null,
    expiresAt,
  });

  const accessToken = signAccessTokenForGuest(guestSession);

  return {
    guest: guestSession.toSafeJSON(),
    user: guestSession.toSafeJSON(),
    accessToken,
    tokenType: 'Bearer',
    expiresIn: env.jwt.guestExpiresIn,
    expiresAt,
  };
}

async function upgradeGuestSession({ guestId, username, email, password, avatar = null, meta = {} }) {
  const guestSession = await GuestSession.findOne({ guestId });
  if (!guestSession || !guestSession.isActive || guestSession.isBanned) {
    throw new ForbiddenError('Guest session is inactive or banned', 'GUEST_SESSION_INVALID');
  }
  if (guestSession.upgradedToUserId) {
    throw new ConflictError('Guest session has already been upgraded', 'GUEST_ALREADY_UPGRADED');
  }
  if (guestSession.expiresAt <= new Date()) {
    throw new UnauthorizedError('Guest session has expired', 'GUEST_SESSION_EXPIRED');
  }

  const normalizedEmail = email.trim().toLowerCase();
  const normalizedUsernameLower = username.trim().toLowerCase();

  const existingUser = await User.findOne({
    $or: [{ email: normalizedEmail }, { usernameLower: normalizedUsernameLower }],
  }).lean();

  if (existingUser) {
    if (existingUser.email === normalizedEmail) {
      throw new ConflictError('An account with this email already exists', 'EMAIL_IN_USE');
    }
    throw new ConflictError('Username is already taken', 'USERNAME_TAKEN');
  }

  const passwordHash = await bcrypt.hash(password, env.security.bcryptSaltRounds);

  const user = await User.create({
    username: username.trim(),
    usernameLower: normalizedUsernameLower,
    email: normalizedEmail,
    passwordHash,
    role: ROLES.RACER,
    avatar: avatar || null,
    status: ACCOUNT_STATUS.ACTIVE,
    isBanned: false,
    lastLoginAt: new Date(),
  });

  const consumedGuest = await consumeGuestSession(guestSession, user._id);
  if (!consumedGuest) {
    await User.deleteOne({ _id: user._id });
    throw new ConflictError('Guest session has already been upgraded', 'GUEST_ALREADY_UPGRADED');
  }

  const tokens = await issueAuthTokensForUser(user, meta);

  return {
    user: user.toSafeJSON(),
    upgradedFromGuestId: guestSession.guestId,
    ...tokens,
  };
}

async function requestPasswordReset({ email }) {
  const genericResponse = {
    message: 'If an account with that email exists, a password reset link has been sent.',
  };

  const normalizedEmail = email.trim().toLowerCase();
  const user = await User.findOne({ email: normalizedEmail }).select(
    '+passwordResetTokenHash +passwordResetExpiresAt'
  );

  if (!user) {
    return genericResponse;
  }

  const accessCheck = user.checkAccountAccess();
  if (!accessCheck.allowed) {
    return genericResponse;
  }

  const rawResetToken = generateRandomToken(32);
  user.passwordResetTokenHash = hashToken(rawResetToken);
  user.passwordResetExpiresAt = new Date(
    Date.now() + env.security.passwordResetExpiresMinutes * 60 * 1000
  );
  await user.save();

  return {
    ...genericResponse,
    ...(env.security.exposeResetTokenInDev && !env.isProduction
      ? { resetToken: rawResetToken }
      : {}),
  };
}

async function resetPassword({ token, newPassword }) {
  const tokenHash = hashToken(token);
  const passwordHash = await bcrypt.hash(newPassword, env.security.bcryptSaltRounds);
  const now = new Date();
  const user = await User.findOneAndUpdate(
    {
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $gt: now },
      status: ACCOUNT_STATUS.ACTIVE,
      isBanned: false,
    },
    {
      $set: {
        passwordHash,
        passwordChangedAt: now,
        passwordResetTokenHash: null,
        passwordResetExpiresAt: null,
      },
      $inc: { tokenVersion: 1 },
    },
    { new: true }
  );

  if (!user) {
    throw new BadRequestError(
      'Password reset token is invalid, expired, or no longer usable',
      'INVALID_RESET_TOKEN'
    );
  }

  await revokeAllUserSessions(user._id, REVOCATION_REASONS.PASSWORD_RESET, false);

  return {
    message: 'Password has been reset successfully. Please log in with your new password.',
  };
}

async function changePassword({ userId, currentPassword, newPassword, meta = {} }) {
  const user = await User.findById(userId).select('+passwordHash +tokenVersion');
  if (!user) {
    throw new NotFoundError('User account not found', 'USER_NOT_FOUND');
  }

  const accessCheck = user.checkAccountAccess();
  if (!accessCheck.allowed) {
    throw new ForbiddenError(accessCheck.message, accessCheck.code);
  }

  const isCurrentValid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!isCurrentValid) {
    throw new UnauthorizedError('Current password is incorrect', 'INVALID_CURRENT_PASSWORD');
  }

  if (currentPassword === newPassword) {
    throw new BadRequestError(
      'New password must be different from current password',
      'PASSWORD_UNCHANGED'
    );
  }

  user.passwordHash = await bcrypt.hash(newPassword, env.security.bcryptSaltRounds);
  user.passwordChangedAt = new Date();
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();

  await revokeAllUserSessions(user._id, REVOCATION_REASONS.PASSWORD_CHANGED, false);
  const tokens = await issueAuthTokensForUser(user, meta);

  return {
    message: 'Password changed successfully',
    user: user.toSafeJSON(),
    ...tokens,
  };
}

async function verifyAccessToken(token) {
  if (!token || typeof token !== 'string') {
    throw new UnauthorizedError('Authentication token is required', 'TOKEN_MISSING');
  }

  let decoded;
  try {
    decoded = jwt.verify(token, env.jwt.accessSecret, {
      issuer: env.jwt.issuer,
      audience: env.jwt.audience,
      algorithms: ['HS256'],
    });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw new UnauthorizedError('Access token has expired', 'TOKEN_EXPIRED');
    }
    throw new UnauthorizedError('Invalid access token', 'INVALID_TOKEN');
  }

  if (decoded.tokenType !== TOKEN_TYPES.ACCESS || !decoded.sub || !decoded.role) {
    throw new UnauthorizedError('Invalid token claims', 'INVALID_TOKEN');
  }

  if (decoded.role === ROLES.GUEST) {
    if (decoded.isGuest === false) {
      throw new UnauthorizedError('Invalid guest token claims', 'INVALID_TOKEN');
    }

    const guestSession = await GuestSession.findOne({ guestId: decoded.sub });
    if (!guestSession) {
      throw new UnauthorizedError('Guest session not found', 'GUEST_SESSION_INVALID');
    }
    if (guestSession.isBanned) {
      throw new ForbiddenError('Guest session has been banned', 'ACCOUNT_BANNED');
    }
    if (!guestSession.isActive || guestSession.upgradedToUserId) {
      throw new UnauthorizedError('Guest session is no longer active', 'GUEST_SESSION_INACTIVE');
    }
    if (guestSession.expiresAt <= new Date()) {
      throw new UnauthorizedError('Guest session has expired', 'GUEST_SESSION_EXPIRED');
    }

    guestSession.lastActiveAt = new Date();
    await guestSession.save();

    return {
      id: guestSession.guestId,
      userId: guestSession.guestId,
      guestId: guestSession.guestId,
      sessionId: guestSession.guestId,
      username: guestSession.username,
      role: ROLES.GUEST,
      isGuest: true,
      isBanned: false,
    };
  }

  if (
    !REGISTERED_ROLES.includes(decoded.role) ||
    decoded.isGuest === true ||
    !mongoose.isValidObjectId(decoded.sub)
  ) {
    throw new UnauthorizedError('Invalid token claims', 'INVALID_TOKEN');
  }

  const user = await User.findById(decoded.sub).select('+tokenVersion');
  if (!user) {
    throw new UnauthorizedError('User account no longer exists', 'USER_NOT_FOUND');
  }

  const accessCheck = user.checkAccountAccess();
  if (!accessCheck.allowed) {
    throw new ForbiddenError(accessCheck.message, accessCheck.code);
  }

  if ((user.tokenVersion ?? 0) !== (decoded.tv ?? 0)) {
    throw new UnauthorizedError('Access token has been invalidated', 'TOKEN_REVOKED');
  }

  if (typeof decoded.sid !== 'string' || !decoded.sid) {
    throw new UnauthorizedError('Access token is not bound to an active session', 'TOKEN_REVOKED');
  }
  const activeSession = await RefreshToken.exists({
    userId: user._id,
    familyId: decoded.sid,
    isRevoked: false,
    expiresAt: { $gt: new Date() },
  });
  if (!activeSession) {
    throw new UnauthorizedError('Access token session has been revoked', 'TOKEN_REVOKED');
  }

  return {
    id: user._id.toString(),
    userId: user._id.toString(),
    username: user.username,
    email: user.email,
    role: user.role,
    avatar: user.avatar,
    status: user.status,
    isBanned: user.isBanned,
    isGuest: false,
  };
}

async function getCurrentSessionProfile(authUser) {
  if (!authUser) {
    throw new UnauthorizedError('Authentication required', 'UNAUTHORIZED');
  }

  if (authUser.isGuest) {
    const guest = await GuestSession.findOne({ guestId: authUser.guestId });
    if (!guest) {
      throw new NotFoundError('Guest session not found', 'GUEST_SESSION_INVALID');
    }
    return guest.toSafeJSON();
  }

  const user = await User.findById(authUser.userId);
  if (!user) {
    throw new NotFoundError('User account not found', 'USER_NOT_FOUND');
  }
  return user.toSafeJSON();
}

async function listUsers({ page = 1, limit = 20, role, status, isBanned, search } = {}) {
  const filter = {};
  if (role) filter.role = role;
  if (status) filter.status = status;
  if (typeof isBanned === 'boolean') filter.isBanned = isBanned;
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    filter.$or = [{ username: regex }, { email: regex }];
  }

  const skip = (page - 1) * limit;
  const [users, total] = await Promise.all([
    User.find(filter)
      .select('+banReason')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    User.countDocuments(filter),
  ]);

  return {
    users: users.map((u) => u.toSafeJSON({ includeAdminFields: true })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
}

async function getUserByIdForAdmin(targetUserId) {
  const user = await User.findById(targetUserId).select('+banReason');
  if (!user) {
    throw new NotFoundError('User not found', 'USER_NOT_FOUND');
  }
  return user.toSafeJSON({ includeAdminFields: true });
}

async function banUser({ actorId, targetUserId, reason = 'Policy violation', meta = {} }) {
  if (String(actorId) === String(targetUserId)) {
    throw new BadRequestError('Administrators cannot ban their own account', 'SELF_ACTION_FORBIDDEN');
  }

  const user = await User.findById(targetUserId).select('+banReason +tokenVersion');
  if (!user) {
    throw new NotFoundError('User not found', 'USER_NOT_FOUND');
  }

  const previousState = { status: user.status, isBanned: user.isBanned };

  user.isBanned = true;
  user.status = ACCOUNT_STATUS.BANNED;
  user.banReason = reason;
  user.bannedAt = new Date();
  user.bannedBy = actorId;
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();

  await revokeAllUserSessions(user._id, REVOCATION_REASONS.USER_BANNED, false);

  await createAuditLog({
    actorId,
    action: AUDIT_ACTIONS.USER_BANNED,
    targetType: 'USER',
    targetId: user._id.toString(),
    details: { reason, previousState, newState: { status: user.status, isBanned: user.isBanned } },
    meta,
  });

  return user.toSafeJSON({ includeAdminFields: true });
}

async function unbanUser({ actorId, targetUserId, meta = {} }) {
  const user = await User.findById(targetUserId).select('+banReason');
  if (!user) {
    throw new NotFoundError('User not found', 'USER_NOT_FOUND');
  }

  const previousState = { status: user.status, isBanned: user.isBanned, banReason: user.banReason };

  user.isBanned = false;
  user.status = ACCOUNT_STATUS.ACTIVE;
  user.banReason = null;
  user.bannedAt = null;
  user.bannedBy = null;
  await user.save();

  await createAuditLog({
    actorId,
    action: AUDIT_ACTIONS.USER_UNBANNED,
    targetType: 'USER',
    targetId: user._id.toString(),
    details: { previousState, newState: { status: user.status, isBanned: user.isBanned } },
    meta,
  });

  return user.toSafeJSON({ includeAdminFields: true });
}

async function updateUserStatus({ actorId, targetUserId, status, reason = null, meta = {} }) {
  if (String(actorId) === String(targetUserId) && status !== ACCOUNT_STATUS.ACTIVE) {
    throw new BadRequestError('Administrators cannot suspend their own account', 'SELF_ACTION_FORBIDDEN');
  }

  const user = await User.findById(targetUserId).select('+banReason +tokenVersion');
  if (!user) {
    throw new NotFoundError('User not found', 'USER_NOT_FOUND');
  }

  const previousState = { status: user.status, isBanned: user.isBanned };

  user.status = status;
  if (status === ACCOUNT_STATUS.ACTIVE) {
    user.isBanned = false;
    user.banReason = null;
    user.bannedAt = null;
    user.bannedBy = null;
  } else if (status === ACCOUNT_STATUS.SUSPENDED) {
    user.isBanned = false;
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await revokeAllUserSessions(user._id, REVOCATION_REASONS.ADMIN_ACTION, false);
  }
  await user.save();

  await createAuditLog({
    actorId,
    action:
      status === ACCOUNT_STATUS.SUSPENDED
        ? AUDIT_ACTIONS.USER_SUSPENDED
        : AUDIT_ACTIONS.USER_ACTIVATED,
    targetType: 'USER',
    targetId: user._id.toString(),
    details: { reason, previousState, newState: { status: user.status, isBanned: user.isBanned } },
    meta,
  });

  return user.toSafeJSON({ includeAdminFields: true });
}

async function updateUserRole({ actorId, targetUserId, role, meta = {} }) {
  if (String(actorId) === String(targetUserId) && role !== ROLES.ADMIN) {
    throw new BadRequestError(
      'Administrators cannot demote their own account',
      'SELF_ACTION_FORBIDDEN'
    );
  }

  const user = await User.findById(targetUserId).select('+tokenVersion +banReason');
  if (!user) {
    throw new NotFoundError('User not found', 'USER_NOT_FOUND');
  }

  const previousRole = user.role;
  user.role = role;
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();

  await revokeAllUserSessions(user._id, REVOCATION_REASONS.ADMIN_ACTION, false);

  await createAuditLog({
    actorId,
    action: AUDIT_ACTIONS.USER_ROLE_UPDATED,
    targetType: 'USER',
    targetId: user._id.toString(),
    details: { previousRole, newRole: role },
    meta,
  });

  return user.toSafeJSON({ includeAdminFields: true });
}

async function listAuditLogs({ page = 1, limit = 25, action, targetId } = {}) {
  const filter = {};
  if (action) filter.action = action;
  if (targetId) filter.targetId = targetId;

  const skip = (page - 1) * limit;
  const [logs, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    AuditLog.countDocuments(filter),
  ]);

  return {
    logs: logs.map((entry) => entry.toJSON()),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
}

module.exports = {
  extractBearerToken,
  signAccessTokenForUser,
  signAccessTokenForGuest,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  authenticateToken: verifyAccessToken,
  registerUser,
  loginUser,
  refreshAuthSession,
  logoutUser,
  createGuestSession,
  upgradeGuestSession,
  requestPasswordReset,
  resetPassword,
  changePassword,
  getCurrentSessionProfile,
  listUsers,
  getUserByIdForAdmin,
  banUser,
  unbanUser,
  updateUserStatus,
  updateUserRole,
  listAuditLogs,
  createAuditLog,
};
