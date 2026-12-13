const mongoose = require('mongoose');
const { ROLES } = require('../utils/constants');

function stripSensitiveUserFields(_doc, ret) {
  delete ret.passwordHash;
  delete ret.__v;
  return ret;
}

/**
 * User model representing platform members (admins, developers, viewers).
 * Passwords are stored exclusively as hashes in `passwordHash`.
 */
const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters'],
      maxlength: [80, 'Name cannot exceed 80 characters'],
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        'Please provide a valid email address',
      ],
    },
    passwordHash: {
      type: String,
      required: [true, 'Password hash is required'],
      select: false,
    },
    role: {
      type: String,
      enum: {
        values: ROLES,
        message: 'Role must be one of: admin, developer, viewer',
      },
      default: 'viewer',
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: stripSensitiveUserFields,
    },
    toObject: {
      transform: stripSensitiveUserFields,
    },
  }
);

userSchema.index({ role: 1, isActive: 1 });

const User = mongoose.model('User', userSchema);

module.exports = User;
