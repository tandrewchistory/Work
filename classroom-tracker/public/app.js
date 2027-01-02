'use strict';

/* ============================== theme ============================== */
// Applied immediately (before anything else) so a stored preference never flashes the
// wrong theme on load. The CSS itself already has both the OS-driven @media block and
// the explicit [data-theme] override ready; this just decides which one wins.

const THEME_KEY = 'classroom-tracker-node:theme';
const THEME_CYCLE = ['auto', 'light', 'dark'];

function getStoredTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return THEME_CYCLE.includes(v) ? v : 'auto';
  } catch {
    return 'auto';
  }
}
function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') {
    document.documentElement.setAttribute('data-theme', theme);
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
  const btn = document.getElementById('theme-btn');
  if (btn) btn.textContent = `Theme: ${theme[0].toUpperCase()}${theme.slice(1)}`;
}
function setTheme(theme) {
  try { localStorage.setItem(THEME_KEY, theme); } catch {}
  applyTheme(theme);
}
applyTheme(getStoredTheme());
document.getElementById('theme-btn').addEventListener('click', () => {
  const next = THEME_CYCLE[(THEME_CYCLE.indexOf(getStoredTheme()) + 1) % THEME_CYCLE.length];
  setTheme(next);
});

const app = document.getElementById('app');
const STATUSES = ['present', 'absent', 'tardy', 'excused'];

// Every action (Remove, Cancel class, a subtab switch, ...) re-renders by clearing
// and rebuilding #app from scratch, which -- with no fix -- leaves the browser to
// clamp the old scroll position to whatever height the new content happens to have,
// reading as the page randomly "jumping" out from under whoever clicked. Record the
// scroll position the instant a button is clicked (capture phase, before any click
// handler runs), then restore it once #app's content has finished changing --
// debounced so an async render (several DOM mutations in a row, since this app's
// renders await API calls) only restores once, after the last of them.
(function preserveScrollAcrossRerenders() {
  let pendingScrollY = null;
  let restoreTimer = null;
  document.addEventListener('click', (e) => {
    if (e.target.closest('button')) pendingScrollY = window.scrollY;
  }, true);
  const observer = new MutationObserver(() => {
    if (pendingScrollY === null) return;
    clearTimeout(restoreTimer);
    const y = pendingScrollY;
    restoreTimer = setTimeout(() => { window.scrollTo(0, y); pendingScrollY = null; }, 0);
  });
  observer.observe(app, { childList: true, subtree: true });
})();

const DAYS = [
  { code: 'Mon', label: 'Monday' },
  { code: 'Tue', label: 'Tuesday' },
  { code: 'Wed', label: 'Wednesday' },
  { code: 'Thu', label: 'Thursday' },
  { code: 'Fri', label: 'Friday' },
];

// Period start times: 35-minute steps from 7:30am to 3:05pm inclusive
// (the last period starts at 3:05pm and ends at 3:40pm).
const TIMES = (() => {
  const times = [];
  for (let mins = 7 * 60 + 30; mins <= 15 * 60 + 40 - 35; mins += 35) {
    times.push(`${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`);
  }
  return times;
})();

// Period end times: 35-minute steps from 8:05am to 3:40pm inclusive (one step
// past every possible start, so the last period can end at 3:40pm).
const END_TIMES = (() => {
  const times = [];
  for (let mins = 7 * 60 + 30 + 35; mins <= 15 * 60 + 40; mins += 35) {
    times.push(`${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`);
  }
  return times;
})();

function formatTime(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const period = h < 12 ? 'am' : 'pm';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')}${period}`;
}

function addMinutes(hhmm, delta) {
  const [h, m] = hhmm.split(':').map(Number);
  const total = h * 60 + m + delta;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}
// "35 min", "1h 10min", "2h" -- however many whole periods a slot spans.
function formatDuration(time, end) {
  const mins = toMinutes(end) - toMinutes(time);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (!h) return `${m} min`;
  return m ? `${h}h ${m}min` : `${h}h`;
}

function formatSlots(slots) {
  if (!slots) return '';
  if (typeof slots === 'string') return slots; // data saved before the day/time picker existed
  return slots.length
    ? slots.map((s) => `${s.day} ${formatTime(s.time)}${s.end ? '–' + formatTime(s.end) : ''}`).join(', ')
    : '';
}

/* ============================== 2027 term calendar (Secondary Schools) ==============================
 * Source: MOE press release, "School Terms and Holidays for 2027" (14 Jul 2026),
 * https://www.moe.gov.sg/news/press-releases/20260714-school-terms-and-holidays-for-2027
 * — the MK/PRI/SEC calendar. Term IV officially runs to Fri 19 Nov 2027; schools used
 * as O-Level (SEC) exam venues finish on Fri 29 Oct 2027 instead (per the source's own
 * footnote) — this uses the general end date, since most secondary schools aren't exam venues.
 * Children's Day (8 Oct) is omitted: the source marks it primary-school-only.
 */
const TERMS_2027 = [
  { name: 'Term 1', start: '2027-01-04', end: '2027-03-12' },
  { name: 'Term 2', start: '2027-03-22', end: '2027-05-28' },
  { name: 'Term 3', start: '2027-06-28', end: '2027-09-03' },
  { name: 'Term 4', start: '2027-09-13', end: '2027-11-19' },
];
const VACATIONS_2027 = [
  { name: 'March Holidays', start: '2027-03-13', end: '2027-03-21' },
  { name: 'June Holidays', start: '2027-05-29', end: '2027-06-27' },
  { name: 'September Holidays', start: '2027-09-04', end: '2027-09-12' },
  { name: 'Year-End Holidays', start: '2027-11-20', end: '2027-12-31' },
];
// Single-day school closures that fall within term time (public holidays and their
// in-lieu days, plus MOE's own "scheduled school holidays"). Weekend public holidays
// that don't shift a school day (e.g. Hari Raya Haji falling on a weekday are listed;
// a Saturday holiday with no stated day-off-in-lieu is not, since school isn't on anyway).
const SCHOOL_HOLIDAYS_2027 = [
  { date: '2027-02-08', name: 'Chinese New Year (public holiday)' },
  { date: '2027-02-09', name: 'Chinese New Year (day off in lieu)' },
  { date: '2027-03-10', name: 'Hari Raya Puasa' },
  { date: '2027-03-26', name: 'Good Friday' },
  { date: '2027-05-03', name: 'Labour Day (day off in lieu)' },
  { date: '2027-05-17', name: 'Hari Raya Haji' },
  { date: '2027-05-20', name: 'Vesak Day' },
  { date: '2027-07-05', name: 'Youth Day (observed)' },
  { date: '2027-08-09', name: 'National Day' },
  { date: '2027-08-10', name: 'Day after National Day' },
  { date: '2027-09-03', name: "Teachers' Day" },
  { date: '2027-10-28', name: 'Deepavali' },
];

const WEEKDAY_CODES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function addDaysISO(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function daysBetweenISO(a, b) {
  return Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
}
function weekdayCode(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  return WEEKDAY_CODES[(d.getUTCDay() + 6) % 7];
}
function mondayOfWeek(iso) {
  return addDaysISO(iso, -WEEKDAY_CODES.indexOf(weekdayCode(iso)));
}
function sundayOfWeek(iso) {
  return addDaysISO(iso, -((WEEKDAY_CODES.indexOf(weekdayCode(iso)) + 1) % 7));
}
function todayISO() {
  return new Date().toISOString().slice(0, 10);
}
function formatDateLong(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
function formatMonthYear(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
function formatDateShort(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}
function formatDateDDMM(iso) {
  return `${iso.slice(8, 10)}-${iso.slice(5, 7)}`;
}

// The term calendar's own default landing date: "today" if it falls inside the loaded
// calendar year, otherwise Term 1's first day — "today" is almost always outside the
// loaded year until a future year's dates are added here too.
function defaultScheduleDate() {
  const t = todayISO();
  return (t >= '2027-01-01' && t <= '2027-12-31') ? t : TERMS_2027[0].start;
}

// A class's timetable only holds for one semester — Term 1 & 2, or Term 3 & 4 — since
// the real timetable changes between them. A class that continues into the other
// semester (same teaching group, new slots) is entered as a separate class record.
const SEMESTERS = [
  { value: 1, label: 'Semester 1 (Term 1 & 2)' },
  { value: 2, label: 'Semester 2 (Term 3 & 4)' },
];
function termSemester(term) {
  const idx = TERMS_2027.indexOf(term);
  return idx < 0 ? null : Math.floor(idx / 2) + 1;
}

// A fixed palette rather than a free-text color picker, so every class color stays
// legible as both a solid accent and a translucent tint, in light and dark mode alike.
const CLASS_COLORS = [
  { key: 'slate', name: 'Slate', hex: '#475569' },
  { key: 'red', name: 'Red', hex: '#dc2626' },
  { key: 'orange', name: 'Orange', hex: '#ea580c' },
  { key: 'amber', name: 'Amber', hex: '#d97706' },
  { key: 'green', name: 'Green', hex: '#16a34a' },
  { key: 'teal', name: 'Teal', hex: '#0d9488' },
  { key: 'blue', name: 'Blue', hex: '#2563eb' },
  { key: 'indigo', name: 'Indigo', hex: '#4f46e5' },
  { key: 'purple', name: 'Purple', hex: '#9333ea' },
  { key: 'pink', name: 'Pink', hex: '#db2777' },
];
function classColorKey(cls) {
  if (CLASS_COLORS.some((c) => c.key === cls.color)) return cls.color;
  // Classes saved before colors existed never chose one -- spread them deterministically
  // across the palette (by id) rather than defaulting every one to the same color.
  return CLASS_COLORS[((cls.id || 0) - 1 + CLASS_COLORS.length * 100) % CLASS_COLORS.length].key;
}
function classColorHex(cls) {
  return CLASS_COLORS.find((c) => c.key === classColorKey(cls)).hex;
}
function hexToRgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// Everything the schedule views need to know about one calendar date: which term (if
// any) it falls in, which week of that term (0-indexed) and whether that week is Odd or
// Even, whether it's a weekend/holiday/vacation day, and whether school actually runs.
// Odd/Even numbering resets to Week 0 (Odd) at the start of each term — every 2027 term
// happens to start on a Monday, so week boundaries line up exactly.
function getDayInfo(iso) {
  const term = TERMS_2027.find((t) => iso >= t.start && iso <= t.end) || null;
  const vacation = !term ? (VACATIONS_2027.find((v) => iso >= v.start && iso <= v.end) || null) : null;
  const holiday = SCHOOL_HOLIDAYS_2027.find((h) => h.date === iso) || null;
  const dow = weekdayCode(iso);
  const isWeekend = dow === 'Sat' || dow === 'Sun';
  let weekIndex = null;
  let parity = null;
  if (term) {
    weekIndex = daysBetweenISO(term.start, mondayOfWeek(iso)) / 7;
    parity = weekIndex % 2 === 0 ? 'Odd' : 'Even';
  }
  const isSchoolDay = !!term && !isWeekend && !holiday;
  return { date: iso, term, vacation, holiday, dow, isWeekend, weekIndex, parity, isSchoolDay };
}

// All of a date's class sessions, resolved from each class's odd/even-week slots against
// that date's actual parity, plus any lesson plan logged for that class on that date.
// Unlike the offline versions, classes/lessons are passed in (fetched via the API) rather
// than read from a global in-memory store.
function sessionsForDayInfo(info, iso, classes, lessons, cancellations) {
  const field = info.parity === 'Odd' ? 'odd_week_slots' : 'even_week_slots';
  const cancelledSet = new Set((cancellations || []).map((c) => `${c.class_id}|${c.date}`));
  const sessions = [];
  for (const cls of classes) {
    if (termSemester(info.term) !== (cls.semester || 1)) continue;
    if (cls.end_date && iso > cls.end_date) continue;
    if (cancelledSet.has(`${cls.id}|${iso}`)) continue;
    for (const slot of (cls[field] || [])) {
      if (slot.day === info.dow) {
        sessions.push({ classId: cls.id, className: cls.name, subject: cls.subject, venue: cls.venue, time: slot.time, end: slot.end, color: classColorHex(cls) });
      }
    }
  }
  sessions.sort((a, b) => a.time.localeCompare(b.time));
  for (const s of sessions) {
    const lesson = lessons.find((l) => l.class_id === s.classId && l.date === iso);
    s.lessonTopic = lesson ? lesson.topic : null;
  }
  return sessions;
}

function getSessionsForDate(iso, classes, lessons, cancellations) {
  const info = getDayInfo(iso);
  if (!info.isSchoolDay) return { info, sessions: [] };
  return { info, sessions: sessionsForDayInfo(info, iso, classes, lessons, cancellations) };
}

// Like getSessionsForDate, but keeps a session on a public-holiday date within a term
// instead of dropping it (still dropping weekends and anything outside a term, i.e. the
// vacation weeks between terms). The .ics export uses this: it keeps the full recurring
// schedule and leaves removing any session a holiday actually cancels to whoever
// imports it, since only they know which of their school's observances do that.
function getRawSessionsForDate(iso, classes, lessons, cancellations) {
  const info = getDayInfo(iso);
  if (!info.term || info.isWeekend) return { info, sessions: [] };
  return { info, sessions: sessionsForDayInfo(info, iso, classes, lessons, cancellations) };
}

/* ---------- ICS export ---------- */

// The school calendar is Singapore time (UTC+8, no DST ever observed), so converting
// to UTC is a fixed offset rather than anything timezone-library-worthy; writing
// events in UTC (trailing Z) keeps the file simple and avoids needing a VTIMEZONE block.
function icsDateTimeUTC(iso, hhmm) {
  const d = new Date(`${iso}T${hhmm}:00+08:00`);
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}
function icsEscape(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}
// RFC 5545 content lines over 75 octets are folded onto a continuation line that
// starts with a single space; Google Calendar tolerates unfolded lines anyway, but
// folding keeps the file spec-correct for any other calendar app that's stricter.
function icsFoldLine(line) {
  const limit = 75;
  if (line.length <= limit) return line;
  let result = line.slice(0, limit);
  let rest = line.slice(limit);
  while (rest.length) {
    result += '\r\n ' + rest.slice(0, limit - 1);
    rest = rest.slice(limit - 1);
  }
  return result;
}

// One VEVENT per actual scheduled session in the semester (not a recurrence rule),
// since the odd/even-week rotation plus holidays/vacations aren't expressible as a
// single simple RRULE — walking every day via getSessionsForDate already resolves
// all of that correctly, so this just collects what it returns.
function buildSemesterICS(semester, classes, lessons, cancellations) {
  const terms = TERMS_2027.filter((t) => termSemester(t) === semester);
  const events = [];
  for (const term of terms) {
    for (let iso = term.start; iso <= term.end; iso = addDaysISO(iso, 1)) {
      const { info, sessions } = getRawSessionsForDate(iso, classes, lessons, cancellations);
      for (const s of sessions) events.push({ ...s, date: iso, holidayName: info.holiday ? info.holiday.name : null });
    }
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Classroom Tracker//Semester Timetable//EN', 'CALSCALE:GREGORIAN'];
  for (const ev of events) {
    lines.push('BEGIN:VEVENT');
    lines.push(icsFoldLine(`UID:${ev.classId}-${ev.date}-${ev.time.replace(':', '')}@classroom-tracker`));
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART:${icsDateTimeUTC(ev.date, ev.time)}`);
    lines.push(`DTEND:${icsDateTimeUTC(ev.date, ev.end)}`);
    lines.push(icsFoldLine(`SUMMARY:${icsEscape((ev.holidayName ? '\u26a0 ' : '') + ev.className)}`));
    if (ev.venue) lines.push(icsFoldLine(`LOCATION:${icsEscape(ev.venue)}`));
    const descParts = [];
    if (ev.lessonTopic) descParts.push(`Topic: ${ev.lessonTopic}`);
    if (ev.holidayName) descParts.push(`Note: this date is a public holiday (${ev.holidayName}) \u2014 check whether this class actually runs, and delete this event if not.`);
    if (descParts.length) lines.push(icsFoldLine(`DESCRIPTION:${icsEscape(descParts.join('\n'))}`));
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

function downloadIcs(semester, classes, lessons, cancellations) {
  const blob = new Blob([buildSemesterICS(semester, classes, lessons, cancellations)], { type: 'text/calendar' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `classroom-tracker-semester-${semester}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* ---------- tiny DOM helper (keeps all user data out of innerHTML) ---------- */
function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined) node.setAttribute(k, v);
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

/* ---------- API wrapper ---------- */
async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.error || (data.details && data.details.map((d) => d.msg).join(', ')) || 'Request failed';
    throw new Error(msg);
  }
  return data;
}

function showError(container, err) {
  container.appendChild(el('div', { class: 'error' }, err.message));
}

/* ---------- router ---------- */
function currentRoute() {
  const hash = location.hash.replace(/^#\/?/, '');
  const parts = hash.split('/').filter(Boolean);
  return parts.length ? parts : ['classes'];
}

window.addEventListener('hashchange', render);
window.addEventListener('DOMContentLoaded', () => {
  if (!location.hash) location.hash = '#/classes';
  render();
});

function render() {
  const parts = currentRoute();
  document.querySelectorAll('nav a').forEach((a) => {
    a.classList.toggle('active', parts[0] && a.getAttribute('href') === `#/${parts[0]}`);
  });
  clear(app);

  if (parts[0] === 'classes' && parts[1]) {
    renderClassDetail(Number(parts[1]), parts[2] || 'roster', parts[3]);
  } else if (parts[0] === 'students' && parts[1]) {
    renderStudentDetail(Number(parts[1]));
  } else if (parts[0] === 'students') {
    renderStudentsList();
  } else if (parts[0] === 'schedule') {
    renderSchedule(parts[1] || 'day', parts[2]);
  } else {
    renderClassesList();
  }
}

/* ---------- Classes list ---------- */
const LEVELS = ['Sec 1', 'Sec 2', 'Sec 3', 'Sec 4'];

// Optional -- a student's gender is left unset until chosen. Stored as 'M'/'F'/null
// rather than full words so a roster row's sort key and display logic stay simple.
const GENDERS = [
  { value: '', label: '\u2014 Not specified \u2014' },
  { value: 'M', label: 'Male' },
  { value: 'F', label: 'Female' },
];
function genderLabel(value) {
  return (GENDERS.find((g) => g.value === (value || '')) || GENDERS[0]).label;
}
// A bare letter (blank when unspecified) for a table column that needs a compact
// display rather than "Male"/"Female"/"— Not specified —" repeated down every row.
function genderShortLabel(value) {
  return value === 'M' || value === 'F' ? value : '';
}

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
  'FTT', 'Assembly',
  'Other',
];

function buildLevelSelect(selected) {
  const select = el('select', {});
  for (const lvl of LEVELS) select.appendChild(el('option', { value: lvl }, lvl));
  select.value = selected || LEVELS[0];
  return select;
}
function buildSubjectSelect(selected) {
  const options = selected && !SUBJECTS.includes(selected) ? [selected, ...SUBJECTS] : SUBJECTS;
  const select = el('select', {});
  for (const subj of options) select.appendChild(el('option', { value: subj }, subj));
  select.value = selected || SUBJECTS[0];
  return select;
}
function buildSemesterSelect(selected) {
  const select = el('select', {});
  for (const s of SEMESTERS) select.appendChild(el('option', { value: String(s.value) }, s.label));
  select.value = String(selected || 1);
  return select;
}
function buildGenderSelect(selected) {
  const select = el('select', {});
  for (const g of GENDERS) select.appendChild(el('option', { value: g.value }, g.label));
  select.value = selected === 'M' || selected === 'F' ? selected : '';
  return select;
}
// A row of clickable swatches rather than a <select>, so the color itself is what's
// picked from, not just its name.
function buildColorPicker(selected) {
  let current = CLASS_COLORS.some((c) => c.key === selected) ? selected : CLASS_COLORS[0].key;
  const row = el('div', { class: 'color-picker' });
  function renderSwatches() {
    clear(row);
    for (const c of CLASS_COLORS) {
      const swatch = el('button', {
        type: 'button', class: `color-swatch${c.key === current ? ' color-swatch-selected' : ''}`,
        title: c.name, style: `background:${c.hex}`,
      });
      swatch.addEventListener('click', () => { current = c.key; renderSwatches(); });
      row.appendChild(swatch);
    }
  }
  renderSwatches();
  return { element: row, getColor: () => current };
}

function compareClasses(a, b, sortBy) {
  const byLevel = () => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level);
  const byGroup = () => a.teaching_group.localeCompare(b.teaching_group);
  const bySubject = () => a.subject.localeCompare(b.subject);
  if (sortBy === 'subject') return bySubject() || byLevel() || byGroup();
  if (sortBy === 'teaching_group') return byGroup() || byLevel() || bySubject();
  return byLevel() || byGroup() || bySubject();
}

async function renderClassesList() {
  clear(app);
  const panel = el('div', { class: 'panel' }, [el('h2', {}, 'Classes')]);
  app.appendChild(panel);

  const form = el('form', {});
  const topRow = el('div', { class: 'row' });
  const levelSelect = buildLevelSelect();
  const teachingGroup = el('input', { placeholder: 'Class / Teaching Group', required: 'true', maxlength: '100' });
  const subjectSelect = buildSubjectSelect();
  const venue = el('input', { placeholder: 'Venue', maxlength: '50' });
  topRow.append(
    el('div', {}, [el('label', {}, 'Level'), levelSelect]),
    el('div', {}, [el('label', {}, 'Class / Teaching Group'), teachingGroup]),
    el('div', {}, [el('label', {}, 'Subject'), subjectSelect]),
    el('div', {}, [el('label', {}, 'Venue'), venue])
  );

  const semesterSelect = buildSemesterSelect();
  const colorPicker = buildColorPicker();
  const endDate = el('input', { type: 'date' });
  const semesterRow = el('div', { class: 'row' }, [
    el('div', {}, [el('label', {}, 'Semester'), semesterSelect]),
    el('div', {}, [el('label', {}, 'Color'), colorPicker.element]),
    el('div', {}, [el('label', {}, 'Ends on (optional)'), endDate]),
    el('p', { class: 'muted semester-hint' }, 'The timetable below is only accurate for this semester — add a separate class for the other semester if the slots change. Leave "Ends on" blank unless this particular class stops before the semester itself does.'),
  ]);

  const oddPicker = buildSlotPicker();
  const evenPicker = buildSlotPicker();
  const slotsRow = el('div', { class: 'row' });
  slotsRow.append(
    el('div', {}, [el('label', {}, 'Odd week slots'), oddPicker.element]),
    el('div', {}, [el('label', {}, 'Even week slots'), evenPicker.element])
  );

  const submit = el('button', { type: 'submit' }, 'Add class');
  const errBox = el('div', {});
  form.append(topRow, semesterRow, slotsRow, submit, errBox);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clear(errBox);
    try {
      await api('/api/classes', {
        method: 'POST',
        body: {
          level: levelSelect.value, teaching_group: teachingGroup.value, subject: subjectSelect.value, venue: venue.value,
          semester: Number(semesterSelect.value), color: colorPicker.getColor(),
          odd_week_slots: oddPicker.getSlots(), even_week_slots: evenPicker.getSlots(), end_date: endDate.value || undefined,
        },
      });
      renderClassesList();
    } catch (err) { showError(errBox, err); }
  });
  panel.append(form);

  const listPanel = el('div', { class: 'panel' });
  app.appendChild(listPanel);

  try {
    const allClasses = await api('/api/classes');
    if (!allClasses.length) {
      listPanel.appendChild(el('p', { class: 'muted' }, 'No classes yet. Add one above.'));
      return;
    }

    let filterLevel = 'All';
    let filterSubject = 'All';
    let sortBy = 'level';

    const toolbar = el('div', { class: 'row' });
    const levelFilter = el('select', {});
    levelFilter.appendChild(el('option', { value: 'All' }, 'All levels'));
    for (const lvl of LEVELS) levelFilter.appendChild(el('option', { value: lvl }, lvl));
    levelFilter.addEventListener('change', () => { filterLevel = levelFilter.value; renderList(); });

    const subjectsPresent = Array.from(new Set(allClasses.map((c) => c.subject))).sort((a, b) => a.localeCompare(b));
    const subjectFilter = el('select', {});
    subjectFilter.appendChild(el('option', { value: 'All' }, 'All subjects'));
    for (const subj of subjectsPresent) subjectFilter.appendChild(el('option', { value: subj }, subj));
    subjectFilter.addEventListener('change', () => { filterSubject = subjectFilter.value; renderList(); });

    const sortSelect = el('select', {});
    sortSelect.append(
      el('option', { value: 'level' }, 'Sort by Level'),
      el('option', { value: 'subject' }, 'Sort by Subject'),
      el('option', { value: 'teaching_group' }, 'Sort by Class / Teaching Group')
    );
    sortSelect.addEventListener('change', () => { sortBy = sortSelect.value; renderList(); });

    toolbar.append(
      el('div', {}, [el('label', {}, 'Filter by level'), levelFilter]),
      el('div', {}, [el('label', {}, 'Filter by subject'), subjectFilter]),
      el('div', {}, [el('label', {}, 'Sort'), sortSelect])
    );
    listPanel.appendChild(toolbar);

    const tableWrap = el('div', {});
    listPanel.appendChild(tableWrap);

    function renderList() {
      clear(tableWrap);
      const filtered = allClasses
        .filter((c) => (filterLevel === 'All' || c.level === filterLevel) && (filterSubject === 'All' || c.subject === filterSubject))
        .sort((a, b) => compareClasses(a, b, sortBy));

      if (!filtered.length) {
        tableWrap.appendChild(el('p', { class: 'muted' }, 'No classes match these filters.'));
        return;
      }

      const table = el('table');
      table.appendChild(el('thead', {}, el('tr', {}, [
        el('th', {}, ''), el('th', {}, 'Level'), el('th', {}, 'Class / Teaching Group'), el('th', {}, 'Subject'), el('th', {}, 'Venue'), el('th', {}, 'Sem'),
        el('th', {}, 'Odd Week Slots'), el('th', {}, 'Even Week Slots'),
        el('th', {}, 'Students'), el('th', {}, ''),
      ])));
      const tbody = el('tbody');
      for (const c of filtered) {
        const del = el('button', { class: 'danger' }, 'Delete');
        del.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!confirm(`Delete "${c.name}"? This removes its roster, attendance, and grades.`)) return;
          await api(`/api/classes/${c.id}`, { method: 'DELETE' });
          renderClassesList();
        });
        const tr = el('tr', { class: 'clickable' }, [
          el('td', {}, el('span', { class: 'class-color-dot', style: `background:${classColorHex(c)}` })),
          el('td', {}, c.level), el('td', {}, c.teaching_group), el('td', {}, c.subject), el('td', {}, c.venue || ''), el('td', {}, String(c.semester || 1)),
          el('td', { class: 'form-class' }, formatSlots(c.odd_week_slots)), el('td', { class: 'form-class' }, formatSlots(c.even_week_slots)),
          el('td', {}, String(c.student_count)), el('td', {}, del),
        ]);
        tr.addEventListener('click', () => { location.hash = `#/classes/${c.id}`; });
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      tableWrap.appendChild(table);
    }

    renderList();
  } catch (err) { showError(listPanel, err); }
}

/* ---------- Class detail ---------- */
async function renderClassDetail(id, subtab, extra) {
  clear(app);
  let cls;
  try {
    cls = await api(`/api/classes/${id}`);
  } catch (err) {
    app.appendChild(el('div', { class: 'panel' }, [showErrorInline(err)]));
    return;
  }

  app.appendChild(el('div', { class: 'crumbs' }, [
    linkBack('Classes', '#/classes'), ' / ',
    el('span', { class: 'class-color-dot', style: `background:${classColorHex(cls)}` }),
    ' ', el('strong', {}, cls.name),
  ]));

  if (subtab === 'edit') {
    const editPanel = el('div', { class: 'panel' });
    app.appendChild(editPanel);
    renderClassEdit(editPanel, cls, id);
    return;
  }

  const infoItems = [
    el('span', {}, ['Semester ', el('strong', {}, String(cls.semester || 1))]),
    cls.venue ? el('span', {}, ['Venue ', el('strong', {}, cls.venue)]) : null,
    cls.odd_week_slots && cls.odd_week_slots.length ? el('span', {}, ['Odd wk ', el('strong', {}, formatSlots(cls.odd_week_slots))]) : null,
    cls.even_week_slots && cls.even_week_slots.length ? el('span', {}, ['Even wk ', el('strong', {}, formatSlots(cls.even_week_slots))]) : null,
    cls.end_date ? el('span', {}, ['Ends ', el('strong', {}, formatDateShort(cls.end_date))]) : null,
  ].filter(Boolean);
  const editBtn = el('button', { class: 'secondary' }, 'Edit class');
  editBtn.addEventListener('click', () => { location.hash = `#/classes/${id}/edit`; });
  app.appendChild(el('div', {
    class: 'class-header-row', style: `border-left: 4px solid ${classColorHex(cls)}; padding-left: 12px;`,
  }, [
    infoItems.length ? el('div', { class: 'profile-meta' }, infoItems) : el('div', {}),
    editBtn,
  ]));

  // "dates" was a separate tab before Lesson Plans absorbed it; keep old links working.
  if (subtab === 'dates') { location.hash = `#/classes/${id}/lessons`; return; }

  // Attendance used to be its own tab; it's now taken per-date from the Roster tab
  // directly, so an old link to it lands on Roster instead.
  if (subtab === 'attendance') { location.hash = `#/classes/${id}/roster`; return; }

  const subtabs = el('div', { class: 'subtabs' });
  for (const [key, label] of [['roster', 'Roster'], ['lessons', 'Lesson Plans'], ['seating', 'Seating'], ['gradebook', 'Gradebook']]) {
    const btn = el('button', { class: key === subtab ? 'active' : '' }, label);
    btn.addEventListener('click', () => { location.hash = `#/classes/${id}/${key}`; });
    subtabs.appendChild(btn);
  }
  app.appendChild(subtabs);

  const panel = el('div', { class: 'panel' });
  app.appendChild(panel);

  if (subtab === 'gradebook') return renderGradebook(panel, cls, id);
  if (subtab === 'lessons') return renderLessons(panel, cls, id);
  if (subtab === 'seating') return renderSeating(panel, cls, id, extra === 'edit');
  return renderRoster(panel, cls, id);
}

// Every actual calendar date this class meets, grouped by term -- resolved from its
// odd/even-week slots against the real term calendar, restricted to the one semester
// (Term 1+2 or Term 3+4) its timetable is entered for.
// Unlike the regular Schedule views, this keeps a date that falls on a public holiday
// (flagged with the holiday's name) instead of dropping it -- Lesson Plans wants to
// show every slot the rotation puts on the calendar, holidays included, since only the
// teacher knows which ones end up cancelled. Weekends and the vacation weeks between
// terms are still excluded (there's no slot data for those at all). `cancelledDates`
// (a Set of ISO date strings for this one class) flags a date the teacher has
// explicitly cancelled, for the same reason -- kept rather than hidden.
function classLessonDates(cls, cancelledDates = new Set()) {
  const semester = cls.semester || 1;
  const terms = TERMS_2027.filter((t) => termSemester(t) === semester);
  return terms.map((term) => {
    const dates = [];
    let cursor = term.start;
    while (cursor <= term.end) {
      const info = getDayInfo(cursor);
      if (info.term && !info.isWeekend && !(cls.end_date && cursor > cls.end_date)) {
        const field = info.parity === 'Odd' ? 'odd_week_slots' : 'even_week_slots';
        for (const slot of (cls[field] || [])) {
          if (slot.day === info.dow) {
            dates.push({
              date: cursor, time: slot.time, end: slot.end, parity: info.parity,
              holidayName: info.holiday ? info.holiday.name : null,
              cancelled: cancelledDates.has(cursor),
            });
          }
        }
      }
      cursor = addDaysISO(cursor, 1);
    }
    dates.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
    return { term, dates };
  });
}


function renderClassEdit(panel, cls, id) {
  panel.appendChild(el('h2', {}, `Edit ${cls.name}`));

  const form = el('form', {});
  const topRow = el('div', { class: 'row' });
  const levelSelect = buildLevelSelect(cls.level);
  const teachingGroup = el('input', { placeholder: 'Class / Teaching Group', required: 'true', maxlength: '100', value: cls.teaching_group });
  const subjectSelect = buildSubjectSelect(cls.subject);
  const venue = el('input', { placeholder: 'Venue', maxlength: '50', value: cls.venue || '' });
  topRow.append(
    el('div', {}, [el('label', {}, 'Level'), levelSelect]),
    el('div', {}, [el('label', {}, 'Class / Teaching Group'), teachingGroup]),
    el('div', {}, [el('label', {}, 'Subject'), subjectSelect]),
    el('div', {}, [el('label', {}, 'Venue'), venue])
  );

  const semesterSelect = buildSemesterSelect(cls.semester);
  const colorPicker = buildColorPicker(classColorKey(cls));
  const endDate = el('input', { type: 'date', value: cls.end_date || '' });
  const semesterRow = el('div', { class: 'row' }, [
    el('div', {}, [el('label', {}, 'Semester'), semesterSelect]),
    el('div', {}, [el('label', {}, 'Color'), colorPicker.element]),
    el('div', {}, [el('label', {}, 'Ends on (optional)'), endDate]),
    el('p', { class: 'muted semester-hint' }, 'The timetable below is only accurate for this semester — add a separate class for the other semester if the slots change. Leave "Ends on" blank unless this particular class stops before the semester itself does.'),
  ]);

  const oddPicker = buildSlotPicker(cls.odd_week_slots);
  const evenPicker = buildSlotPicker(cls.even_week_slots);
  const slotsRow = el('div', { class: 'row' });
  slotsRow.append(
    el('div', {}, [el('label', {}, 'Odd week slots'), oddPicker.element]),
    el('div', {}, [el('label', {}, 'Even week slots'), evenPicker.element])
  );

  const errBox = el('div', {});
  const saveBtn = el('button', { type: 'submit' }, 'Save');
  const cancelBtn = el('button', { type: 'button', class: 'secondary' }, 'Cancel');
  form.append(topRow, semesterRow, slotsRow, el('div', { class: 'edit-actions' }, [saveBtn, cancelBtn]));

  cancelBtn.addEventListener('click', () => { location.hash = `#/classes/${id}/roster`; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clear(errBox);
    try {
      await api(`/api/classes/${id}`, {
        method: 'PUT',
        body: {
          level: levelSelect.value, teaching_group: teachingGroup.value, subject: subjectSelect.value, venue: venue.value,
          semester: Number(semesterSelect.value), color: colorPicker.getColor(),
          odd_week_slots: oddPicker.getSlots(), even_week_slots: evenPicker.getSlots(), end_date: endDate.value || undefined,
        },
      });
      location.hash = `#/classes/${id}/roster`;
    } catch (err) { showError(errBox, err); }
  });

  panel.append(form, errBox);
}

function linkBack(label, href) {
  const a = el('a', {}, label);
  a.addEventListener('click', () => { location.hash = href; });
  return a;
}
// A student's preferred name is shown as part of their full name wherever both are
// known: if the preferred name already appears as a whole word inside the full name,
// just bold that word (e.g. "Mohammed **Ali** Hassan"); otherwise append it in
// parentheses (e.g. "Tan Wei Ming (Wei)") so neither name is ever lost.
function formatStudentNameNodes(student) {
  const full = student.full_name;
  const pref = (student.name || '').trim();
  if (!full) return [pref];
  if (!pref) return [el('strong', {}, full)];
  const escaped = pref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`\\b${escaped}\\b`, 'i').exec(full);
  if (match) {
    const before = full.slice(0, match.index);
    const matched = full.slice(match.index, match.index + match[0].length);
    const after = full.slice(match.index + match[0].length);
    return [before, el('strong', {}, matched), after].filter((part) => part !== '');
  }
  return [`${full} (${pref})`];
}
// For spots that need a single plain-text label (a seating chip, a dropdown option)
// rather than the bolded/annotated nodes above -- falls back to the full name when
// no preferred name was given.
function studentShortLabel(student) {
  const pref = (student.name || '').trim();
  return pref || student.full_name;
}
function studentLink(label, studentId) {
  const a = el('a', { class: 'student-link' }, label);
  a.addEventListener('click', (e) => { e.stopPropagation(); location.hash = `#/students/${studentId}`; });
  return a;
}
function classLink(label, classId) {
  const a = el('a', { class: 'class-link' }, label);
  a.addEventListener('click', (e) => { e.stopPropagation(); location.hash = `#/classes/${classId}/roster`; });
  return a;
}

function showErrorInline(err) {
  return el('div', { class: 'error' }, err.message);
}

// Day + time dropdown pair with an "Add slot" button and removable chips.
// Returns { element, getSlots() } so a form can pull the current list on submit.
function buildSlotPicker(initialSlots = []) {
  // Lenient on the way in (silently drops anything malformed, e.g. slots
  // saved before the end-time picker existed) — the server is the strict
  // gate on save.
  let slots = (Array.isArray(initialSlots) ? initialSlots : []).filter((s) => s && DAYS.some((d) => d.code === s.day) && TIMES.includes(s.time) && END_TIMES.includes(s.end) && s.end > s.time);
  const daySelect = el('select');
  for (const d of DAYS) daySelect.appendChild(el('option', { value: d.code }, d.label));
  const startSelect = el('select');
  for (const t of TIMES) startSelect.appendChild(el('option', { value: t }, formatTime(t)));
  const endSelect = el('select');
  const addBtn = el('button', { type: 'button', class: 'secondary' }, '+ Add');
  const chipRow = el('div', { class: 'slot-chips' });

  function refreshEndOptions() {
    const previous = endSelect.value;
    clear(endSelect);
    const options = END_TIMES.filter((t) => t > startSelect.value);
    for (const t of options) endSelect.appendChild(el('option', { value: t }, formatTime(t)));
    const defaultEnd = addMinutes(startSelect.value, 35);
    endSelect.value = options.includes(previous) ? previous : (options.includes(defaultEnd) ? defaultEnd : options[0]);
  }
  startSelect.addEventListener('change', refreshEndOptions);
  refreshEndOptions();

  function renderChips() {
    clear(chipRow);
    if (!slots.length) {
      chipRow.appendChild(el('span', { class: 'muted' }, 'No slots added yet'));
      return;
    }
    slots.forEach((s, i) => {
      const remove = el('button', { type: 'button', class: 'chip-remove' }, '×');
      remove.addEventListener('click', () => { slots.splice(i, 1); renderChips(); });
      chipRow.appendChild(el('span', { class: 'chip' }, [`${s.day} ${formatTime(s.time)}–${formatTime(s.end)}`, remove]));
    });
  }
  renderChips();

  addBtn.addEventListener('click', () => {
    const slot = { day: daySelect.value, time: startSelect.value, end: endSelect.value };
    if (slots.some((s) => s.day === slot.day && s.time === slot.time && s.end === slot.end)) return;
    slots.push(slot);
    renderChips();
  });

  const element = el('div', {}, [
    el('div', { class: 'row slot-row' }, [daySelect, startSelect, el('span', { class: 'slot-to' }, 'to'), endSelect, addBtn]),
    chipRow,
  ]);
  return { element, getSlots: () => slots };
}

// Attendance used to be a separate tab; it's folded in here so a teacher can take
// attendance for a date right alongside the roster it's for, instead of flipping
// between two pages with the same student list. A student with no record yet for
// the chosen date defaults to "present" -- the common case -- so the teacher only
// has to touch the row of whoever's actually away, tardy, or excused.
async function renderRoster(panel, cls, classId) {
  panel.appendChild(el('h2', {}, 'Roster'));

  let cancelledDates = new Set();
  try {
    cancelledDates = new Set(await api(`/api/classes/${cls.id}/cancellations`));
  } catch { /* treat as no cancellations if the fetch fails */ }
  const lessonDates = classLessonDateList(cls, cancelledDates);
  const today = todayISO();
  let defaultDate = '';
  if (lessonDates.length) {
    const past = lessonDates.filter((d) => d <= today);
    defaultDate = past.length ? past[past.length - 1] : lessonDates[0];
  }
  const dateSelect = el('select', {});
  if (!lessonDates.length) {
    dateSelect.appendChild(el('option', { value: '' }, 'No scheduled dates yet'));
    dateSelect.disabled = true;
  } else {
    for (const d of lessonDates) dateSelect.appendChild(el('option', { value: d }, formatDateLong(d)));
    dateSelect.value = defaultDate;
  }
  const saveAttBtn = el('button', { type: 'button' }, 'Save attendance');
  const resetAttBtn = el('button', { type: 'button', class: 'secondary' }, 'Reset attendance');
  const attErrBox = el('div', {});
  const attRow = el('div', { class: 'row' }, [el('div', {}, [el('label', {}, 'Attendance for'), dateSelect])]);
  if (lessonDates.length) attRow.append(saveAttBtn, resetAttBtn);
  panel.append(attRow, attErrBox);
  if (!lessonDates.length) {
    panel.appendChild(el('p', { class: 'muted' }, 'Add odd/even week slots for this class under Edit class before taking attendance.'));
  }

  const table = el('table');
  table.appendChild(el('thead', {}, el('tr', {}, [
    el('th', { class: 'index-number-cell' }, 'Index No.'), el('th', {}, 'Name'), el('th', { class: 'gender-cell' }, 'Gender'), el('th', {}, 'Form Class'),
    el('th', {}, 'Notes'), el('th', {}, 'Attendance'), el('th', {}, ''),
  ])));
  const tbody = el('tbody');
  table.appendChild(tbody);
  panel.appendChild(table);
  if (!cls.roster.length) panel.appendChild(el('p', { class: 'muted' }, 'No students enrolled yet.'));

  // Rebuilds just the table body against the currently-selected date, so switching
  // dates (or saving) never disturbs the enroll/add-student sections below it.
  const attendanceRows = [];
  async function buildTableBody() {
    clear(tbody);
    attendanceRows.length = 0;
    let attendanceByEnrollment = new Map();
    if (lessonDates.length) {
      try {
        const data = await api(`/api/classes/${classId}/attendance?date=${dateSelect.value}`);
        attendanceByEnrollment = new Map(data.roster.map((r) => [r.enrollment_id, r]));
      } catch (err) { showError(attErrBox, err); }
    }
    for (const s of cls.roster) {
      const remove = el('button', { class: 'secondary' }, 'Remove');
      remove.addEventListener('click', async () => {
        await api(`/api/enrollments/${s.enrollment_id}`, { method: 'DELETE' });
        renderClassDetail(classId, 'roster');
      });

      let attendanceCell;
      if (lessonDates.length) {
        const rec = attendanceByEnrollment.get(s.enrollment_id);
        const row = { enrollment_id: s.enrollment_id, status: (rec && rec.status) || 'present', notes: (rec && rec.notes) || '' };
        attendanceRows.push(row);
        const btnGroup = el('div', { class: 'status-btns' });
        for (const status of STATUSES) {
          const b = el('button', { type: 'button', class: status === row.status ? `selected ${status}` : '' }, status);
          b.addEventListener('click', () => {
            row.status = status;
            btnGroup.querySelectorAll('button').forEach((x) => { x.className = x.textContent === status ? `selected ${status}` : ''; });
          });
          btnGroup.appendChild(b);
        }
        const notesInput = el('input', { value: row.notes, maxlength: '500', placeholder: 'Attendance notes' });
        notesInput.addEventListener('input', () => { row.notes = notesInput.value; });
        attendanceCell = el('td', { class: 'attendance-cell' }, [btnGroup, notesInput]);
      } else {
        attendanceCell = el('td', { class: 'muted' }, '\u2014');
      }

      tbody.appendChild(el('tr', {}, [
        el('td', { class: 'index-number-cell' }, String(s.index_number)),
        el('td', {}, studentLink(formatStudentNameNodes(s), s.student_id)),
        el('td', { class: 'gender-cell' }, genderShortLabel(s.gender)),
        el('td', { class: 'form-class' }, s.form_class),
        el('td', {}, s.notes || ''),
        attendanceCell,
        el('td', {}, remove),
      ]));
    }
  }
  await buildTableBody();
  dateSelect.addEventListener('change', () => { clear(attErrBox); buildTableBody(); });
  saveAttBtn.addEventListener('click', async () => {
    clear(attErrBox);
    try {
      const records = attendanceRows.map((r) => ({ enrollment_id: r.enrollment_id, status: r.status, notes: r.notes || undefined }));
      await api(`/api/classes/${classId}/attendance`, { method: 'POST', body: { date: dateSelect.value, records } });
      attErrBox.appendChild(el('div', { class: 'notice' }, 'Saved.'));
    } catch (err) { showError(attErrBox, err); }
  });
  resetAttBtn.addEventListener('click', async () => {
    if (!confirm(`Reset attendance for ${formatDateLong(dateSelect.value)}? This clears every saved mark for this date back to unmarked.`)) return;
    clear(attErrBox);
    try {
      await api(`/api/classes/${classId}/attendance?date=${dateSelect.value}`, { method: 'DELETE' });
      await buildTableBody();
      attErrBox.appendChild(el('div', { class: 'notice' }, 'Reset.'));
    } catch (err) { showError(attErrBox, err); }
  });

  panel.appendChild(el('h3', {}, 'Enroll a student'));
  const enrolledIds = new Set(cls.roster.map((s) => s.student_id));
  const enrollErr = el('div', {});
  let anyAvailable = false;
  try {
    const allStudents = await api('/api/students');
    anyAvailable = allStudents.some((s) => !enrolledIds.has(s.id));
  } catch (err) {
    panel.appendChild(showErrorInline(err));
  }

  if (!anyAvailable) {
    panel.appendChild(el('p', { class: 'muted' }, 'No students available to enroll — add one below.'));
  } else {
    const RESULT_LIMIT = 20;
    const searchInput = el('input', { type: 'search', placeholder: 'Search by name or form class…' });
    const resultsBox = el('div', { class: 'enroll-search-results' });
    panel.append(searchInput, resultsBox, enrollErr);

    async function renderResults() {
      const q = searchInput.value.trim();
      clear(resultsBox);
      if (!q) {
        resultsBox.appendChild(el('p', { class: 'muted' }, 'Type a name or form class to search.'));
        return;
      }
      let matches;
      try {
        matches = (await api(`/api/students?q=${encodeURIComponent(q)}`)).filter((s) => !enrolledIds.has(s.id));
      } catch (err) {
        clear(resultsBox);
        resultsBox.appendChild(showErrorInline(err));
        return;
      }
      if (searchInput.value.trim() !== q) return; // a later keystroke's request already resolved
      clear(resultsBox);
      if (!matches.length) {
        resultsBox.appendChild(el('p', { class: 'muted' }, 'No matching students.'));
        return;
      }
      for (const s of matches.slice(0, RESULT_LIMIT)) {
        const label = (s.name || '').trim() ? `${s.name} — ${s.full_name} (${s.form_class})` : `${s.full_name} (${s.form_class})`;
        const enrollBtn = el('button', { class: 'secondary' }, 'Enroll');
        enrollBtn.addEventListener('click', async () => {
          clear(enrollErr);
          try {
            await api(`/api/classes/${classId}/enrollments`, { method: 'POST', body: { student_id: s.id } });
            renderClassDetail(classId, 'roster');
          } catch (err) { showError(enrollErr, err); }
        });
        resultsBox.appendChild(el('div', { class: 'enroll-search-row' }, [el('span', { class: 'enroll-search-row-label' }, label), enrollBtn]));
      }
      if (matches.length > RESULT_LIMIT) {
        resultsBox.appendChild(el('p', { class: 'muted' }, `+${matches.length - RESULT_LIMIT} more match \u2014 refine your search.`));
      }
    }
    let debounceTimer;
    searchInput.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(renderResults, 250);
    });
  }

  panel.appendChild(el('h3', {}, 'Add a new student'));
  const newForm = el('form', { class: 'row' });
  const fullName = el('input', { placeholder: 'Full name', required: 'true', maxlength: '200' });
  const newName = el('input', { placeholder: 'Name (preferred, optional)', maxlength: '100' });
  const newFormClass = el('input', { placeholder: 'Form class', required: 'true', maxlength: '50' });
  const newGenderSelect = buildGenderSelect();
  const newSubmit = el('button', { type: 'submit' }, 'Add & enroll');
  const newErr = el('div', {});
  newForm.append(
    el('div', {}, [el('label', {}, 'Full name'), fullName]),
    el('div', {}, [el('label', {}, 'Name'), newName]),
    el('div', {}, [el('label', {}, 'Form class'), newFormClass]),
    el('div', {}, [el('label', {}, 'Gender'), newGenderSelect]),
    newSubmit
  );
  panel.append(newForm, newErr);
  newForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clear(newErr);
    try {
      const student = await api('/api/students', {
        method: 'POST',
        body: {
          full_name: fullName.value, name: newName.value, form_class: newFormClass.value,
          gender: newGenderSelect.value || undefined,
        },
      });
      await api(`/api/classes/${classId}/enrollments`, { method: 'POST', body: { student_id: student.id } });
      renderClassDetail(classId, 'roster');
    } catch (err) { showError(newErr, err); }
  });
}

// The flat, chronologically-sorted list of actual calendar dates this class meets,
// across every term in its own semester -- shared by Attendance (so only a date the
// class actually has can be marked) and anywhere else that needs the same list.
function classLessonDateList(cls, cancelledDates) {
  return classLessonDates(cls, cancelledDates)
    .flatMap((b) => b.dates)
    .filter((d) => !d.holidayName && !d.cancelled)
    .map((d) => d.date);
}

async function renderGradebook(panel, cls, classId) {
  panel.appendChild(el('h2', {}, 'Gradebook'));

  panel.appendChild(el('h3', {}, 'New assignment'));
  const form = el('form', { class: 'row' });
  const name = el('input', { placeholder: 'Assignment name', required: 'true', maxlength: '200' });
  const category = el('input', { placeholder: 'Category', maxlength: '100' });
  const maxPoints = el('input', { type: 'number', value: '100', min: '0.01', step: '0.01' });
  const dueDate = el('input', { type: 'date' });
  const addBtn = el('button', { type: 'submit' }, 'Add assignment');
  form.append(
    el('div', {}, [el('label', {}, 'Name'), name]),
    el('div', {}, [el('label', {}, 'Category'), category]),
    el('div', {}, [el('label', {}, 'Max points'), maxPoints]),
    el('div', {}, [el('label', {}, 'Due date'), dueDate]),
    addBtn
  );
  const addErr = el('div', {});
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clear(addErr);
    try {
      await api(`/api/classes/${classId}/assignments`, {
        method: 'POST',
        body: { name: name.value, category: category.value, max_points: Number(maxPoints.value) || 100, due_date: dueDate.value || undefined },
      });
      renderClassDetail(classId, 'gradebook');
    } catch (err) { showError(addErr, err); }
  });
  panel.append(form, addErr);

  const tableWrap = el('div');
  const saveBtn = el('button', {}, 'Save grades');
  const errBox = el('div', {});
  panel.append(tableWrap, saveBtn, errBox);

  let assignments = [];
  let students = [];
  const pendingScores = new Map(); // key `${assignmentId}:${enrollmentId}` -> value

  try {
    const gb = await api(`/api/classes/${classId}/gradebook`);
    assignments = gb.assignments;
    students = gb.students;
  } catch (err) { showError(errBox, err); return; }

  if (!assignments.length) {
    tableWrap.appendChild(el('p', { class: 'muted' }, 'No assignments yet. Add one above.'));
  } else if (!students.length) {
    tableWrap.appendChild(el('p', { class: 'muted' }, 'No students enrolled in this class yet.'));
  } else {
    const table = el('table');
    const headRow = el('tr', {}, [el('th', {}, 'Student')]);
    for (const a of assignments) {
      const del = el('button', { class: 'secondary' }, '×');
      del.title = `Delete ${a.name}`;
      del.addEventListener('click', async (e) => {
        e.preventDefault();
        if (!confirm(`Delete assignment "${a.name}"?`)) return;
        await api(`/api/assignments/${a.id}`, { method: 'DELETE' });
        renderClassDetail(classId, 'gradebook');
      });
      headRow.appendChild(el('th', {}, [`${a.name} (/${a.max_points})`, ' ', del]));
    }
    table.appendChild(el('thead', {}, headRow));

    const tbody = el('tbody');
    for (const s of students) {
      const row = el('tr', {}, [el('td', {}, studentLink(formatStudentNameNodes(s), s.student_id))]);
      for (const a of assignments) {
        const val = s.scores[a.id];
        const input = el('input', { class: 'score-input', type: 'number', min: '0', step: '0.01', value: val === null || val === undefined ? '' : String(val) });
        input.addEventListener('input', () => {
          const key = `${a.id}:${s.enrollment_id}`;
          pendingScores.set(key, { assignment_id: a.id, enrollment_id: s.enrollment_id, score: input.value === '' ? null : Number(input.value) });
        });
        row.appendChild(el('td', {}, input));
      }
      tbody.appendChild(row);
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
  }

  saveBtn.addEventListener('click', async () => {
    clear(errBox);
    if (!pendingScores.size) return;
    const byAssignment = new Map();
    for (const rec of pendingScores.values()) {
      if (!byAssignment.has(rec.assignment_id)) byAssignment.set(rec.assignment_id, []);
      byAssignment.get(rec.assignment_id).push({ enrollment_id: rec.enrollment_id, score: rec.score });
    }
    try {
      for (const [assignmentId, records] of byAssignment) {
        await api(`/api/assignments/${assignmentId}/grades`, { method: 'POST', body: { records } });
      }
      renderClassDetail(classId, 'gradebook');
    } catch (err) { showError(errBox, err); }
  });
}

/* ---------- Lesson plans ---------- */
// Lesson Plans is a table of this class's actual scheduled dates (same resolution as
// Attendance), grouped into a collapsible section per term, with Topic/Objectives/
// Resources/Notes columns pulled from any lesson record already saved for that date.
// Entries whose date doesn't match the schedule (logged before a semester/slot change,
// or never given a date) land in a trailing "Other" section instead of being hidden.
async function renderLessons(panel, cls, classId) {
  panel.appendChild(el('h2', {}, 'Lesson Plans'));

  let lessons;
  let cancelledDates = new Set();
  try {
    lessons = await api(`/api/classes/${classId}/lessons`);
    cancelledDates = new Set(await api(`/api/classes/${classId}/cancellations`));
  } catch (err) {
    panel.appendChild(showErrorInline(err));
    return;
  }
  const lessonsByDate = new Map();
  for (const l of lessons) if (l.date && !lessonsByDate.has(l.date)) lessonsByDate.set(l.date, l);
  const blocks = classLessonDates(cls, cancelledDates).filter((b) => b.dates.length);
  const scheduledDates = new Set(blocks.flatMap((b) => b.dates.map((d) => d.date)));
  if (!blocks.length) {
    panel.appendChild(el('p', { class: 'muted' }, 'No scheduled lesson dates yet — add odd/even week slots for this class under Edit class.'));
  }
  const anchor = defaultScheduleDate();
  let openTermName = (TERMS_2027.find((t) => anchor >= t.start && anchor <= t.end) || {}).name;
  if (!blocks.some((b) => b.term.name === openTermName)) openTermName = blocks.length ? blocks[0].term.name : null;
  function lessonTableHead() {
    return el('thead', {}, el('tr', {}, [
      el('th', {}, 'Date'), el('th', {}, 'Topic'), el('th', {}, 'Objectives'), el('th', {}, 'Resources'), el('th', {}, 'Notes'), el('th', {}, ''),
    ]));
  }
  for (const { term, dates } of blocks) {
    const details = el('details', { class: 'lesson-term' });
    if (term.name === openTermName) details.setAttribute('open', '');
    details.appendChild(el('summary', {}, [
      el('span', { class: 'lesson-term-name' }, term.name),
      el('span', { class: 'lesson-term-dates' }, `${formatDateLong(term.start)} – ${formatDateLong(term.end)}`),
      el('span', { class: 'lesson-term-count' }, `${dates.length} session${dates.length === 1 ? '' : 's'}`),
    ]));
    const table = el('table');
    table.appendChild(lessonTableHead());
    const tbody = el('tbody');
    for (const d of dates) {
      tbody.appendChild(buildLessonRow({
        classId, date: d.date, time: d.time, end: d.end, lesson: lessonsByDate.get(d.date) || null, editableDate: false,
        holidayName: d.holidayName, cancelled: d.cancelled,
      }));
    }
    table.appendChild(tbody);
    details.appendChild(table);
    panel.appendChild(details);
  }
  const unscheduled = lessons.filter((l) => !l.date || !scheduledDates.has(l.date));
  if (unscheduled.length) {
    const details = el('details', { class: 'lesson-term' });
    details.setAttribute('open', '');
    details.appendChild(el('summary', {}, [
      el('span', { class: 'lesson-term-name' }, 'Other'),
      el('span', { class: 'lesson-term-count' }, `${unscheduled.length} entr${unscheduled.length === 1 ? 'y' : 'ies'}`),
    ]));
    const table = el('table');
    table.appendChild(lessonTableHead());
    const tbody = el('tbody');
    for (const lesson of unscheduled) tbody.appendChild(buildLessonRow({ classId, date: lesson.date, lesson, editableDate: true }));
    table.appendChild(tbody);
    details.appendChild(table);
    panel.appendChild(details);
  }
  panel.appendChild(el('h3', {}, 'Add a lesson for another date'));
  panel.appendChild(el('p', { class: 'muted' }, 'For a date already listed above, use "Add" on that row instead.'));
  const { form, errBox } = buildNewLessonForm(classId, () => renderClassDetail(classId, 'lessons'));
  panel.append(form, errBox);
}

// Self-contained row: toggles between a view and an edit form in place, so editing
// one lesson never disturbs the rest of the table.
function buildLessonRow({ classId, date, time, end, lesson, editableDate, holidayName, cancelled }) {
  const tr = el('tr');
  function dateLabel() {
    if (!date) return 'No date';
    return time ? `${formatDateLong(date)}, ${formatTime(time)}–${formatTime(end)} (${formatDuration(time, end)})` : formatDateLong(date);
  }
  function dateCell() {
    return el('td', {}, [
      el('div', {}, dateLabel()),
      holidayName ? el('div', { class: 'lesson-holiday-note' }, holidayName) : null,
      cancelled ? el('div', { class: 'lesson-cancelled-badge' }, 'Cancelled') : null,
    ].filter(Boolean));
  }
  function buildCancelToggle() {
    if (editableDate) return null; // only a real scheduled slot can be cancelled
    const btn = el('button', { class: 'secondary' }, cancelled ? 'Reinstate' : 'Cancel class');
    btn.addEventListener('click', async () => {
      if (cancelled) await api(`/api/classes/${classId}/cancellations/${date}`, { method: 'DELETE' });
      else await api(`/api/classes/${classId}/cancellations`, { method: 'POST', body: { date } });
      renderClassDetail(classId, 'lessons');
    });
    return btn;
  }
  function renderView() {
    clear(tr);
    const cancelToggle = buildCancelToggle();
    if (lesson) {
      const editBtn = el('button', { class: 'secondary' }, 'Edit');
      const delBtn = el('button', { class: 'danger' }, 'Delete');
      editBtn.addEventListener('click', renderEdit);
      delBtn.addEventListener('click', async () => {
        if (!confirm(`Delete lesson "${lesson.topic}"?`)) return;
        await api(`/api/lessons/${lesson.id}`, { method: 'DELETE' });
        if (editableDate) { tr.remove(); return; }
        lesson = null;
        renderView();
      });
      tr.append(
        dateCell(), el('td', {}, lesson.topic), el('td', {}, lesson.objectives || ''),
        el('td', {}, lesson.resources || ''), el('td', {}, lesson.notes || ''),
        el('td', {}, el('div', { class: 'edit-actions' }, [editBtn, delBtn, cancelToggle].filter(Boolean))),
      );
    } else {
      const addBtn = el('button', { class: 'secondary' }, 'Add');
      addBtn.addEventListener('click', renderEdit);
      tr.append(dateCell(), el('td', { class: 'muted', colspan: '4' }, 'No lesson plan for this date'), el('td', {}, el('div', { class: 'edit-actions' }, [addBtn, cancelToggle].filter(Boolean))));
    }
  }
  function renderEdit() {
    clear(tr);
    const dateInput = editableDate ? el('input', { type: 'date', value: (lesson && lesson.date) || date || '' }) : null;
    const topic = el('input', { value: (lesson && lesson.topic) || '', required: 'true', maxlength: '200' });
    const objectives = el('textarea', { maxlength: '2000' }, (lesson && lesson.objectives) || '');
    const resources = el('input', { value: (lesson && lesson.resources) || '', maxlength: '500' });
    const notes = el('textarea', { maxlength: '2000' }, (lesson && lesson.notes) || '');
    const saveBtn = el('button', { type: 'button' }, 'Save');
    const cancelBtn = el('button', { type: 'button', class: 'secondary' }, 'Cancel');
    const errBox = el('div', {});
    cancelBtn.addEventListener('click', renderView);
    saveBtn.addEventListener('click', async () => {
      clear(errBox);
      const payload = {
        date: (editableDate ? dateInput.value : date) || undefined,
        topic: topic.value, objectives: objectives.value || undefined,
        resources: resources.value || undefined, notes: notes.value || undefined,
      };
      try {
        if (lesson) {
          const updated = await api(`/api/lessons/${lesson.id}`, { method: 'PUT', body: payload });
          Object.assign(lesson, updated);
        } else {
          lesson = await api(`/api/classes/${classId}/lessons`, { method: 'POST', body: payload });
        }
        renderView();
      } catch (err) { showError(errBox, err); }
    });
    tr.append(
      el('td', {}, dateInput || dateLabel()), el('td', {}, topic), el('td', {}, objectives), el('td', {}, resources), el('td', {}, notes),
      el('td', {}, [el('div', { class: 'edit-actions' }, [saveBtn, cancelBtn]), errBox]),
    );
  }
  renderView();
  return tr;
}

function buildNewLessonForm(classId, onCreated) {
  const form = el('form', { class: 'row' });
  const date = el('input', { type: 'date' });
  const topic = el('input', { placeholder: 'Topic', required: 'true', maxlength: '200' });
  const objectives = el('textarea', { placeholder: 'Learning objectives', maxlength: '2000' });
  const resources = el('input', { placeholder: 'Resources', maxlength: '500' });
  const notes = el('textarea', { placeholder: 'Notes / activities', maxlength: '2000' });
  const submit = el('button', { type: 'submit' }, 'Add lesson');
  form.append(
    el('div', {}, [el('label', {}, 'Date'), date]),
    el('div', {}, [el('label', {}, 'Topic'), topic]),
    el('div', { style: 'flex-basis:100%' }, [el('label', {}, 'Objectives'), objectives]),
    el('div', {}, [el('label', {}, 'Resources'), resources]),
    el('div', { style: 'flex-basis:100%' }, [el('label', {}, 'Notes'), notes]),
    submit
  );
  const errBox = el('div', {});
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clear(errBox);
    try {
      await api(`/api/classes/${classId}/lessons`, {
        method: 'POST',
        body: {
          date: date.value || undefined, topic: topic.value,
          objectives: objectives.value || undefined, resources: resources.value || undefined, notes: notes.value || undefined,
        },
      });
      onCreated();
    } catch (err) { showError(errBox, err); }
  });
  return { form, errBox };
}

/* ---------- Schedule ---------- */

function addMonthsISO(yyyymm, delta) {
  let [y, m] = yyyymm.split('-').map(Number);
  m += delta;
  while (m < 1) { m += 12; y -= 1; }
  while (m > 12) { m -= 12; y += 1; }
  return `${y}-${String(m).padStart(2, '0')}`;
}

function dayStatusLabel(info) {
  if (info.isWeekend) return { text: info.dow === 'Sat' ? 'Saturday' : 'Sunday', kind: 'weekend' };
  if (info.vacation) return { text: info.vacation.name, kind: 'vacation' };
  if (info.holiday) return { text: info.holiday.name, kind: 'holiday' };
  if (!info.term) return { text: 'Outside school year', kind: 'none' };
  return { text: `${info.term.name} · Week ${info.weekIndex + 1} (${info.parity})`, kind: 'school' };
}

// Same as dayStatusLabel, but for a context (the Week view) that already states the
// week number in its own heading -- a school day here only needs the parity.
function weekDayStatusLabel(info) {
  if (info.isWeekend) return { text: info.dow === 'Sat' ? 'Saturday' : 'Sunday', kind: 'weekend' };
  if (info.vacation) return { text: info.vacation.name, kind: 'vacation' };
  if (info.holiday) return { text: info.holiday.name, kind: 'holiday' };
  if (!info.term) return { text: '', kind: 'none' };
  return { text: '', kind: 'school' };
}

function buildNavRow(onPrev, onNext, onToday, extra) {
  const prevBtn = el('button', { class: 'secondary', type: 'button' }, '← Prev');
  const todayBtn = el('button', { class: 'secondary', type: 'button' }, 'Today');
  const nextBtn = el('button', { class: 'secondary', type: 'button' }, 'Next →');
  prevBtn.addEventListener('click', onPrev);
  nextBtn.addEventListener('click', onNext);
  todayBtn.addEventListener('click', onToday);
  return el('div', { class: 'row schedule-nav-row' }, [prevBtn, todayBtn, nextBtn, extra].filter(Boolean));
}

function buildSessionCard(s, holidayName) {
  const card = el('div', { class: `session-card${holidayName ? ' session-card-holiday' : ''}`, style: `border-left: 4px solid ${s.color}` });
  card.appendChild(el('div', { class: 'session-time' }, `${formatTime(s.time)}–${formatTime(s.end)}`));
  const body = el('div', { class: 'session-body' });
  body.appendChild(el('div', { class: 'session-title' }, el('strong', {}, s.className)));
  if (s.venue) body.appendChild(el('div', { class: 'muted session-venue' }, s.venue));
  if (s.lessonTopic) body.appendChild(el('div', { class: 'session-lesson' }, s.lessonTopic));
  if (holidayName) body.appendChild(el('div', { class: 'session-card-holiday-note' }, holidayName));
  card.appendChild(body);
  card.addEventListener('click', () => { location.hash = `#/classes/${s.classId}/roster`; });
  return card;
}

async function renderSchedule(mode, param) {
  clear(app);
  if (!['day', 'week', 'month', 'term'].includes(mode)) mode = 'day';
  const currentDate = mode === 'month' ? (param ? `${param}-01` : defaultScheduleDate()) : (param || defaultScheduleDate());

  const nav = el('div', { class: 'subtabs' });
  for (const [key, label] of [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['term', 'Term']]) {
    const btn = el('button', { class: key === mode ? 'active' : '' }, label);
    btn.addEventListener('click', () => {
      if (key === 'term') { location.hash = '#/schedule/term'; return; }
      location.hash = key === 'month' ? `#/schedule/month/${currentDate.slice(0, 7)}` : `#/schedule/${key}/${currentDate}`;
    });
    nav.appendChild(btn);
  }
  app.appendChild(nav);

  const panel = el('div', { class: 'panel' });
  app.appendChild(panel);

  let classes = [];
  let lessons = [];
  let cancellations = [];
  try {
    classes = await api('/api/classes');
    const lessonLists = await Promise.all(classes.map((c) => api(`/api/classes/${c.id}/lessons`).catch(() => [])));
    lessons = classes.flatMap((c, i) => lessonLists[i].map((l) => ({ ...l, class_id: c.id })));
    const cancellationLists = await Promise.all(classes.map((c) => api(`/api/classes/${c.id}/cancellations`).catch(() => [])));
    cancellations = classes.flatMap((c, i) => cancellationLists[i].map((date) => ({ class_id: c.id, date })));
  } catch (err) {
    panel.appendChild(showErrorInline(err));
    return;
  }

  if (mode === 'term') return renderScheduleTerm(panel, classes, lessons, cancellations);
  if (mode === 'week') return renderScheduleWeek(panel, currentDate, classes, lessons, cancellations);
  if (mode === 'month') return renderScheduleMonth(panel, currentDate.slice(0, 7), classes, lessons, cancellations);
  return renderScheduleDay(panel, currentDate, classes, lessons, cancellations);
}

function renderScheduleDay(panel, iso, classes, lessons, cancellations) {
  // Raw (not getSessionsForDate): a session on a public holiday still shows here,
  // highlighted, rather than silently disappearing -- only an explicitly cancelled
  // session is dropped.
  const { info, sessions } = getRawSessionsForDate(iso, classes, lessons, cancellations);
  const status = dayStatusLabel(info);

  const dateInput = el('input', { type: 'date', value: iso });
  dateInput.addEventListener('change', () => { if (dateInput.value) location.hash = `#/schedule/day/${dateInput.value}`; });
  const navRow = buildNavRow(
    () => { location.hash = `#/schedule/day/${addDaysISO(iso, -1)}`; },
    () => { location.hash = `#/schedule/day/${addDaysISO(iso, 1)}`; },
    () => { location.hash = `#/schedule/day/${defaultScheduleDate()}`; },
    dateInput
  );

  panel.appendChild(el('div', { class: 'schedule-title-row' }, [
    el('h2', {}, formatDateLong(iso)),
    el('span', { class: 'schedule-title-sep' }, '·'),
    el('div', { class: `day-status day-status-${status.kind}` }, status.text),
  ]));
  panel.append(navRow);

  // No concept of periods on a day school doesn't run at all (weekend, vacation,
  // outside the loaded year) -- same gate as getRawSessionsForDate's own.
  if (!info.term || info.isWeekend) {
    panel.appendChild(el('p', { class: 'muted' }, 'No classes today.'));
    return;
  }
  panel.appendChild(buildDayTimeline(sessions, info.holiday ? info.holiday.name : null));
}

// A full 7:30am-3:40pm timeline of the day's 14 periods, rather than just a sparse list
// of the periods that happen to have a class -- so a free period reads as a visible gap
// in the day's shape, not just an absence from a list. Consecutive periods with the same
// occupant (a session, or nobody) are merged into one block; a block's height is roughly
// proportional to how many periods it spans, so a double period visibly reads as longer.
function buildDayTimeline(sessions, holidayName) {
  const timeline = el('div', { class: 'day-timeline' });
  let i = 0;
  while (i < TIMES.length) {
    const occupantsAt = (t) => sessions.filter((s) => s.time <= t && s.end > t);
    const occupants = occupantsAt(TIMES[i]);
    const key = occupants.map((s) => s.classId).sort().join(',');
    let j = i;
    while (j + 1 < TIMES.length && occupantsAt(TIMES[j + 1]).map((s) => s.classId).sort().join(',') === key) j++;

    const periodCount = j - i + 1;
    const row = el('div', {
      class: `day-timeline-row${occupants.length ? '' : ' day-timeline-row-free'}`,
      style: `min-height: ${periodCount * 46}px`,
    });
    if (occupants.length) {
      for (const s of occupants) row.appendChild(buildSessionCard(s, holidayName));
    } else {
      row.appendChild(el('div', { class: 'day-timeline-free-label' }, `${formatTime(TIMES[i])}\u2013${formatTime(END_TIMES[j])} \u00b7 Free period`));
    }
    timeline.appendChild(row);
    i = j + 1;
  }
  return timeline;
}

function renderScheduleWeek(panel, iso, classes, lessons, cancellations) {
  const monday = mondayOfWeek(iso);
  const days = [0, 1, 2, 3, 4].map((i) => addDaysISO(monday, i));

  const navRow = buildNavRow(
    () => { location.hash = `#/schedule/week/${addDaysISO(monday, -7)}`; },
    () => { location.hash = `#/schedule/week/${addDaysISO(monday, 7)}`; },
    () => { location.hash = `#/schedule/week/${defaultScheduleDate()}`; }
  );

  const mondayInfo = getDayInfo(monday);
  const rangeText = `${formatDateShort(monday)} to ${formatDateShort(days[4])}`;
  const heading = mondayInfo.term
    ? `${mondayInfo.term.name} Week ${mondayInfo.weekIndex + 1} (${rangeText})`
    : mondayInfo.vacation
      ? `${mondayInfo.vacation.name} (${rangeText})`
      : `Outside school year (${rangeText})`;

  panel.appendChild(el('h2', {}, heading));
  panel.append(navRow);

  // Mon on top, Fri on bottom, each row's columns are the 35-minute periods from
  // 7:30am to 3:40pm; a session spans the columns between its start and end time.
  const grid = el('div', { class: 'week-timetable' });
  grid.style.gridTemplateColumns = `110px repeat(${TIMES.length}, minmax(54px, 1fr))`;

  grid.appendChild(el('div', { class: 'week-tt-corner' }));
  for (const t of TIMES) grid.appendChild(el('div', { class: 'week-tt-time-head' }, formatTime(t)));

  for (const d of days) {
    const { info, sessions } = getSessionsForDate(d, classes, lessons, cancellations);
    const status = weekDayStatusLabel(info);
    const tint = `tt-tint-${status.kind}`;

    const dayCell = el('div', { class: `week-tt-day ${tint}` });
    const dateLink = el('a', { class: 'week-day-date' }, formatDateShort(d));
    dateLink.addEventListener('click', () => { location.hash = `#/schedule/day/${d}`; });
    dayCell.append(
      el('div', { class: 'week-tt-dow' }, weekdayCode(d)),
      dateLink,
      el('div', { class: 'week-tt-day-status' }, status.text)
    );
    grid.appendChild(dayCell);

    let i = 0;
    while (i < TIMES.length) {
      const concurrent = sessions.filter((s) => s.time === TIMES[i]);
      if (concurrent.length) {
        const span = Math.max(...concurrent.map((s) => END_TIMES.indexOf(s.end))) - i + 1;
        const cell = el('div', { class: `week-tt-cell week-tt-cell-filled ${tint}` });
        cell.style.gridColumn = `span ${span}`;
        for (const s of concurrent) {
          const block = el('div', {
            class: 'week-tt-session', style: `--sc:${s.color}; --sc-soft:${hexToRgba(s.color, 0.18)}`,
          }, [
            el('div', {}, s.className),
            s.venue ? el('div', { class: 'week-tt-session-venue' }, s.venue) : null,
          ].filter(Boolean));
          block.addEventListener('click', () => { location.hash = `#/classes/${s.classId}/roster`; });
          cell.appendChild(block);
        }
        grid.appendChild(cell);
        i += span;
      } else {
        grid.appendChild(el('div', { class: `week-tt-cell ${tint}` }));
        i += 1;
      }
    }
  }
  panel.appendChild(grid);
}

const MONTH_WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function renderScheduleMonth(panel, yyyymm, classes, lessons, cancellations) {
  const firstOfMonth = `${yyyymm}-01`;
  const [y, m] = yyyymm.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lastOfMonth = `${yyyymm}-${String(daysInMonth).padStart(2, '0')}`;
  const startGrid = sundayOfWeek(firstOfMonth);
  let endGrid = lastOfMonth;
  while (weekdayCode(endGrid) !== 'Sat') endGrid = addDaysISO(endGrid, 1);

  const navRow = buildNavRow(
    () => { location.hash = `#/schedule/month/${addMonthsISO(yyyymm, -1)}`; },
    () => { location.hash = `#/schedule/month/${addMonthsISO(yyyymm, 1)}`; },
    () => { location.hash = `#/schedule/month/${defaultScheduleDate().slice(0, 7)}`; }
  );

  panel.appendChild(el('h2', {}, formatMonthYear(firstOfMonth)));
  panel.append(navRow);

  const grid = el('div', { class: 'month-grid' });
  grid.appendChild(el('div', { class: 'month-grid-label month-grid-week-label' }, 'Wk'));
  for (const code of MONTH_WEEKDAY_LABELS) grid.appendChild(el('div', { class: 'month-grid-label' }, code));

  let cursor = startGrid;
  while (cursor <= endGrid) {
    // cursor is always a Sunday here; the school week it opens starts the next day.
    const rowMonday = addDaysISO(cursor, 1);
    const rowInfo = getDayInfo(rowMonday);
    const weekCell = el('div', { class: 'month-grid-week' });
    if (rowInfo.term) {
      weekCell.append(
        el('div', {}, rowInfo.term.name.replace('Term ', 'T')),
        el('div', {}, `Wk ${rowInfo.weekIndex + 1}`)
      );
    }
    weekCell.addEventListener('click', () => { location.hash = `#/schedule/week/${rowMonday}`; });
    grid.appendChild(weekCell);

    for (let i = 0; i < 7; i++) {
      const inMonth = cursor.slice(0, 7) === yyyymm;
      // Raw: a session that lands on a holiday still shows (highlighted) instead of
      // the cell going blank, since the rotation would otherwise have met that day.
      const { info, sessions } = getRawSessionsForDate(cursor, classes, lessons, cancellations);
      const status = dayStatusLabel(info);
      const cell = el('div', { class: `month-cell month-cell-${status.kind}${inMonth ? '' : ' month-cell-outside'}` });
      cell.appendChild(el('div', { class: 'month-cell-date' }, String(Number(cursor.slice(8, 10)))));
      if (sessions.length) {
        const list = el('div', { class: 'month-cell-sessions' });
        for (const s of sessions) {
          list.appendChild(el('div', { class: `month-cell-session${info.holiday ? ' month-cell-session-holiday' : ''}` }, [
            el('span', { class: 'month-cell-dot', style: `background:${s.color}` }),
            el('span', {}, `${formatTime(s.time)} ${s.className}`),
          ]));
        }
        if (info.holiday) list.appendChild(el('div', { class: 'month-cell-note' }, info.holiday.name));
        cell.appendChild(list);
      } else if (status.kind === 'holiday' || status.kind === 'vacation') {
        cell.appendChild(el('div', { class: 'month-cell-note' }, status.text));
      }
      cell.addEventListener('click', () => { location.hash = `#/schedule/day/${cursor}`; });
      grid.appendChild(cell);
      cursor = addDaysISO(cursor, 1);
    }
  }
  panel.appendChild(grid);
}

function renderScheduleTerm(panel, classes, lessons, cancellations) {
  panel.appendChild(el('h2', {}, 'Term Calendar · 2027'));
  panel.appendChild(el('p', { class: 'muted' }, 'Secondary Schools (MOE) — source: moe.gov.sg press release, 14 Jul 2026.'));

  const icsRow = el('div', { class: 'row' });
  for (const { value, label } of SEMESTERS) {
    const btn = el('button', { class: 'secondary' }, `Download ${label} timetable (.ics)`);
    btn.addEventListener('click', () => downloadIcs(value, classes, lessons, cancellations));
    icsRow.appendChild(btn);
  }
  panel.appendChild(icsRow);
  panel.appendChild(el('p', { class: 'muted' }, 'Each file covers every scheduled session for that semester\u2019s classes \u2014 import it into Google Calendar or any other calendar app. It keeps the raw recurring schedule, including sessions that fall on a public holiday (marked with \u26a0 and a note, since only you know which actually end up cancelled) \u2014 delete those manually after importing.'));

  const blocks = [
    ...TERMS_2027.map((t) => ({ ...t, kind: 'term' })),
    ...VACATIONS_2027.map((v) => ({ ...v, kind: 'vacation' })),
  ].sort((a, b) => a.start.localeCompare(b.start));

  for (const block of blocks) {
    const card = el('div', { class: `term-card term-card-${block.kind}` });
    const weeks = Math.round((daysBetweenISO(block.start, block.end) + 1) / 7);
    card.appendChild(el('div', { class: 'term-card-header' }, [
      el('div', { class: 'term-card-name' }, block.name),
      el('span', { class: 'term-card-dates' }, `${formatDateLong(block.start)} – ${formatDateLong(block.end)}`),
    ]));
    card.appendChild(el('p', { class: 'muted' }, `${weeks} week${weeks === 1 ? '' : 's'}`));
    if (block.kind === 'term') {
      const holidaysInTerm = SCHOOL_HOLIDAYS_2027.filter((h) => h.date >= block.start && h.date <= block.end);
      if (holidaysInTerm.length) {
        card.appendChild(el('div', { class: 'term-card-holidays' },
          holidaysInTerm.map((h) => el('span', { class: 'holiday-pill' }, `${formatDateDDMM(h.date)} ${h.name}`))
        ));
      }
      const viewBtn = el('button', { class: 'secondary' }, 'View Week 1');
      viewBtn.addEventListener('click', () => { location.hash = `#/schedule/week/${block.start}`; });
      card.appendChild(viewBtn);
    }
    panel.appendChild(card);
  }
}

/* ---------- Seating ---------- */

// Navigating into/out of seating's layout-edit mode has to go through the hash (so the
// URL and the UI never disagree) -- but if we're already there, setting the same hash
// again wouldn't fire hashchange, so fall back to a direct re-render in that case.
function gotoSeating(classId, edit) {
  const target = `#/classes/${classId}/seating${edit ? '/edit' : ''}`;
  if (location.hash === target) render();
  else location.hash = target;
}

async function renderSeating(panel, cls, classId, editMode) {
  panel.appendChild(el('p', { class: 'muted' }, 'Drag a student onto a seat to place them, drag between seats to swap, or drag back into "Unseated" to remove them. Set up rows, columns, and block out any cells that aren\u2019t real seats (aisles, a teacher\u2019s desk) to match the room.'));

  if (!cls.seating_layout) {
    panel.appendChild(buildSeatingSetupForm(classId));
    return;
  }

  const toolbar = el('div', { class: 'row seating-toolbar' });
  const editBtn = el('button', { class: 'secondary' }, editMode ? 'Done editing layout' : 'Edit layout');
  editBtn.addEventListener('click', () => gotoSeating(classId, !editMode));
  toolbar.appendChild(editBtn);
  if (!editMode) {
    const clearBtn = el('button', { class: 'secondary' }, 'Clear all seats');
    clearBtn.addEventListener('click', async () => {
      if (!Object.keys(cls.seating_assignments).length) return;
      if (!confirm('Unseat every student in this class?')) return;
      try {
        await api(`/api/classes/${classId}/seating/assignments`, { method: 'DELETE' });
        renderClassDetail(classId, 'seating');
      } catch (err) { alert(err.message); }
    });
    toolbar.appendChild(clearBtn);
  }
  panel.appendChild(toolbar);

  if (editMode) {
    panel.appendChild(buildSeatingResizeForm(classId, cls.seating_layout));
    panel.appendChild(buildRoomFurnitureControls(classId, cls.seating_layout));
    panel.appendChild(el('p', { class: 'muted' }, 'Click a cell to toggle it between a seat and a blocked-out space.'));
    panel.appendChild(buildSeatingRoom(cls, classId, true));
    return;
  }

  const layoutRow = el('div', { class: 'seating-layout-row' });
  layoutRow.appendChild(buildUnseatedPool(cls, classId));
  layoutRow.appendChild(buildSeatingRoom(cls, classId, false));
  panel.appendChild(layoutRow);
}

function buildSeatingSetupForm(classId) {
  const wrap = el('div', {});
  wrap.appendChild(el('p', {}, 'This class has no seating layout yet.'));
  const rowsInput = el('input', { type: 'number', min: '1', max: '20', value: '5', class: 'seating-dim-input' });
  const colsInput = el('input', { type: 'number', min: '1', max: '20', value: '6', class: 'seating-dim-input' });
  const createBtn = el('button', {}, 'Create layout');
  const errBox = el('div', {});
  createBtn.addEventListener('click', async () => {
    clear(errBox);
    try {
      await api(`/api/classes/${classId}/seating/layout`, { method: 'PUT', body: { rows: Number(rowsInput.value), cols: Number(colsInput.value) } });
      gotoSeating(classId, true);
    } catch (err) { showError(errBox, err); }
  });
  wrap.append(
    el('div', { class: 'row' }, [
      el('label', {}, ['Rows ', rowsInput]),
      el('label', {}, ['Columns ', colsInput]),
      createBtn,
    ]),
    errBox
  );
  return wrap;
}

function buildSeatingResizeForm(classId, layout) {
  const rowsInput = el('input', { type: 'number', min: '1', max: '20', value: String(layout.rows), class: 'seating-dim-input' });
  const colsInput = el('input', { type: 'number', min: '1', max: '20', value: String(layout.cols), class: 'seating-dim-input' });
  const applyBtn = el('button', { class: 'secondary' }, 'Resize');
  const errBox = el('div', {});
  applyBtn.addEventListener('click', async () => {
    clear(errBox);
    try {
      await api(`/api/classes/${classId}/seating/layout`, { method: 'PUT', body: { rows: Number(rowsInput.value), cols: Number(colsInput.value) } });
      gotoSeating(classId, true);
    } catch (err) { showError(errBox, err); }
  });
  const wrap = el('div', {});
  wrap.append(
    el('div', { class: 'row' }, [
      el('label', {}, ['Rows ', rowsInput]),
      el('label', {}, ['Columns ', colsInput]),
      applyBtn,
    ]),
    errBox
  );
  return wrap;
}

function buildUnseatedPool(cls, classId) {
  const seatedIds = new Set(Object.values(cls.seating_assignments));
  const unseated = cls.roster.filter((s) => !seatedIds.has(s.student_id));

  const pool = el('div', { class: 'seating-pool' });
  pool.appendChild(el('h3', {}, `Unseated (${unseated.length})`));
  const list = el('div', { class: 'seating-pool-list' });
  if (!unseated.length) {
    list.appendChild(el('p', { class: 'muted' }, cls.roster.length ? 'Everyone has a seat.' : 'No students enrolled yet.'));
  } else {
    for (const s of unseated) list.appendChild(buildSeatingChip(s.student_id, studentShortLabel(s)));
  }
  list.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; list.classList.add('seating-dragover'); });
  list.addEventListener('dragleave', () => list.classList.remove('seating-dragover'));
  list.addEventListener('drop', async (e) => {
    e.preventDefault();
    list.classList.remove('seating-dragover');
    const data = readSeatingDragData(e);
    if (!data || !data.fromSeat) return;
    try {
      await api(`/api/classes/${classId}/seating/assignments/${data.fromSeat}`, { method: 'DELETE' });
      renderClassDetail(classId, 'seating');
    } catch (err) { alert(err.message); }
  });
  pool.appendChild(list);
  return pool;
}

function buildSeatingChip(studentId, name, fromSeat) {
  const chip = el('div', { class: 'chip seating-chip', draggable: true, 'data-student': studentId }, name);
  chip.addEventListener('dragstart', (e) => {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', JSON.stringify({ studentId, fromSeat: fromSeat || null }));
  });
  return chip;
}

function readSeatingDragData(e) {
  try {
    const data = JSON.parse(e.dataTransfer.getData('text/plain'));
    return data && typeof data.studentId === 'number' ? data : null;
  } catch { return null; }
}

function buildSideToggle(label, dataKey, current, onChange) {
  const group = el('div', { class: 'seating-side-toggle', 'data-toggle': dataKey });
  group.appendChild(el('span', { class: 'muted' }, `${label}: `));
  for (const side of ['left', 'right']) {
    const btn = el('button', { class: 'secondary' + (side === current ? ' active' : '') }, side === 'left' ? 'Left' : 'Right');
    btn.addEventListener('click', () => { if (side !== current) onChange(side); });
    group.appendChild(btn);
  }
  return group;
}

function buildRoomFurnitureControls(classId, layout) {
  const wrap = el('div', { class: 'row seating-furniture-controls' });
  wrap.appendChild(buildSideToggle('Teacher\u2019s table', 'teacher', layout.teacherSide, async (side) => {
    try {
      await api(`/api/classes/${classId}/seating/layout/teacher-table`, { method: 'PATCH', body: { side } });
      gotoSeating(classId, true);
    } catch (err) { alert(err.message); }
  }));
  layout.doors.forEach((side, i) => {
    wrap.appendChild(buildSideToggle(`Door ${i + 1}`, `door-${i}`, side, async (newSide) => {
      try {
        await api(`/api/classes/${classId}/seating/layout/door`, { method: 'PATCH', body: { index: i, side: newSide } });
        gotoSeating(classId, true);
      } catch (err) { alert(err.message); }
    }));
  });
  return wrap;
}

function buildDoorColumn(doors) {
  const col = el('div', { class: 'room-doors' });
  for (const d of doors) col.appendChild(el('div', { class: 'door-tab', 'data-door': d.i }, `Door ${d.i + 1}`));
  return col;
}

function buildSeatingRoom(cls, classId, editMode) {
  const layout = cls.seating_layout;
  const room = el('div', { class: 'seating-room' });

  const front = el('div', { class: 'room-front' });
  const teacherTable = el('div', { class: 'teacher-table' }, 'Teacher\u2019s table');
  const whiteboard = el('div', { class: 'whiteboard' }, 'Whiteboard');
  if (layout.teacherSide === 'left') front.append(teacherTable, whiteboard);
  else front.append(whiteboard, teacherTable);
  room.appendChild(front);

  const doorsIndexed = layout.doors.map((side, i) => ({ side, i }));
  const body = el('div', { class: 'room-body' });
  body.appendChild(buildDoorColumn(doorsIndexed.filter((d) => d.side === 'left')));
  body.appendChild(buildSeatGrid(cls, classId, editMode));
  body.appendChild(buildDoorColumn(doorsIndexed.filter((d) => d.side === 'right')));
  room.appendChild(body);

  return room;
}

function buildSeatGrid(cls, classId, editMode) {
  const layout = cls.seating_layout;
  const assignments = cls.seating_assignments;
  const rosterById = new Map(cls.roster.map((s) => [s.student_id, s]));
  const grid = el('div', { class: 'seating-grid' });
  grid.style.gridTemplateColumns = `repeat(${layout.cols}, 1fr)`;
  grid.style.gridTemplateRows = `repeat(${layout.rows}, 1fr)`;

  for (let r = 0; r < layout.rows; r++) {
    for (let c = 0; c < layout.cols; c++) {
      const key = `${r}-${c}`;
      const blocked = layout.blocked.includes(key);

      if (editMode) {
        const cell = el('div', { class: 'seat-cell seat-cell-editable' + (blocked ? ' seat-cell-blocked' : ''), 'data-seat': key });
        cell.title = blocked ? 'Click to make this a seat' : 'Click to block this cell out';
        if (!blocked) cell.appendChild(el('div', { class: 'seat-label' }, 'Seat'));
        cell.addEventListener('click', async () => {
          try {
            await api(`/api/classes/${classId}/seating/layout/toggle`, { method: 'PATCH', body: { seat: key } });
            gotoSeating(classId, true);
          } catch (err) { alert(err.message); }
        });
        grid.appendChild(cell);
        continue;
      }

      if (blocked) { grid.appendChild(el('div', { class: 'seat-cell seat-cell-blocked' })); continue; }

      const studentId = assignments[key];
      const student = studentId != null ? rosterById.get(studentId) : null;
      const cell = el('div', { class: 'seat-cell seat' + (student ? ' seat-occupied' : ''), 'data-seat': key });
      if (student) {
        cell.draggable = true;
        cell.appendChild(el('div', { class: 'seat-student' }, studentShortLabel(student)));
        cell.addEventListener('dragstart', (e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', JSON.stringify({ studentId, fromSeat: key }));
        });
      } else {
        cell.appendChild(el('div', { class: 'seat-empty-label' }, 'Empty'));
      }
      cell.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; cell.classList.add('seating-dragover'); });
      cell.addEventListener('dragleave', () => cell.classList.remove('seating-dragover'));
      cell.addEventListener('drop', async (e) => {
        e.preventDefault();
        cell.classList.remove('seating-dragover');
        const data = readSeatingDragData(e);
        if (!data) return;
        try {
          const result = await api(`/api/classes/${classId}/seating/assignments/${key}`, { method: 'PUT', body: { student_id: data.studentId } });
          const displacedStudentId = result.displaced_student_id;
          if (displacedStudentId != null && data.fromSeat && data.fromSeat !== key) {
            await api(`/api/classes/${classId}/seating/assignments/${data.fromSeat}`, { method: 'PUT', body: { student_id: displacedStudentId } });
          }
          renderClassDetail(classId, 'seating');
        } catch (err) { alert(err.message); }
      });
      grid.appendChild(cell);
    }
  }
  return grid;
}

/* ---------- Students list ---------- */
async function renderStudentsList() {
  clear(app);
  const panel = el('div', { class: 'panel' }, [el('h2', {}, 'Students')]);
  app.appendChild(panel);

  const form = el('form', { class: 'row' });
  const fullName = el('input', { placeholder: 'Full name', required: 'true', maxlength: '200' });
  const name = el('input', { placeholder: 'Name (preferred, optional)', maxlength: '100' });
  const formClass = el('input', { placeholder: 'Form class', required: 'true', maxlength: '50' });
  const genderSelect = buildGenderSelect();
  const submit = el('button', { type: 'submit' }, 'Add student');
  form.append(
    el('div', {}, [el('label', {}, 'Full name'), fullName]),
    el('div', {}, [el('label', {}, 'Name'), name]),
    el('div', {}, [el('label', {}, 'Form class'), formClass]),
    el('div', {}, [el('label', {}, 'Gender'), genderSelect]),
    submit
  );
  const errBox = el('div', {});
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clear(errBox);
    try {
      await api('/api/students', {
        method: 'POST',
        body: { full_name: fullName.value, name: name.value, form_class: formClass.value, gender: genderSelect.value || undefined },
      });
      renderStudentsList();
    } catch (err) { showError(errBox, err); }
  });
  panel.append(form, errBox);

  const searchBox = el('input', { placeholder: 'Search students…', style: 'margin-bottom:12px;width:100%' });
  const listPanel = el('div', { class: 'panel' });
  app.append(searchBox, listPanel);

  async function load(q) {
    clear(listPanel);
    try {
      const students = await api(`/api/students${q ? `?q=${encodeURIComponent(q)}` : ''}`);
      if (!students.length) {
        listPanel.appendChild(el('p', { class: 'muted' }, 'No students found.'));
        return;
      }
      const table = el('table');
      table.appendChild(el('thead', {}, el('tr', {}, [el('th', {}, 'Name'), el('th', { class: 'gender-cell' }, 'Gender'), el('th', {}, 'Form Class'), el('th', {}, 'Notes'), el('th', {}, '')])));
      const tbody = el('tbody');
      for (const s of students) {
        const del = el('button', { class: 'danger' }, 'Delete');
        del.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!confirm(`Delete ${s.full_name}? This removes their enrollments, attendance, and grades.`)) return;
          await api(`/api/students/${s.id}`, { method: 'DELETE' });
          load(searchBox.value);
        });
        const tr = el('tr', { class: 'clickable' }, [
          el('td', {}, studentLink(formatStudentNameNodes(s), s.id)),
          el('td', { class: 'gender-cell' }, genderShortLabel(s.gender)),
          el('td', { class: 'form-class' }, s.form_class),
          el('td', {}, s.notes || ''),
          el('td', {}, del),
        ]);
        tr.addEventListener('click', () => { location.hash = `#/students/${s.id}`; });
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      listPanel.appendChild(table);
    } catch (err) { showError(listPanel, err); }
  }

  let debounceTimer;
  searchBox.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => load(searchBox.value), 250);
  });
  await load('');
}

/* ---------- Student detail ---------- */
async function renderStudentDetail(id) {
  clear(app);
  let student;
  try {
    student = await api(`/api/students/${id}`);
  } catch (err) {
    app.appendChild(el('div', { class: 'panel' }, [showErrorInline(err)]));
    return;
  }

  app.appendChild(el('div', { class: 'crumbs' }, [linkBack('Students', '#/students'), ' / ', el('strong', {}, formatStudentNameNodes(student))]));

  const panel = el('div', { class: 'panel' });
  app.appendChild(panel);
  renderStudentView(panel, id, student);
}

async function renderStudentView(panel, id, student) {
  clear(panel);

  const editBtn = el('button', { class: 'secondary' }, 'Edit');
  editBtn.addEventListener('click', () => renderStudentEdit(panel, id, student));
  panel.appendChild(el('div', { class: 'panel-header' }, [el('h2', {}, formatStudentNameNodes(student)), editBtn]));

  panel.appendChild(el('div', { class: 'profile-meta' }, [
    el('span', {}, ['Form class ', el('strong', {}, student.form_class)]),
    el('span', {}, ['Gender ', el('strong', {}, genderLabel(student.gender))]),
  ]));
  if (student.notes) panel.appendChild(el('p', {}, student.notes));

  panel.appendChild(el('h3', {}, 'Enrolled classes'));
  if (!student.classes.length) {
    panel.appendChild(el('p', { class: 'muted' }, 'Not enrolled in any classes yet.'));
  } else {
    const table = el('table');
    table.appendChild(el('thead', {}, el('tr', {}, [el('th', {}, 'Class'), el('th', {}, 'Venue'), el('th', { class: 'index-number-cell' }, 'Index No.'), el('th', {}, 'Attendance'), el('th', {}, '')])));
    const tbody = el('tbody');
    for (const c of student.classes) {
      const remove = el('button', { class: 'secondary' }, 'Unenroll');
      remove.addEventListener('click', async () => {
        await api(`/api/enrollments/${c.enrollment_id}`, { method: 'DELETE' });
        renderStudentDetail(id);
      });
      const att = c.attendance;
      const attText = att.total ? `${Math.round(att.rate * 100)}% (${att.present + att.tardy}/${att.total})` : 'No record yet';
      const tr = el('tr', {}, [el('td', {}, classLink(c.name, c.id)), el('td', {}, c.venue || ''), el('td', { class: 'index-number-cell' }, String(c.index_number)), el('td', {}, attText), el('td', {}, remove)]);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    panel.appendChild(table);
  }

  panel.appendChild(el('h3', {}, 'Enroll in a class'));
  const enrollRow = el('div', { class: 'row' });
  const classSelect = el('select');
  classSelect.appendChild(el('option', { value: '' }, 'Loading classes…'));
  const enrollBtn = el('button', {}, 'Enroll');
  const enrollErr = el('div', {});
  enrollRow.append(el('div', {}, [el('label', {}, 'Class'), classSelect]), enrollBtn);
  panel.append(enrollRow, enrollErr);

  try {
    const allClasses = await api('/api/classes');
    const enrolledClassIds = new Set(student.classes.map((c) => c.id));
    const availableClasses = allClasses.filter((c) => !enrolledClassIds.has(c.id));
    clear(classSelect);
    if (!availableClasses.length) {
      classSelect.appendChild(el('option', { value: '' }, 'No available classes'));
    } else {
      for (const c of availableClasses) classSelect.appendChild(el('option', { value: String(c.id) }, c.name));
    }
  } catch (err) { showError(enrollErr, err); }

  enrollBtn.addEventListener('click', async () => {
    clear(enrollErr);
    if (!classSelect.value) return;
    try {
      await api(`/api/classes/${classSelect.value}/enrollments`, { method: 'POST', body: { student_id: id } });
      renderStudentDetail(id);
    } catch (err) { showError(enrollErr, err); }
  });
}

function renderStudentEdit(panel, id, student) {
  clear(panel);
  panel.appendChild(el('h2', {}, ['Edit ', ...formatStudentNameNodes(student)]));

  const form = el('form', { class: 'row' });
  const fullName = el('input', { value: student.full_name, required: 'true', maxlength: '200' });
  const name = el('input', { value: student.name, maxlength: '100', placeholder: '(optional)' });
  const formClass = el('input', { value: student.form_class, required: 'true', maxlength: '50' });
  const genderSelect = buildGenderSelect(student.gender);
  const notes = el('textarea', { maxlength: '2000' }, student.notes || '');

  form.append(
    el('div', {}, [el('label', {}, 'Full name'), fullName]),
    el('div', {}, [el('label', {}, 'Name'), name]),
    el('div', {}, [el('label', {}, 'Form class'), formClass]),
    el('div', {}, [el('label', {}, 'Gender'), genderSelect]),
    el('div', { style: 'flex-basis:100%' }, [el('label', {}, 'Notes'), notes])
  );

  const errBox = el('div', {});
  const saveBtn = el('button', { type: 'submit' }, 'Save');
  const cancelBtn = el('button', { type: 'button', class: 'secondary' }, 'Cancel');
  form.appendChild(el('div', { class: 'edit-actions' }, [saveBtn, cancelBtn]));

  cancelBtn.addEventListener('click', () => renderStudentView(panel, id, student));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clear(errBox);
    try {
      await api(`/api/students/${id}`, {
        method: 'PUT',
        body: {
          full_name: fullName.value, name: name.value, form_class: formClass.value, gender: genderSelect.value || undefined,
          notes: notes.value || undefined,
        },
      });
      const refreshed = await api(`/api/students/${id}`);
      renderStudentView(panel, id, refreshed);
    } catch (err) { showError(errBox, err); }
  });

  panel.append(form, errBox);
}
