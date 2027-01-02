'use strict';

const express = require('express');
const { body, param, query } = require('express-validator');
const db = require('../db');
const { unseatStudentFromClass } = require('../db/seating');
const { getClassRoster } = require('../db/roster');
const validate = require('../middleware/validate');
const asyncHandler = require('../middleware/asyncHandler');

const router = express.Router();

const idParam = param('id').isInt({ min: 1 }).toInt();

const studentBody = [
  body('full_name').trim().isLength({ min: 1, max: 200 }).withMessage('full_name is required (max 200 chars)'),
  body('name').optional({ values: 'falsy' }).trim().isLength({ max: 100 }).withMessage('name must be 100 characters or fewer'),
  body('form_class').trim().isLength({ min: 1, max: 50 }).withMessage('form_class is required (max 50 chars)'),
  body('email').optional({ values: 'falsy' }).trim().isEmail().withMessage('email must be valid').isLength({ max: 254 }),
  body('notes').optional({ values: 'falsy' }).trim().isLength({ max: 2000 }),
  body('gender').optional({ values: 'falsy' }).trim().isIn(['M', 'F']).withMessage('gender must be M or F'),
];

function getStudentOr404(id, res) {
  const student = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
  if (!student) {
    res.status(404).json({ error: 'Student not found' });
    return null;
  }
  return student;
}

// GET /api/students?q=search - list/search students
router.get('/', query('q').optional().trim().isLength({ max: 200 }), validate, asyncHandler(async (req, res) => {
  const { q } = req.query;
  const students = q
    ? db.prepare(`
        SELECT * FROM students
        WHERE full_name LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' OR form_class LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\'
        ORDER BY full_name COLLATE NOCASE
      `).all(...Array(4).fill(`%${q.replace(/[%_\\]/g, '\\$&')}%`))
    : db.prepare('SELECT * FROM students ORDER BY full_name COLLATE NOCASE').all();
  res.json(students);
}));

// POST /api/students - create a student
router.post('/', studentBody, validate, asyncHandler(async (req, res) => {
  const { full_name, name = '', form_class, email = null, notes = null, gender = null } = req.body;
  try {
    const info = db.prepare(
      'INSERT INTO students (full_name, name, form_class, email, notes, gender) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(full_name, name, form_class, email, notes, gender);
    res.status(201).json(db.prepare('SELECT * FROM students WHERE id = ?').get(info.lastInsertRowid));
  } catch (err) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'A student with that email already exists' });
    }
    throw err;
  }
}));

// GET /api/students/:id - student detail with enrolled classes
router.get('/:id', idParam, validate, asyncHandler(async (req, res) => {
  const student = getStudentOr404(req.params.id, res);
  if (!student) return;
  const classes = db.prepare(`
    SELECT c.id, c.name, c.subject, c.venue, e.id AS enrollment_id
    FROM enrollments e
    JOIN classes c ON c.id = e.class_id
    WHERE e.student_id = ?
    ORDER BY c.name COLLATE NOCASE
  `).all(student.id);
  // Present and tardy both count as having attended (tardy still means they showed
  // up), absent and excused don't; `rate` is null while nothing's been marked yet.
  const attendanceStmt = db.prepare('SELECT status, COUNT(*) AS n FROM attendance WHERE enrollment_id = ? GROUP BY status');
  for (const c of classes) {
    const counts = { present: 0, absent: 0, tardy: 0, excused: 0 };
    let total = 0;
    for (const row of attendanceStmt.all(c.enrollment_id)) {
      counts[row.status] = row.n;
      total += row.n;
    }
    c.attendance = { ...counts, total, rate: total ? (counts.present + counts.tardy) / total : null };
    // Index number is this student's position in that class's own sorted roster, not
    // a value stored against the student -- look it up the same way the Roster page does.
    const rosterRow = getClassRoster(c.id).find((r) => r.student_id === student.id);
    c.index_number = rosterRow ? rosterRow.index_number : null;
  }
  res.json({ ...student, classes });
}));

// PUT /api/students/:id - update a student
router.put('/:id', [idParam, ...studentBody], validate, asyncHandler(async (req, res) => {
  const student = getStudentOr404(req.params.id, res);
  if (!student) return;
  const { full_name, name = '', form_class, email = null, notes = null, gender = null } = req.body;
  try {
    db.prepare('UPDATE students SET full_name = ?, name = ?, form_class = ?, email = ?, notes = ?, gender = ? WHERE id = ?')
      .run(full_name, name, form_class, email, notes, gender, student.id);
  } catch (err) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'A student with that email already exists' });
    }
    throw err;
  }
  res.json(db.prepare('SELECT * FROM students WHERE id = ?').get(student.id));
}));

// DELETE /api/students/:id - delete a student (cascades to enrollments/attendance/grades)
router.delete('/:id', idParam, validate, asyncHandler(async (req, res) => {
  const student = getStudentOr404(req.params.id, res);
  if (!student) return;
  const classIds = db.prepare('SELECT DISTINCT class_id FROM enrollments WHERE student_id = ?').all(student.id).map((r) => r.class_id);
  db.prepare('DELETE FROM students WHERE id = ?').run(student.id);
  for (const classId of classIds) unseatStudentFromClass(classId, student.id);
  res.status(204).end();
}));

module.exports = router;
