const $ = id => document.getElementById(id);
const app = $('app'), msg = $('msg'), chat = $('chat'), log = $('log'), timer = $('timer');
const db = supabase.createClient(CFG.url, CFG.key);
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const prefs = store.get('prefs', { theme: '', accent: '#c25a28', size: '16', calm: false });
let code = '', phase = '', last = '', lastChat = '', drafts = {}, named = false, opened = false, seq = 0, channel = null, ends = 0, span = 0, fired = false, editing = null, query = '', invitePass = '';

const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(k => k || k === 0)); return n; };
const note = t => { msg.textContent = t; };
const fail = e => note(e.message);
const box = (title, ...kids) => el('div', { className: 'card' }, el('h3', { textContent: title }), ...kids);
const opts = list => list.map(([value, textContent]) => el('option', { value, textContent }));
function btn(text, fn, off, cls = '') {
  const b = el('button', { type: 'button', textContent: text, disabled: !!off, className: cls });
  b.onclick = async () => { b.disabled = true; try { note(''); await fn(); } catch (e) { fail(e); } finally { b.disabled = !!off; } };
  return b;
}
async function rpc(fn, args) { const { data, error } = await db.rpc(fn, args); if (error) throw error; return data; }
const poke = () => channel?.send({ type: 'broadcast', event: 'poke', payload: {} });
async function act(fn, args = {}) { await rpc(fn, { p_code: code, ...args }); poke(); await refresh(true); }
function listen() {
  if (channel) return;
  let wait;
  channel = bindDraw(db.channel('room-' + code)).on('broadcast', { event: 'poke' }, () => { clearTimeout(wait); wait = setTimeout(refresh, 60); })
    .subscribe(status => { if (status === 'SUBSCRIBED') { poke(); sendDraw('sync', {}); } });
}
function unlisten() { if (channel) db.removeChannel(channel); channel = null; }
function enter(c) { code = c; query = ''; listen(); return refresh(true); }
async function copy() {
  const link = location.origin + location.pathname + (query || '?room=' + code);
  try { await navigator.clipboard.writeText(link); note('Invite link copied: ' + link); } catch { prompt('Copy this invite link:', link); }
}
function show(nodes, animate) { nodes = nodes.filter(Boolean); nodes.forEach((n, i) => n.style.setProperty('--i', i)); app.className = animate ? 'enter' : ''; app.replaceChildren(...nodes); }
function applyPrefs() { const d = document.documentElement; d.dataset.theme = prefs.theme; d.dataset.calm = prefs.calm ? '1' : ''; d.style.setProperty('--acc', prefs.accent); d.style.fontSize = prefs.size + 'px'; }
function preferences() {
  const save = (k, v) => { prefs[k] = v; store.set('prefs', prefs); applyPrefs(); };
  const pick = (label, k, list) => { const s = el('select', { onchange: () => save(k, s.value) }, ...opts(list)); s.value = prefs[k]; return el('label', {}, label, s); };
  const calm = el('input', { type: 'checkbox', checked: prefs.calm, onchange: () => save('calm', calm.checked) });
  return el('details', { className: 'card' }, el('summary', { textContent: 'Preferences' }),
    pick('Theme', 'theme', [['', 'System'], ['dark', 'Dark'], ['light', 'Light']]),
    pick('Accent', 'accent', [['#c25a28', 'Ember'], ['#1f7a6e', 'Teal'], ['#3568b8', 'Blue'], ['#a8406a', 'Rose']]),
    pick('Text size', 'size', [['15', 'Small'], ['16', 'Normal'], ['18', 'Large']]), el('label', {}, calm, ' Reduce motion'));
}

async function home(prefill = '') {
  delete document.body.dataset.game; $('head').replaceChildren(); shownMode = ''; openMenus.clear(); unlisten(); code = phase = last = lastChat = ''; drafts = {}; ends = 0; chat.hidden = true; log.replaceChildren(); hidePad(); $('idle').hidden = true;
  query = prefill ? '?room=' + prefill + (invitePass ? '&password=' + encodeURIComponent(invitePass) : '') : '';
  history.replaceState(null, '', query || location.pathname);
  const name = el('input', { placeholder: 'Your display name', maxLength: 24, ariaLabel: 'Your display name', value: store.get('name', '') });
  const join = el('input', { placeholder: 'Room code', maxLength: 6, ariaLabel: 'Room code', value: prefill });
  const pass = el('input', { type: 'password', placeholder: 'Password (only if the room has one)', ariaLabel: 'Room password', value: prefill ? invitePass : '' });
  const avatar = el('select', { ariaLabel: 'Avatar', onchange: () => store.set('avatar', avatar.value) }, ...opts(AVATARS.map(a => [a, a]))); avatar.value = store.get('avatar', AVATARS[0]);
  const need = () => { const n = name.value.trim() || 'Player' + Math.floor(100 + Math.random() * 900); store.set('name', n); return Array.from(`${avatar.value} ${n}`).slice(0, 24).join(''); };
  const create = mode => async () => enter(await rpc('create_room', { p_name: need(), p_mode: mode }));
  const recent = el('div');
  show([box('Your profile', avatar, name),
    box('Start a room', btn('Create Game', create('truth'), false, 'primary')),
    box('Join a room', join, pass, btn('Join', async () => {
      const c = await rpc('join_room', { p_code: join.value, p_name: need(), p_password: pass.value });
      if (!c) throw new Error('Room not available or wrong password');
      await enter(c);
    }, false, 'primary')), recent, statsBox(), preferences()], true);
  const rooms = await rpc('my_rooms').catch(() => []);
  if (rooms.length) recent.replaceChildren(box('Your rooms', ...rooms.map(r => btn(`${r.code} · ${({ truth: 'Truth Room', wyr: 'Would You Rather', chess: 'Chess', draw: 'Draw & Guess', taboo: 'Taboo' })[r.mode]} · ${r.phase}`, () => enter(r.code)))));
}

async function refresh(force) {
  if (!code) return;
  const mine = ++seq, asked = code;
  const { data: s, error } = await db.rpc('get_state', { p_code: asked });
  if (mine !== seq || asked !== code) return;
  if (error) {
    if (error.message !== 'Room not available') return note('Reconnecting…');
    if (phase) note('You are no longer in that room.');
    return home(asked);
  }
  if (msg.textContent === 'Reconnecting…') note('');
  const { chat: lines, left, elapsed, closes, ...game } = s;
  $('idle').hidden = closes == null;
  if (closes != null) $('idleText').textContent = `Room closes in ${Math.floor(closes / 60)}:${String(closes % 60).padStart(2, '0')} because nobody is playing`;
  turnStart = Date.now() - (elapsed ?? 0);
  ends = left == null ? 0 : Date.now() + left * 1000; span = s.settings[s.phase] ?? 15;
  if (left > 0) fired = false;
  if (left === 0) db.rpc('advance', { p_code: asked, p_from: s.phase }).then(({ error }) => { if (!error) { poke(); refresh(); } });
  const next = '?room=' + s.code + (s.locked ? '&password=' + encodeURIComponent(s.password ?? 'hidden') : '');
  if (next !== query) { query = next; history.replaceState(null, '', next); }
  renderChat(lines ?? []);
  const key = JSON.stringify(game);
  if (force || key !== last) { last = key; render(s); }
}
setInterval(() => {
  timer.hidden = !ends;
  if (!ends) return;
  const sec = Math.max(0, Math.ceil((ends - Date.now()) / 1000));
  timer.firstElementChild.textContent = sec + 's';
  timer.querySelector('i').style.width = (span ? Math.min(100, sec / span * 100) : 0) + '%';
  if (!sec && !fired) { fired = true; setTimeout(refresh, 400); }
}, 200);

function renderChat(lines) {
  chat.hidden = false;
  const key = JSON.stringify(lines);
  if (key === lastChat) return;
  lastChat = key;
  log.replaceChildren(...lines.map(l => el('p', {}, el('b', { textContent: l.name + ': ' }), l.body,
    el('small', { textContent: ' ' + new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }))));
  log.scrollTop = log.scrollHeight;
}

const field = (id, ph, max, tag = 'input') => { const f = el(tag, { id, value: drafts[id] ?? '', maxLength: max, placeholder: ph, ariaLabel: ph, oninput: () => drafts[id] = f.value }); return f; };
const tag = text => el('span', { className: 'tag', textContent: text });
function card(a, s) {
  const anon = !a.name, voting = s.phase === 'vote';
  return el('div', { className: 'card' }, el('p', { textContent: a.body }), el('small', { textContent: a.name ?? 'Anonymous' }),
    a.revealed && tag('Revealed'), a.approved && tag('Reveal approved'),
    a.secret && el('p', { textContent: `Only you can see: ${a.secret}` }),
    s.phase === 'results' && el('p', { textContent: `${a.votes} likes` }),
    voting && !a.mine && !s.spectator && btn(a.voted ? 'Liked' : 'Like', () => act('cast_vote', { p_answer: a.id }), a.voted),
    voting && a.mine && anon && btn('Reveal my name', () => confirm('Show your name to everyone? This cannot be undone.') && act('set_named', { p_named: true })),
    voting && a.mine && !anon && !a.revealed && btn('Hide my name', () => act('set_named', { p_named: false })),
    s.host && anon && !a.mine && !a.approved && !a.reason && btn('Ask to reveal', () => { const why = prompt('Why should this author be revealed?'); return why?.trim() && act('ask_reveal', { p_answer: a.id, p_reason: why }); }),
    a.reason && el('p', { textContent: `Host asks to reveal this author: ${a.reason}` }),
    a.reason && !s.host && !s.spectator && btn(a.agreed ? 'Approved' : 'Approve reveal', () => act('approve_reveal', { p_answer: a.id }), a.agreed));
}

const GAMES = { truth: 'Truth Room', wyr: 'Would You Rather', draw: 'Draw & Guess', chess: 'Chess', taboo: 'Taboo' };
const USE = { truth: ['capacity', 'perPlayer', 'rounds', 'answer', 'vote'], wyr: ['capacity', 'perPlayer', 'rounds', 'answer'], draw: ['capacity', 'rounds', 'answer'], taboo: ['capacity', 'rounds', 'answer'], chess: ['capacity'] };
const FIELDS = [['capacity', 'Room capacity', 2, 25], ['perPlayer', 'Questions each player can submit', 0, 20], ['rounds', 'Built-in rounds', 1, 30], ['answer', 'Answer seconds (0 = no limit)', 0, 300], ['vote', 'Voting seconds (0 = no limit)', 0, 300]];
const SOURCES = [['auto', 'Custom ones, or built-in if none'], ['players', 'Custom only'], ['builtin', 'Built-in only'], ['both', 'Both']];
let saveTimer = null, shownMode = '';
const openMenus = new Set();
function settings(s) {
  const now = { ...s.settings, ...drafts.set }, key = 'presets_' + s.mode, saved = store.get(key, {});
  const keys = s.mode === 'chess' ? ['capacity', 'late'] : [...USE[s.mode], 'source', 'late'];
  const push = async values => {
    const p = { ...s.settings, ...values };
    for (const [k, , min, max] of FIELDS) p[k] = Math.min(max, Math.max(min, Math.round(Number(p[k])) || min));
    await rpc('configure', { p_code: code, p, p_password: null });
    delete drafts.set; poke(); await refresh(true); note('Settings saved');
  };
  const change = (k, v) => { drafts.set = { ...drafts.set, [k]: v }; note('Saving…'); clearTimeout(saveTimer); saveTimer = setTimeout(() => push(drafts.set).catch(fail), 500); };
  const row = (label, control, hint) => el('label', { className: 'set' }, el('span', {}, label, hint && el('small', { textContent: hint })), control);
  const num = ([k, label, min, max]) => row(k === 'answer' && ['draw', 'taboo'].includes(s.mode) ? 'Turn seconds' : label,
    el('input', { id: 'set_' + k, type: 'number', min, max, value: now[k], oninput: e => drafts.set = { ...drafts.set, [k]: e.target.value }, onchange: e => change(k, e.target.value) }));
  const toggle = (label, hint, checked, fn) => { const c = el('input', { type: 'checkbox', className: 'switch', checked }); c.onchange = () => fn(c.checked); return row(label, c, hint); };
  const source = el('select', { id: 'set_source', onchange: () => change('source', source.value) }, ...opts(SOURCES));
  source.value = now.source;
  const pw = el('input', { id: 'pass', type: 'password', maxLength: 40, placeholder: s.locked ? 'New password' : 'Set a password', value: drafts.pass ?? '' });
  const again = el('input', { id: 'pass2', type: 'password', maxLength: 40, placeholder: 'Confirm password', value: drafts.pass2 ?? '', hidden: !drafts.pass });
  const done = btn('Done', async () => {
    await rpc('set_password', { p_code: code, p_password: pw.value, p_show: null });
    delete drafts.pass; delete drafts.pass2; poke(); await refresh(true); note('Password saved');
  }, false, 'primary');
  const match = () => { drafts.pass = pw.value; drafts.pass2 = again.value; again.hidden = !pw.value; done.hidden = !pw.value || pw.value !== again.value; };
  pw.oninput = again.oninput = match;
  done.hidden = !drafts.pass || drafts.pass !== drafts.pass2;
  const d = el('details', { className: 'card settings', open: opened }, el('summary', { textContent: 'Room settings' }),
    el('h4', { textContent: 'People' }), num(FIELDS[0]), el('small', { className: 'hint', textContent: 'Maximum room limit: 25 players.' }),
    toggle('Team Lock', 'Stops people switching between playing and spectating', s.team_lock, on => act('set_team_lock', { p_on: on }).catch(fail)),
    toggle('Allow joining after the game starts', 'Lets new people enter a running room', now.late, on => change('late', on)),
    s.mode !== 'chess' && el('h4', { textContent: 'Rounds and time' }), ...FIELDS.slice(1).filter(f => USE[s.mode].includes(f[0])).map(num),
    s.mode !== 'chess' && row('Question source', source),
    el('h4', { textContent: 'Password' }), pw, again,
    el('div', { className: 'row' }, done, s.locked && btn('Remove Password', () => act('set_password', { p_password: '', p_show: null }))),
    s.locked && el('small', { className: 'hint', textContent: 'To change the password, enter a new password and click Done. To remove the password, click Remove Password.' }),
    s.locked && toggle('Show password to everyone', null, s.shown, on => act('set_password', { p_password: null, p_show: on }).catch(fail)),
    el('h4', { textContent: 'Your presets for this game' }),
    ...Object.entries(saved).map(([n, v]) => el('div', { className: 'row' }, btn(n, () => push(v)), btn('Delete', () => { delete saved[n]; store.set(key, saved); render(s); }))),
    btn('Save current settings as preset', () => {
      const n = prompt('Preset name');
      if (!n?.trim()) return;
      store.set(key, { ...saved, [n.trim()]: Object.fromEntries(keys.map(k => [k, now[k]])) }); render(s);
    }));
  d.ontoggle = () => opened = d.open;
  return d;
}

function render(s) {
  const fresh = s.phase !== phase || s.mode !== shownMode;
  if (fresh) { phase = s.phase; shownMode = s.mode; drafts = {}; named = false; editing = null; }
  document.body.dataset.game = s.mode;
  const active = document.activeElement, id = active?.id, caret = active?.selectionStart;
  const answers = s.answers ?? [], wyr = s.mode === 'wyr', set = s.settings, myq = s.myq ?? [], chessMode = s.mode === 'chess', wordMode = s.mode === 'draw' || s.mode === 'taboo';
  const watching = !!s.spectator, lobby = s.phase === 'lobby', out = [];
  $('head').replaceChildren(el('div', { className: 'card head' }, el('h2', { textContent: `${ICONS[s.mode]} ${GAMES[s.mode]} · ${s.code}` }),
    el('p', { textContent: (watching ? 'You are spectating' : 'You are playing') + (s.locked ? ` · Password: ${s.password ?? 'hidden'}` : '') }), btn('Copy invite link', copy)));
  if (!s.team_lock || s.host) out.push(btn(s.queued ? `Queued to ${watching ? 'play' : 'spectate'} after this ${chessMode ? 'match' : 'round'} · tap to cancel` : watching ? 'Tap to Play' : 'Tap to Join Spectator',
    () => act('switch_role'), false, s.queued ? 'queued' : watching ? 'primary' : ''));
  else out.push(el('p', { className: 'banner', textContent: 'Team Lock is on. Only the host can move people.' }));
  if (s.poll) out.push(box(`${s.poll.starter} started a vote for ${s.poll.name} to become host`, el('p', { textContent: `Approve ${s.poll.yes} · Reject ${s.poll.no}${s.poll.voted ? ' · you voted' : ''}` }),
    !watching && el('div', { className: 'row' }, btn('Approve', () => act('host_vote', { p_yes: true })), btn('Reject', () => act('host_vote', { p_yes: false })))));
  if (s.question && s.phase !== 'final') out.push(el('small', { textContent: `${wordMode ? 'Word' : 'Question'} ${s.total - s.remaining} of ${s.total}` }), el('h3', { className: 'question', textContent: s.question.body }));
  if (lobby) {
    if (!watching && !chessMode && !wordMode && ((set.source !== 'builtin' && set.perPlayer > 0) || myq.length)) {
      const q = field('q', wyr ? 'Your question: option A' : 'Write your own question', 200), o = wyr && field('o', 'Option B', 200);
      const reset = () => { editing = null; delete drafts.q; delete drafts.o; };
      const rows = myq.map(m => el('div', { className: 'row' }, el('span', { textContent: wyr ? `${m.a} / ${m.b}` : m.body }),
        btn('Edit', () => { editing = m.id; drafts.q = wyr ? m.a : m.body; drafts.o = m.b ?? ''; render(s); }),
        btn('Delete', () => { if (!confirm('Delete this question?')) return; if (editing === m.id) reset(); return act('delete_question', { p_id: m.id }); })));
      const submit = async () => {
        const was = editing;
        await rpc(was ? 'edit_question' : 'add_question', { p_code: code, ...(was && { p_id: was }), p_body: wyr ? 'Would you rather…' : q.value, p_a: wyr ? q.value : null, p_b: wyr ? o.value : null });
        reset(); poke(); await refresh(true);
      };
      out.push(box(`Your questions ${myq.length}/${set.perPlayer}`, ...rows, q, o, btn(editing ? 'Save question' : 'Add question', submit, !editing && myq.length >= set.perPlayer, 'primary'), editing && btn('Cancel edit', () => { reset(); render(s); })));
    }
    if (s.host) {
      const m = el('select', { id: 'mode', onchange: () => act('set_mode', { p_mode: m.value }).catch(fail) }, ...opts(Object.entries(GAMES)));
      m.value = s.mode;
      out.push(box('Game', m), settings(s));
    } else {
      out.push(el('p', { textContent: `Up to ${set.capacity} people. Waiting for the host to start.` }));
      if (!watching) out.push(btn(s.players.find(p => p.me)?.ready ? 'Not ready' : 'I’m ready', () => act('toggle_ready'), false, 'primary'));
    }
  }
  if (s.phase === 'answer' && !wordMode) {
    if (watching) out.push(el('p', { textContent: 'You are watching this round.' }));
    else if (wyr) for (const k of ['a', 'b']) out.push(btn(s.question[k], () => act('submit', { p_body: k, p_named: false }), false, 'choice'));
    else {
      const t = field('answer', 'Your answer', 300, 'textarea');
      const c = el('input', { type: 'checkbox', checked: named, onchange: () => named = c.checked });
      out.push(t, el('label', {}, c, ' Show my name (only named answers earn points)'), btn('Submit answer', () => act('submit', { p_body: t.value, p_named: named }), false, 'primary'));
    }
    if (s.sent && !watching) out.push(el('p', { textContent: '✓ Saved. You can change it until answers close.' }));
  }
  if (s.phase === 'vote') for (const a of answers) out.push(card(a, s));
  if (s.phase === 'results' && !wordMode) {
    if (wyr) for (const k of ['a', 'b']) {
      const n = answers.filter(x => x.body === k).length, pct = Math.round(n * 100 / (answers.length || 1));
      out.push(el('div', { className: 'card' }, el('p', { textContent: `${s.question[k]}: ${n} (${pct}%)` }), el('div', { className: 'bar' }, el('i', { style: `width:${pct}%` }))));
    } else for (const a of [...answers].sort((x, y) => y.votes - x.votes)) out.push(card(a, s));
  }
  if (wordMode) out.push(...wordView(s));
  if (chessMode) out.push(...chessView(s));
  if (s.phase === 'final') out.push(el('h2', { className: 'question', textContent: wyr ? 'Game over. Thanks for playing!' : 'Final leaderboard' }));

  const ranked = !wyr && s.mode !== 'taboo' && ['results', 'final'].includes(s.phase);
  const people = ranked ? [...s.players].sort((a, b) => b.score - a.score) : s.players;
  const need = Math.ceil((people.length - 1) / 2), queued = s.queuedIds ?? [];
  const person = (p, spec) => {
    const tags = [p.host && 'host', p.me && 'you', !spec && lobby && p.ready && 'ready', !spec && s.phase === 'answer' && p.done && 'answered', queued.includes(p.id) && 'queued', !p.online && 'offline'].filter(Boolean);
    const actions = [
      !p.host && !s.poll && btn('Propose as host', () => act('host_poll', { p_target: p.id })),
      s.host && btn(spec ? 'Move to game' : 'Move to spectators', () => act('move_member', { p_pid: p.id })),
      s.host && !p.me && btn('Kick', () => confirm(`Kick ${p.name}?`) && act('moderate', { p_pid: p.id, p_action: 'kick' })),
      s.host && !p.me && btn('Ban', () => { const why = prompt(`Reason for banning ${p.name}?`); return why?.trim() && act('moderate', { p_pid: p.id, p_action: 'ban', p_reason: why }); }),
      !s.host && !watching && !spec && !p.me && !p.host && btn(`Vote kick ${p.kicks}/${need}`, () => confirm(`Vote to kick ${p.name}?`) && act('vote_kick', { p_pid: p.id }))].filter(Boolean);
    const menu = actions.length > 0 && el('details', { className: 'menu', open: openMenus.has(p.id) }, el('summary', { textContent: '⋯', ariaLabel: 'Actions for ' + p.name }), ...actions);
    if (menu) menu.ontoggle = () => menu.open ? openMenus.add(p.id) : openMenus.delete(p.id);
    const score = spec || wyr || chessMode || s.mode === 'taboo' ? '' : ` · ${p.score}`;
    return el('li', { className: p.online ? 'on' : '' }, el('span', { textContent: `${ranked && !spec ? '#' + (1 + people.filter(q => q.score > p.score).length) + ' ' : ''}${p.name}${score}` }),
      ...tags.map(t => el('em', { textContent: t })), menu);
  };
  out.push(box(`Players (${people.length})`, el('ul', { className: s.phase === 'final' && ranked ? 'winner' : '' }, ...people.map(p => person(p, false)))),
    box(`Spectators (${(s.spectators ?? []).length})`, el('ul', {}, ...(s.spectators ?? []).map(p => person(p, true)))));
  for (const b of s.banned ?? []) out.push(btn(`Unban ${b.name} (${b.reason})`, () => act('moderate', { p_pid: b.id, p_action: 'unban' })));

  if (s.host && lobby) {
    const total = people.length, ready = people.filter(p => p.ready || p.host).length;
    out.push(el('p', { textContent: `${ready} of ${total} players ready` }));
    if (!chessMode) out.push(btn('Start game', () => act('advance', { p_from: 'lobby' }), false, 'primary'));
    if (total >= 2 && ready < total && ready >= Math.ceil(total * .7)) out.push(btn('Force start', async () => {
      await act('force_start');
      if (!chessMode) return act('advance', { p_from: 'lobby' });
      const [p_secs, p_inc] = (drafts.tc ?? '600|0').split('|').map(Number);
      return act('chess_start', { p_secs, p_inc });
    }));
  } else if (s.host) {
    if (s.phase === 'final') out.push(btn('Play again (back to lobby)', () => act('to_lobby'), false, 'primary'));
    else {
      if (!chessMode && !({ answer: set.answer, vote: set.vote, results: 1 })[s.phase]) out.push(btn({ answer: 'Close answers', vote: 'Close voting' }[s.phase] ?? 'Next', () => act('advance', { p_from: s.phase }), false, 'primary'));
      out.push(btn('End game', () => confirm('End this game and go back to the lobby?') && act('to_lobby'), false, 'danger'));
    }
  }
  if (!s.host || lobby) out.push(btn(s.host ? 'End room' : 'Leave room', async () => {
    if (!confirm(s.host ? 'End the room for everyone?' : 'Leave this room?')) return;
    await rpc('leave_room', { p_code: code }); poke(); await home();
  }, false, 'danger'));
  show(out, fresh);
  if (id) { const f = $(id); f?.focus(); if (caret != null) try { f.setSelectionRange(caret, caret); } catch {} }
  if (fresh && s.phase === 'final') {
    recordFinal(s);
    for (let i = 0; i < 45; i++) {
      const c = el('i', { className: 'confetti' });
      c.style.cssText = `left:${Math.random() * 100}%;animation-delay:${Math.random()}s;background:hsl(${Math.random() * 360} 70% 60%)`;
      document.body.append(c); setTimeout(() => c.remove(), 4500);
    }
  }
}

$('say').onsubmit = async e => {
  e.preventDefault();
  const line = $('line'), text = line.value.trim();
  if (!text) return;
  line.value = '';
  try { await rpc('say', { p_code: code, p_body: text }); poke(); await refresh(); } catch (err) { line.value = text; fail(err); }
};
(async () => {
  applyPrefs();
  const { data } = await db.auth.getSession();
  if (!data.session) { const { error } = await db.auth.signInAnonymously(); if (error) return fail(error); }
  const given = new URLSearchParams(location.search).get('password');
  if (given && given !== 'hidden') invitePass = given;
  const wanted = (new URLSearchParams(location.search).get('room') || location.hash.slice(1)).toUpperCase();
  if (wanted) { code = wanted; listen(); await refresh(true); } else await home();
  setInterval(() => document.hidden || refresh(), 3000);
  $('keep').onclick = () => act('keep_alive').catch(fail);
})();
