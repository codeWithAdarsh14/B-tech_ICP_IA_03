const mongoose = require('mongoose');

const RACE_DURATION_LIMIT_SECONDS = 120;

const raceResultSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: true,
      trim: true,
    },
    netWpm: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    grossWpm: {
      type: Number,
      required: true,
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
    placement: {
      type: Number,
      min: 1,
      default: null,
    },
    playerName: { type: String, default: 'Player' },
    isGuest: { type: Boolean, default: false },
    avatar: { type: String, default: null },
    score: { type: Number, min: 0, default: 0 },
    typedCharacters: { type: Number, min: 0, default: 0 },
    wordsCompleted: { type: Number, min: 0, default: 0 },
    correctCharacters: { type: Number, min: 0, default: 0 },
    incorrectCharacters: { type: Number, min: 0, default: 0 },
    errorCount: { type: Number, min: 0, default: 0 },
    durationMs: { type: Number, min: 0, default: 0 },
    status: { type: String, enum: ['completed', 'abandoned'], default: 'completed' },
    finishedAt: {
      type: Date,
      default: null,
    },
    isFlagged: {
      type: Boolean,
      required: true,
      default: false,
    },
    suspiciousScore: {
      type: Number,
      min: 0,
      default: 0,
    },
    flagReasons: {
      type: [String],
      default: [],
    },
  },
  { _id: false }
);

const raceSchema = new mongoose.Schema(
  {
    roomId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Room',
      required: true,
      index: true,
    },
    textId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    targetText: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
    },
    status: {
      type: String,
      enum: ['countdown', 'racing', 'finished', 'cancelled'],
      default: 'countdown',
      required: true,
      index: true,
    },
    startedAt: {
      type: Date,
      default: null,
    },
    endedAt: {
      type: Date,
      default: null,
    },
    durationLimitSeconds: {
      type: Number,
      required: true,
      default: RACE_DURATION_LIMIT_SECONDS,
      min: 1,
      max: RACE_DURATION_LIMIT_SECONDS,
    },
    results: {
      type: [raceResultSchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

raceSchema.index({ 'results.userId': 1, createdAt: -1 });

module.exports = mongoose.model('Race', raceSchema);
