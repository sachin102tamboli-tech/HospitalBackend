import mongoose from 'mongoose';

export const APPOINTMENT_STATUSES = [
  'booked',
  'confirmed',
  'checked_in',
  'in_consultation',
  'completed',
  'cancelled',
  'rescheduled',
  'no_show'
];

const appointmentSchema = new mongoose.Schema(
  {
    patientId: { type: mongoose.Schema.Types.ObjectId, ref: 'Patient', required: true, index: true },
    doctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'Doctor', required: true, index: true },
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    startsAt: { type: Date, required: true },
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    status: { type: String, enum: APPOINTMENT_STATUSES, default: 'booked' },
    reservationKey: { type: String, default: undefined },
    rescheduledFrom: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', default: null },
    rescheduledTo: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

appointmentSchema.index(
  { reservationKey: 1 },
  { unique: true, partialFilterExpression: { reservationKey: { $type: 'string' } } }
);
appointmentSchema.index({ startsAt: 1, status: 1 });

export const Appointment = mongoose.model('Appointment', appointmentSchema);
