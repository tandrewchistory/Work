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
if (!classColumns.has('end_date')) {
  db.exec("ALTER TABLE classes ADD COLUMN end_date TEXT CHECK (end_date IS NULL OR end_date LIKE '____-__-__')");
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

// A database created before preferred names could be left blank has `students.name`
// under a stricter CHECK (non-empty) that `CREATE TABLE IF NOT EXISTS` can't relax
// retroactively. SQLite can't ALTER a CHECK constraint directly, so recreate the
// table with the relaxed one and copy the (already-valid, since non-empty always
// satisfies the new check too) rows across.
const studentsTableRow = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'students'").get();
if (studentsTableRow && studentsTableRow.sql.includes('length(trim(name)) > 0')) {
  db.pragma('foreign_keys = OFF');
  const migrateStudents = db.transaction(() => {
    db.exec(`
      ALTER TABLE students RENAME TO students_pre_blank_name;
      CREATE TABLE students (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        full_name   TEXT NOT NULL CHECK (length(trim(full_name)) > 0 AND length(full_name) <= 200),
        name        TEXT NOT NULL CHECK (length(name) <= 100),
        form_class  TEXT NOT NULL CHECK (length(trim(form_class)) > 0 AND length(form_class) <= 50),
        email       TEXT UNIQUE CHECK (email IS NULL OR length(email) <= 254),
        notes       TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
        created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      INSERT INTO students (id, full_name, name, form_class, email, notes, created_at)
        SELECT id, full_name, name, form_class, email, notes, created_at FROM students_pre_blank_name;
      DROP TABLE students_pre_blank_name;
    `);
  });
  migrateStudents();
  db.pragma('foreign_keys = ON');
}

// Same retroactive-column pattern as the classes table above, for the gender field
// added after this database may already have been created.
const studentColumns = new Set(db.prepare('PRAGMA table_info(students)').all().map((c) => c.name));
if (!studentColumns.has('gender')) {
  db.exec("ALTER TABLE students ADD COLUMN gender TEXT CHECK (gender IS NULL OR gender IN ('M', 'F'))");
}
// A database created while enrollments.index_number was still a stored, manually-edited
// field (rather than a computed roster position) carries a now-unused column -- drop it.
const enrollmentColumns = new Set(db.prepare('PRAGMA table_info(enrollments)').all().map((c) => c.name));
if (enrollmentColumns.has('index_number')) {
  db.exec('ALTER TABLE enrollments DROP COLUMN index_number');
}
// The email field was dropped entirely (no longer asked for, shown, or stored) --
// drop the now-unused column from a database created before this change.
if (studentColumns.has('email')) {
  db.exec('ALTER TABLE students DROP COLUMN email');
}

module.exports = db;
