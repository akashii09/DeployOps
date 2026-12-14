const User = require('../models/User');

/**
 * Lists active Developer accounts for Admin incident-assignment pickers,
 * selecting only `_id`, `name`, and `email` sorted alphabetically.
 */
async function listActiveDevelopers() {
  let query = User.find({ role: 'developer', isActive: true });

  if (query && typeof query.select === 'function') {
    query = query.select('_id name email');
  }
  if (query && typeof query.sort === 'function') {
    query = query.sort({ name: 1, email: 1 });
  }
  if (query && typeof query.lean === 'function') {
    query = query.lean();
  }

  const developers = await query;

  return (Array.isArray(developers) ? developers : []).map((user) => ({
    id: user._id ? String(user._id) : undefined,
    name: user.name,
    email: user.email,
  }));
}

module.exports = {
  listActiveDevelopers,
};
