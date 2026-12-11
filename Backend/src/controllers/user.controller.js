const mongoose = require('mongoose');
const User = require('../models/User');
const Workspace = require('../models/Workspace');
const auth = require('../services/auth.service');
const Role = require('../models/Role');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { sendSuccess } = require('../utils/apiResponse');
const { getPagination, buildPagination } = require('../utils/pagination');

const isSelf = (req) => String(req.user?._id) === String(req.params.id);
const workspaceId = (req) => req.user?.workspace?._id || req.user?.workspace || null;

// Only a SUPER_ADMIN may change, deactivate or delete ADMIN/SUPER_ADMIN accounts
// (users may still edit their own profile; self-deactivate/delete stay blocked).
const assertCanManageTarget = (req, target) => {
  const callerRole = String(req.user?.role?.name || '').toUpperCase();
  const targetRole = String(target?.role?.name || '').toUpperCase();
  if (['ADMIN', 'SUPER_ADMIN'].includes(targetRole) && callerRole !== 'SUPER_ADMIN' && !isSelf(req)) {
    throw new ApiError(403, 'You are not allowed to manage this user', 'USER_MANAGEMENT_DENIED');
  }
};

// Role ID as read during the permission check (works whether or not populated).
const roleIdOf = (doc) => (typeof doc.populated === 'function' && doc.populated('role')) || doc.role?._id || doc.role || null;
const conflict = () => new ApiError(409, 'User was changed by another request. Please reload and try again.', 'USER_CONFLICT');

const isActiveSuperAdmin = (doc) => String(doc?.role?.name || '').toUpperCase() === 'SUPER_ADMIN' && doc.isActive !== false;
const lastSuperAdmin = () => new ApiError(409, 'This change would leave the workspace without an active super administrator.', 'LAST_SUPER_ADMIN');

// Runs `write` only if another active SUPER_ADMIN remains in the workspace. The
// Workspace write makes concurrent guarded operations conflict on one document,
// so MongoDB commits one and retries the other against the committed state.
// No external side effects inside: the callback may be retried.
const withLastSuperAdminGuard = async (workspace, superAdminRoleId, write) => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      const lock = await Workspace.updateOne({ _id: workspace }, { $set: { updatedAt: new Date() } }, { session, timestamps: false });
      if (!lock.matchedCount) throw conflict();
      const active = await User.countDocuments({ workspace, role: superAdminRoleId, isActive: true }).session(session);
      if (active <= 1) throw lastSuperAdmin();
      result = await write(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
};

const assertAssignableRole = (req, roleDoc) => {
  if (!roleDoc?.isActive) throw new ApiError(400, 'Invalid role', 'INVALID_ROLE');
  const callerRole = String(req.user?.role?.name || '').toUpperCase();
  const targetRole = String(roleDoc.name || '').toUpperCase();
  if (['ADMIN', 'SUPER_ADMIN'].includes(targetRole) && callerRole !== 'SUPER_ADMIN') {
    throw new ApiError(403, 'Only a super administrator can assign this role', 'ROLE_ASSIGNMENT_DENIED');
  }
  const permissionCovers = (granted, required) => {
    const normalized = String(granted).toUpperCase();
    const target = String(required).toUpperCase();
    return normalized === '*' || normalized === target || (normalized.endsWith(':*') && target.startsWith(`${normalized.slice(0, -1)}`));
  };
  if (callerRole !== 'SUPER_ADMIN' && (roleDoc.permissions || []).some((permission) => String(permission).includes('*'))) {
    throw new ApiError(403, 'Only a super administrator can assign wildcard permissions', 'ROLE_ASSIGNMENT_DENIED');
  }
  const callerPermissions = new Set((req.user?.role?.permissions || []).map((permission) => String(permission).toUpperCase()));
  if (callerRole !== 'SUPER_ADMIN' && callerRole !== 'ADMIN' && !(roleDoc.permissions || []).every((permission) => [...callerPermissions].some((granted) => permissionCovers(granted, permission)))) {
    throw new ApiError(403, 'You cannot assign permissions you do not hold', 'ROLE_ASSIGNMENT_DENIED');
  }
};

exports.list = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const workspace = workspaceId(req);
  const filter = workspace ? { workspace } : { _id: { $exists: false } };

  if (req.query.search) {
    filter.$or = [
      { name: { $regex: req.query.search, $options: 'i' } },
      { email: { $regex: req.query.search, $options: 'i' } },
    ];
  }

  if (req.query.role) filter.role = req.query.role;
  if (req.query.isActive !== undefined) filter.isActive = req.query.isActive === 'true';

  const [items, total] = await Promise.all([
    User.find(filter).select('-password -refreshTokenHash').populate('role').sort({ createdAt: -1 }).skip(skip).limit(limit),
    User.countDocuments(filter),
  ]);

  sendSuccess(res, items, 'Users fetched successfully', 200, {
    pagination: buildPagination(page, limit, total),
  });
});

exports.create = asyncHandler(async (req, res) => {
  const { name, email, password, phone, role } = req.body;
  const workspace = workspaceId(req);
  if (!workspace) throw new ApiError(403, 'A workspace is required to manage users', 'WORKSPACE_REQUIRED');

  if (await User.exists({ email: email.toLowerCase(), workspace })) {
    throw new ApiError(409, 'Email already exists', 'EMAIL_EXISTS');
  }

  const roleDoc = await Role.findById(role);
  if (!roleDoc) throw new ApiError(400, 'Invalid role', 'INVALID_ROLE');
  assertAssignableRole(req, roleDoc);

  const user = await User.create({ name, email, password, phone, role, workspace });
  await user.populate('role');

  sendSuccess(res, user.toSafeJSON(), 'User created successfully', 201);
});

exports.getById = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id).select('-password -refreshTokenHash').populate('role');
  if (!user) throw new ApiError(404, 'User not found', 'USER_NOT_FOUND');
  sendSuccess(res, user, 'User fetched successfully');
});

exports.update = asyncHandler(async (req, res) => {
  const allowed = ['name', 'phone', 'avatar', 'role', 'isActive'];
  const payload = Object.fromEntries(Object.entries(req.body).filter(([key]) => allowed.includes(key)));

  if (payload.isActive === false && isSelf(req)) {
    throw new ApiError(400, 'You cannot deactivate your own account', 'SELF_DEACTIVATE');
  }

  if (!workspaceId(req)) throw new ApiError(403, 'A workspace is required to manage users', 'WORKSPACE_REQUIRED');
  const target = await User.findOne({ _id: req.params.id, workspace: workspaceId(req) }).select('role isActive').populate('role', 'name');
  if (!target) throw new ApiError(404, 'User not found', 'USER_NOT_FOUND');
  assertCanManageTarget(req, target);
  if (payload.role) {
    const role = await Role.findById(payload.role);
    if (!role) throw new ApiError(400, 'Invalid role', 'INVALID_ROLE');
    assertAssignableRole(req, role);
  }

  const writeUser = (session) => User.findOneAndUpdate({ _id: req.params.id, workspace: workspaceId(req), role: roleIdOf(target) }, payload, {
    new: true,
    runValidators: true,
    ...(session ? { session } : {}),
  }).select('-password -refreshTokenHash').populate('role');
  const removesSuperAdmin = isActiveSuperAdmin(target)
    && (payload.isActive === false || (payload.role !== undefined && String(payload.role) !== String(roleIdOf(target))));
  const user = removesSuperAdmin
    ? await withLastSuperAdminGuard(workspaceId(req), roleIdOf(target), async (session) => { const updated = await writeUser(session); if (!updated) throw conflict(); return updated; })
    : await writeUser();

  if (!user) throw conflict();

  if (payload.isActive === false) {
    await auth.revokeUserTokens(user._id);
  }

  sendSuccess(res, user, 'User updated successfully');
});

exports.remove = asyncHandler(async (req, res) => {
  if (isSelf(req)) {
    throw new ApiError(400, 'You cannot delete your own account', 'SELF_DELETE');
  }

  const workspace = workspaceId(req);
  if (!workspace) throw new ApiError(403, 'A workspace is required to manage users', 'WORKSPACE_REQUIRED');
  const user = await User.findOne({ _id: req.params.id, workspace }).populate('role', 'name');
  if (!user) throw new ApiError(404, 'User not found', 'USER_NOT_FOUND');
  assertCanManageTarget(req, user);

  const deleteUser = async (session) => {
    const { deletedCount } = await User.deleteOne({ _id: user._id, workspace, role: roleIdOf(user) }, session ? { session } : undefined);
    if (!deletedCount) throw conflict();
  };
  if (isActiveSuperAdmin(user)) await withLastSuperAdminGuard(workspace, roleIdOf(user), deleteUser);
  else await deleteUser();
  await auth.revokeUserTokens(user._id); // only after the delete (and any transaction) committed

  sendSuccess(res, null, 'User deleted successfully');
});
