const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

const ROOMS = {};
const CATEGORIES = ['country', 'city', 'food', 'flower', 'animal', 'thing', 'brand'];
const CAT_LABELS = {
  country: 'Country', city: 'City', food: 'Food',
  flower: 'Flower', animal: 'Animal', thing: 'Thing', brand: 'Brand'
};

function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code;
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  } while (ROOMS[code]);
  return code;
}

function randomLetter() {
  return 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[Math.floor(Math.random() * 26)];
}

function scoreRound(submissions) {
  const pIds = Object.keys(submissions);
  const scores = {};
  pIds.forEach(id => {
    scores[id] = { total: 0, details: {} };
    CATEGORIES.forEach(c => {
      scores[id].details[c] = { answer: (submissions[id][c] || '').trim(), points: 0 };
    });
  });

  CATEGORIES.forEach(cat => {
    const entries = pIds
      .map(id => ({ id, answer: (submissions[id][cat] || '').trim().toLowerCase() }))
      .filter(e => e.answer !== '');

    if (entries.length === 0) return;
    if (entries.length === 1) {
      scores[entries[0].id].details[cat].points = 20;
      return;
    }

    const groups = {};
    entries.forEach(({ id, answer }) => {
      if (!groups[answer]) groups[answer] = [];
      groups[answer].push(id);
    });

    Object.values(groups).forEach(group => {
      const pts = group.length === 1 ? 10 : 5;
      group.forEach(id => { scores[id].details[cat].points = pts; });
    });
  });

  pIds.forEach(id => {
    scores[id].total = Object.values(scores[id].details).reduce((s, d) => s + d.points, 0);
  });

  return scores;
}

function makeLeaderboard(room) {
  const totals = {};
  Object.entries(room.players).forEach(([id, p]) => {
    totals[id] = { nickname: p.nickname, total: 0 };
  });

  Object.values(room.scores).forEach(rs => {
    Object.entries(rs).forEach(([id, s]) => {
      if (totals[id]) totals[id].total += s.total;
    });
  });

  return Object.entries(totals)
    .sort((a, b) => b[1].total - a[1].total)
    .map(([id, d]) => ({ id, ...d }));
}

io.on('connection', (socket) => {
  let roomCode = null;

  socket.on('create_room', ({ timerDuration, totalRounds }) => {
    const code = generateCode();
    const room = {
      code,
      hostId: socket.id,
      players: {},
      round: 0,
      totalRounds: Math.max(1, Math.min(20, totalRounds || 5)),
      letter: '',
      phase: 'lobby',
      timerDuration: Math.max(10, Math.min(300, timerDuration || 60)),
      timeLeft: 0,
      timer: null,
      submissions: {},
      scores: {},
    };
    ROOMS[code] = room;
    roomCode = code;
    socket.join(code);
    socket.emit('room_created', {
      roomCode: code,
      players: [],
    });
  });

  socket.on('join_room', ({ roomCode: rc, nickname }) => {
    const room = ROOMS[rc];
    if (!room) return socket.emit('error', { message: 'Room not found.' });
    if (room.phase !== 'lobby') return socket.emit('error', { message: 'Game already in progress.' });
    if (!nickname || nickname.length < 1 || nickname.length > 20)
      return socket.emit('error', { message: 'Nickname must be 1\u201320 characters.' });

    const taken = Object.values(room.players).some(
      p => p.nickname.toLowerCase() === nickname.toLowerCase()
    );
    if (taken) return socket.emit('error', { message: 'Nickname already taken.' });
    if (Object.keys(room.players).length >= 30)
      return socket.emit('error', { message: 'Room is full (max 30).' });

    room.players[socket.id] = { nickname };
    roomCode = rc;
    socket.join(rc);
    socket.emit('joined_room', { roomCode: rc, nickname });
    io.to(rc).emit('player_joined', {
      players: Object.entries(room.players).map(([id, p]) => ({ id, ...p })),
    });
  });

  socket.on('roll_letter', ({ roomCode: rc }) => {
    const room = ROOMS[rc];
    if (!room || socket.id !== room.hostId) return;

    room.round++;
    room.letter = randomLetter();
    room.phase = 'playing';
    room.timeLeft = room.timerDuration;
    room.submissions[room.round] = {};

    io.to(rc).emit('letter_rolled', {
      round: room.round,
      letter: room.letter,
      timerDuration: room.timerDuration,
    });

    clearInterval(room.timer);
    room.timer = setInterval(() => {
      room.timeLeft--;
      io.to(rc).emit('timer_tick', { timeLeft: room.timeLeft });

      if (room.timeLeft <= 0) {
        clearInterval(room.timer);
        room.timer = null;
        room.phase = 'scoring';

        const subs = room.submissions[room.round] || {};
        const scores = scoreRound(subs);
        room.scores[room.round] = scores;
        const leaderboard = makeLeaderboard(room);

        io.to(rc).emit('round_end', {
          round: room.round,
          letter: room.letter,
          submissions: subs,
          scores,
          leaderboard,
          totalRounds: room.totalRounds,
          isGameOver: room.round >= room.totalRounds,
        });
      }
    }, 1000);
  });

  socket.on('submit_answers', ({ roomCode: rc, answers }) => {
    const room = ROOMS[rc];
    if (!room || room.phase !== 'playing') return;
    if (!room.players[socket.id]) return;
    if (room.submissions[room.round][socket.id]) return;

    const letter = room.letter;
    const clean = {};
    CATEGORIES.forEach(c => {
      const val = (answers[c] || '').trim();
      if (val && (val[0].toUpperCase() !== letter || val.length < 3 || /^([a-zA-Z])\1*$/.test(val))) {
        clean[c] = '';
      } else {
        clean[c] = val;
      }
    });
    room.submissions[room.round][socket.id] = clean;

    const count = Object.keys(room.submissions[room.round]).length;
    const total = Object.keys(room.players).length;

    socket.emit('submission_received');
    socket.to(rc).emit('player_submitted', {
      playerId: socket.id,
      nickname: room.players[socket.id].nickname,
      count,
      total,
    });
    io.to(room.hostId).emit('host_player_submitted', {
      playerId: socket.id,
      nickname: room.players[socket.id].nickname,
      answers: clean,
      count,
      total,
    });
  });

  socket.on('next_round', ({ roomCode: rc }) => {
    const room = ROOMS[rc];
    if (!room || socket.id !== room.hostId) return;
    room.phase = 'lobby';
    io.to(rc).emit('next_round_standby', { round: room.round, totalRounds: room.totalRounds });
  });

  socket.on('disconnect', () => {
    if (!roomCode) return;
    const room = ROOMS[roomCode];
    if (!room) return;

    if (socket.id === room.hostId) {
      clearInterval(room.timer);
      io.to(roomCode).emit('host_disconnected');
      delete ROOMS[roomCode];
      return;
    }

    delete room.players[socket.id];
    const remaining = Object.entries(room.players).map(([id, p]) => ({ id, ...p }));
    io.to(roomCode).emit('player_left', { players: remaining, playerId: socket.id });

    if (remaining.length === 0) {
      delete ROOMS[roomCode];
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
