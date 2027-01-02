'use strict';

const db = require('./index');

// Female first, then Male, then unspecified, alphabetical within each group -- a
// conventional girls-then-boys register rather than plain alphabetical. Index number
// isn't stored data: it's just this row's position in the sorted roster, so it always
// matches the list as displayed and never goes stale.
function getClassRoster(classId) {
  const rows = db.prepare(`
    SELECT e.id AS enrollment_id, s.id AS student_id, s.full_name, s.name, s.form_class, s.gender, s.email, s.notes
    FROM enrollments e
    JOIN students s ON s.id = e.student_id
    WHERE e.class_id = ?
    ORDER BY CASE s.gender WHEN 'F' THEN 0 WHEN 'M' THEN 1 ELSE 2 END, s.full_name COLLATE NOCASE
  `).all(classId);
  return rows.map((r, i) => ({ ...r, index_number: i + 1 }));
}

module.exports = { getClassRoster };
