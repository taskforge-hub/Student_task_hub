const express = require('express');
const crypto = require('node:crypto');
const path = require('node:path');
const db = require('./db');
const { parseAnnouncement } = require('./parser');

const PORT = process.env.PORT || 3000;
const SESSION_DAYS = 7;
const SOURCES = ['LMS', 'WhatsApp', 'Classroom', 'Other'];
const PRIORITIES = ['High', 'Medium', 'Low'];
const DAY_MS = 86400000;

const app = express();
app.use(express.json({ limit: '50kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------------------------------------------------------------- helpers

function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
    const [salt, hash] = stored.split(':');
    const candidate = crypto.scryptSync(password, salt, 64);
    return crypto.timingSafeEqual(candidate, Buffer.from(hash, 'hex'));
}

function readCookie(req, name) {
    const header = req.headers.cookie || '';
    for (const part of header.split(';')) {
        const [k, ...v] = part.trim().split('=');
        if (k === name) return decodeURIComponent(v.join('='));
    }
    return null;
}

function startSession(res, userId) {
    const token = crypto.randomBytes(32).toString('hex');
    const expires = Date.now() + SESSION_DAYS * DAY_MS;
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires);
    res.cookie('sth_session', token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: SESSION_DAYS * DAY_MS,
    });
}

function publicUser(u) {
    return { id: u.id, name: u.name, reg: u.reg, sem: u.sem };
}

function toTask(row) {
    return {
        id: row.id,
        subject: row.subject,
        title: row.title,
        source: row.source,
        priority: row.priority,
        deadline: row.deadline,
        completed: !!row.completed,
    };
}

function requireAuth(req, res, next) {
    const token = readCookie(req, 'sth_session');
    if (token) {
        const row = db.prepare(`
            SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.token = ? AND s.expires_at > ?`).get(token, Date.now());
        if (row) {
            req.user = row;
            req.sessionToken = token;
            return next();
        }
    }
    res.status(401).json({ error: 'Please sign in' });
}

function cleanText(value, field, max = 200) {
    if (typeof value !== 'string' || !value.trim()) throw badRequest(`${field} is required`);
    if (value.length > max) throw badRequest(`${field} must be at most ${max} characters`);
    return value.trim();
}

function cleanDeadline(value) {
    const d = new Date(value);
    if (typeof value !== 'string' || isNaN(d)) throw badRequest('deadline must be a valid date');
    return d.toISOString();
}

function badRequest(message) {
    const err = new Error(message);
    err.status = 400;
    return err;
}

function insertTask(userId, t) {
    const info = db.prepare(`
        INSERT INTO tasks (user_id, subject, title, source, priority, deadline, completed, external_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(userId, t.subject, t.title, t.source, t.priority, t.deadline, t.completed ? 1 : 0, t.externalId || null);
    return toTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(info.lastInsertRowid));
}

function sampleTasks() {
    const at = days => new Date(Date.now() + DAY_MS * days).toISOString();
    return [
        { subject: 'CS101 Data Structures', title: 'Array vs Linked List Comparative Report', source: 'LMS', priority: 'High', deadline: at(0.8) },
        { subject: 'MA102 Linear Algebra', title: 'Eigenvalues & Vector Problem Sheet 3', source: 'WhatsApp', priority: 'Medium', deadline: at(2.5) },
        { subject: 'EE105 Basic Electronics', title: 'Breadboard Diode Circuit Simulation', source: 'Classroom', priority: 'Low', deadline: at(5) },
        { subject: 'HS101 Professional Ethics', title: 'Case Study Summary on AI Privacy', source: 'LMS', priority: 'Low', deadline: at(-1), completed: true },
    ];
}

// Simulated university LMS feed. Each item is imported once per student (deduped by external_id).
const LMS_FEED = [
    { externalId: 'lms-cs102-srs', subject: 'CS102 Software Engineering', title: 'Software Requirement Specs (SRS) Document', priority: 'High', inDays: 3.5 },
    { externalId: 'lms-cs201-er', subject: 'CS201 DBMS', title: 'Normalization Worksheet (1NF to BCNF)', priority: 'Medium', inDays: 6 },
    { externalId: 'lms-cs202-sched', subject: 'CS202 Operating Systems', title: 'CPU Scheduling Algorithms Lab Record', priority: 'Medium', inDays: 8 },
    { externalId: 'lms-ma102-quiz', subject: 'MA102 Linear Algebra', title: 'Online Quiz 3: Vector Spaces', priority: 'High', inDays: 1.5 },
];

// Demo accounts used by the "quick fill" buttons on the sign-in screen.
const DEMO_PASSWORD = 'demo123';
const DEMO_USERS = [
    { name: 'Shivani A', reg: 'R22AB123', sem: 'Semester 3 - Computer Science Engineering' },
    { name: 'Pranav Kumar', reg: 'R23ED021', sem: 'Semester 2 - Computer Science Engineering' },
];

function seedDemoUsers() {
    for (const u of DEMO_USERS) {
        if (db.prepare('SELECT 1 FROM users WHERE reg = ?').get(u.reg)) continue;
        const info = db.prepare('INSERT INTO users (name, reg, sem, password_hash) VALUES (?, ?, ?, ?)')
            .run(u.name, u.reg, u.sem, hashPassword(DEMO_PASSWORD));
        sampleTasks().forEach(t => insertTask(info.lastInsertRowid, t));
    }
}
seedDemoUsers();

// ---------------------------------------------------------------- auth

app.post('/api/auth/register', (req, res) => {
    const name = cleanText(req.body.name, 'Name', 80);
    const reg = cleanText(req.body.reg, 'Register number', 30).toUpperCase();
    const sem = cleanText(req.body.sem, 'Semester', 100);
    const password = req.body.password;
    if (typeof password !== 'string' || password.length < 6) throw badRequest('Password must be at least 6 characters');

    if (db.prepare('SELECT 1 FROM users WHERE reg = ?').get(reg)) {
        return res.status(409).json({ error: 'That register number already has an account. Sign in instead.' });
    }

    const info = db.prepare('INSERT INTO users (name, reg, sem, password_hash) VALUES (?, ?, ?, ?)')
        .run(name, reg, sem, hashPassword(password));
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    sampleTasks().forEach(t => insertTask(user.id, t));

    startSession(res, user.id);
    res.status(201).json({ user: publicUser(user) });
});

app.post('/api/auth/login', (req, res) => {
    const reg = cleanText(req.body.reg, 'Register number', 30).toUpperCase();
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const user = db.prepare('SELECT * FROM users WHERE reg = ?').get(reg);
    if (!user || !verifyPassword(password, user.password_hash)) {
        return res.status(401).json({ error: 'Wrong register number or password' });
    }
    startSession(res, user.id);
    res.json({ user: publicUser(user) });
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(req.sessionToken);
    res.clearCookie('sth_session');
    res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
    res.json({ user: publicUser(req.user) });
});

// ---------------------------------------------------------------- tasks

app.get('/api/tasks', requireAuth, (req, res) => {
    const rows = db.prepare('SELECT * FROM tasks WHERE user_id = ? ORDER BY deadline').all(req.user.id);
    res.json({ tasks: rows.map(toTask) });
});

app.post('/api/tasks', requireAuth, (req, res) => {
    const b = req.body;
    if (!SOURCES.includes(b.source)) throw badRequest('Invalid source');
    if (!PRIORITIES.includes(b.priority)) throw badRequest('Invalid priority');
    const task = insertTask(req.user.id, {
        subject: cleanText(b.subject, 'Subject', 100),
        title: cleanText(b.title, 'Title', 200),
        source: b.source,
        priority: b.priority,
        deadline: cleanDeadline(b.deadline),
    });
    res.status(201).json({ task });
});

app.patch('/api/tasks/:id', requireAuth, (req, res) => {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
    if (!existing) return res.status(404).json({ error: 'Task not found' });

    const b = req.body;
    const next = { ...existing };
    if (b.subject !== undefined) next.subject = cleanText(b.subject, 'Subject', 100);
    if (b.title !== undefined) next.title = cleanText(b.title, 'Title', 200);
    if (b.deadline !== undefined) next.deadline = cleanDeadline(b.deadline);
    if (b.source !== undefined) {
        if (!SOURCES.includes(b.source)) throw badRequest('Invalid source');
        next.source = b.source;
    }
    if (b.priority !== undefined) {
        if (!PRIORITIES.includes(b.priority)) throw badRequest('Invalid priority');
        next.priority = b.priority;
    }
    if (b.completed !== undefined) next.completed = b.completed ? 1 : 0;

    db.prepare(`UPDATE tasks SET subject = ?, title = ?, source = ?, priority = ?, deadline = ?, completed = ? WHERE id = ?`)
        .run(next.subject, next.title, next.source, next.priority, next.deadline, next.completed, existing.id);
    res.json({ task: toTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(existing.id)) });
});

app.delete('/api/tasks/:id', requireAuth, (req, res) => {
    const info = db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
    if (info.changes === 0) return res.status(404).json({ error: 'Task not found' });
    res.json({ ok: true });
});

app.post('/api/tasks/reset', requireAuth, (req, res) => {
    db.prepare('DELETE FROM tasks WHERE user_id = ?').run(req.user.id);
    const tasks = sampleTasks().map(t => insertTask(req.user.id, t));
    res.json({ tasks });
});

// ---------------------------------------------------------------- integrations

app.post('/api/whatsapp/parse', requireAuth, (req, res) => {
    const text = cleanText(req.body.text, 'Message', 2000);
    const tz = Number.isFinite(req.body.tzOffset) ? req.body.tzOffset : 0;
    const parsed = parseAnnouncement(text, tz);
    const task = insertTask(req.user.id, parsed);
    res.status(201).json({ task, deadlineGuessed: parsed.deadlineGuessed });
});

app.post('/api/lms/sync', requireAuth, (req, res) => {
    const have = new Set(
        db.prepare('SELECT external_id FROM tasks WHERE user_id = ? AND external_id IS NOT NULL')
            .all(req.user.id).map(r => r.external_id));
    const next = LMS_FEED.find(item => !have.has(item.externalId));
    if (!next) return res.json({ imported: [] });

    const task = insertTask(req.user.id, {
        ...next,
        source: 'LMS',
        deadline: new Date(Date.now() + DAY_MS * next.inDays).toISOString(),
    });
    res.json({ imported: [task] });
});

// ---------------------------------------------------------------- errors

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

app.use((err, req, res, next) => {
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server' });
});

// Clear out expired sessions once an hour.
setInterval(() => db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now()), 3600000).unref();

if (require.main === module) {
    app.listen(PORT, () => console.log(`Student Task Hub running at http://localhost:${PORT}`));
}

module.exports = app;
