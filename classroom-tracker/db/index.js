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

module.exports = db;
