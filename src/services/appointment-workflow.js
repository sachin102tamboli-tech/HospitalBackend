const transitions = {
  booked: ['confirmed', 'checked_in', 'cancelled', 'rescheduled', 'no_show'],
  confirmed: ['checked_in', 'cancelled', 'rescheduled', 'no_show'],
  checked_in: ['in_consultation', 'cancelled'],
  in_consultation: ['completed'],
  completed: [],
  cancelled: [],
  rescheduled: [],
  no_show: []
};

const activeStatuses = new Set(['booked', 'confirmed', 'checked_in', 'in_consultation']);

export const APPOINTMENT_RESERVATION_ACTIVE_STATUSES = [...activeStatuses];

export function canTransitionAppointmentStatus(currentStatus, nextStatus) {
  return transitions[currentStatus]?.includes(nextStatus) ?? false;
}

export function isAppointmentReservationActive(status) {
  return activeStatuses.has(status);
}
