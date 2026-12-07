import mongoose from 'mongoose';

/**
 * Monthly sales revenue target for a Sales Agent or Closer (PKT YYYY-MM).
 * Target Achieved is computed from closed-sale revenue — never stored here.
 */
const salesTargetSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    role: {
      type: String,
      enum: ['sales_agent', 'closer'],
      required: true,
    },
    /** Asia/Karachi calendar month key: YYYY-MM */
    periodKey: {
      type: String,
      required: true,
      match: /^\d{4}-(0[1-9]|1[0-2])$/,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    assignedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

salesTargetSchema.index({ user: 1, periodKey: 1 }, { unique: true });
salesTargetSchema.index({ periodKey: 1, role: 1 });

export default mongoose.model('SalesTarget', salesTargetSchema);
