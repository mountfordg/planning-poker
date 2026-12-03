const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const rooms = new Map();
const sessions = new Map();
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };

function id(bytes = 8) { return crypto.randomBytes(bytes).toString('hex'); }
function cleanText(value, max = 100) { return String(value ?? '').trim().slice(0, max); }
function defaultSettings() { return { deck: 'fibonacci', customDeck: '0, 1, 2, 3, 5, 8, 13, 21', sliderMax: 100, sliderCurve: 'linear', sliderLabels: 'XS, S, M, L, XL, XXL', revealAll: true, statistic: 'median', timerSeconds: 60, timerTrigger: 'organiser', timerEnabled: false }; }
function publicRoom(room, viewerToken) {
  const viewer = room.members.get(viewerToken);
  const isOrganiser = viewer?.role === 'organiser';
  return {
    id: room.id,
    organiser: room.members.get(room.organiserToken)?.name || 'Organiser',
    settings: room.settings,
    round: room.round ? {
      id: room.round.id,
      startedAt: room.round.startedAt,
      votes: Object.fromEntries([...room.round.votes].map(([token]) => [room.members.get(token)?.name || 'Player', true])),
      reveal: room.round.reveal,
      timedOut: room.round.timedOut || false,
      myVote: viewerToken ? room.round.votes.get(viewerToken) : undefined,
      unanimity: room.round.unanimity || false,
      myStar: Boolean(room.round.reveal && room.round.starredTokens?.includes(viewerToken)),
      ...(isOrganiser || (room.round.reveal && room.settings.revealAll) ? { valuesByName: Object.fromEntries([...room.round.votes].map(([token, value]) => [room.members.get(token)?.name || 'Player', value])) } : {})
    } : null,
    members: [...room.members.entries()].map(([token, member]) => ({ name: member.name, role: member.role, voted: room.round?.votes.has(token) || false, starred: Boolean(room.round?.reveal && room.round.starredTokens?.includes(token)), ...(isOrganiser ? { memberId: member.memberId } : {}) })),
    history: room.history.map(item => ({ id: item.id, statistic: item.statistic, unanimity: item.unanimity, endedAt: item.endedAt, ...(isOrganiser || item.revealAll ? { votes: item.votes } : { votes: null }) })),
    timerExpiresAt: room.timerExpiresAt || null,
    serverNow: Date.now()
  };
}
function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify(body));
}
function sendRoom(room) {
  room.version++;
  for (const res of room.listeners) { clearTimeout(res.watchdog); json(res, 200, { ...publicRoom(room, res.viewerToken), version: room.version }); }
  room.listeners.clear();
}
function removeMember(room, memberToken, notice = 'removed') {
  for (const res of room.listeners) {
    if (res.viewerToken === memberToken) { clearTimeout(res.watchdog); json(res, 200, { [notice]: true }); room.listeners.delete(res); }
  }
  room.members.delete(memberToken);
  sessions.delete(memberToken);
  room.round?.votes.delete(memberToken);
}
function endRoom(room) {
  clearTimeout(room.timer);
  for (const res of room.listeners) { clearTimeout(res.watchdog); json(res, 200, { ended: true }); }
  room.listeners.clear();
  for (const token of room.members.keys()) sessions.delete(token);
  room.members.clear();
  rooms.delete(room.id);
}
function requestRoom(req) {
  const token = req.headers['x-player-token'];
  const session = sessions.get(token);
  return { token, session, room: session && rooms.get(session.roomId) };
}
async function body(req) {
  let text = '';
  for await (const chunk of req) { text += chunk; if (text.length > 32768) throw new Error('Request too large'); }
  return text ? JSON.parse(text) : {};
}
function validateSettings(input, current) {
  const settings = { ...current };
  if (['fibonacci', 'sequential', 'custom'].includes(input.deck)) settings.deck = input.deck;
  if (input.deck === 'slider') settings.deck = 'slider';
  if (typeof input.customDeck === 'string') settings.customDeck = input.customDeck.slice(0, 160);
  if (Number.isFinite(input.sliderMax)) settings.sliderMax = Math.max(1, Math.min(100000, input.sliderMax));
  if (['linear', 'exponential'].includes(input.sliderCurve)) settings.sliderCurve = input.sliderCurve;
  if (typeof input.sliderLabels === 'string') settings.sliderLabels = input.sliderLabels.slice(0, 120);
  if (typeof input.revealAll === 'boolean') settings.revealAll = input.revealAll;
  if (['median', 'average', 'nearest', 'round-up', 'round-down'].includes(input.statistic)) settings.statistic = input.statistic;
  if (typeof input.timerEnabled === 'boolean') settings.timerEnabled = input.timerEnabled;
  if (['organiser', 'first-vote'].includes(input.timerTrigger)) settings.timerTrigger = input.timerTrigger;
  if (Number.isFinite(input.timerSeconds)) settings.timerSeconds = Math.max(15, Math.min(600, Math.round(input.timerSeconds)));
  if (settings.deck === 'custom') {
    const values = [...new Set(settings.customDeck.split(',').map(value => Number(value.trim())).filter(value => Number.isFinite(value) && value >= 0 && value <= 100))];
    if (!values.length || values.length > 26) throw new Error('Enter between 1 and 26 numbers from 0 to 100.');
    settings.customDeck = values.join(', ');
  }
  return settings;
}
function finishRound(room) {
  if (!room.round || room.round.reveal) return false;
  const votes = [...room.round.votes.values()];
  const numbers = votes.filter(value => typeof value === 'number');
  let statistic = null;
  let average = null;
  if (numbers.length) {
    const sorted = [...numbers].sort((a, b) => a - b);
    const mean = numbers.reduce((a, b) => a + b, 0) / numbers.length;
    average = Number(mean.toFixed(2));
    const mode = room.settings.statistic;
    statistic = mode === 'average' ? Number(mean.toFixed(2)) : mode === 'round-up' ? Math.ceil(mean) : mode === 'round-down' ? Math.floor(mean) : mode === 'nearest' ? sorted.reduce((a, b) => Math.abs(a - mean) <= Math.abs(b - mean) ? a : b) : sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : Number(((sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2).toFixed(2));
  }
  room.round.reveal = true;
  room.round.timedOut = Boolean(room.timerExpiresAt && room.timerExpiresAt <= Date.now());
  room.round.unanimity = numbers.length > 0 && numbers.every(value => value === numbers[0]);
  room.round.average = average;
  room.round.starredTokens = average === null ? [] : [...room.round.votes.entries()].filter(([, value]) => typeof value === 'number' && Number(value.toFixed(2)) === average).map(([token]) => token);
  room.history.unshift({ id: room.round.id, votes: Object.fromEntries([...room.round.votes].map(([token, value]) => [room.members.get(token)?.name || 'Player', value])), statistic, unanimity: room.round.unanimity, revealAll: room.settings.revealAll, endedAt: Date.now() });
  room.history = room.history.slice(0, 30);
  clearTimeout(room.timer);
  room.timer = null;
  room.timerExpiresAt = null;
  sendRoom(room);
  return true;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type,x-player-token', 'access-control-allow-methods': 'GET,POST,OPTIONS' }); return res.end(); }
  if (url.pathname.startsWith('/api/')) {
    try {
      if (url.pathname === '/api/session' && req.method === 'POST') {
        const data = await body(req), name = cleanText(data.name, 32);
        if (!name) return json(res, 400, { error: 'Enter your name.' });
        const roomId = id(10), token = id(18);
        const room = { id: roomId, organiserToken: token, members: new Map([[token, { memberId: id(6), name, role: 'organiser' }]]), settings: defaultSettings(), round: null, history: [], listeners: new Set(), version: 0, timer: null };
        rooms.set(roomId, room); sessions.set(token, { roomId });
        return json(res, 201, { token, roomId });
      }
      if (url.pathname === '/api/join' && req.method === 'POST') {
        const data = await body(req), name = cleanText(data.name, 32), roomId = cleanText(data.roomId, 32), room = rooms.get(roomId);
        if (!name) return json(res, 400, { error: 'Enter your name.' });
        if (!room) return json(res, 404, { error: 'That session is no longer available.' });
        if ([...room.members.values()].some(member => member.name.toLowerCase() === name.toLowerCase())) return json(res, 409, { error: 'That name is already in the room. Choose another.' });
        const token = id(18); room.members.set(token, { memberId: id(6), name, role: 'member' }); sessions.set(token, { roomId }); sendRoom(room);
        return json(res, 201, { token, roomId });
      }
      const { token, session, room } = requestRoom(req);
      if (!session || !room || !room.members.has(token)) return json(res, 401, { error: 'Your session has expired. Rejoin the room to continue.' });
      if (url.pathname === '/api/state' && req.method === 'GET') {
        const known = Number(url.searchParams.get('version') || -1);
        if (known === room.version) {
          await new Promise(resolve => {
            const listener = response => { clearTimeout(response.watchdog); json(response, 200, { ...publicRoom(room, token), version: room.version }); resolve(); };
            res.viewerToken = token; room.listeners.add(res); res.watchdog = setTimeout(() => { room.listeners.delete(res); json(res, 200, { ...publicRoom(room, token), version: room.version }); resolve(); }, 18000);
            res.on('close', () => { room.listeners.delete(res); clearTimeout(res.watchdog); resolve(); });
          });
          return;
        }
        return json(res, 200, { ...publicRoom(room, token), version: room.version });
      }
      if (url.pathname === '/api/action' && req.method === 'POST') {
        const data = await body(req), member = room.members.get(token), organiser = member.role === 'organiser';
        if (data.type === 'leave') {
          if (organiser) return json(res, 403, { error: 'The organiser must end the session.' });
          removeMember(room, token);
          sendRoom(room);
          return json(res, 200, { ok: true });
        }
        if (data.type === 'end' && organiser) { endRoom(room); return json(res, 200, { ok: true }); }
        if (data.type === 'remove' && organiser) {
          const target = [...room.members.entries()].find(([memberToken, person]) => person.memberId === data.memberId && memberToken !== room.organiserToken);
          if (!target) return json(res, 404, { error: 'That team member is no longer in the session.' });
          removeMember(room, target[0]); sendRoom(room); return json(res, 200, { ok: true });
        }
        if (data.type === 'vote') {
          if (!room.round || room.round.reveal) return json(res, 409, { error: 'There is no open round.' });
          const value = data.value === '?' ? '?' : Number(data.value);
          const allowed = room.settings.deck === 'custom' ? room.settings.customDeck.split(',').map(x => x.trim()) : room.settings.deck === 'sequential' ? ['0','1','2','3','4','5','6','7','8','9','10','12','14','16','18','20','22','24','26'] : room.settings.deck === 'slider' ? null : ['0','1','2','3','5','8','13','21','34'];
          if (value !== '?' && (!Number.isFinite(value) || (allowed ? !allowed.includes(String(value)) : value < 0 || value > room.settings.sliderMax))) return json(res, 400, { error: 'Choose an estimate within this room’s scale.' });
          room.round.votes.set(token, value);
          if (room.settings.timerEnabled && room.settings.timerTrigger === 'first-vote' && !room.timer) { room.timerExpiresAt = Date.now() + room.settings.timerSeconds * 1000; room.timer = setTimeout(() => finishRound(room), room.settings.timerSeconds * 1000); }
          sendRoom(room);
          return json(res, 200, { ok: true });
        }
        if (data.type === 'start' && organiser) {
          if (!room.round || room.round.reveal) {
            const roundId = cleanText(data.id, 60);
            if (!roundId) return json(res, 400, { error: 'Add a ticket ID for this round.' });
            room.round = { id: roundId, startedAt: Date.now(), votes: new Map(), reveal: false };
            clearTimeout(room.timer); room.timer = null; room.timerExpiresAt = null;
            if (room.settings.timerEnabled && room.settings.timerTrigger === 'organiser') { room.timerExpiresAt = Date.now() + room.settings.timerSeconds * 1000; room.timer = setTimeout(() => finishRound(room), room.settings.timerSeconds * 1000); }
            sendRoom(room);
            return json(res, 200, { ok: true });
          }
          return json(res, 409, { error: 'End the current round before starting another.' });
        }
        if (data.type === 'reveal' && organiser) return json(res, 200, { ok: finishRound(room) });
        if (data.type === 'settings' && organiser) { room.settings = validateSettings(data.settings || {}, room.settings); sendRoom(room); return json(res, 200, { ok: true }); }
        if (data.type === 'rename') {
          const name = cleanText(data.name, 32);
          if (!name) return json(res, 400, { error: 'Enter a display name.' });
          if ([...room.members.entries()].some(([otherToken, m]) => otherToken !== token && m.name.toLowerCase() === name.toLowerCase())) return json(res, 409, { error: 'That name is already in the room.' });
          member.name = name; sendRoom(room); return json(res, 200, { ok: true });
        }
        return json(res, 403, { error: 'You do not have permission to do that.' });
      }
      return json(res, 404, { error: 'Not found.' });
    } catch (error) { return json(res, 400, { error: error.message === 'Unexpected end of JSON input' ? 'Invalid request.' : error.message }); }
  }
  const pathname = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  const filename = path.resolve(ROOT, `.${pathname}`);
  if (!filename.startsWith(ROOT + path.sep) && filename !== path.join(ROOT, 'index.html') || !['index.html', 'styles.css', 'app.js'].includes(path.basename(filename))) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(filename, (error, content) => {
    if (error) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': mime[path.extname(filename)] || 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' }); res.end(content);
  });
});

server.listen(PORT, HOST, () => console.log(`Planning Poker is ready at http://localhost:${PORT}`));
