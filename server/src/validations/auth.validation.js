const { z } = require('zod');
const { ROLES, REGISTERED_ROLES, ACCOUNT_STATUS } = require('../constants/auth.constants');
const { BadRequestError } = require('../utils/errors');

const USERNAME_REGEX = /^[a-zA-Z0-9_-]{3,24}$/;
const PASSWORD_LOWER_REGEX = /[a-z]/;
const PASSWORD_UPPER_REGEX = /[A-Z]/;
const PASSWORD_NUMBER_REGEX = /[0-9]/;

const usernameSchema = z
  .string({ required_error: 'Username is required' })
  .trim()
  .min(3, 'Username must be at least 3 characters')
  .max(24, 'Username must be at most 24 characters')
  .regex(
    USERNAME_REGEX,
    'Username can only contain letters, numbers, underscores, and hyphens'
  );

const emailSchema = z
  .string({ required_error: 'Email is required' })
  .trim()
  .toLowerCase()
  .email('Invalid email address format')
  .max(254, 'Email must be at most 254 characters');

const passwordSchema = z
  .string({ required_error: 'Password is required' })
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password must be at most 72 characters')
  .refine(
    (val) => PASSWORD_LOWER_REGEX.test(val),
    'Password must contain at least one lowercase letter'
  )
  .refine(
    (val) => PASSWORD_UPPER_REGEX.test(val),
    'Password must contain at least one uppercase letter'
  )
  .refine(
    (val) => PASSWORD_NUMBER_REGEX.test(val),
    'Password must contain at least one number'
  );

const avatarSchema = z
  .string()
  .trim()
  .max(512, 'Avatar URL/identifier must be at most 512 characters')
  .refine((val) => {
    if (!val) return true;
    if (/^[a-zA-Z0-9_-]{1,64}$/.test(val)) return true;
    try {
      const parsed = new URL(val);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Avatar must be a valid HTTP/HTTPS URL or safe preset identifier')
  .nullable()
  .optional();

const registerSchema = z
  .object({
    username: usernameSchema,
    email: emailSchema,
    password: passwordSchema,
    displayName: z.string().trim().max(50).optional(),
    avatar: avatarSchema,
    role: z.string().optional(),
    guestToken: z.string().trim().min(1).optional(),
  })
  .strict();

const loginSchema = z
  .object({
    email: emailSchema.optional(),
    username: z.string().trim().min(1).max(24).optional(),
    identifier: z.string().trim().min(1).max(254).optional(),
    password: z
      .string({ required_error: 'Password is required' })
      .min(1, 'Password is required')
      .max(128, 'Password is too long'),
  })
  .refine(
    (data) => Boolean(data.identifier || data.email || data.username),
    {
      message: 'Email or username is required',
      path: ['identifier'],
    }
  );

const logoutSchema = z
  .object({
    refreshToken: z.string().trim().min(1).optional(),
    allSessions: z.boolean().optional().default(false),
  })
  .optional()
  .default({});

const refreshSchema = z
  .object({
    refreshToken: z.string().trim().min(1).optional(),
  })
  .optional()
  .default({});

const guestSessionSchema = z
  .object({
    username: usernameSchema.optional(),
  })
  .optional()
  .default({});

const guestUpgradeSchema = z
  .object({
    username: usernameSchema,
    email: emailSchema,
    password: passwordSchema,
    avatar: avatarSchema,
  })
  .strict();

const forgotPasswordSchema = z.object({
  email: emailSchema,
});

const resetPasswordSchema = z
  .object({
    token: z
      .string({ required_error: 'Reset token is required' })
      .trim()
      .min(1, 'Reset token is required'),
    newPassword: passwordSchema.optional(),
    password: passwordSchema.optional(),
  })
  .refine((data) => Boolean(data.newPassword || data.password), {
    message: 'New password is required',
    path: ['newPassword'],
  })
  .transform((data) => ({
    token: data.token,
    newPassword: data.newPassword || data.password,
  }));

const changePasswordSchema = z
  .object({
    currentPassword: z
      .string({ required_error: 'Current password is required' })
      .min(1, 'Current password is required')
      .max(128, 'Password is too long'),
    newPassword: passwordSchema,
  })
  .refine((data) => data.currentPassword !== data.newPassword, {
    message: 'New password must be different from current password',
    path: ['newPassword'],
  });

const adminUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  role: z.enum(REGISTERED_ROLES).optional(),
  status: z.enum(Object.values(ACCOUNT_STATUS)).optional(),
  isBanned: z
    .enum(['true', 'false'])
    .transform((val) => val === 'true')
    .optional(),
  search: z.string().trim().max(100).optional(),
});

const adminBanUserSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Ban reason must be at least 3 characters')
    .max(500, 'Ban reason must be at most 500 characters')
    .optional()
    .default('Policy violation'),
});

const adminUpdateStatusSchema = z.object({
  status: z.enum([ACCOUNT_STATUS.ACTIVE, ACCOUNT_STATUS.SUSPENDED]),
  reason: z.string().trim().max(500).optional(),
});

const adminUpdateRoleSchema = z.object({
  role: z.enum([ROLES.RACER, ROLES.ADMIN]),
});

const objectIdParamSchema = z.object({
  userId: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{24}$/, 'Invalid user ID format'),
});

function validatePayload(schema, payload) {
  const result = schema.safeParse(payload);
  if (!result.success) {
    const formattedErrors = result.error.issues.map((issue) => ({
      field: issue.path.join('.') || 'body',
      message: issue.message,
    }));
    throw new BadRequestError(
      formattedErrors[0]?.message || 'Validation failed',
      'VALIDATION_ERROR',
      formattedErrors
    );
  }
  return result.data;
}

function validateRequest(schema, target = 'body') {
  return (req, _res, next) => {
    try {
      req[target] = validatePayload(schema, req[target]);
      next();
    } catch (err) {
      next(err);
    }
  };
}

module.exports = {
  usernameSchema,
  emailSchema,
  passwordSchema,
  registerSchema,
  loginSchema,
  logoutSchema,
  refreshSchema,
  guestSessionSchema,
  guestUpgradeSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  changePasswordSchema,
  adminUsersQuerySchema,
  adminBanUserSchema,
  adminUpdateStatusSchema,
  adminUpdateRoleSchema,
  objectIdParamSchema,
  validatePayload,
  validateRequest,
};
