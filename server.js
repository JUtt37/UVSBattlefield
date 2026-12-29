// Zero-Dependency Node.js LAN Multiplayer & Static File Server for UVS Battlefield
// Run with: node server.js (or npm start)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { UVSEngine } from './src/engine/uvs-engine.js';
import { PREBUILT_DECKS, getPrebuiltDeckById, parseImportedDeck } from './src/data/card-library.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CUSTOM_DECKS_PATH = path.join(__dirname, 'card_db', 'custom-decks.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[crypto.randomInt(chars.length)];
  }
  return code;
}

function generateToken() {
  return crypto.randomBytes(16).toString('hex');
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

function loadCustomDecks() {
  try {
    if (!fs.existsSync(CUSTOM_DECKS_PATH)) return [];
    const data = JSON.parse(fs.readFileSync(CUSTOM_DECKS_PATH, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function saveCustomDecks(decks) {
  try {
    fs.mkdirSync(path.dirname(CUSTOM_DECKS_PATH), { recursive: true });
    fs.writeFileSync(CUSTOM_DECKS_PATH, JSON.stringify(decks, null, 2));
  } catch (err) {
    console.warn('Could not persist custom decks:', err.message);
  }
}

export function createUVSServer() {
  const rooms = new Map();

  function getRoomSummaryForPlayer(room, playerIndex) {
    return {
      code: room.code,
      playerIndex,
      players: room.players.map((p, idx) =>
        p
          ? {
              index: idx,
              name: p.name,
              deckId: p.deck?.id || null,
              deckName: p.deck?.name || 'Not selected',
              characterName: p.deck?.character?.name || '',
              connected: p.clients.size > 0,
              ready: p.ready
            }
          : null
      ),
      gameStarted: room.engine.state.gameStarted,
      state: room.engine.state.gameStarted ? room.engine.getViewForPlayer(playerIndex) : null
    };
  }

  function broadcastRoom(room) {
    for (let idx = 0; idx < 2; idx++) {
      const slot = room.players[idx];
      if (!slot) continue;
      const payload = `data: ${JSON.stringify({ type: 'room_update', room: getRoomSummaryForPlayer(room, idx) })}\n\n`;
      for (const res of slot.clients) {
        try {
          res.write(payload);
        } catch {
          slot.clients.delete(res);
        }
      }
    }
  }

  function findSlotByToken(room, token) {
    if (!token) return -1;
    return room.players.findIndex(p => p && p.token === token);
  }

  function resolveDeck(deckId, customDeck) {
    if (customDeck) {
      return parseImportedDeck(customDeck);
    }
    const saved = loadCustomDecks().find(d => d.id === deckId);
    if (saved) return saved;
    return getPrebuiltDeckById(deckId);
  }

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(urlObj.pathname);

    // ---- API ROUTES ----
    if (pathname.startsWith('/api/')) {
      try {
        // Server info & LAN addresses
        if (req.method === 'GET' && pathname === '/api/info') {
          return sendJson(res, 200, {
            ok: true,
            lanUrls: getLanUrls(server.address()?.port || 8080),
            prebuiltDecks: PREBUILT_DECKS.map(d => ({ id: d.id, name: d.name, archetype: d.archetype }))
          });
        }

        // Custom decks list / save
        if (req.method === 'GET' && pathname === '/api/decks') {
          return sendJson(res, 200, { ok: true, decks: loadCustomDecks() });
        }
        if (req.method === 'POST' && pathname === '/api/decks') {
          const body = await readJsonBody(req);
          const deck = parseImportedDeck(body.deck || body);
          const all = loadCustomDecks().filter(d => d.id !== deck.id);
          all.push(deck);
          saveCustomDecks(all);
          return sendJson(res, 200, { ok: true, deck });
        }

        // Create Room
        if (req.method === 'POST' && pathname === '/api/rooms') {
          const body = await readJsonBody(req);
          let code = generateRoomCode();
          while (rooms.has(code)) code = generateRoomCode();

          const token = generateToken();
          const deck = resolveDeck(body.deckId || 'talim-wind-dancer', body.customDeck);
          const room = {
            code,
            createdAt: Date.now(),
            engine: new UVSEngine(),
            players: [
              {
                token,
                name: String(body.playerName || 'Player 1').slice(0, 24),
                deck,
                ready: true,
                clients: new Set()
              },
              null
            ]
          };
          rooms.set(code, room);
          return sendJson(res, 200, {
            ok: true,
            code,
            token,
            playerIndex: 0,
            room: getRoomSummaryForPlayer(room, 0)
          });
        }

        // Room-specific routes: /api/rooms/:code/...
        const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4})(?:\/([a-z]+))?$/);
        if (roomMatch) {
          const code = roomMatch[1].toUpperCase();
          const sub = roomMatch[2] || '';
          const room = rooms.get(code);
          if (!room) return sendJson(res, 404, { ok: false, error: `Room "${code}" not found.` });

          // Join Room
          if (req.method === 'POST' && sub === 'join') {
            const body = await readJsonBody(req);
            if (room.players[1]) {
              return sendJson(res, 409, { ok: false, error: 'Room is already full (2/2 players).' });
            }
            const token = generateToken();
            const deck = resolveDeck(body.deckId || 'kaelen-iron-vanguard', body.customDeck);
            room.players[1] = {
              token,
              name: String(body.playerName || 'Player 2').slice(0, 24),
              deck,
              ready: true,
              clients: new Set()
            };
            broadcastRoom(room);
            return sendJson(res, 200, {
              ok: true,
              code,
              token,
              playerIndex: 1,
              room: getRoomSummaryForPlayer(room, 1)
            });
          }

          // SSE Stream
          if (req.method === 'GET' && sub === 'stream') {
            const token = urlObj.searchParams.get('token');
            const pIdx = findSlotByToken(room, token);
            if (pIdx < 0) return sendJson(res, 403, { ok: false, error: 'Invalid player token.' });

            res.writeHead(200, {
              'Content-Type': 'text/event-stream',
              'Cache-Control': 'no-cache, no-transform',
              Connection: 'keep-alive'
            });
            res.write(`data: ${JSON.stringify({ type: 'room_update', room: getRoomSummaryForPlayer(room, pIdx) })}\n\n`);

            const slot = room.players[pIdx];
            slot.clients.add(res);
            broadcastRoom(room);

            const heartbeat = setInterval(() => {
              try {
                res.write(': ping\n\n');
              } catch {
                clearInterval(heartbeat);
              }
            }, 20000);

            req.on('close', () => {
              clearInterval(heartbeat);
              slot.clients.delete(res);
              broadcastRoom(room);
            });
            return;
          }

          // Update Deck / Name
          if (req.method === 'POST' && sub === 'deck') {
            const body = await readJsonBody(req);
            const pIdx = findSlotByToken(room, body.token);
            if (pIdx < 0) return sendJson(res, 403, { ok: false, error: 'Invalid player token.' });

            const slot = room.players[pIdx];
            if (body.playerName) slot.name = String(body.playerName).slice(0, 24);
            if (body.deckId || body.customDeck) {
              slot.deck = resolveDeck(body.deckId, body.customDeck);
            }
            broadcastRoom(room);
            return sendJson(res, 200, { ok: true, room: getRoomSummaryForPlayer(room, pIdx) });
          }

          // Start / Restart Game
          if (req.method === 'POST' && sub === 'start') {
            const body = await readJsonBody(req);
            const pIdx = findSlotByToken(room, body.token);
            if (pIdx < 0) return sendJson(res, 403, { ok: false, error: 'Invalid player token.' });
            if (!room.players[0] || !room.players[1]) {
              return sendJson(res, 400, { ok: false, error: 'Waiting for Player 2 to join the room.' });
            }

            room.engine.startGame({
              playerDecks: [room.players[0].deck, room.players[1].deck],
              playerNames: [room.players[0].name, room.players[1].name],
              startingPlayer: body.startingPlayer ?? 0
            });
            broadcastRoom(room);
            return sendJson(res, 200, { ok: true, room: getRoomSummaryForPlayer(room, pIdx) });
          }

          // Dispatch Game Action
          if (req.method === 'POST' && sub === 'action') {
            const body = await readJsonBody(req);
            const pIdx = findSlotByToken(room, body.token);
            if (pIdx < 0) return sendJson(res, 403, { ok: false, error: 'Invalid player token.' });

            const result = room.engine.dispatch(pIdx, body.action);
            if (!result.ok) {
              return sendJson(res, 400, { ok: false, error: result.error });
            }
            broadcastRoom(room);
            return sendJson(res, 200, { ok: true, room: getRoomSummaryForPlayer(room, pIdx) });
          }
        }

        return sendJson(res, 404, { ok: false, error: 'API endpoint not found.' });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message || 'Server error.' });
      }
    }

    // ---- STATIC FILE SERVING ----
    const cleanRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.resolve(__dirname, cleanRel);

    // Prevent directory traversal outside workspace
    if (!filePath.startsWith(__dirname)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.stat(filePath, (err, stats) => {
      if (err || !stats.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      let contentType = MIME_TYPES[ext] || 'application/octet-stream';
      if (filePath.includes('.jpg_')) contentType = 'image/jpeg';

      res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
      fs.createReadStream(filePath).pipe(res);
    });
  });

  return server;
}

export function getLanUrls(port) {
  const urls = [`http://localhost:${port}`];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return urls;
}

// Start server directly when run as CLI entry point
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const port = Number(process.env.PORT || 8080);
  const server = createUVSServer();
  server.listen(port, '0.0.0.0', () => {
    console.log('\n⚔️  UVS Battlefield Local Server Running!');
    console.log('────────────────────────────────────────');
    getLanUrls(port).forEach((u, i) => {
      console.log(i === 0 ? `  Local:   ${u}` : `  LAN Wi-Fi: ${u}  (Share this with friends!)`);
    });
    console.log('────────────────────────────────────────\n');
  });
}
