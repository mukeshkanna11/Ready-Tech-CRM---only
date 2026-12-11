'use strict';

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const User = require('../models/User');
const Role = require('../models/Role');
const AuthSession = require('../models/AuthSession');
const Workspace = require('../models/Workspace');

const env = require('../config/env');
const ApiError = require('../utils/ApiError');

// ======================================================
// AUTH CONSTANTS
// ======================================================

const DEFAULT_ROLE = 'USER';

const ACCESS_TOKEN_TYPE = 'access';
const REFRESH_TOKEN_TYPE = 'refresh';


// ======================================================
// EMAIL
// ======================================================

const normalizeEmail = (email) => {
  return String(email || '')
    .trim()
    .toLowerCase();
};


// ======================================================
// OBJECT ID
// ======================================================

const isValidObjectId = (id) => {
  return mongoose.Types.ObjectId.isValid(id);
};


// ======================================================
// TOKEN HASH
// ======================================================
//
// Raw refresh token is NEVER stored in database.
// Only SHA-256 hash is stored.
//
// ======================================================

const hashToken = (token) => {
  return crypto
    .createHash('sha256')
    .update(String(token))
    .digest('hex');
};


// ======================================================
// SAFE HASH COMPARISON
// ======================================================

const compareTokenHash = (
  incomingHash,
  storedHash
) => {
  if (!incomingHash || !storedHash) {
    return false;
  }

  const incomingBuffer =
    Buffer.from(incomingHash);

  const storedBuffer =
    Buffer.from(storedHash);

  if (
    incomingBuffer.length !==
    storedBuffer.length
  ) {
    return false;
  }

  return crypto.timingSafeEqual(
    incomingBuffer,
    storedBuffer
  );
};


// ======================================================
// ACCESS TOKEN
// ======================================================

const signAccessToken = (user, sessionId = null) => {
  if (!user?._id) {
    throw new ApiError(
      500,
      'Unable to create access token',
      'TOKEN_USER_INVALID'
    );
  }

  const roleName =
    typeof user.role === 'object'
      ? user.role?.name
      : user.role;

  return jwt.sign(
    {
      sub: user._id.toString(),

      role:
        roleName || DEFAULT_ROLE,

      type:
        ACCESS_TOKEN_TYPE,

      ...(sessionId ? { sid: sessionId } : {}),
    },

    env.jwtAccessSecret,

    {
      expiresIn:
        env.jwtAccessExpires,

      ...(env.jwtIssuer && {
        issuer: env.jwtIssuer,
      }),

      ...(env.jwtAudience && {
        audience: env.jwtAudience,
      }),
    }
  );
};


// ======================================================
// REFRESH TOKEN
// ======================================================

const signRefreshToken = (user, sessionId = null) => {
  if (!user?._id) {
    throw new ApiError(
      500,
      'Unable to create refresh token',
      'TOKEN_USER_INVALID'
    );
  }

  return jwt.sign(
    {
      sub: user._id.toString(),

      type:
        REFRESH_TOKEN_TYPE,

      jti:
        crypto
          .randomBytes(24)
          .toString('hex'),

      ...(sessionId ? { sid: sessionId } : {}),
    },

    env.jwtRefreshSecret,

    {
      expiresIn:
        env.jwtRefreshExpires,

      ...(env.jwtIssuer && {
        issuer: env.jwtIssuer,
      }),

      ...(env.jwtAudience && {
        audience: env.jwtAudience,
      }),
    }
  );
};


// ======================================================
// VERIFY REFRESH TOKEN
// ======================================================

const verifyRefreshToken = (
  token
) => {
  if (!token) {
    throw new ApiError(
      401,
      'Refresh token required',
      'REFRESH_REQUIRED'
    );
  }

  try {
    const payload =
      jwt.verify(
        token,
        env.jwtRefreshSecret,
        {
          ...(env.jwtIssuer && {
            issuer: env.jwtIssuer,
          }),

          ...(env.jwtAudience && {
            audience: env.jwtAudience,
          }),
        }
      );

    if (
      !payload ||
      typeof payload !== 'object'
    ) {
      throw new Error(
        'Invalid token payload'
      );
    }

    // ----------------------------------------------
    // Must be refresh token
    // ----------------------------------------------

    if (
      payload.type !==
      REFRESH_TOKEN_TYPE
    ) {
      throw new ApiError(
        401,
        'Invalid refresh token',
        'INVALID_REFRESH_TOKEN'
      );
    }

    // ----------------------------------------------
    // User ID required
    // ----------------------------------------------

    if (
      !payload.sub ||
      !isValidObjectId(
        payload.sub
      )
    ) {
      throw new ApiError(
        401,
        'Invalid refresh token',
        'INVALID_REFRESH_TOKEN'
      );
    }

    return payload;
  } catch (error) {
    if (
      error instanceof ApiError
    ) {
      throw error;
    }

    throw new ApiError(
      401,
      'Invalid or expired refresh token',
      'INVALID_REFRESH_TOKEN'
    );
  }
};


// ======================================================
// AUTH SESSION UTILITIES
// ======================================================

const createSessionId = () => {
  return crypto.randomBytes(24).toString('hex');
};

const getRefreshTokenExpiry = (token) => {
  const payload = jwt.decode(token);

  if (!payload || !Number.isFinite(payload.exp)) {
    throw new ApiError(
      500,
      'Unable to determine refresh token expiry',
      'TOKEN_EXPIRY_INVALID'
    );
  }

  return new Date(payload.exp * 1000);
};

const normalizeDeviceName = (value) => {
  return String(value || '')
    .trim()
    .slice(0, 120);
};


// ======================================================
// GET DEFAULT ROLE
// ======================================================

const createSessionTokens = async (
  user,
  deviceType = 'web',
  deviceName = ''
) => {
  if (!['web', 'mobile'].includes(deviceType)) {
    throw new ApiError(400, 'Invalid device type', 'INVALID_DEVICE_TYPE');
  }

  const sessionId = createSessionId();
  const accessToken = signAccessToken(user, sessionId);
  const refreshToken = signRefreshToken(user, sessionId);

  const session = await AuthSession.create({
    userId: user._id,
    sessionId,
    refreshTokenHash: hashToken(refreshToken),
    deviceType,
    deviceName: normalizeDeviceName(deviceName),
    lastUsedAt: new Date(),
    expiresAt: getRefreshTokenExpiry(refreshToken),
  });

  return {
    accessToken,
    refreshToken,
    session: {
      id: session.sessionId,
      deviceType: session.deviceType,
      deviceName: session.deviceName,
      expiresAt: session.expiresAt,
    },
  };
};


const getDefaultRole = async () => {
  const role =
    await Role.findOne({
      name: DEFAULT_ROLE,
    });

  if (!role) {
    throw new ApiError(
      500,
      'Default user role is not configured',
      'ROLE_NOT_CONFIGURED'
    );
  }

  return role;
};


// ======================================================
// POPULATE USER ROLE
// ======================================================

const populateUserRole = async (
  user
) => {
  if (!user) {
    return user;
  }

  await user.populate({
    path: 'role',
    select:
      'name permissions',
  });

  return user;
};


// ======================================================
// REGISTER
// ======================================================
//
// Public registration always creates USER.
//
// Never trust roleName from frontend.
//
// ======================================================

const register = async ({
  name,
  email,
  password,
  phone,
}) => {
  const normalizedEmail = normalizeEmail(email);

  const existingUser = await User.findOne({
    email: normalizedEmail,
  }).select('_id').lean();

  if (existingUser) {
    throw new ApiError(409, 'Email already registered', 'EMAIL_EXISTS');
  }

  const role = await getDefaultRole();
  const displayName = String(name).trim();
  const workspace = await Workspace.create({
    name: `${displayName}'s Workspace`.slice(0, 150),
  });

  let user;
  try {
    user = await User.create({
      name: displayName,
      email: normalizedEmail,
      password,
      ...(phone ? { phone: String(phone).trim() } : {}),
      role: role._id,
      workspace: workspace._id,
      isActive: true,
    });
    await Workspace.updateOne({ _id: workspace._id }, { $set: { owner: user._id } });
  } catch (error) {
    if (user?._id) await User.deleteOne({ _id: user._id }).catch(() => {});
    await Workspace.deleteOne({ _id: workspace._id }).catch(() => {});
    throw error;
  }

  await populateUserRole(user);

  const tokens = await createSessionTokens(user, 'web');

  user.lastLoginAt = new Date();
  await user.save({ validateBeforeSave: false });

  return {
    user: user.toSafeJSON(),
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    session: tokens.session,
  };
};


// ======================================================
// LOGIN
// ======================================================

const login = async (
  { email, password },
  { deviceType = 'web', deviceName = '' } = {}
) => {
  const normalizedEmail = normalizeEmail(email);

  const user = await User.findOne({
    email: normalizedEmail,
  })
    .select('+password')
    .populate({
      path: 'role',
      select: 'name permissions',
    });

  if (!user) {
    throw new ApiError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
  }

  if (!user.isActive) {
    throw new ApiError(
      403,
      'Your account is inactive. Please contact an administrator.',
      'ACCOUNT_INACTIVE'
    );
  }

  if (!user.role) {
    throw new ApiError(403, 'User role is not configured', 'ROLE_NOT_CONFIGURED');
  }

  const validPassword = await user.comparePassword(password);

  if (!validPassword) {
    throw new ApiError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const tokens = await createSessionTokens(user, deviceType, deviceName);

  user.lastLoginAt = new Date();
  await user.save({ validateBeforeSave: false });

  return {
    user: user.toSafeJSON(),
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    session: tokens.session,
  };
};


// ======================================================
// REFRESH TOKEN
// ======================================================
//
// Refresh-token rotation.
//
// Old token:
//   valid → new token generated
//
// Reused/old token:
//   rejected
//
// ======================================================

const refresh = async (token) => {
  const payload = verifyRefreshToken(token);

  const user = await User.findById(payload.sub)
    .select('+refreshTokenHash')
    .populate({
      path: 'role',
      select: 'name permissions',
    });

  if (!user) {
    throw new ApiError(401, 'Refresh token is no longer valid', 'REFRESH_REVOKED');
  }

  if (!user.isActive) {
    throw new ApiError(403, 'User account is inactive', 'ACCOUNT_INACTIVE');
  }

  if (!user.role) {
    throw new ApiError(403, 'User role is not configured', 'ROLE_NOT_CONFIGURED');
  }

  const incomingHash = hashToken(token);
  const now = new Date();

  if (payload.sid) {
    const session = await AuthSession.findOne({
      sessionId: payload.sid,
      userId: user._id,
      revokedAt: null,
      expiresAt: { $gt: now },
    }).select('+refreshTokenHash');

    if (!session || !compareTokenHash(incomingHash, session.refreshTokenHash)) {
      throw new ApiError(401, 'Refresh token is no longer valid', 'REFRESH_REVOKED');
    }

    const accessToken = signAccessToken(user, session.sessionId);
    const refreshToken = signRefreshToken(user, session.sessionId);

    const rotation = await AuthSession.updateOne(
      {
        _id: session._id,
        sessionId: session.sessionId,
        userId: user._id,
        refreshTokenHash: incomingHash,
        revokedAt: null,
        expiresAt: { $gt: now },
      },
      {
        $set: {
          refreshTokenHash: hashToken(refreshToken),
          lastUsedAt: now,
          expiresAt: getRefreshTokenExpiry(refreshToken),
        },
      }
    );

    if ((rotation.modifiedCount ?? rotation.nModified ?? 0) !== 1) {
      throw new ApiError(
        401,
        'Refresh token has already been used or revoked',
        'REFRESH_REVOKED'
      );
    }

    return {
      accessToken,
      refreshToken,
      session: {
        id: session.sessionId,
        deviceType: session.deviceType,
        deviceName: session.deviceName,
        expiresAt: getRefreshTokenExpiry(refreshToken),
      },
    };
  }

  // Migrate a valid legacy refresh token into a web session.
  if (
    !user.refreshTokenHash ||
    !compareTokenHash(incomingHash, user.refreshTokenHash)
  ) {
    throw new ApiError(401, 'Refresh token is no longer valid', 'REFRESH_REVOKED');
  }

  const previousHash = user.refreshTokenHash;
  const tokens = await createSessionTokens(user, 'web');

  const migration = await User.updateOne(
    {
      _id: user._id,
      refreshTokenHash: previousHash,
    },
    {
      $unset: { refreshTokenHash: 1 },
    }
  );

  if ((migration.modifiedCount ?? migration.nModified ?? 0) !== 1) {
    await AuthSession.updateOne(
      { sessionId: tokens.session.id, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );

    throw new ApiError(
      401,
      'Refresh token has already been used or revoked',
      'REFRESH_REVOKED'
    );
  }

  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    session: tokens.session,
  };
};


// ======================================================
// LOGOUT
// ======================================================
//
// Current refresh token is revoked.
//
// ======================================================

const logout = async (
  userId,
  sessionId = null
) => {
  if (!isValidObjectId(userId)) {
    throw new ApiError(400, 'Invalid user ID', 'INVALID_USER_ID');
  }

  if (sessionId) {
    await AuthSession.updateOne(
      {
        userId,
        sessionId,
        revokedAt: null,
      },
      {
        $set: { revokedAt: new Date() },
      }
    );
  } else {
    // Compatibility for legacy access tokens without a session ID.
    await User.findByIdAndUpdate(userId, {
      $unset: { refreshTokenHash: 1 },
    });
  }

  return { success: true };
};


// ======================================================
// LOGOUT ALL DEVICES
// ======================================================
//
// Since the current User model stores one refresh
// token hash, removing it invalidates all sessions.
//
// ======================================================

const logoutAll = async (userId) => {
  if (!isValidObjectId(userId)) {
    throw new ApiError(400, 'Invalid user ID', 'INVALID_USER_ID');
  }

  const revokedAt = new Date();

  await Promise.all([
    AuthSession.updateMany(
      { userId, revokedAt: null },
      { $set: { revokedAt } }
    ),
    User.findByIdAndUpdate(userId, {
      $unset: { refreshTokenHash: 1 },
    }),
  ]);

  return { success: true };
};


// ======================================================
// REVOKE USER TOKENS
// ======================================================
//
// Internal reusable function.
//
// Useful for:
// - Password change
// - Password reset
// - Admin deactivate
// - Security action
//
// ======================================================

const revokeUserTokens = async (userId) => {
  if (!isValidObjectId(userId)) {
    throw new ApiError(400, 'Invalid user ID', 'INVALID_USER_ID');
  }

  const revokedAt = new Date();

  await Promise.all([
    AuthSession.updateMany(
      { userId, revokedAt: null },
      { $set: { revokedAt } }
    ),
    User.findByIdAndUpdate(userId, {
      $unset: { refreshTokenHash: 1 },
    }),
  ]);

  return true;
};


// ======================================================
// GET AUTH USER
// ======================================================
//
// Useful for:
// GET /api/auth/me
//
// ======================================================

const getAuthUser = async (
  userId
) => {
  if (
    !isValidObjectId(userId)
  ) {
    throw new ApiError(
      400,
      'Invalid user ID',
      'INVALID_USER_ID'
    );
  }

  const user =
    await User.findById(
      userId
    ).populate({
      path: 'role',
      select:
        'name permissions',
    });

  if (!user) {
    throw new ApiError(
      404,
      'User not found',
      'USER_NOT_FOUND'
    );
  }

  if (!user.isActive) {
    throw new ApiError(
      403,
      'User account is inactive',
      'ACCOUNT_INACTIVE'
    );
  }

  return user.toSafeJSON();
};


// ======================================================
// CHANGE PASSWORD
// ======================================================
//
// Password comparison should normally be handled
// through User.comparePassword().
//
// After password change:
// all existing refresh tokens are revoked.
//
// ======================================================

const changePassword = async (
  userId,
  currentPassword,
  newPassword
) => {
  if (
    !isValidObjectId(userId)
  ) {
    throw new ApiError(
      400,
      'Invalid user ID',
      'INVALID_USER_ID'
    );
  }

  const user =
    await User.findById(
      userId
    ).select('+password');

  if (!user) {
    throw new ApiError(
      404,
      'User not found',
      'USER_NOT_FOUND'
    );
  }

  if (!user.isActive) {
    throw new ApiError(
      403,
      'User account is inactive',
      'ACCOUNT_INACTIVE'
    );
  }

  // ----------------------------------------------
  // Current password
  // ----------------------------------------------

  const valid =
    await user.comparePassword(
      currentPassword
    );

  if (!valid) {
    throw new ApiError(
      401,
      'Current password is incorrect',
      'INVALID_CURRENT_PASSWORD'
    );
  }

  // ----------------------------------------------
  // Prevent same password
  // ----------------------------------------------

  const samePassword =
    await user.comparePassword(
      newPassword
    );

  if (samePassword) {
    throw new ApiError(
      400,
      'New password must be different from current password',
      'PASSWORD_UNCHANGED'
    );
  }

  // ----------------------------------------------
  // Update password
  // ----------------------------------------------

  user.password =
    newPassword;

  // ----------------------------------------------
  // Revoke existing sessions
  // ----------------------------------------------

  await user.save();

  // Revoke every device session after password change.
  await revokeUserTokens(userId);

  return {
    success: true,
    message:
      'Password changed successfully',
  };
};


// ======================================================
// ADMIN FORCE LOGOUT
// ======================================================

const forceLogout = async (
  userId
) => {
  return revokeUserTokens(
    userId
  );
};


// ======================================================
// EXPORT
// ======================================================

module.exports = {
  // Authentication
  register,
  login,
  refresh,
  logout,

  // Session management
  logoutAll,
  revokeUserTokens,
  forceLogout,

  // User
  getAuthUser,
  changePassword,

  // Tokens
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,

  // Utilities
  hashToken,
  normalizeEmail,
};
