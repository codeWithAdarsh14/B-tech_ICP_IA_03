const mongoose = require('mongoose');

const flagSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
      index: true,
    },
    raceId: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    raceResultId: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    reason: {
      type: String,
      required: true,
      trim: true,
    },
    severity: {
      type: String,
      enum: ['low', 'medium', 'high', 'critical'],
      default: 'medium',
    },
    status: {
      type: String,
      enum: ['pending', 'resolved', 'dismissed'],
      default: 'pending',
      index: true,
    },
    details: {
      type: String,
      default: '',
    },
    metrics: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    reviewedBy: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    resolutionNote: {
      type: String,
      default: null,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
    strict: false,
    versionKey: false,
  }
);

flagSchema.index({ status: 1, severity: 1, createdAt: -1 });

module.exports = mongoose.models.Flag || mongoose.model('Flag', flagSchema);
