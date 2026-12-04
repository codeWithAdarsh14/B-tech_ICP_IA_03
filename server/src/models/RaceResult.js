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
    roomId: { type: mongoose.Schema.Types.Mixed, default: null, index: true },
    roomCode: { type: String, default: null },
    playerName: { type: String, default: 'Player' },
    avatar: { type: String, default: null },
    isGuest: { type: Boolean, default: false },
    textId: { type: mongoose.Schema.Types.Mixed, default: null },
    passageKey: { type: String, default: null, index: true },
    placement: { type: Number, min: 1, default: null },
    score: { type: Number, min: 0, default: 0 },
    typedCharacters: { type: Number, min: 0, default: 0 },
    correctCharacters: { type: Number, min: 0, default: 0 },
    incorrectCharacters: { type: Number, min: 0, default: 0 },
    errorCount: { type: Number, min: 0, default: 0 },
    personalBests: {
      netWpm: { type: Boolean, default: false },
      rawWpm: { type: Boolean, default: false },
      accuracy: { type: Boolean, default: false },
      passageTime: { type: Boolean, default: false },
      score: { type: Boolean, default: false },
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
    flagReasons: { type: [String], default: [] },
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
    finishedAt: { type: Date, default: null },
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
