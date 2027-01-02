# Classroom Tracker

A local-first web app for tracking classes, student rosters, attendance, and
grades. Node.js + Express backend, SQLite storage (via `better-sqlite3`), and
a small dependency-free vanilla JS frontend.

## Setup

```bash
cd classroom-tracker
npm install
npm start
```

Then open http://127.0.0.1:3000 in your browser. The database file is
created automatically at `classroom-tracker/data/classroom.db` on first run.

Optional environment variables:

- `PORT` — port to listen on (default `3000`)
- `HOST` — interface to bind (default `127.0.0.1`, i.e. loopback only)
- `DB_PATH` — path to the SQLite file (default `data/classroom.db`)

## Data model

- **classes** — a class/section you teach. Has a `level` (dropdown, Sec
  1–4), `teaching_group` (free text, e.g. "Amanah"), and `subject`
  (dropdown, a fixed list of typical MOE Secondary subjects, with "Other"
  as a catch-all). `name` is derived automatically as
  `"{level} {teaching_group} – {subject}"` (e.g. "Sec 3 Amanah –
  Mathematics") and used everywhere a single display label is needed
  (breadcrumbs, Schedule session titles, delete confirmations) — it isn't
  edited directly. Also has `venue` and `odd_week_slots`/`even_week_slots`
  — each a list of `{day, time, end}` picked from a Monday–Friday day
  dropdown and 35-minute-interval start/end time dropdowns (7:30am–3:05pm
  start, 8:05am–3:40pm end, end always after start — so a class can span
  more than one period), for a fortnightly odd/even-week timetable
  rotation. Also has `semester` (1 or 2): a class's timetable is only
  assumed accurate for one semester (1 = Term 1 & 2, 2 = Term 3 & 4), since
  the real timetable changes between them — a class that continues into
  the other semester with different slots is entered as a separate class
  record rather than edited in place. Everything that resolves slots
  against the calendar (Schedule, and the class's own "Lesson Plans" tab)
  only considers a class during its own semester's terms. An optional
  `end_date` lets a class stop recurring partway through its semester
  (e.g. a whole-year activity like Assembly or FTT whose timetabled slot
  stops a few weeks before the school year itself does) — left blank, a
  class runs through the end of its semester as normal; set, no session is
  generated past that date, in Schedule, Lesson Plans, or the .ics export.
  The subject list includes "FTT" and "Assembly" alongside the usual MOE
  subjects, for exactly this kind of whole-level timetabled period. Also has
  `color`, picked from a fixed 10-color palette (a swatch picker, not a
  free-text color field, so it always stays legible as both a solid accent
  and a translucent tint in either theme) — shown as a dot next to the
  class in the Classes list and its own breadcrumb/header, a left-edge
  accent on its Schedule session cards and Week-view blocks, and a small
  dot per class on Month-view days. A class that never had a color chosen
  (saved before the feature existed) gets one assigned deterministically
  by its id, rather than every such class defaulting to the same color.
  Stored as JSON in the database. Editable after creation via "Edit class"
  on the class detail page. The Classes list can be filtered by level and
  subject and sorted by level, subject, or teaching group. Classes created
  before this existed (free-text `name` + `subject`, no
  `level`/`teaching_group`) are migrated automatically on server start —
  `level`/`teaching_group` are parsed out of the old `name` (defaulting to
  Sec 1 if it didn't start with "Sec N"), `subject` defaults to "Other" if
  it was blank, `semester` defaults to 1 for any class saved before it
  existed, and `name` is recomputed into the new composed format.
- **students** — a student, independent of any particular class. Has a
  `full_name` (legal/registered name), `name` (preferred/called name, may
  be left blank), `form_class` (homeroom/tutor group), and `gender`
  (Male/Female, optional) — `full_name` and `form_class` are required,
  `name` and `gender` are optional and editable after creation from the
  student's profile page. Everywhere a student's name is listed (Students,
  a class's Roster, the student's own page), it's shown as `full_name`
  with `name` folded in: if `name` is already a whole word inside
  `full_name` (e.g. full name "Mohammed Ali Hassan", preferred "Ali"),
  only that word is bolded; if `name` was left blank, the whole
  `full_name` is bolded instead (there's no shorter preferred form to pick
  out); otherwise `name` is appended in parentheses (e.g. "Tan Wei Ming
  (Wei)" if "Wei" isn't literally part of the full name) so neither
  version is ever dropped. A handful of spots that need a single plain
  label rather than that bolded mix (seating chips, enrollment search
  results) use `name`, falling back to `full_name` when blank. The
  Students list is ordered Name, Gender, Form Class, Notes,
  alphabetical by name. A class's Roster table leads with Index No. (see
  below), then Name, Gender, Form Class, Notes, Attendance (see below), and
  is sorted differently from the Students list: Female, then Male, then
  unspecified, alphabetical by name within each group — a teacher's printed
  class list is conventionally girls-then-boys, so the Roster sorts the same
  way rather than pure alphabetical. A class's Roster tab has two ways to add
  someone: "Enroll a student" is a search bar (matches by name or form
  class, 250ms-debounced in the Node app) rather than a dropdown, since a
  school's whole student body doesn't fit in one — typing shows matching
  not-yet-enrolled students as a list, each with its own Enroll button,
  capped at 20 results with a "N more — refine your search" note beyond
  that; "Add a new student" creates the student record itself and enrolls
  them in this class in one step, so a brand-new student never requires a
  trip to the Students page first. Enrollment also works the other way
  around: a student's own page has an "Enroll in a class" picker, for
  adding them to a class without leaving their profile.
- **enrollments** — join table linking a student to a class (a student can be
  enrolled in multiple classes). Its "Index No." (shown on both the
  class's Roster table and the student's own "Enrolled classes" table)
  isn't stored data — it's just that row's position in the class's
  sorted roster (Female, then Male, then unspecified, alphabetical within
  each group), computed fresh on every read. That means it's always in
  sync with the roster as currently sorted, and the same student can show
  a different index number in two different classes, since each class's
  roster is numbered independently.
- **attendance** — one record per enrollment per date (present/absent/tardy/excused).
  Taken directly from the Roster tab rather than a separate page: an "Attendance
  for" date picker above the roster table only offers dates the class is
  actually scheduled to meet, restricted to its own semester, with public
  holidays and cancelled sessions excluded (unlike the Lesson Plans table,
  which keeps those dates but flags them) — so attendance can't be logged for
  a day the class doesn't run. Each roster row gets a status button group and
  a notes field for the selected date; a student with no record yet for that
  date defaults to "present" (the common case), so the teacher only has to
  touch the row of whoever's actually away, tardy, or excused, then
  "Save attendance" writes every row at once. A "Reset attendance" button next
  to it clears every saved mark for the selected date back to unmarked (with a
  confirmation first, since it's destructive) — for when a day's marks were
  entered wrong and starting over is simpler than fixing each row by hand; it
  only touches the one date showing, not the class's attendance history as a
  whole. A student's own page shows their attendance rate per class — present
  and tardy both count as having attended, absent and excused don't — as a
  percentage plus the raw count (e.g. "92% (11/12)"), or "No record yet"
  before any attendance has been taken. A record from a date whose session
  has since been marked cancelled doesn't count towards this rate either,
  even if it was saved before the cancellation — the class didn't actually
  happen that day, whatever was marked beforehand.
- **assignments** — belongs to a class
- **grades** — one score per assignment per enrollment
- **lessons** — a lesson plan belonging to a class: `date` (optional),
  `topic` (required), `objectives`, `resources`, and `notes`. The class's
  "Lesson Plans" tab is a single table resolving the class's odd/even-week
  slots against the real term calendar, grouped into a collapsible section
  per term (the term containing today is open by default; only the
  term(s) in the class's own semester are shown) — one row per actual
  scheduled date, each showing the session's time range plus its duration
  (e.g. "7:30am–9:15am (1h 45min)"), pre-filled from any lesson record
  already saved for that date, with inline Add/Edit/Delete that edits the
  row in place. Unlike the Roster's attendance date picker (above), this
  one keeps a date that falls on a public holiday rather than dropping it —
  the row stays, with just the holiday's name shown under the date, since
  only the teacher knows whether that particular occasion actually cancels
  the class. Any lesson
  record whose date doesn't match a scheduled date (logged before a
  semester/slot change, or never given a date) is kept visible rather than
  hidden, in a trailing always-open "Other" section. A "Add a lesson for
  another date" form at the bottom covers anything off-schedule.
- **cancellations** — a session a teacher has explicitly cancelled (a
  holiday, a school event, being away, ...), identified by `class_id` +
  `date`. Toggled from a "Cancel class" / "Reinstate" button on each
  scheduled row of the Lesson Plans table (not on "Other" rows, which
  aren't tied to a real scheduled date to begin with). A cancelled
  session's Lesson Plans row is retained — marked with a "Cancelled"
  badge, so whatever was planned for it isn't lost — but the date itself
  is dropped from every Schedule view, the Roster's selectable attendance
  dates, and the .ics export, since the session didn't actually happen.

## Schedule

A "Schedule" tab (alongside Classes and Students) shows every class's
sessions — resolved from each class's odd/even-week slots against the
actual calendar — at a glance in four views: Day, Week, Month, and Term.
It's read-only (click a session to jump to that class) and aggregates
across *all* classes, unlike the per-class Roster/Lesson Plans/Seating/Gradebook tabs.

Day view shows the date and its term/week status on the same line, styled
the same as the date itself. Week view is a horizontal timetable —
Monday's row on top, Friday's on the bottom, columns are the 35-minute
periods from 7:30am to 3:40pm, and a session's block spans however many
columns its slot covers, wrapping onto additional lines (rather than being
clipped) if the class name and venue note don't fit on one — with a
heading like "Term 1 Week 1 (4 Jan to 8 Jan)" rather than a bare date;
since that heading already states the term, week and date range, a plain
school day's own per-day label in that view is left blank (holidays,
vacations and weekends still show their own label there). Month view runs
Sunday to Saturday (not Monday-first) with a "Wk" column on the left
showing each row's term number and week number (e.g. "T1" / "Wk 1") —
click it to open that week in Week view. Each day cell lists its actual
sessions (time and class name, one line per session) rather than just a
dot and a bare count.

Day and Month view both keep a session that falls on a public holiday
rather than dropping it — it's shown highlighted (an amber border/tint,
plus the holiday's name) so the teacher can see at a glance which of
that day's classes might be cancelled, since only they know which
observances actually do that for their school. Week view still excludes
it, matching the rest of that view's policy of leaving a plain school
day's own status blank. A session the teacher has explicitly cancelled
(see "cancellations" above) is dropped from all three views outright,
since that one is no longer a maybe.

The term calendar (`TERMS_2027`, `VACATIONS_2027`, `SCHOOL_HOLIDAYS_2027`
in `public/app.js`) is the 2027 Secondary School calendar from MOE's
press release, "School Terms and Holidays for 2027" (14 Jul 2026),
https://www.moe.gov.sg/news/press-releases/20260714-school-terms-and-holidays-for-2027.
Odd/Even week numbering resets to Week 1 (Odd) at the start of each term —
every 2027 term happens to start on a Monday. A date outside this range
(any year but 2027) shows "Outside school year" with no sessions; add
another year's dates the same way to extend it.

The Term view also has a "Download timetable (.ics)" button per semester,
for importing a semester's schedule into Google Calendar or any other
calendar app. It contains one event per scheduled session in that semester
(resolved by the same odd/even-week slot matching the other Schedule views
use) rather than a recurrence rule, since the rotation plus calendar
breaks aren't expressible as a single RRULE. Unlike the Schedule views, it
keeps the raw recurring schedule rather than resolving it against public
holidays — a session that falls on one is still included, but its title is
prefixed with "⚠" and its description notes the holiday, since only the
user knows which of their school's observances actually end up cancelling
that particular class; removing those is left to them after importing.
Vacation weeks between terms are still excluded (there's no slot data
covering them at all) and so are weekends (slots are Monday–Friday only).
Each event's start/end time is converted from Singapore time (a fixed
UTC+8 offset — Singapore has had no DST since 1982, so no timezone
database/VTIMEZONE block is needed) to UTC.

## Seating

A "Seating" tab on each class lets you lay out the room as a grid (rows x
columns) and drag enrolled students onto it. Different classrooms can have
different shapes: in "Edit layout" mode, click any cell to block it out
(an aisle, the teacher's desk, an odd-shaped room) so it isn't a seat at
all, rather than just leaving it empty.

Drag a student chip from "Unseated" onto a seat to place them, drag a
seated student onto another seat to swap the two, or drag a seated student
back into "Unseated" to remove them. Resizing the layout smaller drops any
blocked cells or seat assignments that fall outside the new bounds.
Unenrolling a student (or deleting them outright) always clears their seat
too, even though seating isn't a foreign-keyed relationship: `seating_layout`
and `seating_assignments` are JSON columns on `classes` (`db/seating.js`
holds the cleanup helper the enrollment/student delete routes call).

The layout also tracks basic room furniture: a whiteboard (always shown at
the front, not configurable), two doors, and the teacher's table — the
latter two each independently adjustable to the left or right side of the
room from "Edit layout" mode, since real classrooms vary. These settings
(`doors`, `teacherSide` on `seating_layout`) persist across resizing the
grid; only a brand-new layout gets the defaults (both doors on the left,
teacher's table on the left).

## Theme

The "Theme" button in the header cycles Auto → Light → Dark → Auto. Auto
follows the OS/browser's `prefers-color-scheme`; Light and Dark are an
explicit override. The choice is remembered per browser (`localStorage`)
and re-applied immediately on the next visit, before anything else loads,
so there's no flash of the wrong theme.

## Security notes

This app currently has **no authentication** — that was a deliberate choice
for a single-user, local-only setup. To keep it as safe as reasonably
possible under that constraint:

- The server binds to `127.0.0.1` by default, so it is not reachable from
  other devices on your network unless you explicitly change `HOST`.
- **Do not expose this app to the internet or a shared network as-is.** If
  you ever want to run it somewhere multiple people (or the public) can
  reach it, add authentication first (e.g. a login with hashed passwords and
  session cookies) — the route structure is already organized so that's a
  contained addition to `server.js` and each `routes/*.js` file.
- All SQL is written with parameterized queries via `better-sqlite3`
  (`db.prepare(...).run(...)`) — no string concatenation into SQL, which is
  what prevents SQL injection.
- All input is validated server-side with `express-validator` (types,
  lengths, enums, date formats) before it reaches the database, in addition
  to `CHECK` constraints in the SQLite schema itself as a second layer.
- The frontend builds all DOM nodes via `document.createElement` /
  `textContent` — it never uses `innerHTML` with server data, which
  prevents stored/reflected XSS from names, notes, etc.
- `helmet()` sets standard security headers, including a `Content-Security-Policy`
  that only allows same-origin scripts and styles.
- No CORS middleware is installed, so browsers will refuse cross-origin
  requests to the API by default.
- Request bodies are capped at 100kb and `/api` routes are rate-limited
  (300 requests/minute) as a backstop against runaway or abusive clients.
- `data/` (the SQLite file and its WAL/journal siblings) is excluded from
  git via `.gitignore` so student data is never accidentally committed.

## API overview

All endpoints are under `/api` and return JSON.

| Resource | Endpoints |
|---|---|
| Classes | `GET/POST /api/classes`, `GET/PUT/DELETE /api/classes/:id` |
| Students | `GET/POST /api/students`, `GET/PUT/DELETE /api/students/:id` |
| Enrollments | `POST /api/classes/:id/enrollments`, `DELETE /api/enrollments/:id` |
| Attendance | `GET/POST /api/classes/:id/attendance?date=YYYY-MM-DD`, `GET /api/enrollments/:id/attendance` |
| Assignments | `GET/POST /api/classes/:id/assignments`, `PUT/DELETE /api/assignments/:id` |
| Grades | `GET/POST /api/assignments/:id/grades`, `GET /api/classes/:id/gradebook` |

## Development

```bash
npm run dev   # restarts on file changes (Node's built-in --watch)
```
