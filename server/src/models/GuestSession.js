const mongoose = require('mongoose');
const { ROLES } = require('../constants/auth.constants');

const guestSessionSchema = new mongoose.Schema(
  {
    guestId: {
      type: String,
      required: true,
      trim: true,
    },
    username: {
      type: String,
      required: true,
      trim: true,
      minlength: [3, 'Guest username must be at least 3 characters'],
      maxlength: [24, 'Guest username must be at most 24 characters'],
    },
    role: {
      type: String,
      enum: [ROLES.GUEST],
      default: ROLES.GUEST,
      immutable: true,
      required: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      required: true,
    },
    isBanned: {
      type: Boolean,
      default: false,
      required: true,
    },
    upgradedToUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    upgradedAt: {
      type: Date,
      default: null,
    },
    ipAddress: {
      type: String,
      default: null,
      select: false,
    },
    userAgent: {
      type: String,
      default: null,
      select: false,
    },
    lastActiveAt: {
      type: Date,
      default: Date.now,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

guestSessionSchema.index({ guestId: 1 }, { unique: true });
guestSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
guestSessionSchema.index({ upgradedToUserId: 1 }, { sparse: true });

guestSessionSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this.guestId,
    guestId: this.guestId,
    username: this.username,
    role: this.role,
    isGuest: true,
    isActive: this.isActive,
    isBanned: this.isBanned,
    expiresAt: this.expiresAt,
    createdAt: this.createdAt,
  };
};

const GuestSession = mongoose.model('GuestSession', guestSessionSchema);

module.exports = GuestSession;
