process.env.NODE_ENV = 'test';
process.env.EXPOSE_RESET_TOKEN_IN_DEV = 'true';
process.env.BCRYPT_SALT_ROUNDS = '4';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');
const express = require('express');
const jwt = require('jsonwebtoken');

const { connectDB, disconnectDB } = require('../src/config/db');
const { createApp } = require('../src/app');
const authService = require('../src/services/auth.service');
const User = require('../src/models/User');
const GuestSession = require('../src/models/GuestSession');
const RefreshToken = require('../src/models/RefreshToken');
const AuditLog = require('../src/models/AuditLog');
const authMiddleware = require('../src/middlewares/auth.middleware');
const roleMiddleware = require('../src/middlewares/role.middleware');
const { notFoundHandler, errorHandler } = require('../src/middlewares/error.middleware');
const { hashToken, parseDurationToMs } = require('../src/utils/crypto.util');
const env = require('../src/config/env');
const { seedAdmin } = require('../scripts/seedAdmin');
const {
  ROLES,
  ACCOUNT_STATUS,
  TOKEN_TYPES,
  AUDIT_ACTIONS,
} = require('../src/constants/auth.constants');

let mongoServer;
let app;

function extractCookies(setCookieHeaders = []) {
  const cookies = {};
  for (const header of setCookieHeaders) {
    const [pair] = header.split(';');
    const eqIndex = pair.indexOf('=');
    if (eqIndex > 0) {
      const name = pair.slice(0, eqIndex).trim();
      const val = pair.slice(eqIndex + 1).trim();
      cookies[name] = val;
    }
  }
  return cookies;
}

describe('TypeRace Authentication & Authorization Module', { timeout: 120000 }, () => {
  before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await connectDB(mongoServer.getUri());
    app = createApp({
      rateLimitOverrides: {
        loginMax: 1000,
        registerMax: 1000,
        passwordResetMax: 1000,
        refreshMax: 1000,
        guestMax: 1000,
      },
    });
  });

  after(async () => {
    await disconnectDB();
    if (mongoServer) {
      await mongoServer.stop();
    }
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      GuestSession.deleteMany({}),
      RefreshToken.deleteMany({}),
      AuditLog.deleteMany({}),
    ]);
  });

  describe('Registration, Validation & Security Boundaries', () => {
    it('registers a new RACER, sets HTTP-only refresh & CSRF cookies, and never exposes passwordHash', async () => {
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({
          username: 'TurboTyper',
          email: 'Turbo@Example.com',
          password: 'Password123',
        });

      assert.equal(res.status, 201);
      assert.equal(res.body.success, true);
      assert.equal(res.body.data.user.username, 'TurboTyper');
      assert.equal(res.body.data.user.email, 'turbo@example.com');
      assert.equal(res.body.data.user.role, ROLES.RACER);
      assert.equal(res.body.data.user.passwordHash, undefined);
      assert.ok(res.body.data.accessToken);
      assert.ok(res.body.data.refreshToken);

      const cookies = res.headers['set-cookie'] || [];
      const refreshCookie = cookies.find((c) => c.startsWith('typerace_refresh_token='));
      const csrfCookie = cookies.find((c) => c.startsWith('typerace_csrf_token='));
      assert.ok(refreshCookie && refreshCookie.includes('HttpOnly'));
      assert.ok(csrfCookie && !csrfCookie.includes('HttpOnly'));

      const dbUser = await User.findById(res.body.data.user.id).select('+passwordHash');
      assert.ok(dbUser);
      assert.ok(dbUser.passwordHash.startsWith('$2'));
      assert.notEqual(dbUser.passwordHash, 'Password123');
    });

    it('rejects public registration attempting to claim ADMIN role', async () => {
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({
          username: 'SneakyAdmin',
          email: 'sneaky@example.com',
          password: 'Password123',
          role: 'ADMIN',
        });

      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'ROLE_REGISTRATION_FORBIDDEN');
    });

    it('enforces case-insensitive username uniqueness and email uniqueness', async () => {
      await request(app)
        .post('/api/v1/auth/register')
        .send({
          username: 'AlphaRacer',
          email: 'alpha@example.com',
          password: 'Password123',
        });

      const dupUsername = await request(app)
        .post('/api/v1/auth/register')
        .send({
          username: 'alpharacer',
          email: 'alpha2@example.com',
          password: 'Password123',
        });
      assert.equal(dupUsername.status, 409);
      assert.equal(dupUsername.body.error.code, 'USERNAME_TAKEN');

      const dupEmail = await request(app)
        .post('/api/v1/auth/register')
        .send({
          username: 'BetaRacer',
          email: 'ALPHA@example.com',
          password: 'Password123',
        });
      assert.equal(dupEmail.status, 409);
      assert.equal(dupEmail.body.error.code, 'EMAIL_IN_USE');
    });

    it('rejects weak passwords and invalid emails', async () => {
      const weakRes = await request(app)
        .post('/api/v1/auth/register')
        .send({
          username: 'ValidUser',
          email: 'valid@example.com',
          password: 'weak',
        });
      assert.equal(weakRes.status, 400);
      assert.equal(weakRes.body.error.code, 'VALIDATION_ERROR');

      const badEmailRes = await request(app)
        .post('/api/v1/auth/register')
        .send({
          username: 'ValidUser2',
          email: 'not-an-email',
          password: 'Password123',
        });
      assert.equal(badEmailRes.status, 400);
    });

    it('removes the new user when refresh-token persistence fails', async () => {
      const originalCreate = RefreshToken.create;
      RefreshToken.create = async () => {
        throw new Error('simulated refresh persistence failure');
      };

      try {
        const res = await request(app)
          .post('/api/v1/auth/register')
          .send({
            username: 'RefreshWriteFail',
            email: 'refresh-write-fail@example.com',
            password: 'Password123',
          });

        assert.equal(res.status, 500);
        assert.equal(await User.exists({ email: 'refresh-write-fail@example.com' }), null);
        assert.equal(await RefreshToken.countDocuments({}), 0);
      } finally {
        RefreshToken.create = originalCreate;
      }
    });

    it('removes the new user and refresh token when access-token signing fails', async () => {
      const originalSign = jwt.sign;
      let signingCalls = 0;
      jwt.sign = (...args) => {
        signingCalls += 1;
        if (signingCalls === 2) {
          throw new Error('simulated access-token signing failure');
        }
        return originalSign(...args);
      };

      try {
        const res = await request(app)
          .post('/api/v1/auth/register')
          .send({
            username: 'AccessSignFail',
            email: 'access-sign-fail@example.com',
            password: 'Password123',
          });

        assert.equal(res.status, 500);
        assert.equal(await User.exists({ email: 'access-sign-fail@example.com' }), null);
        assert.equal(await RefreshToken.countDocuments({}), 0);
      } finally {
        jwt.sign = originalSign;
      }
    });

    it('rejects missing, malformed, expired, wrongly signed, wrong-issuer, wrong-audience, and wrong-type access tokens', async () => {
      const tokenClaims = {
        sub: '507f1f77bcf86cd799439011',
        sid: 'family-123',
        role: ROLES.RACER,
        isGuest: false,
        tokenType: TOKEN_TYPES.ACCESS,
        tv: 0,
      };
      const tokenOptions = { issuer: env.jwt.issuer, audience: env.jwt.audience };
      const expiredToken = jwt.sign(tokenClaims, env.jwt.accessSecret, {
        ...tokenOptions,
        expiresIn: -1,
      });
      const wrongTypeToken = jwt.sign(
        { ...tokenClaims, tokenType: TOKEN_TYPES.REFRESH },
        env.jwt.accessSecret,
        { ...tokenOptions, expiresIn: '5m' }
      );
      const wrongSignatureToken = jwt.sign(tokenClaims, 'incorrect-signing-secret', {
        ...tokenOptions,
        expiresIn: '5m',
      });
      const signedWithRefreshSecret = jwt.sign(tokenClaims, env.jwt.refreshSecret, {
        ...tokenOptions,
        expiresIn: '5m',
      });
      const wrongIssuerToken = jwt.sign(tokenClaims, env.jwt.accessSecret, {
        issuer: 'other-service',
        audience: env.jwt.audience,
        expiresIn: '5m',
      });
      const wrongAudienceToken = jwt.sign(tokenClaims, env.jwt.accessSecret, {
        issuer: env.jwt.issuer,
        audience: 'other-api',
        expiresIn: '5m',
      });
      const malformedSubToken = jwt.sign(
        { ...tokenClaims, sub: 'not-an-object-id' },
        env.jwt.accessSecret,
        { ...tokenOptions, expiresIn: '5m' }
      );

      const cases = [
        { authorization: null, code: 'TOKEN_MISSING' },
        { authorization: 'Basic abc', code: 'TOKEN_MISSING' },
        { authorization: 'Bearer not-a-jwt', code: 'INVALID_TOKEN' },
        { authorization: `Bearer ${wrongSignatureToken}`, code: 'INVALID_TOKEN' },
        { authorization: `Bearer ${signedWithRefreshSecret}`, code: 'INVALID_TOKEN' },
        { authorization: `Bearer ${wrongIssuerToken}`, code: 'INVALID_TOKEN' },
        { authorization: `Bearer ${wrongAudienceToken}`, code: 'INVALID_TOKEN' },
        { authorization: `Bearer ${wrongTypeToken}`, code: 'INVALID_TOKEN' },
        { authorization: `Bearer ${malformedSubToken}`, code: 'INVALID_TOKEN' },
        { authorization: `Bearer ${expiredToken}`, code: 'TOKEN_EXPIRED' },
      ];

      for (const testCase of cases) {
        const call = request(app).get('/api/v1/auth/me');
        if (testCase.authorization) call.set('Authorization', testCase.authorization);
        const response = await call;
        assert.equal(response.status, 401);
        assert.equal(response.body.error.code, testCase.code);
      }
    });

    it('generates access and refresh JWTs with separate secrets, issuer, audience, tokenType, and TTL claims', async () => {
      const reg = await request(app).post('/api/v1/auth/register').send({
        username: 'ClaimsTester',
        email: 'claims@example.com',
        password: 'Password123',
      });

      assert.equal(reg.status, 201);
      const { accessToken, refreshToken, user } = reg.body.data;

      const decodedAccess = jwt.verify(accessToken, env.jwt.accessSecret, {
        issuer: env.jwt.issuer,
        audience: env.jwt.audience,
      });
      assert.equal(decodedAccess.sub, user.id);
      assert.equal(decodedAccess.role, ROLES.RACER);
      assert.equal(decodedAccess.isGuest, false);
      assert.equal(decodedAccess.tokenType, TOKEN_TYPES.ACCESS);
      assert.equal(decodedAccess.iss, env.jwt.issuer);
      assert.equal(decodedAccess.aud, env.jwt.audience);
      assert.ok(decodedAccess.sid);
      assert.ok(Number.isInteger(decodedAccess.iat));
      assert.ok(Number.isInteger(decodedAccess.exp));
      assert.equal(
        decodedAccess.exp - decodedAccess.iat,
        Math.round(parseDurationToMs(env.jwt.accessExpiresIn) / 1000)
      );

      // Access token must not verify with refresh secret
      assert.throws(() => jwt.verify(accessToken, env.jwt.refreshSecret));

      const decodedRefresh = jwt.verify(refreshToken, env.jwt.refreshSecret, {
        issuer: env.jwt.issuer,
        audience: env.jwt.audience,
      });
      assert.equal(decodedRefresh.sub, user.id);
      assert.equal(decodedRefresh.fid, decodedAccess.sid);
      assert.equal(decodedRefresh.tokenType, TOKEN_TYPES.REFRESH);
      assert.equal(decodedRefresh.iss, env.jwt.issuer);
      assert.equal(decodedRefresh.aud, env.jwt.audience);
      assert.ok(Number.isInteger(decodedRefresh.iat));
      assert.ok(Number.isInteger(decodedRefresh.exp));
      assert.equal(
        decodedRefresh.exp - decodedRefresh.iat,
        Math.round(parseDurationToMs(env.jwt.refreshExpiresIn) / 1000)
      );

      // Refresh token must not verify with access secret
      assert.throws(() => jwt.verify(refreshToken, env.jwt.accessSecret));
    });
  });

  describe('Login, Refresh Rotation, Reuse Detection, CSRF & Logout', () => {
    it('logs in via email or username and rejects invalid credentials', async () => {
      await request(app).post('/api/v1/auth/register').send({
        username: 'KeyMaster',
        email: 'key@example.com',
        password: 'Password123',
      });

      const loginByEmail = await request(app).post('/api/v1/auth/login').send({
        email: 'key@example.com',
        password: 'Password123',
      });
      assert.equal(loginByEmail.status, 200);
      assert.ok(loginByEmail.body.data.accessToken);

      const loginByUsername = await request(app).post('/api/v1/auth/login').send({
        username: 'keymaster',
        password: 'Password123',
      });
      assert.equal(loginByUsername.status, 200);

      const wrongPass = await request(app).post('/api/v1/auth/login').send({
        email: 'key@example.com',
        password: 'WrongPassword123',
      });
      assert.equal(wrongPass.status, 401);
    });

    it('stores hashed refresh tokens, rotates them, and revokes entire family on reuse', async () => {
      const reg = await request(app).post('/api/v1/auth/register').send({
        username: 'Rotator',
        email: 'rotator@example.com',
        password: 'Password123',
      });
      const token1 = reg.body.data.refreshToken;

      // Confirm raw token is not stored in DB
      const rawLookup = await RefreshToken.findOne({ tokenHash: token1 });
      assert.equal(rawLookup, null);
      const hashedLookup = await RefreshToken.findOne({ tokenHash: hashToken(token1) });
      assert.ok(hashedLookup);

      // Rotate token1 -> token2
      const refresh1 = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: token1 });
      assert.equal(refresh1.status, 200);
      const token2 = refresh1.body.data.refreshToken;
      assert.notEqual(token2, token1);

      // Replay token1 (reuse attack!) -> triggers family revocation
      const replayRes = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: token1 });
      assert.equal(replayRes.status, 401);
      assert.equal(replayRes.body.error.code, 'REFRESH_TOKEN_REUSE_DETECTED');

      // Now even legitimate token2 in the same family must be revoked
      const postCompromiseRes = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: token2 });
      assert.equal(postCompromiseRes.status, 401);
    });

    it('allows at most one concurrent refresh and revokes the family on replay', async () => {
      const reg = await request(app).post('/api/v1/auth/register').send({
        username: 'ParallelRefresh',
        email: 'parallel-refresh@example.com',
        password: 'Password123',
      });
      const oldToken = reg.body.data.refreshToken;

      const results = await Promise.all([
        request(app).post('/api/v1/auth/refresh').send({ refreshToken: oldToken }),
        request(app).post('/api/v1/auth/refresh').send({ refreshToken: oldToken }),
      ]);

      assert.equal(results.filter((result) => result.status === 200).length, 1);
      const rejected = results.find((result) => result.status !== 200);
      assert.ok(rejected);
      assert.equal(rejected.status, 401);
      assert.equal(rejected.body.error.code, 'REFRESH_TOKEN_REUSE_DETECTED');

      const initialRecord = await RefreshToken.findOne({ tokenHash: hashToken(oldToken) });
      const familyRecords = await RefreshToken.find({ familyId: initialRecord.familyId });
      assert.ok(familyRecords.length >= 2);
      assert.ok(familyRecords.every((record) => record.isRevoked));
    });

    it('rejects a refresh token after its database session expires', async () => {
      const reg = await request(app).post('/api/v1/auth/register').send({
        username: 'ExpiredRefresh',
        email: 'expired-refresh@example.com',
        password: 'Password123',
      });
      const refreshToken = reg.body.data.refreshToken;
      await RefreshToken.updateOne(
        { tokenHash: hashToken(refreshToken) },
        { $set: { expiresAt: new Date(Date.now() - 1000) } }
      );

      const response = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken });
      assert.equal(response.status, 401);
      assert.equal(response.body.error.code, 'REFRESH_TOKEN_EXPIRED');
    });

    it('rejects expired, wrongly signed, wrong-issuer, wrong-audience, and wrong-type refresh tokens', async () => {
      const reg = await request(app).post('/api/v1/auth/register').send({
        username: 'RefreshClaims',
        email: 'refresh-claims@example.com',
        password: 'Password123',
      });
      const validRefresh = jwt.verify(reg.body.data.refreshToken, env.jwt.refreshSecret, {
        issuer: env.jwt.issuer,
        audience: env.jwt.audience,
      });

      const baseClaims = {
        sub: validRefresh.sub,
        fid: validRefresh.fid,
        tv: 0,
        tokenType: TOKEN_TYPES.REFRESH,
      };
      const validOptions = { issuer: env.jwt.issuer, audience: env.jwt.audience };

      const expiredJwt = jwt.sign(baseClaims, env.jwt.refreshSecret, {
        ...validOptions,
        expiresIn: -1,
      });
      const signedWithAccessSecret = jwt.sign(baseClaims, env.jwt.accessSecret, {
        ...validOptions,
        expiresIn: '1h',
      });
      const wrongIssuerRefresh = jwt.sign(baseClaims, env.jwt.refreshSecret, {
        issuer: 'wrong-issuer',
        audience: env.jwt.audience,
        expiresIn: '1h',
      });
      const wrongAudienceRefresh = jwt.sign(baseClaims, env.jwt.refreshSecret, {
        issuer: env.jwt.issuer,
        audience: 'wrong-audience',
        expiresIn: '1h',
      });
      const wrongTypeRefresh = jwt.sign(
        { ...baseClaims, tokenType: TOKEN_TYPES.ACCESS },
        env.jwt.refreshSecret,
        { ...validOptions, expiresIn: '1h' }
      );

      const cases = [
        { token: expiredJwt, code: 'REFRESH_TOKEN_EXPIRED' },
        { token: signedWithAccessSecret, code: 'INVALID_REFRESH_TOKEN' },
        { token: wrongIssuerRefresh, code: 'INVALID_REFRESH_TOKEN' },
        { token: wrongAudienceRefresh, code: 'INVALID_REFRESH_TOKEN' },
        { token: wrongTypeRefresh, code: 'INVALID_REFRESH_TOKEN' },
      ];

      for (const testCase of cases) {
        const res = await request(app)
          .post('/api/v1/auth/refresh')
          .send({ refreshToken: testCase.token });
        assert.equal(res.status, 401);
        assert.equal(res.body.error.code, testCase.code);
      }
    });

    it('enforces CSRF double-submit protection when using HTTP-only refresh cookie', async () => {
      const reg = await request(app).post('/api/v1/auth/register').send({
        username: 'CookieUser',
        email: 'cookie@example.com',
        password: 'Password123',
      });

      const cookies = extractCookies(reg.headers['set-cookie']);
      const cookieHeader = `typerace_refresh_token=${cookies.typerace_refresh_token}; typerace_csrf_token=${cookies.typerace_csrf_token}`;

      // Cookie refresh WITHOUT X-CSRF-Token header must be blocked
      const missingCsrf = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader)
        .send({});
      assert.equal(missingCsrf.status, 403);
      assert.equal(missingCsrf.body.error.code, 'CSRF_VALIDATION_FAILED');

      // Cookie refresh WITH matching X-CSRF-Token header must succeed
      const validCsrf = await request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookieHeader)
        .set('X-CSRF-Token', cookies.typerace_csrf_token)
        .send({});
      assert.equal(validCsrf.status, 200);
      assert.ok(validCsrf.body.data.accessToken);
    });

    it('revokes session on logout and supports allSessions revocation', async () => {
      const reg = await request(app).post('/api/v1/auth/register').send({
        username: 'LogoutUser',
        email: 'logout@example.com',
        password: 'Password123',
      });

      const { accessToken, refreshToken } = reg.body.data;

      const logoutRes = await request(app)
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ refreshToken, allSessions: true });
      assert.equal(logoutRes.status, 200);

      // Both refresh and previous access token should now fail
      const refreshAfterLogout = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken });
      assert.equal(refreshAfterLogout.status, 401);

      const meAfterLogout = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`);
      assert.equal(meAfterLogout.status, 401);
    });

    it('invalidates the access token for a single logged-out session', async () => {
      const reg = await request(app).post('/api/v1/auth/register').send({
        username: 'SingleLogout',
        email: 'single-logout@example.com',
        password: 'Password123',
      });
      const { accessToken, refreshToken } = reg.body.data;

      const logout = await request(app)
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ refreshToken });
      assert.equal(logout.status, 200);

      const protectedRequest = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`);
      assert.equal(protectedRequest.status, 401);
      assert.equal(protectedRequest.body.error.code, 'TOKEN_REVOKED');
      await assert.rejects(
        authService.verifyAccessToken(accessToken, { checkDatabase: false }),
        (error) => error.code === 'TOKEN_REVOKED'
      );
    });
  });

  describe('Guest Sessions & Guest Upgrade', () => {
    it('creates a guest session, enforces guest restrictions, and upgrades to RACER', async () => {
      const guestRes = await request(app)
        .post('/api/v1/auth/guest')
        .send({ username: 'QuickGuest' });

      assert.equal(guestRes.status, 201);
      assert.equal(guestRes.body.data.guest.role, ROLES.GUEST);
      assert.ok(guestRes.body.data.guest.guestId.startsWith('guest_'));
      const guestToken = guestRes.body.data.accessToken;

      // Guest can read /me
      const meRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${guestToken}`);
      assert.equal(meRes.status, 200);
      assert.equal(meRes.body.data.user.role, ROLES.GUEST);

      // Guest cannot change password or access admin routes
      const changePassRes = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${guestToken}`)
        .send({ currentPassword: 'Password123', newPassword: 'NewPassword123' });
      assert.equal(changePassRes.status, 403);

      const adminRes = await request(app)
        .get('/api/v1/admin/users')
        .set('Authorization', `Bearer ${guestToken}`);
      assert.equal(adminRes.status, 403);

      // Upgrade guest to registered RACER
      const upgradeRes = await request(app)
        .post('/api/v1/auth/guest/upgrade')
        .set('Authorization', `Bearer ${guestToken}`)
        .send({
          username: 'UpgradedRacer',
          email: 'upgraded@example.com',
          password: 'Password123',
        });
      assert.equal(upgradeRes.status, 201);
      assert.equal(upgradeRes.body.data.user.role, ROLES.RACER);
      assert.equal(
        upgradeRes.body.data.upgradedFromGuestId,
        guestRes.body.data.guest.guestId
      );

      // Old guest token is now deactivated
      const oldGuestMe = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${guestToken}`);
      assert.equal(oldGuestMe.status, 401);
    });

    it('allows only one concurrent upgrade of a guest session', async () => {
      const guestRes = await request(app).post('/api/v1/auth/guest').send({ username: 'OneUpgrade' });
      const guestToken = guestRes.body.data.accessToken;

      const results = await Promise.all([
        request(app)
          .post('/api/v1/auth/guest/upgrade')
          .set('Authorization', `Bearer ${guestToken}`)
          .send({ username: 'UpgradeRacerA', email: 'upgrade-a@example.com', password: 'Password123' }),
        request(app)
          .post('/api/v1/auth/guest/upgrade')
          .set('Authorization', `Bearer ${guestToken}`)
          .send({ username: 'UpgradeRacerB', email: 'upgrade-b@example.com', password: 'Password123' }),
      ]);

      assert.equal(results.filter((result) => result.status === 201).length, 1);
      const rejected = results.find((result) => result.status !== 201);
      assert.ok(rejected);
      assert.equal(rejected.status, 409);
      assert.equal(rejected.body.error.code, 'GUEST_ALREADY_UPGRADED');
      assert.equal(await User.countDocuments({}), 1);

      const guest = await GuestSession.findOne({ guestId: guestRes.body.data.guest.guestId });
      assert.equal(guest.isActive, false);
      assert.equal(String(guest.upgradedToUserId), results.find((result) => result.status === 201).body.data.user.id);
    });

    it('rejects expired and deactivated guest sessions during access verification', async () => {
      const expiredGuest = await request(app)
        .post('/api/v1/auth/guest')
        .send({ username: 'ExpiredGuest' });

      // Verify guest JWT claims & GUEST_SESSION_EXPIRES_IN alignment
      const decodedGuest = jwt.verify(expiredGuest.body.data.accessToken, env.jwt.accessSecret, {
        issuer: env.jwt.issuer,
        audience: env.jwt.audience,
      });
      assert.equal(decodedGuest.role, ROLES.GUEST);
      assert.equal(decodedGuest.isGuest, true);
      assert.equal(decodedGuest.tokenType, TOKEN_TYPES.ACCESS);
      assert.equal(
        decodedGuest.exp - decodedGuest.iat,
        Math.round(parseDurationToMs(env.jwt.guestExpiresIn) / 1000)
      );

      // Expired guest JWT is rejected
      const expiredGuestJwt = jwt.sign(
        {
          sub: expiredGuest.body.data.guest.guestId,
          sessionId: expiredGuest.body.data.guest.guestId,
          username: 'ExpiredGuest',
          role: ROLES.GUEST,
          isGuest: true,
          tokenType: TOKEN_TYPES.ACCESS,
        },
        env.jwt.accessSecret,
        { issuer: env.jwt.issuer, audience: env.jwt.audience, expiresIn: -1 }
      );
      const expiredJwtResponse = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${expiredGuestJwt}`);
      assert.equal(expiredJwtResponse.status, 401);
      assert.equal(expiredJwtResponse.body.error.code, 'TOKEN_EXPIRED');

      await GuestSession.updateOne(
        { guestId: expiredGuest.body.data.guest.guestId },
        { $set: { expiresAt: new Date(Date.now() - 1000) } }
      );
      const expiredResponse = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${expiredGuest.body.data.accessToken}`);
      assert.equal(expiredResponse.status, 401);
      assert.equal(expiredResponse.body.error.code, 'GUEST_SESSION_EXPIRED');

      const inactiveGuest = await request(app)
        .post('/api/v1/auth/guest')
        .send({ username: 'InactiveGuest' });
      await GuestSession.updateOne(
        { guestId: inactiveGuest.body.data.guest.guestId },
        { $set: { isActive: false } }
      );
      const inactiveResponse = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${inactiveGuest.body.data.accessToken}`);
      assert.equal(inactiveResponse.status, 401);
      assert.equal(inactiveResponse.body.error.code, 'GUEST_SESSION_INACTIVE');
    });
  });

  describe('Password Reset & Password Change', () => {
    it('supports forgot-password -> reset-password with hashed token and session revocation', async () => {
      const reg = await request(app).post('/api/v1/auth/register').send({
        username: 'ResetUser',
        email: 'reset@example.com',
        password: 'Password123',
      });
      const oldAccess = reg.body.data.accessToken;
      const oldRefresh = reg.body.data.refreshToken;

      // Non-existent email returns generic 200
      const unknownForgot = await request(app)
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'nobody@example.com' });
      assert.equal(unknownForgot.status, 200);
      assert.equal(unknownForgot.body.data, undefined);

      // Existing email issues reset token (stored hashed in DB)
      const forgotRes = await request(app)
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'reset@example.com' });
      assert.equal(forgotRes.status, 200);
      const rawResetToken = forgotRes.body.data.resetToken;
      assert.ok(rawResetToken);

      const userDoc = await User.findById(reg.body.data.user.id).select(
        '+passwordResetTokenHash'
      );
      assert.equal(userDoc.passwordResetTokenHash, hashToken(rawResetToken));

      // Reset password
      const resetRes = await request(app)
        .post('/api/v1/auth/reset-password')
        .send({ token: rawResetToken, newPassword: 'NewPassword456' });
      assert.equal(resetRes.status, 200);

      const resetReplay = await request(app)
        .post('/api/v1/auth/reset-password')
        .send({ token: rawResetToken, newPassword: 'AnotherPassword789' });
      assert.equal(resetReplay.status, 400);
      assert.equal(resetReplay.body.error.code, 'INVALID_RESET_TOKEN');

      // Old tokens are invalidated
      const meWithOld = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${oldAccess}`);
      assert.equal(meWithOld.status, 401);

      const refreshWithOld = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: oldRefresh });
      assert.equal(refreshWithOld.status, 401);

      // Old password fails, new password succeeds
      const oldPassLogin = await request(app).post('/api/v1/auth/login').send({
        email: 'reset@example.com',
        password: 'Password123',
      });
      assert.equal(oldPassLogin.status, 401);

      const newPassLogin = await request(app).post('/api/v1/auth/login').send({
        email: 'reset@example.com',
        password: 'NewPassword456',
      });
      assert.equal(newPassLogin.status, 200);
    });

    it('rejects expired password-reset tokens', async () => {
      const reg = await request(app).post('/api/v1/auth/register').send({
        username: 'ExpiredReset',
        email: 'expired-reset@example.com',
        password: 'Password123',
      });
      const forgot = await request(app)
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'expired-reset@example.com' });
      const token = forgot.body.data.resetToken;
      assert.ok(token);
      await User.updateOne(
        { _id: reg.body.data.user.id },
        { $set: { passwordResetExpiresAt: new Date(Date.now() - 1000) } }
      );

      const response = await request(app)
        .post('/api/v1/auth/reset-password')
        .send({ token, newPassword: 'NewPassword789' });
      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, 'INVALID_RESET_TOKEN');
    });

    it('allows authenticated user to change password and invalidates prior sessions', async () => {
      const reg = await request(app).post('/api/v1/auth/register').send({
        username: 'ChangePassUser',
        email: 'changepass@example.com',
        password: 'Password123',
      });
      const oldAccess = reg.body.data.accessToken;

      const wrongCurrent = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${oldAccess}`)
        .send({
          currentPassword: 'WrongPassword1',
          newPassword: 'UpdatedPassword123',
        });
      assert.equal(wrongCurrent.status, 401);

      const changeOk = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${oldAccess}`)
        .send({
          currentPassword: 'Password123',
          newPassword: 'UpdatedPassword123',
        });
      assert.equal(changeOk.status, 200);
      assert.ok(changeOk.body.data.accessToken);
      assert.notEqual(changeOk.body.data.accessToken, oldAccess);

      // Old token no longer accepted
      const oldMe = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${oldAccess}`);
      assert.equal(oldMe.status, 401);

      // New token works
      const newMe = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${changeOk.body.data.accessToken}`);
      assert.equal(newMe.status, 200);
    });
  });

  describe('Admin RBAC, Ban Enforcement, Ownership & Audit Logging', () => {
    it('provisions ADMIN via seed script, enforces admin RBAC, bans/unbans racers, and logs actions', async () => {
      const seeded = await seedAdmin({
        username: 'SuperAdmin',
        email: 'admin@typerace.local',
        password: 'AdminPassword123',
      });
      assert.equal(seeded.created, true);
      assert.equal(seeded.user.role, ROLES.ADMIN);

      const adminLogin = await request(app).post('/api/v1/auth/login').send({
        email: 'admin@typerace.local',
        password: 'AdminPassword123',
      });
      const adminToken = adminLogin.body.data.accessToken;

      const racerReg = await request(app).post('/api/v1/auth/register').send({
        username: 'NormalRacer',
        email: 'racer@example.com',
        password: 'Password123',
      });
      const racerId = racerReg.body.data.user.id;
      const racerToken = racerReg.body.data.accessToken;
      const racerRefresh = racerReg.body.data.refreshToken;

      // Racer denied admin endpoint
      const racerAdminAttempt = await request(app)
        .get('/api/v1/admin/users')
        .set('Authorization', `Bearer ${racerToken}`);
      assert.equal(racerAdminAttempt.status, 403);

      // Admin lists users
      const listRes = await request(app)
        .get('/api/v1/admin/users')
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(listRes.status, 200);
      assert.equal(listRes.body.data.users.length, 2);

      // Admin bans racer
      const banRes = await request(app)
        .patch(`/api/v1/admin/users/${racerId}/ban`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reason: 'Automated bot detection' });
      assert.equal(banRes.status, 200);
      assert.equal(banRes.body.data.user.isBanned, true);
      assert.equal(banRes.body.data.user.status, ACCOUNT_STATUS.BANNED);

      // Banned racer immediately blocked on protected route, login, and refresh
      const bannedMe = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${racerToken}`);
      assert.equal(bannedMe.status, 403);
      assert.equal(bannedMe.body.error.code, 'ACCOUNT_BANNED');

      const bannedLogin = await request(app).post('/api/v1/auth/login').send({
        email: 'racer@example.com',
        password: 'Password123',
      });
      assert.equal(bannedLogin.status, 403);

      const bannedRefresh = await request(app)
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: racerRefresh });
      assert.equal(bannedRefresh.status, 401);

      // Admin unbans racer
      const unbanRes = await request(app)
        .patch(`/api/v1/admin/users/${racerId}/unban`)
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(unbanRes.status, 200);
      assert.equal(unbanRes.body.data.user.isBanned, false);
      assert.equal(unbanRes.body.data.user.status, ACCOUNT_STATUS.ACTIVE);

      // Unbanned racer can log in again
      const unbannedLogin = await request(app).post('/api/v1/auth/login').send({
        email: 'racer@example.com',
        password: 'Password123',
      });
      assert.equal(unbannedLogin.status, 200);

      // Audit logs captured seed, ban, and unban
      const auditRes = await request(app)
        .get('/api/v1/admin/audit-logs')
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(auditRes.status, 200);
      const actions = auditRes.body.data.logs.map((l) => l.action);
      assert.ok(actions.includes(AUDIT_ACTIONS.ADMIN_SEEDED));
      assert.ok(actions.includes(AUDIT_ACTIONS.USER_BANNED));
      assert.ok(actions.includes(AUDIT_ACTIONS.USER_UNBANNED));
    });

    it('immediately blocks suspended users from existing tokens and login', async () => {
      await seedAdmin({
        username: 'SuspensionAdmin',
        email: 'suspension-admin@example.com',
        password: 'AdminPassword123',
      });
      const adminLogin = await request(app).post('/api/v1/auth/login').send({
        email: 'suspension-admin@example.com',
        password: 'AdminPassword123',
      });
      const racer = await request(app).post('/api/v1/auth/register').send({
        username: 'SuspendedRacer',
        email: 'suspended-racer@example.com',
        password: 'Password123',
      });

      const suspend = await request(app)
        .patch(`/api/v1/admin/users/${racer.body.data.user.id}/status`)
        .set('Authorization', `Bearer ${adminLogin.body.data.accessToken}`)
        .send({ status: ACCOUNT_STATUS.SUSPENDED, reason: 'Account review' });
      assert.equal(suspend.status, 200);

      const protectedRequest = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${racer.body.data.accessToken}`);
      assert.equal(protectedRequest.status, 403);
      assert.equal(protectedRequest.body.error.code, 'ACCOUNT_SUSPENDED');

      const suspendedLogin = await request(app).post('/api/v1/auth/login').send({
        email: 'suspended-racer@example.com',
        password: 'Password123',
      });
      assert.equal(suspendedLogin.status, 403);
      assert.equal(suspendedLogin.body.error.code, 'ACCOUNT_SUSPENDED');
    });

    it('prevents the only active administrator from disabling themself', async () => {
      const seeded = await seedAdmin({
        username: 'SoleAdmin',
        email: 'sole-admin@example.com',
        password: 'AdminPassword123',
      });
      const adminLogin = await request(app).post('/api/v1/auth/login').send({
        email: 'sole-admin@example.com',
        password: 'AdminPassword123',
      });
      const id = seeded.user.id;
      const authHeader = `Bearer ${adminLogin.body.data.accessToken}`;

      const banSelf = await request(app)
        .patch(`/api/v1/admin/users/${id}/ban`)
        .set('Authorization', authHeader)
        .send({ reason: 'test' });
      assert.equal(banSelf.status, 400);
      assert.equal(banSelf.body.error.code, 'SELF_ACTION_FORBIDDEN');

      const suspendSelf = await request(app)
        .patch(`/api/v1/admin/users/${id}/status`)
        .set('Authorization', authHeader)
        .send({ status: ACCOUNT_STATUS.SUSPENDED });
      assert.equal(suspendSelf.status, 400);
      assert.equal(suspendSelf.body.error.code, 'SELF_ACTION_FORBIDDEN');

      const demoteSelf = await request(app)
        .patch(`/api/v1/admin/users/${id}/role`)
        .set('Authorization', authHeader)
        .send({ role: ROLES.RACER });
      assert.equal(demoteSelf.status, 400);
      assert.equal(demoteSelf.body.error.code, 'SELF_ACTION_FORBIDDEN');
    });

    it('enforces resource ownership via requireOwnershipOrAdmin middleware', async () => {
      const testApp = express();
      testApp.get(
        '/api/v1/profiles/:userId/private',
        authMiddleware,
        roleMiddleware.requireOwnershipOrAdmin('userId'),
        (req, res) => res.json({ ok: true, owner: req.params.userId })
      );
      testApp.use(notFoundHandler);
      testApp.use(errorHandler);

      const racerA = await request(app).post('/api/v1/auth/register').send({
        username: 'OwnerA',
        email: 'ownera@example.com',
        password: 'Password123',
      });
      const racerB = await request(app).post('/api/v1/auth/register').send({
        username: 'OtherB',
        email: 'otherb@example.com',
        password: 'Password123',
      });
      await seedAdmin({
        username: 'AdminOwner',
        email: 'adminowner@typerace.local',
        password: 'AdminPassword123',
      });
      const adminLogin = await request(app).post('/api/v1/auth/login').send({
        email: 'adminowner@typerace.local',
        password: 'AdminPassword123',
      });

      const ownerId = racerA.body.data.user.id;

      // Owner can access
      const selfRes = await request(testApp)
        .get(`/api/v1/profiles/${ownerId}/private`)
        .set('Authorization', `Bearer ${racerA.body.data.accessToken}`);
      assert.equal(selfRes.status, 200);

      // Another racer is blocked
      const otherRes = await request(testApp)
        .get(`/api/v1/profiles/${ownerId}/private`)
        .set('Authorization', `Bearer ${racerB.body.data.accessToken}`);
      assert.equal(otherRes.status, 403);
      assert.equal(otherRes.body.error.code, 'OWNERSHIP_REQUIRED');

      // Admin can override
      const adminRes = await request(testApp)
        .get(`/api/v1/profiles/${ownerId}/private`)
        .set('Authorization', `Bearer ${adminLogin.body.data.accessToken}`);
      assert.equal(adminRes.status, 200);
    });
  });

  describe('Shared Socket.IO Auth & Rate Limiting', () => {
    it('verifies RACER and GUEST JWTs via shared socketAuthMiddleware and blocks invalid/banned tokens', async () => {
      const reg = await request(app).post('/api/v1/auth/register').send({
        username: 'SocketRacer',
        email: 'socket@example.com',
        password: 'Password123',
      });
      const guest = await request(app).post('/api/v1/auth/guest').send({});

      // Valid RACER handshake
      await new Promise((resolve, reject) => {
        const socket = {
          handshake: { auth: { token: reg.body.data.accessToken }, headers: {} },
        };
        authMiddleware.socketAuthMiddleware(socket, (err) => {
          if (err) return reject(err);
          assert.equal(socket.user.username, 'SocketRacer');
          assert.equal(socket.user.role, ROLES.RACER);
          assert.equal(socket.user.isGuest, false);
          resolve();
        });
      });

      // Valid GUEST handshake
      await new Promise((resolve, reject) => {
        const socket = {
          handshake: {
            auth: {},
            headers: { authorization: `Bearer ${guest.body.data.accessToken}` },
          },
        };
        authMiddleware.socketAuthMiddleware(socket, (err) => {
          if (err) return reject(err);
          assert.equal(socket.user.role, ROLES.GUEST);
          assert.equal(socket.user.isGuest, true);
          resolve();
        });
      });

      // Missing token rejected
      await new Promise((resolve) => {
        const socket = { handshake: { auth: {}, headers: {} } };
        authMiddleware.socketAuthMiddleware(socket, (err) => {
          assert.ok(err);
          assert.equal(err.code, 'TOKEN_MISSING');
          resolve();
        });
      });

      // Wrong issuer / audience token rejected on Socket.IO handshake
      const wrongSocketToken = jwt.sign(
        {
          sub: reg.body.data.user.id,
          sid: 'any-session',
          role: ROLES.RACER,
          isGuest: false,
          tokenType: TOKEN_TYPES.ACCESS,
        },
        env.jwt.accessSecret,
        { issuer: 'external-app', audience: env.jwt.audience, expiresIn: '5m' }
      );
      await new Promise((resolve) => {
        const socket = { handshake: { auth: { token: wrongSocketToken }, headers: {} } };
        authMiddleware.socketAuthMiddleware(socket, (err) => {
          assert.ok(err);
          assert.equal(err.code, 'INVALID_TOKEN');
          resolve();
        });
      });
    });

    it('enforces rate limiting on sensitive auth endpoints', async () => {
      const strictApp = createApp({
        rateLimitOverrides: {
          windowMs: 60 * 1000,
          loginMax: 2,
          passwordResetMax: 2,
        },
      });

      await request(strictApp)
        .post('/api/v1/auth/login')
        .send({ email: 'x@example.com', password: 'Password123' });
      await request(strictApp)
        .post('/api/v1/auth/login')
        .send({ email: 'x@example.com', password: 'Password123' });

      const third = await request(strictApp)
        .post('/api/v1/auth/login')
        .send({ email: 'x@example.com', password: 'Password123' });
      assert.equal(third.status, 429);
      assert.equal(third.body.error.code, 'LOGIN_RATE_LIMIT_EXCEEDED');
    });
  });

  describe('JWT Environment Configuration & Production Hardening', () => {
    const validProdAccess = 'test_only_access_secret_value_at_least_32_characters_long';
    const validProdRefresh = 'test_only_refresh_secret_value_at_least_32_characters_long';

    it('loads all JWT configuration variables with configured defaults and overrides', () => {
      const configured = env.createEnv({
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: validProdAccess,
        JWT_REFRESH_SECRET: validProdRefresh,
        JWT_ACCESS_EXPIRES_IN: '10m',
        JWT_REFRESH_EXPIRES_IN: '14d',
        GUEST_SESSION_EXPIRES_IN: '12h',
        JWT_ISSUER: 'typerace-auth',
        JWT_AUDIENCE: 'typerace-api',
      });

      assert.equal(configured.jwt.accessSecret, validProdAccess);
      assert.equal(configured.jwt.refreshSecret, validProdRefresh);
      assert.equal(configured.jwt.accessExpiresIn, '10m');
      assert.equal(configured.jwt.refreshExpiresIn, '14d');
      assert.equal(configured.jwt.guestExpiresIn, '12h');
      assert.equal(configured.jwt.issuer, 'typerace-auth');
      assert.equal(configured.jwt.audience, 'typerace-api');
    });

    it('fails in production when required JWT environment variables are missing', () => {
      assert.throws(
        () =>
          env.createEnv({
            NODE_ENV: 'production',
            JWT_REFRESH_SECRET: validProdRefresh,
          }),
        /Missing or insecure required environment variable: JWT_ACCESS_SECRET/
      );

      assert.throws(
        () =>
          env.createEnv({
            NODE_ENV: 'production',
            JWT_ACCESS_SECRET: validProdAccess,
          }),
        /Missing or insecure required environment variable: JWT_REFRESH_SECRET/
      );
    });

    it('rejects placeholder, short, and duplicate secrets in production', () => {
      const placeholders = [
        'change_me',
        'change_me_access_secret_min_32_chars',
        'change_me_refresh_secret_min_32_chars',
        'CHANGE_ME',
      ];

      for (const placeholder of placeholders) {
        assert.throws(
          () =>
            env.createEnv({
              NODE_ENV: 'production',
              JWT_ACCESS_SECRET: placeholder,
              JWT_REFRESH_SECRET: validProdRefresh,
            }),
          /Insecure placeholder value for required environment variable: JWT_ACCESS_SECRET/
        );

        assert.throws(
          () =>
            env.createEnv({
              NODE_ENV: 'production',
              JWT_ACCESS_SECRET: validProdAccess,
              JWT_REFRESH_SECRET: placeholder,
            }),
          /Insecure placeholder value for required environment variable: JWT_REFRESH_SECRET/
        );
      }

      assert.throws(
        () =>
          env.createEnv({
            NODE_ENV: 'production',
            JWT_ACCESS_SECRET: 'too_short_secret',
            JWT_REFRESH_SECRET: validProdRefresh,
          }),
        /JWT_ACCESS_SECRET must be at least 32 characters in production/
      );

      assert.throws(
        () =>
          env.createEnv({
            NODE_ENV: 'production',
            JWT_ACCESS_SECRET: validProdAccess,
            JWT_REFRESH_SECRET: validProdAccess,
          }),
        /JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct in production/
      );
    });

    it('preserves legacy JWT_SECRET fallback for access tokens only without weakening refresh separation', () => {
      const legacySecret = 'legacy_access_secret_value_at_least_32_characters_long';

      // Legacy JWT_SECRET without JWT_REFRESH_SECRET still fails in production
      assert.throws(
        () =>
          env.createEnv({
            NODE_ENV: 'production',
            JWT_SECRET: legacySecret,
          }),
        /Missing or insecure required environment variable: JWT_REFRESH_SECRET/
      );

      // Legacy JWT_SECRET + distinct JWT_REFRESH_SECRET works for accessSecret
      const legacyCompat = env.createEnv({
        NODE_ENV: 'production',
        JWT_SECRET: legacySecret,
        JWT_REFRESH_SECRET: validProdRefresh,
      });
      assert.equal(legacyCompat.jwt.accessSecret, legacySecret);
      assert.equal(legacyCompat.jwt.refreshSecret, validProdRefresh);

      // Non-production treats placeholders as unset and uses dev-only defaults
      const devWithPlaceholders = env.createEnv({
        NODE_ENV: 'development',
        JWT_SECRET: 'change_me',
        JWT_ACCESS_SECRET: 'change_me_access_secret_min_32_chars',
        JWT_REFRESH_SECRET: 'change_me_refresh_secret_min_32_chars',
      });
      assert.notEqual(devWithPlaceholders.jwt.accessSecret, 'change_me_access_secret_min_32_chars');
      assert.notEqual(devWithPlaceholders.jwt.refreshSecret, 'change_me_refresh_secret_min_32_chars');
      assert.notEqual(devWithPlaceholders.jwt.accessSecret, devWithPlaceholders.jwt.refreshSecret);
    });
  });
});
