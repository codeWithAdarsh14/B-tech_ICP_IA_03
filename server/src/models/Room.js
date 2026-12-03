const mongoose = require('mongoose');

const MAX_ROOM_RACERS = 8;

const roomRacerSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: true,
      trim: true,
    },
    username: {
      type: String,
      required: true,
      trim: true,
      maxlength: 64,
    },
    connected: {
      type: Boolean,
      default: true,
      required: true,
    },
    ready: {
      type: Boolean,
      default: false,
      required: true,
    },
    joinedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
  },
  { _id: false }
);

const roomSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
      minlength: 4,
      maxlength: 16,
    },
    hostId: {
      type: String,
      required: true,
      trim: true,
    },
    mode: {
      type: String,
      enum: ['public', 'private'],
      default: 'public',
      required: true,
    },
    status: {
      type: String,
      enum: ['waiting', 'ready', 'countdown', 'racing', 'finished'],
      default: 'waiting',
      required: true,
    },
    maxRacers: {
      type: Number,
      default: MAX_ROOM_RACERS,
      min: 2,
      max: MAX_ROOM_RACERS,
      required: true,
    },
    racers: {
      type: [roomRacerSchema],
      default: [],
      validate: {
        validator: (value) => Array.isArray(value) && value.length <= MAX_ROOM_RACERS,
        message: `A room cannot exceed ${MAX_ROOM_RACERS} racers.`,
      },
    },
    currentRaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Race',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

roomSchema.index({ mode: 1, status: 1 });

module.exports = mongoose.model('Room', roomSchema);
