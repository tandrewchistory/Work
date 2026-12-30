'use strict';

const db = require('./index');

// Seat assignments live in a JSON blob on the class row, not a foreign-keyed table, so
// deleting an enrollment or a student doesn't cascade to them automatically. Call this
// wherever a student stops being enrolled in a class, so they don't linger in a seat.
function unseatStudentFromClass(classId, studentId) {
  const cls = db.prepare('SELECT seating_assignments FROM classes WHERE id = ?').get(classId);
  if (!cls || !cls.seating_assignments) return;
  const assignments = JSON.parse(cls.seating_assignments);
  let changed = false;
  for (const key of Object.keys(assignments)) {
    if (assignments[key] === studentId) { delete assignments[key]; changed = true; }
  }
  if (changed) {
    db.prepare('UPDATE classes SET seating_assignments = ? WHERE id = ?').run(JSON.stringify(assignments), classId);
  }
}

module.exports = { unseatStudentFromClass };
