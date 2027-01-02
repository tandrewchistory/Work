'use strict';

const express = require('express');
const { body, param } = require('express-validator');
const db = require('../db');
const { unseatStudentFromClass } = require('../db/seating');
const validate = require('../middleware/validate');
const asyncHandler = require('../middleware/asyncHandler');

const router = express.Router();

// PUT /api/enrollments/:id - set this enrollment's index (register) number, which is
// specific to this one class's roster, not the student record itself
router.put('/:id', [
  param('id').isInt({ min: 1 }).toInt(),
  body('index_number').optional({ values: 'falsy' }).trim().isLength({ max: 20 }).withMessage('index_number must be 20 characters or fewer'),
], validate, asyncHandler(async (req, res) => {
  const enrollment = db.prepare('SELECT * FROM enrollments WHERE id = ?').get(req.params.id);
  if (!enrollment) return res.status(404).json({ error: 'Enrollment not found' });
  db.prepare('UPDATE enrollments SET index_number = ? WHERE id = ?').run(req.body.index_number || null, enrollment.id);
  res.json(db.prepare('SELECT * FROM enrollments WHERE id = ?').get(enrollment.id));
}));

// DELETE /api/enrollments/:id - unenroll a student from a class
// (cascades to that enrollment's attendance and grade records)
router.delete('/:id', param('id').isInt({ min: 1 }).toInt(), validate, asyncHandler(async (req, res) => {
  const enrollment = db.prepare('SELECT * FROM enrollments WHERE id = ?').get(req.params.id);
  if (!enrollment) return res.status(404).json({ error: 'Enrollment not found' });
  db.prepare('DELETE FROM enrollments WHERE id = ?').run(enrollment.id);
  unseatStudentFromClass(enrollment.class_id, enrollment.student_id);
  res.status(204).end();
}));

module.exports = router;
