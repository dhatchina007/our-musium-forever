// Our Forever Museum - two-link multiplayer server (Socket.IO)
// Run: npm install && ADMIN_KEY=your-secret ALLOWED_ORIGIN=https://your-site node server.js
// Create a room:   curl -X POST http://localhost:3001/rooms -H "x-admin-key: your-secret"
// Revoke a room:   curl -X POST http://localhost:3001/rooms/ROOM_ID/revoke -H "x-admin-key: your-secret"
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const { Server } = require('socket.io');

const ADMIN_KEY = process.env.ADMIN_KEY || '';
const ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const TTL = (Number(process.env.INVITE_DAYS) || 30) * 864e5;
const FILE = process.env.ROOMS_FILE || './rooms.json';
const STYLES = ['handsome', 'quiff', 'side', 'crop', 'curly', 'bun'];
const HEX = /^#[0-9a-f]{6}$/i;

const ADMIN_HTML = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Museum links</title>
<body style="font-family:system-ui;max-width:560px;margin:30px auto;padding:0 16px"><h2>Our Forever Museum: create links</h2>
<input id="k" type="password" placeholder="Admin key" style="width:100%;padding:10px;margin:6px 0"><button id="go" style="padding:10px 16px">Create two links</button><div id="out"></div>
<script>
document.getElementById('go').onclick=async()=>{const o=document.getElementById('out');o.textContent='...';
const r=await fetch('/rooms',{method:'POST',headers:{'x-admin-key':document.getElementById('k').value}});
if(!r.ok){o.textContent='Wrong key';return}const d=await r.json();o.innerHTML='';
for(const [n,p] of [['His link',d.male],['Her link',d.female]]){const a=document.createElement('p');a.append(n+': ');const i=document.createElement('input');i.readOnly=true;i.value=location.origin+p;i.style.width='100%';i.onclick=()=>i.select();a.append(i);o.append(a)}
const t=document.createElement('p');t.textContent='Room id (to close it later): '+d.roomId;o.append(t)};
</script></body>`;
const rooms = new Map();  // roomId -> room
const tokens = new Map(); // SHA-256(token) -> { roomId, role }; raw tokens are never persisted
const tokenHash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const moveSpeedLimit = Number(process.env.MAX_MOVE_SPEED) || 9;
const pairTimeoutMs = Number(process.env.PAIR_TIMEOUT_MS) || 30000;


function load() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    for (const r of d) {
      // Migrate legacy rooms.json files that stored raw invitation tokens.
      const hashes = r.tokenHashes || (r.tokens && {
        male: tokenHash(r.tokens.male), female: tokenHash(r.tokens.female)
      });
      if (!hashes?.male || !hashes?.female) continue;
      const { tokens: legacyTokens, ...safeRoom } = r;
      rooms.set(r.id, { ...safeRoom, tokenHashes: hashes, players: { male: null, female: null } });
      tokens.set(hashes.male, { roomId: r.id, role: 'male' });
      tokens.set(hashes.female, { roomId: r.id, role: 'female' });
    }
  } catch { /* first run */ }
}
let saveTimer = null;
function save() { // room persistence: invitations, customization and last positions survive restarts
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const out = [...rooms.values()].map(({ players, pend, pair, prop, ...r }) => r);
    const tmp = FILE + '.tmp';
    fs.writeFile(tmp, JSON.stringify(out, null, 2), (err) => {
      if (err) return console.error('Could not persist rooms:', err.message);
      fs.rename(tmp, FILE, (renameErr) => {
        if (renameErr) console.error('Could not replace rooms file:', renameErr.message);
      });
    });
  }, 500);
}
load();
// Fixed links that survive restarts (useful on free hosts with temporary disks):
// set MALE_TOKEN and FEMALE_TOKEN (16+ letters or digits each, different from each other).
if (/^[A-Za-z0-9_-]{16,}$/.test(process.env.MALE_TOKEN || '') && /^[A-Za-z0-9_-]{16,}$/.test(process.env.FEMALE_TOKEN || '') && process.env.MALE_TOKEN !== process.env.FEMALE_TOKEN) {
  const t = { male: process.env.MALE_TOKEN, female: process.env.FEMALE_TOKEN };
  if (!tokens.has(t.male) && !tokens.has(t.female)) {
    const hashes = { male: tokenHash(t.male), female: tokenHash(t.female) };
    rooms.set('main', { id: 'main', tokenHashes: hashes, revoked: false, expires: Date.now() + 3650 * 864e5, customs: { male: {}, female: {} }, pos: { male: null, female: null }, players: { male: null, female: null } });
    tokens.set(hashes.male, { roomId: 'main', role: 'male' }); tokens.set(hashes.female, { roomId: 'main', role: 'female' });
  }
}

const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const num = (v, lim = 500) => (typeof v === 'number' && isFinite(v) ? Math.max(-lim, Math.min(lim, v)) : 0);
const clean = (s, n) => String(s || '').replace(/[<>]/g, '').slice(0, n);

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', ORIGIN);
  res.setHeader('Access-Control-Allow-Headers', 'x-admin-key');
  if (req.method === 'OPTIONS') return res.end();
  const INDEX = path.join(__dirname, 'public', 'index.html');
  const sendPage = (f) => fs.readFile(f, (e, d) => { if (e) { res.statusCode = 404; return res.end('Put the museum page at public/index.html'); } res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(d); });
  // The same server hosts the museum page, so each invitation link is one address: /museum/invite/male/TOKEN
  if (req.method === 'GET' && (req.url === '/' || /^\/museum\/invite\/(male|female)\/[A-Za-z0-9_-]+(\?.*)?$/.test(req.url))) return sendPage(INDEX);
  if (req.method === 'GET' && req.url.split('?')[0] === '/admin') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(ADMIN_HTML); }
  const admin = ADMIN_KEY && same(req.headers['x-admin-key'] || '', ADMIN_KEY);
  if (req.method === 'POST' && req.url === '/rooms') {
    if (!admin) { res.statusCode = 401; return res.end('unauthorized'); }
    const id = crypto.randomBytes(8).toString('hex');
    const t = { male: crypto.randomBytes(32).toString('base64url'), female: crypto.randomBytes(32).toString('base64url') };
    const hashes = { male: tokenHash(t.male), female: tokenHash(t.female) };
    rooms.set(id, { id, tokenHashes: hashes, revoked: false, expires: Date.now() + TTL, customs: { male: {}, female: {} }, pos: { male: null, female: null }, players: { male: null, female: null } });
    tokens.set(hashes.male, { roomId: id, role: 'male' });
    tokens.set(hashes.female, { roomId: id, role: 'female' });
    save();
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ roomId: id, male: '/museum/invite/male/' + t.male, female: '/museum/invite/female/' + t.female, expiresAt: Date.now() + TTL }));
  }
  const m = req.method === 'POST' && req.url.match(/^\/rooms\/([a-f0-9]+)\/revoke$/);
  if (m) {
    if (!admin) { res.statusCode = 401; return res.end('unauthorized'); }
    const room = rooms.get(m[1]);
    if (!room) { res.statusCode = 404; return res.end('not found'); }
    room.revoked = true; save();
    io.in(room.id).emit('denied', 'This invitation was closed by the host');
    io.in(room.id).disconnectSockets(true);
    return res.end('revoked');
  }
  res.statusCode = 404; res.end();
});

const io = new Server(server, { cors: { origin: ORIGIN } });

// Validate the invitation on the server. The role comes from the token, never from the client.
io.use((socket, next) => {
  const entry = tokens.get(tokenHash(socket.handshake.auth?.token || ''));
  const room = entry && rooms.get(entry.roomId);
  if (!room) return next(new Error('This invitation link is not valid'));
  if (room.revoked) return next(new Error('This invitation was closed by the host'));
  if (Date.now() > room.expires) return next(new Error('This invitation has expired'));
  const asked = socket.handshake.auth?.role;
  if (asked && asked !== entry.role) return next(new Error('This link belongs to the other character'));
  socket.data = { roomId: room.id, role: entry.role };
  next();
});

io.on('connection', (socket) => {
  const { roomId, role } = socket.data, room = rooms.get(roomId);
  const old = room.players[role];
  if (old) { // duplicate session for the same character: the newest window wins (also restores after a refresh)
    const o = io.sockets.sockets.get(old.sid);
    if (o) { o.emit('denied', 'This character was opened in another window'); o.disconnect(true); }
  }
  const saved = room.pos[role];
  room.players[role] = { sid: socket.id, x: saved ? saved.x : 0, y: saved ? saved.y : 0, z: saved ? saved.z : (role === 'male' ? 18 : 20), r: 0, last: 0, msgs: [] };
  socket.join(roomId);
  socket.emit('welcome', { role, pos: room.players[role] && { x: room.players[role].x, y: room.players[role].y, z: room.players[role].z }, custom: room.customs });

  const me = () => (room.players[role]?.sid === socket.id ? room.players[role] : null);

  socket.on('move', (m) => { // ownership is the socket's own role; clients cannot move the other character
    const p = me(), now = Date.now();
    if (!p || now - p.last < 65) return;
    const nx = num(m?.x), ny = num(m?.y, 20), nz = num(m?.z), nr = num(m?.r, 7);
    const elapsed = p.last ? Math.max(0.065, (now - p.last) / 1000) : 0.25;
    const distance = Math.hypot(nx - p.x, nz - p.z);
    // Reject teleporting and implausible movement instead of silently clamping it.
    if (!(p.free > now) && (distance > moveSpeedLimit * elapsed + 1.25 || Math.abs(ny - p.y) > 4)) return; // p.free: short window when the proposal moves both players to the pavilion
    Object.assign(p, { x: nx, y: ny, z: nz, r: nr, last: now });
    room.pos[role] = { x: p.x, y: p.y, z: p.z };
    save();
  });

  socket.on('custom', (c) => { // each role can only write its own customization
    if (!me()) return;
    const out = {};
    for (const k of ['skin', 'hair', 'eye']) if (HEX.test(c?.[k])) out[k] = c[k];
    if (role === 'male' && STYLES.includes(c?.style)) out.style = c.style;
    room.customs[role] = { ...room.customs[role], ...out }; save();
    socket.to(roomId).emit('custom', { role, custom: room.customs[role] });
  });

  socket.on('chat', (text) => {
    const p = me(), now = Date.now();
    if (!p) return;
    p.msgs = p.msgs.filter((t) => now - t < 10000);
    if (p.msgs.length >= 5) return;
    p.msgs.push(now);
    io.to(roomId).emit('chat', { from: role === 'male' ? 'Him' : 'Her', text: clean(text, 200) });
  });
  socket.on('emote', (e) => { if (me()) socket.to(roomId).emit('emote', { role, e: clean(e, 20) }); });
  socket.on('film', (s) => { if (me()) socket.to(roomId).emit('film', { playing: !!s?.playing, t: num(s?.t, 36000) }); });

  const other = () => (role === 'male' ? 'female' : 'male');
  const toRole = (r, ev, msg) => { const p = room.players[r]; if (p) io.to(p.sid).emit(ev, msg); };
  const ACTS = ['hold', 'hug', 'dance', 'flower', 'umbrella'];
  // Paired actions: the other player must accept before anything starts
  socket.on('pair', (m) => {
    if (!me() || !room.players[other()]) return;
    if (m?.t === 'ask' && ACTS.includes(m.a) && !room.pend && !room.pair) {
      room.pend = { from: role, a: m.a, expires: Date.now() + pairTimeoutMs };
      toRole(other(), 'pair', { t: 'ask', a: m.a });
    }
    else if (m?.t === 'reply' && room.pend && Date.now() <= room.pend.expires && room.pend.from !== role && room.pend.a === m.a) {
      const { a, from } = room.pend; room.pend = null;
      if (m.accept) { room.pair = { a, lead: from }; io.to(roomId).emit('pair', { t: 'start', a, lead: from }); }
      else toRole(from, 'pair', { t: 'declined' });
    } else if (m?.t === 'stop' && room.pair) { room.pair = null; io.to(roomId).emit('pair', { t: 'stop' }); }
  });
  // Proposal: only he can ask, only she can accept and answer
  socket.on('prop', (m) => {
    if (!me() || !room.players[other()]) return;
    if (m?.t === 'ask' && role === 'male' && !room.prop) { room.prop = 'pending'; toRole('female', 'prop', { t: 'ask' }); }
    else if (m?.t === 'reply' && role === 'female' && room.prop === 'pending') {
      if (m.accept) { room.prop = 'active'; for (const r of ['male', 'female']) if (room.players[r]) room.players[r].free = Date.now() + 4000; io.to(roomId).emit('prop', { t: 'start' }); }
      else { room.prop = null; toRole('male', 'prop', { t: 'declined' }); }
    } else if (m?.t === 'answer' && role === 'female' && room.prop === 'active') { room.prop = null; io.to(roomId).emit('prop', { t: 'answer', yes: !!m.yes }); }
  });

  socket.on('disconnect', () => { // one player leaving never affects the other
    const p = room.players[role];
    if (p && p.sid === socket.id) { room.pend = null; if (room.pair) { room.pair = null; toRole(other(), 'pair', { t: 'stop' }); } if (room.prop) { room.prop = null; toRole(other(), 'prop', { t: 'abort' }); } room.pos[role] = { x: p.x, y: p.y, z: p.z }; room.players[role] = null; save(); }
  });
});

setInterval(() => { // 10 updates per second, only connected characters
  for (const room of rooms.values()) {
    if (room.pend && Date.now() > room.pend.expires) {
      const from = room.pend.from; room.pend = null;
      const p = room.players[from]; if (p) io.to(p.sid).emit('pair', { t: 'declined' });
    }
    const list = ['male', 'female'].filter((r) => room.players[r]).map((r) => { const { x, y, z, r: rot } = room.players[r]; return { role: r, x, y, z, r: rot }; });
    if (list.length) io.to(room.id).emit('state', list);
  }
}, 100);

setInterval(() => { for (const [id, r] of rooms) if (Date.now() > r.expires + 864e5) { rooms.delete(id); tokens.delete(r.tokenHashes.male); tokens.delete(r.tokenHashes.female); save(); } }, 3600e3);

server.listen(process.env.PORT || 3001, () => console.log('Museum server running'));
