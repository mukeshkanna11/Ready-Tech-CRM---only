'use strict';

const mongoose = require('mongoose');

const authSessionSchema = new mongoose.Schema(
  {
    // User owning this device session
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },

    // Random, unique session identifier
    sessionId: {
      type: String,
      required: true,
      unique: true,
      immutable: true,
      trim: true,
      maxlength: 128,
    },

    // SHA-256 hash only; never store raw refresh tokens
    refreshTokenHash: {
      type: String,
      required: true,
      select: false,
    },

    deviceType: {
      type: String,
      enum: ['web', 'mobile'],
      required: true,
      default: 'web',
    },

    deviceName: {
      type: String,
      trim: true,
      maxlength: 120,
      default: '',
    },

    lastUsedAt: {
      type: Date,
      default: Date.now,
    },

    expiresAt: {
      type: Date,
      required: true,
    },

    revokedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    strict: true,
  }
);

// Efficient active-session lookup and bulk revocation.
authSessionSchema.index({
  userId: 1,
  revokedAt: 1,
});

// Automatically remove expired session records.
// Application queries must still check expiresAt explicitly.
authSessionSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0 }
);

const AuthSession =
  mongoose.models.AuthSession ||
  mongoose.model('AuthSession', authSessionSchema);

module.exports = AuthSession;
