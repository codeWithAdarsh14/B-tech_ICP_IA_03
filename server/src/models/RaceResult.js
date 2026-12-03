const mongoose = require('mongoose');

const raceResultSchema = new mongoose.Schema(
  {
    raceId: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
      index: true,
    },
    wpm: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    rawWpm: {
      type: Number,
      min: 0,
      default: 0,
    },
    accuracy: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
      default: 0,
    },
    wordsTyped: {
      type: Number,
      min: 0,
      default: 0,
    },
    charactersTyped: {
      type: Number,
      min: 0,
      default: 0,
    },
    durationMs: {
      type: Number,
      min: 0,
      default: 0,
    },
    status: {
      type: String,
      enum: ['completed', 'abandoned'],
      default: 'completed',
    },
    completed: {
      type: Boolean,
      default: true,
    },
    isFlagged: {
      type: Boolean,
      default: false,
    },
    disqualified: {
      type: Boolean,
      default: false,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
    completedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
    strict: false,
    versionKey: false,
  }
);

raceResultSchema.index({ completedAt: -1, wpm: -1 });
raceResultSchema.index({ userId: 1, completedAt: -1 });
// One durable result per player and race; legacy documents without an ObjectId raceId are excluded.
raceResultSchema.index(
  { raceId: 1, userId: 1 },
  {
    unique: true,
    partialFilterExpression: { raceId: { $type: 'objectId' } },
  }
);

module.exports =
  mongoose.models.RaceResult || mongoose.model('RaceResult', raceResultSchema);
