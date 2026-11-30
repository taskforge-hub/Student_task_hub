// Turns a pasted WhatsApp class announcement into a task: subject, title, deadline and priority.
//
// All date maths happens in the *student's* local wall-clock time: the browser sends its
// timezone offset, we shift "now" into that zone, work with UTC getters/setters, then shift back.

const SUBJECTS = [
    { re: /\bdbms\b|database/i, code: 'CS201', name: 'DBMS' },
    { re: /linear algebra/i, code: 'MA102', name: 'Linear Algebra' },
    { re: /data structures?/i, code: 'CS101', name: 'Data Structures' },
    { re: /operating systems?|\bos\b/i, code: 'CS202', name: 'Operating Systems' },
    { re: /computer networks?|\bcn\b/i, code: 'CS301', name: 'Computer Networks' },
    { re: /software engineering/i, code: 'CS102', name: 'Software Engineering' },
    { re: /electronics/i, code: 'EE105', name: 'Basic Electronics' },
    { re: /ethics/i, code: 'HS101', name: 'Professional Ethics' },
    { re: /\b(maths?|calculus)\b/i, code: 'MA101', name: 'Mathematics' },
    { re: /physics/i, code: 'PH101', name: 'Physics' },
];

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// Full names or 3-letter abbreviations only, so words like "marks" aren't read as March.
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b';
const DAY_MS = 86400000;

function detectSubject(text) {
    const codeMatch = text.match(/\b([A-Z]{2,4})\s?-?(\d{3})\b/);
    const code = codeMatch ? `${codeMatch[1]}${codeMatch[2]}` : null;
    const known = SUBJECTS.find(s => s.re.test(text));
    if (known) return `${code || known.code} ${known.name}`;
    if (code) return code;
    return 'General';
}

function parseTime(text) {
    let m = text.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i);
    if (m) {
        let h = parseInt(m[1], 10) % 12;
        if (m[3].toLowerCase() === 'pm') h += 12;
        return { h, min: m[2] ? parseInt(m[2], 10) : 0 };
    }
    m = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
    if (m) return { h: parseInt(m[1], 10), min: parseInt(m[2], 10) };
    if (/\bnoon\b/i.test(text)) return { h: 12, min: 0 };
    if (/\b(midnight|eod|end of (the )?day|tonight)\b/i.test(text)) return { h: 23, min: 59 };
    return null;
}

// Returns { date, explicit } where date is a wall-clock Date (read with UTC getters).
function parseDay(text, nowWall) {
    const t = text.toLowerCase();
    const startOfToday = new Date(Date.UTC(nowWall.getUTCFullYear(), nowWall.getUTCMonth(), nowWall.getUTCDate()));
    const plusDays = n => new Date(startOfToday.getTime() + n * DAY_MS);

    let m;
    if ((m = t.match(/\b(?:in|within)\s+(\d+)\s+hours?\b/))) {
        return { date: new Date(nowWall.getTime() + parseInt(m[1], 10) * 3600000), exactTime: true };
    }
    if ((m = t.match(/\b(?:in|within)\s+(\d+)\s+days?\b/))) return { date: plusDays(parseInt(m[1], 10)) };
    if ((m = t.match(/\b(?:in|within)\s+(\d+)\s+weeks?\b/))) return { date: plusDays(7 * parseInt(m[1], 10)) };
    if (/\bday after tomorrow\b/.test(t)) return { date: plusDays(2) };
    if (/\b(tomorrow|tmrw|tmr)\b/.test(t)) return { date: plusDays(1) };
    if (/\b(today|tonight)\b/.test(t)) return { date: plusDays(0) };
    if (/\bnext week\b/.test(t)) return { date: plusDays(7) };

    // "25th Dec", "25 December 2026"
    if ((m = t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}(?:\\s+(\\d{4}))?`)))) {
        return { date: absoluteDate(parseInt(m[1], 10), MONTHS.indexOf(m[2].slice(0, 3)), m[3], startOfToday) };
    }
    // "Dec 25", "December 25th, 2026"
    if ((m = t.match(new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?`)))) {
        return { date: absoluteDate(parseInt(m[2], 10), MONTHS.indexOf(m[1].slice(0, 3)), m[3], startOfToday) };
    }
    // "25/12", "25-12-2026" (day first, as used in India/UK)
    if ((m = t.match(/\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\b/))) {
        const year = m[3] ? (m[3].length === 2 ? '20' + m[3] : m[3]) : null;
        return { date: absoluteDate(parseInt(m[1], 10), parseInt(m[2], 10) - 1, year, startOfToday) };
    }
    // "by Sunday", "next Friday", "on wed"
    const dayIdx = WEEKDAYS.findIndex(d => new RegExp(`\\b${d.slice(0, 3)}(${d.slice(3)})?\\b`).test(t));
    if (dayIdx !== -1) {
        let diff = (dayIdx - startOfToday.getUTCDay() + 7) % 7;
        if (diff === 0) diff = 7;
        return { date: plusDays(diff) };
    }
    return null;
}

function absoluteDate(day, month, year, startOfToday) {
    if (month < 0 || month > 11 || day < 1 || day > 31) return null;
    let d = new Date(Date.UTC(year ? parseInt(year, 10) : startOfToday.getUTCFullYear(), month, day));
    if (!year && d < startOfToday) d = new Date(Date.UTC(d.getUTCFullYear() + 1, month, day));
    return d;
}

function buildTitle(text) {
    let title = text
        .replace(/^[\s\S]{0,30}?(announcement|update|reminder|notice)\s*[:\-–]\s*/i, '')
        .replace(/^(guys|hi all|hello all|hey all|hello everyone|hi everyone|everyone|attention)[,!:\s]+/i, '')
        .trim();

    // Cut the title where the deadline phrase starts.
    const cut = title.search(new RegExp(
        `\\s+(?:is\\s+|are\\s+)?(?:scheduled\\s+|due\\s+|planned\\s+)?(?:by|before|on|for|at|due|in|within|this|next)?\\s*` +
        `(?:today|tonight|tomorrow|tmrw|day after|next week|(?:sun|mon|tue|wed|thu|fri|sat)[a-z]*\\b|` +
        `\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_RE}|${MONTH_RE}\\s+\\d|\\d{1,2}[\\/\\-]\\d{1,2}|\\d+\\s+(?:days?|hours?|weeks?))`, 'i'));
    if (cut > 3) title = title.slice(0, cut);

    title = title.replace(/[\s,.:;!\-–]+$/, '').trim();
    if (title.length > 90) title = title.slice(0, 87).trimEnd() + '...';
    return title.charAt(0).toUpperCase() + title.slice(1);
}

function detectPriority(text, deadline, now) {
    const hoursLeft = (deadline - now) / 3600000;
    if (/\b(urgent|important|mandatory|asap|exam|quiz|test|viva|mid-?sem|internal)\b/i.test(text) || hoursLeft <= 48) return 'High';
    if (/\b(project|assignment|lab|report|presentation|record)\b/i.test(text) || hoursLeft <= 24 * 5) return 'Medium';
    return 'Low';
}

/**
 * @param {string} text           the pasted message
 * @param {number} tzOffsetMin    the browser's Date#getTimezoneOffset() (minutes, UTC - local)
 * @param {Date}   [now]
 */
function parseAnnouncement(text, tzOffsetMin = 0, now = new Date()) {
    const offsetMs = tzOffsetMin * 60000;
    const nowWall = new Date(now.getTime() - offsetMs);

    const day = parseDay(text, nowWall);
    const time = parseTime(text);
    let deadlineGuessed = false;
    let wall;

    if (day && day.date) {
        wall = day.date;
        if (!day.exactTime) {
            const { h, min } = time || { h: 23, min: 59 };
            wall = new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(), h, min));
        }
    } else if (time) {
        // Only a time ("at 5 PM"): today if still ahead, otherwise tomorrow.
        wall = new Date(Date.UTC(nowWall.getUTCFullYear(), nowWall.getUTCMonth(), nowWall.getUTCDate(), time.h, time.min));
        if (wall <= nowWall) wall = new Date(wall.getTime() + DAY_MS);
    } else {
        wall = new Date(nowWall.getTime() + 2 * DAY_MS);
        deadlineGuessed = true;
    }

    const deadline = new Date(wall.getTime() + offsetMs);
    return {
        subject: detectSubject(text),
        title: buildTitle(text) || 'WhatsApp announcement',
        source: 'WhatsApp',
        priority: detectPriority(text, deadline, now),
        deadline: deadline.toISOString(),
        deadlineGuessed,
    };
}

module.exports = { parseAnnouncement };
