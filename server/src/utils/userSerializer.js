/**
 * Safe user-response DTO serializer for future API controllers.
 * Works with both Mongoose User documents and plain lean objects,
 * returning only non-sensitive fields (`passwordHash` and `__v` are excluded).
 */
function serializeUser(user) {
  if (!user) {
    return null;
  }

  const plain = typeof user.toObject === 'function' ? user.toObject() : user;

  return {
    id: plain._id ? String(plain._id) : undefined,
    name: plain.name,
    email: plain.email,
    role: plain.role,
    isActive: plain.isActive,
    lastLoginAt: plain.lastLoginAt ?? null,
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
}

module.exports = {
  serializeUser,
};
