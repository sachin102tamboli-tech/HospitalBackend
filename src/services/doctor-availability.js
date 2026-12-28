import { Appointment } from '../models/appointment.js';
import { Doctor } from '../models/doctor.js';
import { DoctorSchedule } from '../models/doctor-schedule.js';
import { APPOINTMENT_RESERVATION_ACTIVE_STATUSES } from './appointment-workflow.js';
import { HttpError } from '../utils/http-error.js';
import { localDateTime, localTimeToUtc } from '../utils/domain.js';

export function parseAppointmentDate(dateText) {
  if (typeof dateText !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateText)) {
    throw new HttpError(400, 'date must use YYYY-MM-DD format');
  }
  const date = new Date(`${dateText}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dateText) {
    throw new HttpError(400, 'date is invalid');
  }
  return date;
}

export function generateScheduleSlots(schedule, dateText, now = new Date()) {
  const date = parseAppointmentDate(dateText);
  const effectiveFrom = schedule.effectiveFrom.toISOString().slice(0, 10);
  const effectiveTo = schedule.effectiveTo?.toISOString().slice(0, 10);
  if (
    date.getUTCDay() !== schedule.dayOfWeek ||
    dateText < effectiveFrom ||
    (effectiveTo && dateText > effectiveTo) ||
    schedule.unavailableDates.some((item) => item.toISOString().slice(0, 10) === dateText)
  ) {
    return [];
  }

  const [startHour, startMinute] = schedule.startTime.split(':').map(Number);
  const [endHour, endMinute] = schedule.endTime.split(':').map(Number);
  const start = startHour * 60 + startMinute;
  const end = endHour * 60 + endMinute;
  const slots = [];

  for (let minutes = start; minutes + schedule.slotDurationMinutes <= end; minutes += schedule.slotDurationMinutes) {
    const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    let startsAt;
    try {
      startsAt = localTimeToUtc(dateText, time, schedule.timeZone);
    } catch (error) {
      if (!(error instanceof HttpError) || error.message !== 'The selected local time does not exist in this timezone') {
        throw error;
      }
      continue;
    }
    if (startsAt > now) slots.push({ startsAt, time, capacity: schedule.capacity });
  }

  return slots;
}

export function findMatchingSchedule(schedules, startsAt, now = new Date()) {
  return schedules.find((schedule) => {
    const dateText = localDateTime(startsAt, schedule.timeZone).date;
    return generateScheduleSlots(schedule, dateText, now)
      .some((slot) => slot.startsAt.getTime() === startsAt.getTime());
  });
}

export async function getDoctorAvailability(doctorId, dateTexts, now = new Date()) {
  const dates = [...new Set(dateTexts)];
  const parsedDates = dates.map((dateText) => parseAppointmentDate(dateText));
  const doctor = await Doctor.findOne({ _id: doctorId, isActive: true }).select('_id');
  if (!doctor) throw new HttpError(404, 'Active doctor not found');
  if (!parsedDates.length) return [];

  const firstDate = new Date(`${dates.reduce((first, date) => date < first ? date : first)}T00:00:00.000Z`);
  const lastDate = new Date(`${dates.reduce((last, date) => date > last ? date : last)}T00:00:00.000Z`);
  const schedules = await DoctorSchedule.find({
    doctorId: doctor.id,
    effectiveFrom: { $lte: lastDate },
    $or: [{ effectiveTo: null }, { effectiveTo: { $gte: firstDate } }]
  }).sort({ dayOfWeek: 1, startTime: 1 });

  const slotsByDate = new Map(dates.map((dateText) => [dateText, []]));
  for (const dateText of dates) {
    const date = parseAppointmentDate(dateText);
    const schedulesForDate = schedules.filter((schedule) =>
      schedule.dayOfWeek === date.getUTCDay() &&
      dateText >= schedule.effectiveFrom.toISOString().slice(0, 10) &&
      (!schedule.effectiveTo || dateText <= schedule.effectiveTo.toISOString().slice(0, 10))
    );
    for (const schedule of schedulesForDate) {
      slotsByDate.get(dateText).push(...generateScheduleSlots(schedule, dateText, now));
    }
  }

  const candidateSlots = [...slotsByDate.values()].flat();
  if (!candidateSlots.length) {
    return dates.map((date) => ({ date, slots: [] }));
  }

  const startsAtValues = candidateSlots.map((slot) => slot.startsAt);
  const reservations = await Appointment.find({
    doctorId: doctor.id,
    startsAt: { $in: startsAtValues },
    status: { $in: APPOINTMENT_RESERVATION_ACTIVE_STATUSES }
  }).select('startsAt');
  const counts = new Map();
  for (const reservation of reservations) {
    const key = reservation.startsAt.toISOString();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return dates.map((date) => ({
    date,
    slots: slotsByDate.get(date)
      .map((slot) => ({
        startsAt: slot.startsAt,
        time: slot.time,
        capacity: slot.capacity,
        remaining: Math.max(0, slot.capacity - (counts.get(slot.startsAt.toISOString()) ?? 0))
      }))
      .filter((slot) => slot.remaining > 0)
      .sort((left, right) => left.startsAt - right.startsAt)
  }));
}
