const mongoose = require('mongoose');

const deletionRequestSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    lowercase: true,
    trim: true
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  reason: {
    type: String,
    default: 'not_specified'
  },
  status: {
    type: String,
    enum: ['pending', 'processed', 'rejected'],
    default: 'pending'
  },
  processedAt: {
    type: Date,
    default: null
  },
  ip: {
    type: String
  }
}, {
  timestamps: true
});

module.exports = mongoose.model('DeletionRequest', deletionRequestSchema);
