'use strict';

const express = require('express');
const { body, param } = require('express-validator');
const db = require('../db');
const validate = require('../middleware/validate');
const asyncHandler = require('../middleware/asyncHandler');

const router = express.Router();

const idParam = param('id').isInt({ min: 1 }).toInt();

const DAY_CODES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

// Period start times: 35-minute steps from 7:30am to 3:05pm inclusive
// (the last period starts at 3:05pm and ends at 3:40pm).
const TIME_CODES = (() => {
  const times = [];
  for (let mins = 7 * 60 + 30; mins <= 15 * 60 + 40 - 35; mins += 35) {
    times.push(`${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`);
  }
  return times;
})();

// Period end times: 35-minute steps from 8:05am to 3:40pm inclusive (one step
// past every possible start, so the last period can end at 3:40pm).
const END_TIME_CODES = (() => {
  const times = [];
  for (let mins = 7 * 60 + 30 + 35; mins <= 15 * 60 + 40; mins += 35) {
    times.push(`${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`);
  }
  return times;
})();

const slotField = (field) => [
  body(field).optional().isArray({ max: 20 }).withMessage(`${field} must be an array`),
  body(`${field}.*.day`).isIn(DAY_CODES).withMessage(`${field} day must be one of ${DAY_CODES.join(', ')}`),
  body(`${field}.*.time`).isIn(TIME_CODES).withMessage(`${field} time must be a valid start time between 7:30am and 3:05pm`),
  body(`${field}.*.end`).isIn(END_TIME_CODES).withMessage(`${field} end must be a valid end time between 8:05am and 3:40pm`),
  body(field).custom((value) => {
    if (!Array.isArray(value)) return true;
    const bad = value.find((s) => s && s.time && s.end && s.end <= s.time);
    if (bad) throw new Error(`${field} end time must be after the start time`);
    return true;
  }),
];

const LEVELS = ['Sec 1', 'Sec 2', 'Sec 3', 'Sec 4'];

// Typical MOE Secondary School subjects. "Other" is kept as a catch-all so an
// unusual elective still has somewhere to go without reopening this to free text.
const SUBJECTS = [
  'English Language',
  'Higher Chinese Language', 'Chinese Language',
  'Higher Malay Language', 'Malay Language',
  'Higher Tamil Language', 'Tamil Language',
  'Mathematics', 'Additional Mathematics',
  'Science (Physics/Chemistry/Biology)',
  'Combined Science (Physics/Chemistry)', 'Combined Science (Physics/Biology)', 'Combined Science (Chemistry/Biology)',
  'Physics', 'Chemistry', 'Biology',
  'Humanities', 'Combined Humanities', 'Social Studies', 'History', 'History (Elective)', 'Geography', 'Geography (Elective)', 'Literature in English',
  'Art', 'Music', 'Design and Technology', 'Food and Consumer Education',
  'Computing', 'Principles of Accounts', 'Economics',
  'Physical Education', 'Character and Citizenship Education',
  'Other',
];

function classLabel(level, teachingGroup, subject) {
  return `${level} ${teachingGroup} \u2013 ${subject}`;
}

// Mirrors the fixed CLASS_COLORS palette in public/app.js (key order matters there
// for the deterministic by-id fallback, but not here -- this is just the valid set).
const CLASS_COLOR_KEYS = ['slate', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink'];

// A class's timetable only holds for one semester -- Term 1 & 2, or Term 3 & 4 -- since
// the real timetable changes between them. A class that continues into the other
// semester (same teaching group, new slots) is entered as a separate class record.
const classBody = [
  body('level').isIn(LEVELS).withMessage(`level must be one of ${LEVELS.join(', ')}`),
  body('teaching_group').trim().isLength({ min: 1, max: 100 }).withMessage('teaching_group is required (max 100 chars)'),
  body('subject').isIn(SUBJECTS).withMessage('subject must be chosen from the list'),
  body('venue').optional({ values: 'falsy' }).trim().isLength({ max: 50 }),
  body('semester').isInt({ min: 1, max: 2 }).toInt().withMessage('semester must be 1 or 2'),
  body('color').optional({ values: 'falsy' }).isIn(CLASS_COLOR_KEYS).withMessage(`color must be one of ${CLASS_COLOR_KEYS.join(', ')}`),
  ...slotField('odd_week_slots'),
  ...slotField('even_week_slots'),
];

// De-dupes and sorts a slot list by day order, then time. Assumes entries
// already passed the isIn() validators above.
function normalizeSlots(list) {
  const arr = Array.isArray(list) ? list : [];
  const seen = new Set();
  const deduped = arr.filter((s) => {
    const key = `${s.day}:${s.time}:${s.end}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return deduped.sort((a, b) =>
    DAY_CODES.indexOf(a.day) - DAY_CODES.indexOf(b.day) || a.time.localeCompare(b.time)
  );
}

// Fills in doors/teacherSide on a layout saved before room furniture existed, so
// older rows don't crash the renderer that now expects them.
function normalizeSeatingLayout(layout) {
  if (!layout) return layout;
  return {
    ...layout,
    blocked: Array.isArray(layout.blocked) ? layout.blocked : [],
    doors: Array.isArray(layout.doors) && layout.doors.length === 2 ? layout.doors : ['left', 'left'],
    teacherSide: layout.teacherSide === 'right' ? 'right' : 'left',
  };
}

// Slots are stored as JSON text in a TEXT column (SQLite has no array type);
// parse them back out for every response that includes a class row.
function parseClass(cls) {
  return {
    ...cls,
    odd_week_slots: JSON.parse(cls.odd_week_slots || '[]'),
    even_week_slots: JSON.parse(cls.even_week_slots || '[]'),
    seating_layout: normalizeSeatingLayout(cls.seating_layout ? JSON.parse(cls.seating_layout) : null),
    seating_assignments: cls.seating_assignments ? JSON.parse(cls.seating_assignments) : {},
  };
}

const MAX_SEATING_DIM = 20;
const seatKeyPattern = /^\d+-\d+$/;

function getSeatingOr400(cls, res) {
  const layout = normalizeSeatingLayout(cls.seating_layout ? JSON.parse(cls.seating_layout) : null);
  const assignments = cls.seating_assignments ? JSON.parse(cls.seating_assignments) : {};
  if (!layout) {
    res.status(400).json({ error: 'This class has no seating layout yet' });
    return null;
  }
  return { layout, assignments };
}

function saveSeating(classId, layout, assignments) {
  db.prepare('UPDATE classes SET seating_layout = ?, seating_assignments = ? WHERE id = ?')
    .run(JSON.stringify(layout), JSON.stringify(assignments), classId);
}

function getClassOr404(id, res) {
  const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(id);
  if (!cls) {
    res.status(404).json({ error: 'Class not found' });
    return null;
  }
  return cls;
}

// GET /api/classes - list all classes with student counts
router.get('/', asyncHandler(async (req, res) => {
  const classes = db.prepare(`
    SELECT c.*, COUNT(e.id) AS student_count
    FROM classes c
    LEFT JOIN enrollments e ON e.class_id = c.id
    GROUP BY c.id
    ORDER BY c.name COLLATE NOCASE
  `).all();
  res.json(classes.map(parseClass));
}));

// POST /api/classes - create a class
router.post('/', classBody, validate, asyncHandler(async (req, res) => {
  const { level, teaching_group, subject, venue = null, semester, color = null, odd_week_slots, even_week_slots } = req.body;
  const name = classLabel(level, teaching_group, subject);
  const info = db.prepare(
    'INSERT INTO classes (name, level, teaching_group, subject, venue, semester, color, odd_week_slots, even_week_slots) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(name, level, teaching_group, subject, venue, semester, color, JSON.stringify(normalizeSlots(odd_week_slots)), JSON.stringify(normalizeSlots(even_week_slots)));
  const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json(parseClass(cls));
}));

// GET /api/classes/:id - class detail with roster
router.get('/:id', idParam, validate, asyncHandler(async (req, res) => {
  const cls = getClassOr404(req.params.id, res);
  if (!cls) return;
  // Gender first (Male, then Female, then unspecified), alphabetical within each --
  // matches the gender-first sort the offline deliverables compute client-side.
  const roster = db.prepare(`
    SELECT e.id AS enrollment_id, e.index_number, s.id AS student_id, s.full_name, s.name, s.form_class, s.gender, s.email, s.notes
    FROM enrollments e
    JOIN students s ON s.id = e.student_id
    WHERE e.class_id = ?
    ORDER BY CASE s.gender WHEN 'M' THEN 0 WHEN 'F' THEN 1 ELSE 2 END, s.full_name COLLATE NOCASE
  `).all(cls.id);
  res.json({ ...parseClass(cls), roster });
}));

// PUT /api/classes/:id - update a class
router.put('/:id', [idParam, ...classBody], validate, asyncHandler(async (req, res) => {
  const cls = getClassOr404(req.params.id, res);
  if (!cls) return;
  const { level, teaching_group, subject, venue = null, semester, color = null, odd_week_slots, even_week_slots } = req.body;
  const name = classLabel(level, teaching_group, subject);
  db.prepare('UPDATE classes SET name = ?, level = ?, teaching_group = ?, subject = ?, venue = ?, semester = ?, color = ?, odd_week_slots = ?, even_week_slots = ? WHERE id = ?')
    .run(name, level, teaching_group, subject, venue, semester, color, JSON.stringify(normalizeSlots(odd_week_slots)), JSON.stringify(normalizeSlots(even_week_slots)), cls.id);
  res.json(parseClass(db.prepare('SELECT * FROM classes WHERE id = ?').get(cls.id)));
}));

// DELETE /api/classes/:id - delete a class (cascades to enrollments/attendance/assignments/grades)
router.delete('/:id', idParam, validate, asyncHandler(async (req, res) => {
  const cls = getClassOr404(req.params.id, res);
  if (!cls) return;
  db.prepare('DELETE FROM classes WHERE id = ?').run(cls.id);
  res.status(204).end();
}));

// POST /api/classes/:id/enrollments - enroll an existing student in this class
router.post('/:id/enrollments', [
  idParam,
  body('student_id').isInt({ min: 1 }).toInt(),
], validate, asyncHandler(async (req, res) => {
  const cls = getClassOr404(req.params.id, res);
  if (!cls) return;
  const student = db.prepare('SELECT * FROM students WHERE id = ?').get(req.body.student_id);
  if (!student) return res.status(404).json({ error: 'Student not found' });

  const existing = db.prepare(
    'SELECT * FROM enrollments WHERE class_id = ? AND student_id = ?'
  ).get(cls.id, student.id);
  if (existing) return res.status(409).json({ error: 'Student already enrolled in this class' });

  const info = db.prepare(
    'INSERT INTO enrollments (class_id, student_id) VALUES (?, ?)'
  ).run(cls.id, student.id);
  const enrollment = db.prepare('SELECT * FROM enrollments WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json(enrollment);
}));

// PUT /api/classes/:id/seating/layout - create or resize the seat grid (rows x cols).
// Blocked cells and assignments that fall outside the new bounds are dropped.
router.put('/:id/seating/layout', [
  idParam,
  body('rows').isInt({ min: 1, max: MAX_SEATING_DIM }).toInt(),
  body('cols').isInt({ min: 1, max: MAX_SEATING_DIM }).toInt(),
], validate, asyncHandler(async (req, res) => {
  const cls = getClassOr404(req.params.id, res);
  if (!cls) return;
  const { rows, cols } = req.body;
  const prevLayout = cls.seating_layout ? JSON.parse(cls.seating_layout) : null;
  const prevAssignments = cls.seating_assignments ? JSON.parse(cls.seating_assignments) : {};

  const inBounds = (key) => {
    const [r, c] = key.split('-').map(Number);
    return r < rows && c < cols;
  };
  const blocked = ((prevLayout && prevLayout.blocked) || []).filter(inBounds);
  const blockedSet = new Set(blocked);
  const assignments = {};
  for (const [key, studentId] of Object.entries(prevAssignments)) {
    if (inBounds(key) && !blockedSet.has(key)) assignments[key] = studentId;
  }

  // Room furniture (doors, teacher's table) is independent of the grid size, so
  // resizing keeps whatever sides were already set; only a brand-new layout gets defaults.
  const layout = {
    rows, cols, blocked,
    doors: (prevLayout && prevLayout.doors) || ['left', 'left'],
    teacherSide: (prevLayout && prevLayout.teacherSide) || 'left',
  };
  saveSeating(cls.id, layout, assignments);
  res.json({ layout, assignments });
}));

// PATCH /api/classes/:id/seating/layout/door - set one door's side (left or right)
router.patch('/:id/seating/layout/door', [
  idParam,
  body('index').isInt({ min: 0, max: 1 }).toInt(),
  body('side').isIn(['left', 'right']),
], validate, asyncHandler(async (req, res) => {
  const cls = getClassOr404(req.params.id, res);
  if (!cls) return;
  const seating = getSeatingOr400(cls, res);
  if (!seating) return;
  const { layout, assignments } = seating;
  const doors = [...layout.doors];
  doors[req.body.index] = req.body.side;
  const newLayout = { ...layout, doors };
  saveSeating(cls.id, newLayout, assignments);
  res.json({ layout: newLayout, assignments });
}));

// PATCH /api/classes/:id/seating/layout/teacher-table - set the teacher's table's side
router.patch('/:id/seating/layout/teacher-table', [
  idParam,
  body('side').isIn(['left', 'right']),
], validate, asyncHandler(async (req, res) => {
  const cls = getClassOr404(req.params.id, res);
  if (!cls) return;
  const seating = getSeatingOr400(cls, res);
  if (!seating) return;
  const { layout, assignments } = seating;
  const newLayout = { ...layout, teacherSide: req.body.side };
  saveSeating(cls.id, newLayout, assignments);
  res.json({ layout: newLayout, assignments });
}));

// PATCH /api/classes/:id/seating/layout/toggle - flip one cell between a seat and
// a blocked-out space (an aisle, the teacher's desk, etc). Unassigns it if blocked.
router.patch('/:id/seating/layout/toggle', [
  idParam,
  body('seat').matches(seatKeyPattern).withMessage('seat must look like "row-col"'),
], validate, asyncHandler(async (req, res) => {
  const cls = getClassOr404(req.params.id, res);
  if (!cls) return;
  const seating = getSeatingOr400(cls, res);
  if (!seating) return;
  const { layout, assignments } = seating;
  const { seat } = req.body;
  const blocked = new Set(layout.blocked);
  if (blocked.has(seat)) {
    blocked.delete(seat);
  } else {
    blocked.add(seat);
    delete assignments[seat];
  }
  const newLayout = { ...layout, blocked: [...blocked] };
  saveSeating(cls.id, newLayout, assignments);
  res.json({ layout: newLayout, assignments });
}));

// PUT /api/classes/:id/seating/assignments/:seat - seat a student (must already be
// enrolled in this class). If the seat was occupied, the previous occupant is
// reported back as displaced so the client can re-seat or pool them.
router.put('/:id/seating/assignments/:seat', [
  idParam,
  param('seat').matches(seatKeyPattern).withMessage('seat must look like "row-col"'),
  body('student_id').isInt({ min: 1 }).toInt(),
], validate, asyncHandler(async (req, res) => {
  const cls = getClassOr404(req.params.id, res);
  if (!cls) return;
  const seating = getSeatingOr400(cls, res);
  if (!seating) return;
  const { layout, assignments } = seating;
  const seat = req.params.seat;
  const [r, c] = seat.split('-').map(Number);
  if (r >= layout.rows || c >= layout.cols) return res.status(400).json({ error: 'Seat is out of range' });
  if (layout.blocked.includes(seat)) return res.status(400).json({ error: 'That cell is not a seat' });

  const studentId = req.body.student_id;
  const enrolled = db.prepare('SELECT 1 FROM enrollments WHERE class_id = ? AND student_id = ?').get(cls.id, studentId);
  if (!enrolled) return res.status(400).json({ error: 'Student is not enrolled in this class' });

  for (const key of Object.keys(assignments)) {
    if (assignments[key] === studentId) delete assignments[key];
  }
  const displacedStudentId = assignments[seat] ?? null;
  assignments[seat] = studentId;
  saveSeating(cls.id, layout, assignments);
  res.json({ assignments, displaced_student_id: displacedStudentId });
}));

// DELETE /api/classes/:id/seating/assignments/:seat - unseat whoever is there
router.delete('/:id/seating/assignments/:seat', [
  idParam,
  param('seat').matches(seatKeyPattern).withMessage('seat must look like "row-col"'),
], validate, asyncHandler(async (req, res) => {
  const cls = getClassOr404(req.params.id, res);
  if (!cls) return;
  const seating = getSeatingOr400(cls, res);
  if (!seating) return;
  const { layout, assignments } = seating;
  delete assignments[req.params.seat];
  saveSeating(cls.id, layout, assignments);
  res.json({ assignments });
}));

// DELETE /api/classes/:id/seating/assignments - unseat everyone in this class
router.delete('/:id/seating/assignments', idParam, validate, asyncHandler(async (req, res) => {
  const cls = getClassOr404(req.params.id, res);
  if (!cls) return;
  const seating = getSeatingOr400(cls, res);
  if (!seating) return;
  saveSeating(cls.id, seating.layout, {});
  res.json({ assignments: {} });
}));

module.exports = router;
