-- Classroom Tracker schema
-- SQLite enforces these constraints at the DB layer as a second line of
-- defense beyond the application-level validation in routes/.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS classes (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  name             TEXT NOT NULL CHECK (length(trim(name)) > 0 AND length(name) <= 320), -- derived: "{level} {teaching_group} - {subject}"
  level            TEXT CHECK (level IS NULL OR level IN ('Sec 1', 'Sec 2', 'Sec 3', 'Sec 4')),
  teaching_group   TEXT CHECK (teaching_group IS NULL OR (length(trim(teaching_group)) > 0 AND length(teaching_group) <= 100)),
  subject          TEXT CHECK (length(subject) <= 200), -- constrained to a fixed MOE subject list at the application layer
  venue            TEXT CHECK (length(venue) <= 50),
  semester         INTEGER NOT NULL DEFAULT 1 CHECK (semester IN (1, 2)), -- the timetable below is only accurate for this semester (1 = Term 1+2, 2 = Term 3+4)
  color            TEXT CHECK (color IS NULL OR color IN ('slate', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink')), -- NULL means "never chosen"; the app picks a deterministic fallback by id
  odd_week_slots   TEXT CHECK (length(odd_week_slots) <= 2000), -- JSON-encoded array of {day,time}
  even_week_slots  TEXT CHECK (length(even_week_slots) <= 2000), -- JSON-encoded array of {day,time}
  end_date         TEXT CHECK (end_date IS NULL OR end_date LIKE '____-__-__'), -- optional: this class stops recurring after this date, before its semester itself ends
  seating_layout      TEXT CHECK (seating_layout IS NULL OR length(seating_layout) <= 4000), -- JSON {rows,cols,blocked}
  seating_assignments TEXT CHECK (seating_assignments IS NULL OR length(seating_assignments) <= 4000), -- JSON {"r-c": student_id}
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS students (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name   TEXT NOT NULL CHECK (length(trim(full_name)) > 0 AND length(full_name) <= 200),
  name        TEXT NOT NULL CHECK (length(name) <= 100), -- preferred name; '' when left blank (then the full name is used/bolded in full)
  form_class  TEXT NOT NULL CHECK (length(trim(form_class)) > 0 AND length(form_class) <= 50),
  email       TEXT UNIQUE CHECK (email IS NULL OR length(email) <= 254),
  notes       TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  gender      TEXT CHECK (gender IS NULL OR gender IN ('M', 'F')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- A student can be enrolled in many classes; a class has many students. A roster's
-- index (register) number isn't stored here -- it's just each row's position in the
-- class's own sorted roster, computed at query time (see db/roster.js).
CREATE TABLE IF NOT EXISTS enrollments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id      INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id    INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (class_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_enrollments_class ON enrollments(class_id);
CREATE INDEX IF NOT EXISTS idx_enrollments_student ON enrollments(student_id);

-- A session the teacher has explicitly cancelled (a holiday, a school event, being
-- away, ...). It's kept distinct from lessons: the Lesson Plans row for that date
-- stays (marked "Cancelled") so whatever was planned isn't lost, but the date is
-- dropped from every schedule view, Attendance's selectable dates, and the .ics
-- export, since the session didn't actually happen.
CREATE TABLE IF NOT EXISTS cancellations (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id    INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  date        TEXT NOT NULL CHECK (date LIKE '____-__-__'),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (class_id, date)
);

CREATE INDEX IF NOT EXISTS idx_cancellations_class ON cancellations(class_id);

-- One attendance record per enrollment per calendar date.
CREATE TABLE IF NOT EXISTS attendance (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  enrollment_id INTEGER NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  date          TEXT NOT NULL CHECK (date LIKE '____-__-__'),
  status        TEXT NOT NULL CHECK (status IN ('present', 'absent', 'tardy', 'excused')),
  notes         TEXT CHECK (notes IS NULL OR length(notes) <= 500),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (enrollment_id, date)
);

CREATE INDEX IF NOT EXISTS idx_attendance_enrollment ON attendance(enrollment_id);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(date);

CREATE TABLE IF NOT EXISTS assignments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id    INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (length(trim(name)) > 0 AND length(name) <= 200),
  category    TEXT CHECK (category IS NULL OR length(category) <= 100),
  max_points  REAL NOT NULL DEFAULT 100 CHECK (max_points > 0),
  due_date    TEXT CHECK (due_date IS NULL OR due_date LIKE '____-__-__'),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_assignments_class ON assignments(class_id);

-- One grade per assignment per enrollment.
CREATE TABLE IF NOT EXISTS grades (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  assignment_id  INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  enrollment_id  INTEGER NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  score          REAL CHECK (score IS NULL OR score >= 0),
  notes          TEXT CHECK (notes IS NULL OR length(notes) <= 500),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (assignment_id, enrollment_id)
);

CREATE INDEX IF NOT EXISTS idx_grades_assignment ON grades(assignment_id);
CREATE INDEX IF NOT EXISTS idx_grades_enrollment ON grades(enrollment_id);

CREATE TABLE IF NOT EXISTS lessons (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id    INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  date        TEXT CHECK (date IS NULL OR date LIKE '____-__-__'),
  topic       TEXT NOT NULL CHECK (length(trim(topic)) > 0 AND length(topic) <= 200),
  objectives  TEXT CHECK (objectives IS NULL OR length(objectives) <= 2000),
  resources   TEXT CHECK (resources IS NULL OR length(resources) <= 500),
  notes       TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_lessons_class ON lessons(class_id);
CREATE INDEX IF NOT EXISTS idx_lessons_date ON lessons(date);
