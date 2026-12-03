const mongoose = require('mongoose');

const keyEventSchema = new mongoose.Schema(
  {
    k: {
      type: String,
      required: true,
      minlength: 1,
    },
    t: {
      type: Number,
      required: true,
      min: 0,
    },
  },
  { _id: false }
);

const keystrokeSchema = new mongoose.Schema(
  {
    raceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Race',
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    seq: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: 'Sequence number must be a non-negative integer.',
      },
    },
    keys: {
      type: [keyEventSchema],
      required: true,
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

keystrokeSchema.index({ raceId: 1, userId: 1, seq: 1 }, { unique: true });

module.exports = mongoose.model('Keystroke', keystrokeSchema);
