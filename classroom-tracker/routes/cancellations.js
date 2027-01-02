'use strict';

const express = require('express');
const { param, body } = require('express-validator');
const db = require('../db');
const validate = require('../middleware/validate');
const asyncHandler = require('../middleware/asyncHandler');

const router = express.Router();

const classIdParam = param('id').isInt({ min: 1 }).toInt();
const dateParam = param('date').matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('date must be YYYY-MM-DD');

function getClassOr404(id, res) {
  const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(id);
  if (!cls) { res.status(404).json({ error: 'Class not found' }); return null; }
  return cls;
}

// GET /api/classes/:id/cancellations - dates this class's sessions are cancelled on
router.get('/classes/:id/cancellations', classIdParam, validate, asyncHandler(async (req, res) => {
  if (!getClassOr404(req.params.id, res)) return;
  const rows = db.prepare('SELECT date FROM cancellations WHERE class_id = ? ORDER BY date').all(req.params.id);
  res.json(rows.map((r) => r.date));
}));

// POST /api/classes/:id/cancellations - cancel a session (idempotent)
router.post('/classes/:id/cancellations', [
  classIdParam,
  body('date').matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('date must be YYYY-MM-DD'),
], validate, asyncHandler(async (req, res) => {
  if (!getClassOr404(req.params.id, res)) return;
  db.prepare('INSERT OR IGNORE INTO cancellations (class_id, date) VALUES (?, ?)').run(req.params.id, req.body.date);
  res.status(201).json({ class_id: req.params.id, date: req.body.date });
}));

// DELETE /api/classes/:id/cancellations/:date - reinstate a cancelled session
router.delete('/classes/:id/cancellations/:date', [classIdParam, dateParam], validate, asyncHandler(async (req, res) => {
  if (!getClassOr404(req.params.id, res)) return;
  db.prepare('DELETE FROM cancellations WHERE class_id = ? AND date = ?').run(req.params.id, req.params.date);
  res.status(204).end();
}));

module.exports = router;
