const mongoose = require('mongoose');
const {
  ROLES,
  REGISTERED_ROLES,
  ACCOUNT_STATUS,
} = require('../constants/auth.constants');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_REGEX = /^[a-zA-Z0-9_-]{3,24}$/;

const userSchema = new mongoose.Schema(
  {
    username: {
      type: String,
      required: [true, 'Username is required'],
      trim: true,
      minlength: [3, 'Username must be at least 3 characters'],
      maxlength: [24, 'Username must be at most 24 characters'],
      validate: {
        validator: (value) => USERNAME_REGEX.test(value),
        message:
          'Username can only contain letters, numbers, underscores, and hyphens',
      },
    },
    usernameLower: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      select: false,
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      lowercase: true,
      trim: true,
      maxlength: [254, 'Email is too long'],
      validate: {
        validator: (value) => EMAIL_REGEX.test(value),
        message: 'Invalid email address format',
      },
    },
    passwordHash: {
      type: String,
      required: [true, 'Password hash is required'],
      select: false,
    },
    role: {
      type: String,
      enum: {
        values: REGISTERED_ROLES,
        message: 'Role must be either RACER or ADMIN',
      },
      default: ROLES.RACER,
      required: true,
    },
    avatar: {
      type: String,
      default: null,
      trim: true,
      maxlength: [512, 'Avatar URL/identifier is too long'],
    },
    status: {
      type: String,
      enum: {
        values: Object.values(ACCOUNT_STATUS),
        message: 'Invalid account status',
      },
      default: ACCOUNT_STATUS.ACTIVE,
      required: true,
    },
    isBanned: {
      type: Boolean,
      default: false,
      required: true,
    },
    banReason: {
      type: String,
      default: null,
      maxlength: [500, 'Ban reason is too long'],
      select: false,
    },
    bannedAt: {
      type: Date,
      default: null,
    },
    bannedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    tokenVersion: {
      type: Number,
      default: 0,
      min: 0,
      select: false,
    },
    passwordChangedAt: {
      type: Date,
      default: null,
    },
    passwordResetTokenHash: {
      type: String,
      default: null,
      select: false,
    },
    passwordResetExpiresAt: {
      type: Date,
      default: null,
      select: false,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ usernameLower: 1 }, { unique: true });
userSchema.index({ role: 1, status: 1, isBanned: 1 });
userSchema.index({ passwordResetTokenHash: 1 }, { sparse: true });
userSchema.index({ createdAt: -1 });

userSchema.pre('validate', function syncDerivedFields(next) {
  if (this.username) {
    this.usernameLower = this.username.toLowerCase();
  }
  if (this.email) {
    this.email = this.email.toLowerCase().trim();
  }
  if (this.isBanned && this.status === ACCOUNT_STATUS.ACTIVE) {
    this.status = ACCOUNT_STATUS.BANNED;
  }
  if (this.status === ACCOUNT_STATUS.BANNED && !this.isBanned) {
    this.isBanned = true;
  }
  next();
});

function sanitizeUserDoc(_doc, ret) {
  ret.id = ret._id ? ret._id.toString() : ret.id;
  delete ret._id;
  delete ret.passwordHash;
  delete ret.passwordResetTokenHash;
  delete ret.passwordResetExpiresAt;
  delete ret.tokenVersion;
  delete ret.usernameLower;
  delete ret.banReason;
  return ret;
}

userSchema.set('toJSON', {
  virtuals: false,
  transform: sanitizeUserDoc,
});

userSchema.set('toObject', {
  virtuals: false,
  transform: sanitizeUserDoc,
});

userSchema.methods.toSafeJSON = function toSafeJSON({ includeAdminFields = false } = {}) {
  const base = {
    id: this._id.toString(),
    username: this.username,
    email: this.email,
    role: this.role,
    avatar: this.avatar,
    status: this.status,
    isBanned: this.isBanned,
    lastLoginAt: this.lastLoginAt,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };

  if (includeAdminFields) {
    base.bannedAt = this.bannedAt;
    base.bannedBy = this.bannedBy ? this.bannedBy.toString() : null;
    base.banReason = this.banReason || null;
  }

  return base;
};

userSchema.methods.checkAccountAccess = function checkAccountAccess() {
  if (this.isBanned || this.status === ACCOUNT_STATUS.BANNED) {
    return {
      allowed: false,
      code: 'ACCOUNT_BANNED',
      message: 'This account has been banned.',
    };
  }

  if (this.status === ACCOUNT_STATUS.SUSPENDED) {
    return {
      allowed: false,
      code: 'ACCOUNT_SUSPENDED',
      message: 'This account is currently suspended.',
    };
  }

  if (this.status !== ACCOUNT_STATUS.ACTIVE) {
    return {
      allowed: false,
      code: 'ACCOUNT_INACTIVE',
      message: 'This account is not active.',
    };
  }

  return { allowed: true };
};

const User = mongoose.model('User', userSchema);

module.exports = User;
