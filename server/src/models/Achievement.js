'use strict';

const mongoose = require('mongoose');

const achievementSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  key: { type: String, required: true },
  unlockedAt: { type: Date, default: Date.now },
  raceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Race', default: null },
}, { timestamps: true, versionKey: false });

achievementSchema.index({ userId: 1, key: 1 }, { unique: true });

module.exports = mongoose.models.Achievement || mongoose.model('Achievement', achievementSchema);
