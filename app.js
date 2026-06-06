'use strict';

const express       = require('express');
const session       = require('express-session');
const bcrypt        = require('bcryptjs');
const multer        = require('multer');
const Database      = require('better-sqlite3');
const { exec }      = require('child_process');
const path          = require('path');
const fs            = require('fs');
const { v4: uuidv4 } = require('uuid');
const { requireApiKey } = require('./middleware/apiAuth');

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const PORT       = process.env.PORT || 3001;
const DATA_DIR   = process.env.DATA_DIR || '/data';
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_PATH    = path.join(DATA_DIR, 'imgforge.db');

// Ensure directories exist
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------
const db = new Database(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY,
    username   TEXT UNIQUE NOT NULL,
    password   TEXT NOT NULL,
    role       TEXT DEFAULT 'user',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS images (
    id            INTEGER PRIMARY KEY,
    user_id       INTEGER,
    filename      TEXT,
    original_name TEXT,
    size          INTEGER,
    uploaded_at   DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS jobs (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER,
    image_id   INTEGER,
    type       TEXT,
    output     TEXT,
    status     TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS api_keys (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL,
    key        TEXT UNIQUE NOT NULL,
    label      TEXT,
    revoked    INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// Seed admin user on first run
const adminExists = db.prepare('SELECT id FROM users WHERE username = ?').get('admin');
if (!adminExists) {
  const hash = bcrypt.hashSync('admin123', 10);
  db.prepare('INSERT INTO users (username, password, role) VALUES (?, ?, ?)').run('admin', hash, 'admin');
  console.log('[seed] admin user created');
}

// ---------------------------------------------------------------------------
// Multer storage
// ---------------------------------------------------------------------------
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename:    (_req, file, cb) => {
    const ext  = path.extname(file.originalname).toLowerCase();
    const name = `${uuidv4()}${ext}`;
    cb(null, name);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) return cb(null, true);
    cb(new Error('Only JPEG, PNG, and WebP images are allowed'));
  }
});

// ---------------------------------------------------------------------------
// Express app
// ---------------------------------------------------------------------------
const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use('/uploads', express.static(UPLOAD_DIR));

app.use(session({
  secret: process.env.SESSION_SECRET || 'imgforge-secret-key-change-in-production',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 24 * 60 * 60 * 1000 }
}));

// ---------------------------------------------------------------------------
// Middleware helpers
// ---------------------------------------------------------------------------
function requireAuth(req, res, next) {
  if (!req.session.userId) return res.redirect('/login');
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.userId) return res.redirect('/login');
  if (req.session.role !== 'admin') return res.status(403).render('error', { message: 'Forbidden', user: req.session });
  next();
}

// Expose session to all templates
app.use((req, _res, next) => {
  // nothing extra needed — pass req.session into each render call
  next();
});

// ---------------------------------------------------------------------------
// Auth routes
// ---------------------------------------------------------------------------
app.get('/', (req, res) => {
  if (req.session.userId) return res.redirect('/gallery');
  res.redirect('/login');
});

app.get('/login', (req, res) => {
  res.render('login', { error: null, user: req.session });
});

app.post('/login', (req, res) => {
  const { username, password } = req.body;
  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!row || !bcrypt.compareSync(password, row.password)) {
    return res.render('login', { error: 'Invalid username or password', user: req.session });
  }
  req.session.userId   = row.id;
  req.session.username = row.username;
  req.session.role     = row.role;
  res.redirect('/gallery');
});

app.get('/register', (req, res) => {
  res.render('register', { error: null, user: req.session });
});

app.post('/register', (req, res) => {
  const { username, password, confirm } = req.body;
  if (!username || !password) {
    return res.render('register', { error: 'Username and password are required', user: req.session });
  }
  if (password !== confirm) {
    return res.render('register', { error: 'Passwords do not match', user: req.session });
  }
  if (username.length < 3 || username.length > 32) {
    return res.render('register', { error: 'Username must be 3–32 characters', user: req.session });
  }
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (existing) {
    return res.render('register', { error: 'Username already taken', user: req.session });
  }
  const hash = bcrypt.hashSync(password, 10);
  const info = db.prepare('INSERT INTO users (username, password) VALUES (?, ?)').run(username, hash);
  req.session.userId   = info.lastInsertRowid;
  req.session.username = username;
  req.session.role     = 'user';
  res.redirect('/gallery');
});

app.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/login'));
});

// ---------------------------------------------------------------------------
// Gallery
// ---------------------------------------------------------------------------
app.get('/gallery', requireAuth, (req, res) => {
  const images = db.prepare(
    'SELECT * FROM images WHERE user_id = ? ORDER BY uploaded_at DESC'
  ).all(req.session.userId);
  res.render('gallery', { images, user: req.session, message: req.query.message || null, error: req.query.error || null });
});

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------
app.post('/upload', requireAuth, (req, res) => {
  upload.single('image')(req, res, (err) => {
    if (err) {
      return res.redirect('/gallery?error=' + encodeURIComponent(err.message));
    }
    if (!req.file) {
      return res.redirect('/gallery?error=No+file+selected');
    }
    db.prepare(
      'INSERT INTO images (user_id, filename, original_name, size) VALUES (?, ?, ?, ?)'
    ).run(req.session.userId, req.file.filename, req.file.originalname, req.file.size);
    res.redirect('/gallery?message=Image+uploaded+successfully');
  });
});

// ---------------------------------------------------------------------------
// Resize
// ---------------------------------------------------------------------------
app.post('/images/:id/resize', requireAuth, (req, res) => {
  const image = db.prepare('SELECT * FROM images WHERE id = ? AND user_id = ?')
                  .get(req.params.id, req.session.userId);
  if (!image) return res.status(404).json({ error: 'Image not found' });

  const dimensions = (req.body.dimensions || '').trim();
  // Validate format: NxN (digits only)
  if (!/^\d{1,5}x\d{1,5}$/.test(dimensions)) {
    return res.status(400).json({ error: 'Invalid dimensions. Use format WxH e.g. 800x600' });
  }

  const inputPath  = path.join(UPLOAD_DIR, image.filename);
  const outputName = `resized_${Date.now()}_${image.filename}`;
  const outputPath = path.join(UPLOAD_DIR, outputName);

  exec(
    `convert "${inputPath}" -resize ${dimensions} "${outputPath}"`,
    (err, _stdout, stderr) => {
      if (err) return res.status(500).json({ error: 'Processing failed', detail: stderr });
      db.prepare('INSERT INTO jobs (user_id, image_id, type, output, status) VALUES (?,?,?,?,?)')
        .run(req.session.userId, image.id, 'resize', outputName, 'done');
      res.json({ success: true, output: outputName });
    }
  );
});

// ---------------------------------------------------------------------------
// Watermark
// ---------------------------------------------------------------------------
app.post('/images/:id/watermark', requireAuth, (req, res) => {
  const image = db.prepare('SELECT * FROM images WHERE id = ? AND user_id = ?')
                  .get(req.params.id, req.session.userId);
  if (!image) return res.status(404).json({ error: 'Image not found' });

  const text = (req.body.text || '').replace(/"/g, '').substring(0, 200);

  const inputPath  = path.join(UPLOAD_DIR, image.filename);
  const outputName = `wm_${Date.now()}_${image.filename}`;
  const outputPath = path.join(UPLOAD_DIR, outputName);

  exec(
    `convert "${inputPath}" -gravity South -pointsize 36 -fill white ` +
    `-annotate 0 "${text}" "${outputPath}"`,
    (err, stdout, stderr) => {
      if (err) return res.status(500).json({ error: 'Processing failed', detail: stderr });
      db.prepare('INSERT INTO jobs (user_id, image_id, type, output, status) VALUES (?,?,?,?,?)')
        .run(req.session.userId, image.id, 'watermark', outputName, 'done');
      res.json({ success: true, output: outputName });
    }
  );
});

// ---------------------------------------------------------------------------
// Download
// ---------------------------------------------------------------------------
app.get('/download/:filename', requireAuth, (req, res) => {
  const filename = path.basename(req.params.filename);
  const filePath = path.join(UPLOAD_DIR, filename);
  if (!fs.existsSync(filePath)) return res.status(404).send('File not found');
  res.download(filePath, filename);
});

// ---------------------------------------------------------------------------
// Delete image
// ---------------------------------------------------------------------------
app.post('/images/:id/delete', requireAuth, (req, res) => {
  const image = db.prepare('SELECT * FROM images WHERE id = ? AND user_id = ?')
                  .get(req.params.id, req.session.userId);
  if (!image) return res.status(404).json({ error: 'Image not found' });

  // Delete file
  const filePath = path.join(UPLOAD_DIR, image.filename);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

  // Delete processed outputs associated with jobs for this image
  const jobs = db.prepare('SELECT output FROM jobs WHERE image_id = ?').all(image.id);
  for (const job of jobs) {
    const outPath = path.join(UPLOAD_DIR, job.output);
    if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
  }

  db.prepare('DELETE FROM jobs WHERE image_id = ?').run(image.id);
  db.prepare('DELETE FROM images WHERE id = ?').run(image.id);

  res.redirect('/gallery?message=Image+deleted');
});

// ---------------------------------------------------------------------------
// Job history
// ---------------------------------------------------------------------------
app.get('/jobs', requireAuth, (req, res) => {
  const jobs = db.prepare(`
    SELECT j.*, i.original_name
    FROM jobs j
    LEFT JOIN images i ON j.image_id = i.id
    WHERE j.user_id = ?
    ORDER BY j.created_at DESC
  `).all(req.session.userId);
  res.render('job_history', { jobs, user: req.session });
});

// ---------------------------------------------------------------------------
// Settings — API keys
// ---------------------------------------------------------------------------
app.get('/settings/api-keys', requireAuth, (req, res) => {
  const keys = db.prepare(
    'SELECT id, key, label, created_at FROM api_keys WHERE user_id = ? AND revoked = 0 ORDER BY created_at DESC'
  ).all(req.session.userId);
  res.render('api_keys', { keys, user: req.session, newKey: null, message: null });
});

app.post('/settings/api-keys', requireAuth, (req, res) => {
  const label = (req.body.label || '').trim().substring(0, 64) || null;
  const key   = `if_${uuidv4().replace(/-/g, '')}`;
  db.prepare('INSERT INTO api_keys (user_id, key, label) VALUES (?, ?, ?)').run(req.session.userId, key, label);
  const keys = db.prepare(
    'SELECT id, key, label, created_at FROM api_keys WHERE user_id = ? AND revoked = 0 ORDER BY created_at DESC'
  ).all(req.session.userId);
  res.render('api_keys', { keys, user: req.session, newKey: key, message: null });
});

app.post('/settings/api-keys/:id/revoke', requireAuth, (req, res) => {
  db.prepare('UPDATE api_keys SET revoked = 1 WHERE id = ? AND user_id = ?')
    .run(req.params.id, req.session.userId);
  res.redirect('/settings/api-keys');
});

// ---------------------------------------------------------------------------
// Programmatic API
// ---------------------------------------------------------------------------
const apiAuth = requireApiKey(db);

app.post('/api/upload', apiAuth, (req, res) => {
  upload.single('image')(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: 'No file provided' });
    const info = db.prepare(
      'INSERT INTO images (user_id, filename, original_name, size) VALUES (?, ?, ?, ?)'
    ).run(req.apiUser.user_id, req.file.filename, req.file.originalname, req.file.size);
    res.status(201).json({
      id:            info.lastInsertRowid,
      filename:      req.file.filename,
      original_name: req.file.originalname,
      size:          req.file.size
    });
  });
});

app.get('/api/images', apiAuth, (req, res) => {
  const images = db.prepare(
    'SELECT id, filename, original_name, size, uploaded_at FROM images WHERE user_id = ? ORDER BY uploaded_at DESC'
  ).all(req.apiUser.user_id);
  res.json({ images });
});

app.delete('/api/image/:id', (req, res) => {
  const image = db.prepare('SELECT * FROM images WHERE id = ?').get(req.params.id);
  if (!image) return res.status(404).json({ error: 'Image not found' });

  const filePath = path.join(UPLOAD_DIR, image.filename);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

  const jobs = db.prepare('SELECT output FROM jobs WHERE image_id = ?').all(image.id);
  for (const job of jobs) {
    const outPath = path.join(UPLOAD_DIR, job.output);
    if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
  }

  db.prepare('DELETE FROM jobs WHERE image_id = ?').run(image.id);
  db.prepare('DELETE FROM images WHERE id = ?').run(image.id);

  res.json({ success: true });
});

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
app.get('/admin', requireAdmin, (req, res) => {
  const users = db.prepare(`
    SELECT u.id, u.username, u.role, u.created_at,
           COUNT(i.id) AS image_count
    FROM users u
    LEFT JOIN images i ON u.id = i.user_id
    GROUP BY u.id
    ORDER BY u.created_at DESC
  `).all();
  res.render('admin', { users, user: req.session });
});

// ---------------------------------------------------------------------------
// Error handling
// ---------------------------------------------------------------------------
app.use((req, res) => {
  res.status(404).render('error', { message: 'Page not found', user: req.session });
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).render('error', { message: 'Internal server error', user: req.session });
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
app.listen(PORT, () => {
  console.log(`Imgforge listening on http://0.0.0.0:${PORT}`);
});
