import mongoose from 'mongoose';
import { HttpError } from './http-error.js';

export function assertObjectId(value, label = 'ID') {
  if (!mongoose.isValidObjectId(value)) {
    throw new HttpError(400, `${label} must be a valid ID`);
  }
}

export function formatPatient(patient) {
  if (!patient) return null;
  const [firstName = '', ...lastName] = patient.name.split(/\s+/);
  return {
    _id: patient.id,
    patientId: patient.patientNumber,
    firstName,
    lastName: lastName.join(' '),
    phone: patient.mobile,
    mobile: patient.mobile
  };
}

export function formatDoctor(doctor) {
  if (!doctor) return null;
  return {
    _id: doctor.id,
    name: doctor.userId?.name ?? '',
    specialization: doctor.specialty,
    departmentId: doctor.departmentId
  };
}

export function formatVisit(visit) {
  if (!visit) return null;
  return {
    _id: visit.id,
    patient: formatPatient(visit.patientId),
    doctor: visit.doctorId?.userId
      ? { _id: visit.doctorId.id, name: visit.doctorId.userId.name }
      : null,
    appointment: visit.appointmentId?.id ?? visit.appointmentId ?? undefined,
    visitDate: visit.visitDate,
    diagnosis: visit.diagnosis,
    symptoms: visit.symptoms,
    treatment: visit.treatmentPlan,
    followUpDate: visit.followUpDate,
    notes: visit.medicalHistorySummary,
    status: visit.status,
    vitals: visit.vitals,
    findings: visit.findings,
    diagnosisStatus: visit.diagnosisStatus
  };
}

export function money(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function localDateTime(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`
  };
}

export function localTimeToUtc(dateText, timeText, timeZone) {
  const [year, month, day] = dateText.split('-').map(Number);
  const [hour, minute] = timeText.split(':').map(Number);
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  const approximate = new Date(localAsUtc);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(approximate);
  const values = Object.fromEntries(parts.map((part) => [part.type, Number(part.value)]));
  const representedAsUtc = Date.UTC(
    values.year,
    values.month - 1,
    values.day,
    values.hour,
    values.minute
  );
  const instant = new Date(localAsUtc - (representedAsUtc - localAsUtc));
  const verified = localDateTime(instant, timeZone);
  if (verified.date !== dateText || verified.time !== timeText) {
    throw new HttpError(400, 'The selected local time does not exist in this timezone');
  }
  return instant;
}
