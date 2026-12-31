// Dated, ID-based study focus. A student note is NOT an official exam guarantee.
// A positive match is required; no keyword filtering, removal or change to FSRS.
import { examAppointment, examForCourse, examStudyDeadline } from "./exam-schedule.js";
import { scopeNotes } from "../content/catalog.js";

export function voluntaryExamItems(state,now=Date.now()) {
  const ids=new Set();
  for (const note of scopeNotes) {
    const appointment=examAppointment(examForCourse(note.courseId),state?.examDates);
    if (appointment?.date!==note.exam || appointment.completed || now<Date.parse(note.asOf+"T00:00:00+01:00") ||
        now>=examStudyDeadline(appointment)) continue;
    for (const id of note.voluntary) ids.add(id);
  }
  return ids;
}
