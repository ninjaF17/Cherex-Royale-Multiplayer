'use strict';
const http = require('node:http');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = 3000;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 8;
let httpServer = null;
let wss = null;
let startPromise = null;
const rooms = new Map();

function send(socket, message) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}
function broadcast(room, message, except = null) {
  for (const player of room.players.values()) if (player.socket !== except) send(player.socket, message);
}
function updateRoom(room) {
  const ready = [...room.players.values()].filter(p => p.ready).length;
  broadcast(room, { type: 'room-update', players: room.players.size, ready });
}
function leave(socket) {
  const code = socket.roomCode;
  if (!code) return;
  socket.roomCode = null;
  const room = rooms.get(code);
  if (!room) return;
  const id = socket.peerId;
  room.players.delete(id);
  broadcast(room, { type: 'peer-left', peerId: id });
  if (!room.players.size) rooms.delete(code);
  else updateRoom(room);
}
function fail(socket, message) { send(socket, { type: 'error', message }); }
function finite(value, min = -10000, max = 10000) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : 0;
}
function clamp(value, min, max) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;
}

function attachSocket(socket) {
  socket.roomCode = null;
  socket.peerId = null;
  socket.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return fail(socket, 'Mensagem inválida.'); }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'create' || msg.type === 'join') {
      if (socket.roomCode) leave(socket);
      const id = String(msg.peerId || '').slice(0, 64);
      if (!/^[\w-]{3,64}$/.test(id)) return fail(socket, 'Identificador de jogador inválido.');
      let code = String(msg.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      if (msg.type === 'create') {
        do { code = Math.random().toString(36).slice(2, 8).toUpperCase(); } while (rooms.has(code));
        rooms.set(code, { code, players: new Map(), started: false });
      }
      const room = rooms.get(code);
      if (!room) return fail(socket, 'Sala não encontrada. Confira o código e o IP Radmin do anfitrião.');
      if (room.started) return fail(socket, 'A partida já começou; não é possível entrar agora.');
      if (room.players.size >= MAX_PLAYERS) return fail(socket, 'Sala cheia: máximo de 8 jogadores.');
      if (room.players.has(id)) return fail(socket, 'Este identificador já está na sala.');
      socket.roomCode = code;
      socket.peerId = id;
      const player = {
        socket, peerId: id,
        character: Number.isInteger(msg.character) ? msg.character : 0,
        ready: false, state: null
      };
      const roster = [...room.players.values()].map(p => p.state
        ? { ...p.state, peerId: p.peerId, character: p.character }
        : { peerId: p.peerId, character: p.character, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, st: 'train' });
      room.players.set(id, player);
      send(socket, { type: 'joined', code, players: room.players.size, roster });
      updateRoom(room);
      return;
    }

    const room = socket.roomCode && rooms.get(socket.roomCode);
    if (!room || !socket.peerId) return fail(socket, 'Entre em uma sala primeiro.');
    const player = room.players.get(socket.peerId);
    if (!player) return;
    if (msg.type === 'leave') return leave(socket);
    if (msg.type === 'ready') {
      player.ready = true;
      const ready = [...room.players.values()].filter(p => p.ready).length;
      updateRoom(room);
      if (!room.started && room.players.size >= MIN_PLAYERS && ready >= MIN_PLAYERS) {
        room.started = true;
        broadcast(room, { type: 'match-start', players: room.players.size });
      }
      return;
    }
    if (msg.type === 'state') {
      const state = {
        type: 'state', peerId: socket.peerId,
        x: finite(msg.x), y: finite(msg.y), z: finite(msg.z),
        yaw: finite(msg.yaw, -100, 100), pitch: finite(msg.pitch, -10, 10),
        character: player.character,
        st: ['train', 'fall', 'play'].includes(msg.st) ? msg.st : 'play',
        hp: clamp(msg.hp, 0, 200), shield: clamp(msg.shield, 0, 100),
        weapon: clamp(msg.weapon, 0, 3), kills: clamp(msg.kills, 0, 999),
        deaths: clamp(msg.deaths, 0, 5), out: !!msg.out, cameraPower: !!msg.cameraPower
      };
      player.state = state;
      broadcast(room, state, socket);
      return;
    }

    const allowed = new Set(['shot', 'laser', 'damage', 'bomb', 'boss-hit']);
    if (allowed.has(msg.type)) {
      const outgoing = { ...msg, peerId: socket.peerId };
      delete outgoing.name;
      for (const [key, value] of Object.entries(outgoing)) {
        if (typeof value === 'number' && !Number.isFinite(value)) delete outgoing[key];
      }
      // Dano chega também ao atirador para manter a representação dos alvos igual em todos.
      broadcast(room, outgoing, msg.type === 'damage' ? null : socket);
    }
  });
  socket.on('close', () => leave(socket));
  socket.on('error', () => leave(socket));
}

async function startHostServer() {
  if (wss) return { running: true, port: PORT };
  if (startPromise) return startPromise;
  startPromise = new Promise((resolve, reject) => {
    httpServer = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Cherex Royale host ativo.');
    });
    wss = new WebSocketServer({ server: httpServer, maxPayload: 16 * 1024 });
    wss.on('connection', attachSocket);
    httpServer.once('error', err => {
      wss = null;
      httpServer = null;
      startPromise = null;
      reject(new Error(err.code === 'EADDRINUSE' ? `A porta ${PORT} já está em uso.` : err.message));
    });
    httpServer.listen(PORT, '0.0.0.0', () => {
      startPromise = null;
      resolve({ running: true, port: PORT, maxPlayers: MAX_PLAYERS, minPlayers: MIN_PLAYERS });
    });
  });
  return startPromise;
}

function stopHostServer() {
  for (const socket of wss?.clients || []) socket.close();
  rooms.clear();
  if (wss) wss.close();
  if (httpServer) httpServer.close();
  wss = null;
  httpServer = null;
  startPromise = null;
}

module.exports = { startHostServer, stopHostServer, PORT };
