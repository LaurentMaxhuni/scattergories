(function () {
  const socket = io();
  const CATEGORIES = ['country', 'city', 'food', 'flower', 'animal', 'thing', 'brand'];
  const CAT_LABELS = {country:'Country', city:'City', food:'Food', flower:'Flower', animal:'Animal', thing:'Thing', brand:'Brand'};

  const params = new URLSearchParams(location.search);
  const isHost = location.hash === '#host';
  let state = {
    roomCode: params.get('room') || '',
    nickname: '',
    players: [],
    round: 0,
    totalRounds: 5,
    letter: '',
    timeLeft: 0,
    hasSubmitted: false,
    isGameOver: false,
  };

  /* ---------- Helpers ---------- */
  function $(id) { return document.getElementById(id); }

  function show(section, screen) {
    document.querySelectorAll('#host-section > .screen, #player-section > .screen').forEach(el => el.classList.add('hidden'));
    let sectionEl = $(section);
    if (sectionEl) sectionEl.classList.remove('hidden');
    let screenEl = $(screen);
    if (screenEl) screenEl.classList.remove('hidden');
  }

  function showHost(screenId) {
    show('host-section', screenId);
  }
  function showPlayer(screenId) {
    show('player-section', screenId);
  }

  function formatTime(s) {
    let m = Math.floor(Math.max(0, s) / 60);
    let sec = Math.max(0, s) % 60;
    return m + ':' + (sec < 10 ? '0' : '') + sec;
  }

  function escapeHtml(t) {
    let d = document.createElement('div');
    d.textContent = t;
    return d.innerHTML;
  }

  function rankClass(i) { return i === 0 ? 'gold' : i === 1 ? 'silver' : i === 2 ? 'bronze' : ''; }

  /* ---------- Timer ---------- */
  let timerInterval = null;

  function updateTimer(id, seconds) {
    let el = $(id);
    if (!el) return;
    el.textContent = formatTime(seconds);
    el.classList.toggle('urgent', seconds > 0 && seconds <= 10);
  }

  /* ---------- Player list ---------- */
  function renderPlayerList(containerId, players) {
    let el = $(containerId);
    if (!el) return;
    el.innerHTML = players.map(p =>
      '<div class="player-item">' +
        '<span class="dot"></span>' +
        '<span class="name">' + escapeHtml(p.nickname) + '</span>' +
      '</div>'
    ).join('');
  }

  /* ---------- Host screen routing ---------- */
  function hostRoute(phase, data) {
    switch (phase) {
      case 'create':
        showHost('host-create');
        break;
      case 'lobby':
        let codeEl = $('host-room-code');
        if (codeEl) codeEl.textContent = state.roomCode;
        let shareEl = $('host-share-link');
        if (shareEl) shareEl.textContent = location.origin + '/?room=' + state.roomCode;
        let countEl = $('player-count');
        if (countEl) countEl.textContent = '(' + state.players.length + ')';
        renderPlayerList('host-player-list', state.players);
        let rollBtn = $('btn-roll-letter');
        if (rollBtn) rollBtn.disabled = state.players.length < 1;
        $('host-room-code-game').textContent = state.roomCode;
        showHost('host-lobby');
        break;
      case 'playing':
        $('host-round-num').textContent = state.round;
        $('host-total-rounds').textContent = state.totalRounds;
        $('host-letter-display').textContent = state.letter;
        $('host-room-code-game').textContent = state.roomCode;
        updateTimer('host-timer', state.timeLeft);
        initLiveTable();
        $('sub-count').textContent = '0/' + state.players.length + ' submitted';
        showHost('host-game');
        break;
      case 'results':
        renderHostResults(data);
        showHost('host-results');
        break;
    }
  }

  /* ---------- Live table (host game) ---------- */
  function initLiveTable() {
    let players = state.players;
    if (players.length === 0) {
      $('live-table-wrap').innerHTML = '<div class="text-muted" style="padding:20px;text-align:center">Waiting for players to join…</div>';
      return;
    }
    let html = '<table><thead><tr><th>Player</th>';
    CATEGORIES.forEach(c => { html += '<th>' + CAT_LABELS[c] + '</th>'; });
    html += '</tr></thead><tbody>';
    players.forEach(p => {
      html += '<tr>';
      html += '<td style="font-weight:700">' + escapeHtml(p.nickname) + '</td>';
      CATEGORIES.forEach(c => {
        html += '<td class="live-cell pending" data-player="' + p.id + '" data-cat="' + c + '">…</td>';
      });
      html += '</tr>';
    });
    html += '</tbody></table>';
    $('live-table-wrap').innerHTML = html;
  }

  function updateLiveCell(playerId, cat, answer) {
    let cell = document.querySelector('.live-cell[data-player="' + playerId + '"][data-cat="' + cat + '"]');
    if (!cell) return;
    cell.textContent = answer || '\u2014';
    cell.className = 'live-cell' + (answer ? '' : ' empty');
  }

  /* ---------- Host results rendering ---------- */
  function renderHostResults(data) {
    $('results-round').textContent = state.round;
    $('results-letter-tile').textContent = state.letter;

    let players = state.players;
    let subData = data.submissions || {};

    // Build table
    let html = '<table><thead><tr><th>Player</th>';
    CATEGORIES.forEach(c => { html += '<th>' + CAT_LABELS[c] + '</th>'; });
    html += '<th>Total</th></tr></thead><tbody>';

    players.forEach(p => {
      let pid = Object.keys(subData).find(k => k === p.id) || null;
      html += '<tr><td style="font-weight:700">' + escapeHtml(p.nickname) + '</td>';
      let rowTotal = 0;
      CATEGORIES.forEach(c => {
        let ans = '';
        let pts = 0;
        let ptsClass = 'zero';
        if (pid && subData[pid] && subData[pid][c]) {
          ans = subData[pid][c];
          pts = (data.scores[pid] && data.scores[pid].details[c].points) || 0;
          if (pts === 20) ptsClass = 'twenty';
          else if (pts === 10) ptsClass = 'ten';
          else if (pts === 5) ptsClass = 'five';
        }
        rowTotal += pts;
        html += '<td class="ans-cell"><div class="ans">' + escapeHtml(ans) + '</div><span class="pts-tag ' + ptsClass + '">' + pts + '</span></td>';
      });
      html += '<td class="total-cell">' + rowTotal + '</td></tr>';
    });

    html += '</tbody></table>';
    $('results-table-wrap').innerHTML = html;

    // Leaderboard
    renderLeaderboard('results-leaderboard', data.leaderboard);

    // Buttons
    if (data.isGameOver) {
      $('btn-next-round').classList.add('hidden');
      $('btn-new-game').classList.remove('hidden');
      state.isGameOver = true;
    } else {
      $('btn-next-round').classList.remove('hidden');
      $('btn-new-game').classList.add('hidden');
      state.isGameOver = false;
    }
  }

  /* ---------- Leaderboard ---------- */
  function renderLeaderboard(containerId, leaderboard) {
    let el = $(containerId);
    if (!el) return;
    el.innerHTML = leaderboard.map((p, i) =>
      '<li>' +
        '<span class="rank ' + rankClass(i) + '">#' + (i + 1) + '</span>' +
        '<span class="lb-name">' + escapeHtml(p.nickname) + '</span>' +
        '<span class="lb-score">' + p.total + '</span>' +
      '</li>'
    ).join('');
  }

  /* ---------- Host UI events ---------- */
  $('btn-create-room').addEventListener('click', function () {
    let timerDuration = parseInt($('timer-custom').value) || 60;
    let totalRounds = parseInt($('rounds-custom').value) || 5;
    socket.emit('create_room', { timerDuration, totalRounds });
  });

  $('btn-roll-letter').addEventListener('click', function () {
    socket.emit('roll_letter', { roomCode: state.roomCode });
  });

  $('btn-next-round').addEventListener('click', function () {
    if (state.isGameOver) return;
    socket.emit('next_round', { roomCode: state.roomCode });
  });

  $('btn-new-game').addEventListener('click', function () {
    location.reload();
  });

  $('btn-copy-link').addEventListener('click', function () {
    let link = location.origin + '/?room=' + state.roomCode;
    navigator.clipboard.writeText(link).then(function () {
      let btn = $('btn-copy-link');
      let orig = btn.textContent;
      btn.textContent = 'Copied!';
      setTimeout(function () { btn.textContent = orig; }, 2000);
    }).catch(function () {
      // Fallback: select the text
      let range = document.createRange();
      let shareEl = $('host-share-link');
      range.selectNodeContents(shareEl);
      let sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    });
  });

  /* ---------- Player screen routing ---------- */
  function playerRoute(phase, data) {
    switch (phase) {
      case 'join':
        showPlayer('player-join');
        break;
      case 'lobby':
        renderPlayerList('player-lobby-list', state.players);
        showPlayer('player-lobby');
        break;
      case 'playing':
        $('player-room-code-game').textContent = state.roomCode;
        $('player-round-num').textContent = state.round;
        $('player-letter-display').textContent = state.letter;
        updateTimer('player-timer', state.timeLeft);
        state.hasSubmitted = false;
        $('answer-form').classList.remove('hidden');
        CATEGORIES.forEach(c => { $('ans-' + c).value = ''; });
        $('btn-submit').disabled = false;
        $('btn-submit').textContent = 'Submit Answers';
        // Focus first input
        setTimeout(function () {
          let first = $('ans-country');
          if (first) first.focus();
        }, 300);
        showPlayer('player-game');
        break;
      case 'submitted':
        showPlayer('player-submitted');
        break;
      case 'results':
        renderPlayerResults(data);
        showPlayer('player-results');
        break;
    }
  }

  /* ---------- Player results ---------- */
  function renderPlayerResults(data) {
    $('player-results-round').textContent = state.round;
    $('player-results-letter').textContent = state.letter;

    let pid = Object.keys(data.submissions).find(k => k === socket.id) || null;
    let bodyEl = $('player-results-body');
    let total = 0;
    let rows = '';

    CATEGORIES.forEach(c => {
      let ans = '';
      let pts = 0;
      let cls = 'zero';
      if (pid && data.submissions[pid] && data.submissions[pid][c]) {
        ans = data.submissions[pid][c];
        pts = (data.scores[pid] && data.scores[pid].details[c].points) || 0;
        if (pts === 20) cls = 'twenty';
        else if (pts === 10) cls = 'ten';
        else if (pts === 5) cls = 'five';
      }
      total += pts;
      rows += '<tr><td>' + CAT_LABELS[c] + '</td><td>' + escapeHtml(ans) + '</td><td><span class="pts-tag ' + cls + '">' + pts + '</span></td></tr>';
    });

    bodyEl.innerHTML = rows;
    $('player-round-total').textContent = total;
    renderLeaderboard('player-results-lb', data.leaderboard);
  }

  /* ---------- Player UI events ---------- */
  // Pre-fill room code from URL
  if (state.roomCode) {
    $('join-code').value = state.roomCode;
  }

  $('btn-join-room').addEventListener('click', function () {
    let code = $('join-code').value.trim().toUpperCase();
    let nick = $('join-nickname').value.trim();
    if (!code) { showError('Please enter a room code.'); return; }
    if (!nick) { showError('Please enter your nickname.'); return; }
    hideError();
    socket.emit('join_room', { roomCode: code, nickname: nick });
  });

  // Enter key to join
  $('join-nickname').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') $('btn-join-room').click();
  });
  $('join-code').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') $('btn-join-room').click();
  });

  // Auto uppercase room code
  $('join-code').addEventListener('input', function () {
    this.value = this.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  });

  function showSubmitError(msg) {
    let el = $('submit-error');
    if (el) { el.textContent = msg; el.classList.remove('hidden'); }
  }
  function hideSubmitError() {
    let el = $('submit-error');
    if (el) el.classList.add('hidden');
  }

  $('btn-submit').addEventListener('click', function () {
    if (state.hasSubmitted) return;
    hideSubmitError();

    let letter = state.letter;
    let answers = {};
    let hasError = false;

    let vowels = ['a','e','i','o','u'];
    CATEGORIES.forEach(function (c) {
      let val = $('ans-' + c).value.trim();
      answers[c] = val;
      let input = $('ans-' + c);
      input.classList.remove('error');
      if (val && val[0].toUpperCase() !== letter) {
        input.classList.add('error');
        hasError = true;
      } else if (val && val.length < 3) {
        input.classList.add('error');
        hasError = true;
      } else if (val && /^([a-zA-Z])\1*$/.test(val)) {
        input.classList.add('error');
        hasError = true;
      }
    });

    if (hasError) {
      showSubmitError('Each answer must be a real word starting with ' + letter + ' (min 3 characters).');
      return;
    }

    state.hasSubmitted = true;
    $('btn-submit').disabled = true;
    $('btn-submit').textContent = 'Submitting…';
    socket.emit('submit_answers', { roomCode: state.roomCode, answers: answers });
  });

  /* ---------- Error display ---------- */
  function showError(msg) {
    let el = $('join-error');
    if (el) { el.textContent = msg; el.classList.remove('hidden'); }
  }
  function hideError() {
    let el = $('join-error');
    if (el) el.classList.add('hidden');
  }

  /* ---------- Socket events ---------- */

  // --- Host events ---
  socket.on('room_created', function (data) {
    state.roomCode = data.roomCode;
    state.players = data.players;
    history.replaceState(null, '', '#host');
    hostRoute('lobby');
  });

  socket.on('joined_room', function (data) {
    state.roomCode = data.roomCode;
    state.nickname = data.nickname;
    playerRoute('lobby');
  });

  // --- Shared events ---
  socket.on('player_joined', function (data) {
    state.players = data.players;
    if (isHost) {
      hostRoute('lobby');
    } else {
      renderPlayerList('player-lobby-list', state.players);
    }
  });

  socket.on('player_left', function (data) {
    state.players = data.players;
    if (isHost) {
      hostRoute('lobby');
    } else {
      renderPlayerList('player-lobby-list', state.players);
    }
  });

  socket.on('letter_rolled', function (data) {
    state.round = data.round;
    state.letter = data.letter;
    state.timeLeft = data.timerDuration;
    state.hasSubmitted = false;

    if (isHost) {
      hostRoute('playing');
    } else {
      playerRoute('playing');
    }

    // Start local timer display
    clearInterval(timerInterval);
    timerInterval = setInterval(function () {
      state.timeLeft--;
      if (isHost) {
        updateTimer('host-timer', state.timeLeft);
      } else {
        updateTimer('player-timer', state.timeLeft);
        updateTimer('player-wait-timer', state.timeLeft);
      }
      if (state.timeLeft <= 0) {
        clearInterval(timerInterval);
        timerInterval = null;
      }
    }, 1000);
  });

  socket.on('timer_tick', function (data) {
    state.timeLeft = data.timeLeft;
    if (isHost) {
      updateTimer('host-timer', data.timeLeft);
    } else {
      updateTimer('player-timer', data.timeLeft);
      updateTimer('player-wait-timer', data.timeLeft);
    }
  });

  socket.on('player_submitted', function (data) {
    if (!isHost) return;
    $('sub-count').textContent = data.count + '/' + data.total + ' submitted';
  });

  socket.on('host_player_submitted', function (data) {
    if (!isHost) return;
    $('sub-count').textContent = data.count + '/' + data.total + ' submitted';
    CATEGORIES.forEach(function (c) {
      updateLiveCell(data.playerId, c, data.answers[c]);
    });
  });

  socket.on('submission_received', function () {
    playerRoute('submitted');
  });

  socket.on('round_end', function (data) {
    clearInterval(timerInterval);
    timerInterval = null;

    if (isHost) {
      hostRoute('results', data);
    } else {
      playerRoute('results', data);
    }
  });

  socket.on('next_round_standby', function (data) {
    state.round = data.round;
    state.totalRounds = data.totalRounds;
    state.isGameOver = false;

    if (isHost) {
      hostRoute('lobby');
    } else {
      playerRoute('lobby');
    }
  });

  socket.on('host_disconnected', function () {
    clearInterval(timerInterval);
    timerInterval = null;
    if (isHost) {
      // Host disconnected themselves - go back to create
      hostRoute('create');
    } else {
      // Show an error to players
      let body = document.querySelector('#player-section');
      if (body) {
        body.innerHTML = '<div class="text-center" style="margin-top:80px;padding:20px">' +
          '<h1 style="color:var(--danger)">Host Disconnected</h1>' +
          '<p>The game host has left. Please ask them to create a new room.</p>' +
          '<button class="btn btn-primary mt" onclick="location.reload()">Leave Room</button>' +
          '</div>';
      }
    }
  });

  socket.on('error', function (data) {
    if (isHost) return;
    showError(data.message);
  });

  socket.on('connect_error', function () {
    if (!isHost) showError('Cannot connect to server. Make sure it is running.');
  });

  /* ---------- Init ---------- */
  if (isHost) {
    hostRoute('create');
  } else {
    playerRoute('join');
  }
})();
