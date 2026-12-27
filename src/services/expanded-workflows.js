export const TRIAGE_RANK = Object.freeze({
  resuscitation: 1,
  emergency: 2,
  urgent: 3,
  less_urgent: 4,
  non_urgent: 5
});

const transitions = Object.freeze({
  imaging: {
    ordered: ['scheduled', 'in_progress', 'cancelled'],
    scheduled: ['in_progress', 'cancelled'],
    in_progress: ['completed', 'cancelled'],
    completed: ['verified'],
    verified: [],
    cancelled: []
  },
  emergency: {
    waiting: ['triaged', 'cancelled'],
    triaged: ['waiting', 'in_care', 'cancelled'],
    in_care: ['admitted', 'discharged', 'transferred'],
    admitted: [],
    discharged: [],
    transferred: [],
    cancelled: []
  },
  surgery: {
    requested: ['approved', 'cancelled'],
    approved: ['scheduled', 'cancelled'],
    scheduled: ['in_progress', 'cancelled'],
    in_progress: ['completed'],
    completed: [],
    cancelled: []
  },
  insuranceClaim: {
    draft: ['submitted', 'cancelled'],
    submitted: ['under_review', 'approved', 'rejected', 'cancelled'],
    under_review: ['approved', 'rejected', 'cancelled'],
    approved: ['partially_paid', 'paid'],
    partially_paid: ['paid'],
    rejected: [],
    paid: [],
    cancelled: []
  }
});

export function canTransitionExpandedWorkflow(workflow, from, to) {
  return transitions[workflow]?.[from]?.includes(to) ?? false;
}
