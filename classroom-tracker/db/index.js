'use strict';

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'classroom.db');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const db = new Database(DB_PATH);

// Foreign keys are off by default in SQLite; without this, ON DELETE CASCADE
// and the reference constraints below would be silently unenforced.
db.pragma('foreign_keys = ON');
db.pragma('journal_mode = WAL');

const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
db.exec(schema);

// `CREATE TABLE IF NOT EXISTS` doesn't retroactively add columns to a classes table
// that already existed before the seating feature -- patch it in for databases
// created by an earlier version of this app.
const classColumns = new Set(db.prepare('PRAGMA table_info(classes)').all().map((c) => c.name));
if (!classColumns.has('seating_layout')) {
  db.exec("ALTER TABLE classes ADD COLUMN seating_layout TEXT CHECK (seating_layout IS NULL OR length(seating_layout) <= 4000)");
}
if (!classColumns.has('seating_assignments')) {
  db.exec("ALTER TABLE classes ADD COLUMN seating_assignments TEXT CHECK (seating_assignments IS NULL OR length(seating_assignments) <= 4000)");
}
if (!classColumns.has('level')) {
  db.exec("ALTER TABLE classes ADD COLUMN level TEXT CHECK (level IS NULL OR level IN ('Sec 1', 'Sec 2', 'Sec 3', 'Sec 4'))");
}
if (!classColumns.has('teaching_group')) {
  db.exec("ALTER TABLE classes ADD COLUMN teaching_group TEXT CHECK (teaching_group IS NULL OR (length(trim(teaching_group)) > 0 AND length(teaching_group) <= 100))");
}
if (!classColumns.has('semester')) {
  db.exec("ALTER TABLE classes ADD COLUMN semester INTEGER NOT NULL DEFAULT 1 CHECK (semester IN (1, 2))");
}
if (!classColumns.has('color')) {
  db.exec("ALTER TABLE classes ADD COLUMN color TEXT CHECK (color IS NULL OR color IN ('slate', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink'))");
}

// Classes created before Level/Teaching Group existed only have a free-text `name`
// (e.g. "Sec 3 Amanah") and no `level`/`teaching_group`. Backfill those from `name`
// (and default `subject` if that was ever left blank) so every row satisfies the
// new dropdown-based UI, then recompute `name` into the new composed format.
const DB_LEVELS = ['Sec 1', 'Sec 2', 'Sec 3', 'Sec 4'];
const legacyRows = db.prepare('SELECT id, name, subject, level, teaching_group FROM classes WHERE level IS NULL OR teaching_group IS NULL').all();
if (legacyRows.length) {
  const update = db.prepare('UPDATE classes SET level = ?, teaching_group = ?, subject = ?, name = ? WHERE id = ?');
  const backfill = db.transaction((rows) => {
    for (const row of rows) {
      const match = /^\s*Sec\s*([1-4])\s*(.*)$/i.exec(row.name || '');
      const level = row.level && DB_LEVELS.includes(row.level) ? row.level : (match ? `Sec ${match[1]}` : DB_LEVELS[0]);
      const teachingGroup = (row.teaching_group && row.teaching_group.trim()) || (match && match[2].trim()) || row.name || 'Untitled';
      const subject = (row.subject && row.subject.trim()) || 'Other';
      const name = `${level} ${teachingGroup} \u2013 ${subject}`;
      update.run(level, teachingGroup, subject, name, row.id);
    }
  });
  backfill(legacyRows);
}

module.exports = db;
