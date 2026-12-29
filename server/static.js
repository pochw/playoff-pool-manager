// Static file serving for the admin SPA, participant app, and /src modules.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(__dirname, 'public');
const SRC = path.join(ROOT, 'src');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function resolveTarget(pathname) {
  if (pathname === '/' ) return path.join(PUBLIC, 'participant.html');
  if (pathname === '/admin' || pathname === '/admin.html') return path.join(PUBLIC, 'admin.html');
  if (pathname === '/participant' || pathname === '/participant.html') return path.join(PUBLIC, 'participant.html');
  if (pathname === '/demo' || pathname === '/demo.html') return path.join(PUBLIC, 'demo.html');
  if (pathname.startsWith('/src/')) return safeJoin(ROOT, pathname);
  return safeJoin(PUBLIC, pathname);
}

// Prevent path traversal outside the intended base.
function safeJoin(base, pathname) {
  const target = path.join(base, pathname.replace(/^\/+/, ''));
  const rel = path.relative(base, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return target;
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Pages carry {{pool}} and {{origin}} so the tab title, home-screen label and
// link preview use the name from Settings. Link previews need full addresses.
function fillPage(html, { poolName, origin }) {
  return html.replaceAll('{{pool}}', escapeHtml(poolName || 'Playoff Pool'))
    .replaceAll('{{origin}}', escapeHtml(origin || ''));
}

// The address the visitor used, as far as it can be trusted in a page.
export function originOf(req) {
  const host = String(req.headers.host || '');
  if (!/^[\w.-]+(:\d+)?$/.test(host)) return '';
  return `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${host}`;
}

export function serveStatic(res, pathname, page = {}) {
  const target = resolveTarget(pathname);
  if (!target) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(target, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      // Revalidate on every load so deploys show immediately (files are tiny).
      // Fonts are bigger and never change under the same name.
      'Cache-Control': ext === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(ext === '.html' ? fillPage(data.toString('utf8'), page) : data);
  });
}
