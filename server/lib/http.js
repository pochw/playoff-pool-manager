// Minimal HTTP helpers built on Node's built-in http (no framework, no deps).

export function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 2_000_000) req.destroy(); // 2 MB guard
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

export async function readJson(req) {
  const body = await readBody(req);
  if (!body) return {};
  let data;
  try { data = JSON.parse(body); } catch { /* refused below */ }
  // Never carry on with a guess: an empty import would erase the pool.
  if (!data || typeof data !== 'object') throw Object.assign(new Error('The data sent was not valid JSON.'), { status: 400 });
  return data;
}

export function sendJson(res, status, obj) {
  const payload = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

export function sendText(res, status, text, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
  res.end(text);
}

export function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function setCookie(res, name, value, { maxAge, secure } = {}) {
  let cookie = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax`;
  if (maxAge) cookie += `; Max-Age=${maxAge}`;
  if (secure) cookie += '; Secure';
  res.appendHeader('Set-Cookie', cookie);
}

export function clearCookie(res, name) {
  res.appendHeader('Set-Cookie', `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}
