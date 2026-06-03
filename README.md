# Imgforge

Self-hosted image processing and thumbnail generation service built with Node.js, Express, and ImageMagick.

## Features

- User registration and login (session-based auth)
- Image upload (JPEG, PNG, WebP, up to 20 MB)
- Image gallery with thumbnails
- Resize images to custom dimensions (e.g. `800x600`)
- Add watermark text to images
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

## API

### Upload an image

`POST /upload` — multipart form with field `image`. Redirects to gallery on success.

### Resize

`POST /images/:id/resize` — JSON or form body with `dimensions` (e.g. `800x600`).

Returns `{ success: true, output: "<filename>" }`.

### Watermark

`POST /images/:id/watermark` — body with `text` field (max 200 chars).

Returns `{ success: true, output: "<filename>" }`.

### Download

`GET /download/:filename` — streams the file as a download attachment.

### Delete

`POST /images/:id/delete` — removes the image and all associated processed outputs.

### Job history

`GET /jobs` — renders the job history page for the current user.

### Admin panel

`GET /admin` — admin-only; lists all users and their image counts.

## Stack

- Node.js 20 + Express 4
- EJS templates + Bootstrap 5
- better-sqlite3 (SQLite)
- express-session + bcryptjs
- multer (file uploads)
- child_process.exec + ImageMagick
