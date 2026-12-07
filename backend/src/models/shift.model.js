import mongoose from 'mongoose';

const timePattern = /^([01]\d|2[0-3]):([0-5]\d)$/;

const weekendDaysValidator = {
  validator(days) {
    if (!Array.isArray(days)) return false;
    return days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  },
  message: 'weekendDays entries must be integers between 0 and 6',
};

const departmentWindowSchema = new mongoose.Schema(
  {
    startTime: {
      type: String,
      required: true,
      match: [timePattern, 'startTime must be in HH:mm format (00:00–23:59)'],
    },
    endTime: {
      type: String,
      required: true,
      match: [timePattern, 'endTime must be in HH:mm format (00:00–23:59)'],
    },
    weekendDays: {
      type: [Number],
      default: [6, 0],
      validate: weekendDaysValidator,
    },
  },
  { _id: false }
);

const shiftSchema = new mongoose.Schema(
  {
    /**
     * Legacy top-level mirrors of the Sales window (kept for older clients).
     * Prefer `sales` / `tech` nested windows.
     */
    startTime: {
      type: String,
      required: true,
      default: '19:00',
      match: [timePattern, 'startTime must be in HH:mm format (00:00–23:59)'],
    },
    endTime: {
      type: String,
      required: true,
      default: '04:00',
      match: [timePattern, 'endTime must be in HH:mm format (00:00–23:59)'],
    },
    timezone: {
      type: String,
      required: true,
      default: 'Asia/Karachi',
      immutable: true,
    },
    weekendDays: {
      type: [Number],
      default: [6, 0],
      validate: weekendDaysValidator,
    },
    /** Sales Agents, Closers, CST Managers */
    sales: {
      type: departmentWindowSchema,
      default: () => ({
        startTime: '19:00',
        endTime: '04:00',
        weekendDays: [6, 0],
      }),
    },
    /** Tech Head + Tech Team (Developer, SEO, Content, Graphics, SMM, Intern) */
    tech: {
      type: departmentWindowSchema,
      default: () => ({
        startTime: '18:00',
        endTime: '03:00',
        weekendDays: [6, 0],
      }),
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

export default mongoose.model('Shift', shiftSchema);
