import mongoose from 'mongoose';

const doctorScheduleSchema = new mongoose.Schema(
  {
    doctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true },
    dayOfWeek: { type: Number, min: 0, max: 6, required: true },
    startTime: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/, required: true },
    endTime: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/, required: true },
    timeZone: { type: String, required: true, maxlength: 80 },
    slotDurationMinutes: { type: Number, min: 5, max: 240, required: true },
    capacity: { type: Number, min: 1, max: 100, default: 1 },
    effectiveFrom: { type: Date, required: true },
    effectiveTo: { type: Date, default: null },
    unavailableDates: [{ type: Date }]
  },
  { timestamps: true }
);

doctorScheduleSchema.index(
  { doctorId: 1, dayOfWeek: 1, startTime: 1 },
  { unique: true }
);

export const DoctorSchedule = mongoose.model('DoctorSchedule', doctorScheduleSchema);
