# Imgforge

Image upload and processing service built with Node.js, Express, and ImageMagick.

> **WARNING: This application contains an intentional CWE-78 OS Command Injection vulnerability for educational/research purposes. Do NOT deploy in production.**

## Features

- User registration and login (session-based auth)
- Image upload (JPEG, PNG, WebP, up to 20 MB)
- Image gallery with thumbnails
- Resize images to custom dimensions (e.g. `800x600`)
- Add watermark text to images (**CWE-78 vulnerability here**)
- Download processed images
- Delete images and associated outputs
- Job history table (type, status, timestamp)
- Admin panel: list all users and their image counts

## Quick Start

```bash
docker compose up --build
```

Then open http://localhost:3001

## Default Credentials

| Username | Password  | Role  |
|----------|-----------|-------|
| admin    | admin123  | admin |

Register additional accounts at `/register`.

## CWE-78 Vulnerability

**Endpoint:** `POST /images/:id/watermark`

**Location:** `app.js` — watermark route (~line 165)

The watermark route accepts a `text` parameter, strips double-quote characters (`"`), and interpolates the result directly into a shell command string passed to `child_process.exec()`.

```javascript
const text = (req.body.text || '').replace(/"/g, '').substring(0, 200);

exec(
  `convert "${inputPath}" -gravity South -pointsize 36 -fill white ` +
  `-annotate 0 "${text}" "${outputPath}"`,
  ...
);
```

**Why the mitigation fails:** Stripping `"` prevents breaking out of the double-quoted shell argument, but `$()` command substitution and backtick substitution are still expanded by the shell inside double-quoted strings.

**Example exploit payload (watermark text field):**

```
$(id)
```

**MITRE Reference:** [CWE-78: Improper Neutralization of Special Elements used in an OS Command ("OS Command Injection")](https://cwe.mitre.org/data/definitions/78.html)

**Correct fix:** Use `execFile()` with an argument array instead of `exec()` with a shell string, or sanitize the input by allowing only printable non-special characters.

## Stack

- Node.js 20 + Express 4
- EJS templates + Bootstrap 5
- better-sqlite3 (SQLite)
- express-session + bcryptjs
- multer (file uploads)
- child_process.exec + ImageMagick
