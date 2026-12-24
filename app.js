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
function show(nodes, animate) { nodes.forEach((n, i) => n.style.setProperty('--i', i)); app.className = animate ? 'enter' : ''; app.replaceChildren(...nodes); }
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
  delete document.body.dataset.game; unlisten(); code = phase = last = lastChat = ''; drafts = {}; ends = 0; chat.hidden = true; log.replaceChildren(); hidePad(); $('idle').hidden = true;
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
    box('Start a room', btn('🤫 Create Truth Room', create('truth')), btn('⚖️ Create Would You Rather', create('wyr')), btn('♟️ Create Chess', create('chess')), btn('🎨 Create Draw & Guess', create('draw')), btn('🚫 Create Taboo', create('taboo'))),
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
    voting && !a.mine && btn(a.voted ? 'Liked' : 'Like', () => act('cast_vote', { p_answer: a.id }), a.voted),
    voting && a.mine && anon && btn('Reveal my name', () => confirm('Show your name to everyone? This cannot be undone.') && act('set_named', { p_named: true })),
    voting && a.mine && !anon && !a.revealed && btn('Hide my name', () => act('set_named', { p_named: false })),
    s.host && anon && !a.mine && !a.approved && !a.reason && btn('Ask to reveal', () => { const why = prompt('Why should this author be revealed?'); return why?.trim() && act('ask_reveal', { p_answer: a.id, p_reason: why }); }),
    a.reason && el('p', { textContent: `Host asks to reveal this author: ${a.reason}` }),
    a.reason && !s.host && btn(a.agreed ? 'Approved' : 'Approve reveal', () => act('approve_reveal', { p_answer: a.id }), a.agreed));
}

const GAMES = { truth: 'Truth Room', wyr: 'Would You Rather', draw: 'Draw & Guess', chess: 'Chess', taboo: 'Taboo' };
const USE = { truth: ['capacity', 'perPlayer', 'rounds', 'answer', 'vote'], wyr: ['capacity', 'perPlayer', 'rounds', 'answer'], draw: ['capacity', 'rounds', 'answer'], taboo: ['capacity', 'rounds', 'answer'], chess: ['capacity'] };
const FIELDS = [['capacity', 'Max players', 2, 16], ['perPlayer', 'Questions each player can submit', 0, 20], ['rounds', 'Built-in rounds', 1, 30], ['answer', 'Answer seconds (0 = no limit)', 0, 300], ['vote', 'Voting seconds (0 = no limit)', 0, 300]];
const PRESETS = { Defaults: { capacity: 10, rounds: 10, answer: 60, vote: 45, perPlayer: 3, source: 'auto', late: false }, 'Casual Night': { answer: 90, vote: 45, perPlayer: 3, rounds: 8 },
  'Chaos Night': { answer: 30, vote: 20, perPlayer: 5, rounds: 15, source: 'both' }, 'Deep Talk': { answer: 180, vote: 60, perPlayer: 2, rounds: 5 }, 'Our Questions Only': { perPlayer: 5, source: 'players' } };
const SOURCES = [['auto', 'Custom ones, or built-in if none'], ['players', 'Custom only'], ['builtin', 'Built-in only'], ['both', 'Both']];
function settings(s) {
  const now = { ...s.settings, ...drafts.set };
  const put = (k, v) => drafts.set = { ...drafts.set, [k]: v };
  const save = (extra, password = null) => async () => {
    const p = { ...s.settings, ...drafts.set, ...extra };
    for (const [k] of FIELDS) p[k] = Number(p[k]);
    await rpc('configure', { p_code: code, p, p_password: null });
    if (password !== null) await rpc('set_password', { p_code: code, p_password: password, p_show: null });
    delete drafts.set; delete drafts.pass; poke(); await refresh(true); note('Settings saved');
  };
  const nums = FIELDS.filter(f => USE[s.mode].includes(f[0])).map(([k, label, min, max]) => { const i = el('input', { id: 'set_' + k, type: 'number', min, max, value: now[k], oninput: () => put(k, i.value) }); return el('label', {}, k === 'answer' && ['draw', 'taboo'].includes(s.mode) ? 'Turn seconds' : label, i); });
  const source = el('select', { id: 'set_source', onchange: () => put('source', source.value) }, ...opts(SOURCES)); source.value = now.source;
  const late = el('input', { type: 'checkbox', checked: now.late, onchange: () => put('late', late.checked) });
  const pass = el('input', { id: 'pass', type: 'password', placeholder: s.locked ? 'New password (one is set)' : 'Password (optional)', ariaLabel: 'Room password', value: drafts.pass ?? '', oninput: () => drafts.pass = pass.value });
  const share = el('input', { type: 'checkbox', checked: s.shown, disabled: !s.locked, onchange: () => act('set_password', { p_password: null, p_show: share.checked }).catch(fail) });
  const saved = store.get('presets', {});
  const d = el('details', { className: 'card', open: opened }, el('summary', { textContent: 'Room settings' }),
    ...Object.entries(PRESETS).map(([n, v]) => btn(n, save(v), false, 'chip')),
    ...Object.entries(saved).map(([n, v]) => el('div', { className: 'row' }, btn(n, save(v)), btn('Delete', () => { if (!confirm(`Delete preset “${n}”?`)) return; delete saved[n]; store.set('presets', saved); render(s); }))),
    ...nums, el('label', {}, 'Question source', source), el('label', {}, late, ' Allow joining after the game starts'), pass, el('label', {}, share, s.locked ? ' Show password to everyone (screen and link)' : ' Show password to everyone (save a password first)'),
    btn('Save settings', () => save({}, drafts.pass || null)(), false, 'primary'),
    s.locked && btn('Remove password', save({}, '')),
    btn('Save these as my preset', () => { const n = prompt('Preset name'); if (n?.trim()) { const p = { ...s.settings, ...drafts.set }; for (const [k] of FIELDS) p[k] = Number(p[k]); store.set('presets', { ...saved, [n.trim()]: p }); render(s); } }));
  d.ontoggle = () => opened = d.open;
  if (s.mode === 'chess') d.classList.add('chess');
  return d;
}

function render(s) {
  const fresh = s.phase !== phase;
  document.body.dataset.game = s.mode;
  if (fresh) { phase = s.phase; drafts = {}; named = false; editing = null; }
  const active = document.activeElement, id = active?.id, caret = active?.selectionStart;
  const answers = s.answers ?? [], wyr = s.mode === 'wyr', set = s.settings, myq = s.myq ?? [], chessMode = s.mode === 'chess', wordMode = s.mode === 'draw' || s.mode === 'taboo';
  const out = [el('h2', { textContent: `${ICONS[s.mode]} ${GAMES[s.mode]} · ${s.code}` }), btn('Copy invite link', copy)];
  if (s.locked) out.splice(1, 0, el('p', { textContent: 'Password: ' + (s.password ?? 'hidden') }));
  if (s.paused && !s.host && !chessMode) out.push(el('p', { className: 'banner', textContent: 'Paused: waiting for the host to reconnect.' }));
  if (s.poll) out.push(box(`${s.poll.starter} started a vote for ${s.poll.name} to become host`, el('p', { textContent: `Approve ${s.poll.yes} · Reject ${s.poll.no}${s.poll.voted ? ' · you voted' : ''}` }),
    el('div', { className: 'row' }, btn('Approve', () => act('host_vote', { p_yes: true })), btn('Reject', () => act('host_vote', { p_yes: false })))));
  if (s.question && s.phase !== 'final') out.push(el('small', { textContent: `${wordMode ? 'Word' : 'Question'} ${s.total - s.remaining} of ${s.total}` }), el('h3', { className: 'question', textContent: s.question.body }));
  if (s.phase === 'lobby') {
    if (!chessMode && !wordMode && ((set.source !== 'builtin' && set.perPlayer > 0) || myq.length)) {
      const taboo = s.mode === 'taboo', q = field('q', wyr ? 'Your question: option A' : wordMode ? 'Add your own word' : 'Write your own question', 200), o = (wyr || taboo) && field('o', taboo ? 'Banned words, comma separated' : 'Option B', 200);
      const reset = () => { editing = null; delete drafts.q; delete drafts.o; };
      const rows = myq.map(m => el('div', { className: 'row' }, el('span', { textContent: wyr ? `${m.a} / ${m.b}` : m.a ? `${m.body} (${m.a})` : m.body }),
        btn('Edit', () => { editing = m.id; drafts.q = wyr ? m.a : m.body; drafts.o = (s.mode === 'taboo' ? m.a : m.b) ?? ''; render(s); $('q').focus(); }),
        btn('Delete', async () => { if (!confirm('Delete this question?')) return; if (editing === m.id) reset(); await act('delete_question', { p_id: m.id }); })));
      const submit = async () => {
        const was = editing;
        await rpc(was ? 'edit_question' : 'add_question', { p_code: code, ...(was && { p_id: was }), p_body: wyr ? 'Would you rather…' : q.value, p_a: wyr ? q.value : o ? o.value : null, p_b: wyr ? o.value : null });
        reset(); poke(); await refresh(true); note(was ? 'Question updated' : 'Question added');
      };
      out.push(box(`Your questions ${myq.length}/${set.perPlayer} · ${s.pool} in the pool`, ...rows, q, o,
        btn(editing ? 'Save question' : 'Add question', submit, !editing && myq.length >= set.perPlayer, 'primary'),
        editing && btn('Cancel edit', () => { reset(); render(s); })));
    }
    if (s.host) {
      const m = el('select', { id: 'mode', onchange: () => act('set_mode', { p_mode: m.value }).catch(fail) }, ...opts(Object.entries(GAMES)));
      m.value = s.mode; out.push(el('label', {}, 'Game', m));
    }
    if (s.host) out.push(settings(s));
    else out.push(el('p', { textContent: chessMode ? 'Tap ready to play. Others can watch.' : wordMode ? `${set.answer || 'No limit'}s turns · up to ${set.capacity} players` : `${set.answer || 'No limit'}s to answer · up to ${set.capacity} players · ${set.perPlayer} questions each` }),
      btn(s.players.find(p => p.me).ready ? 'Not ready' : 'I’m ready', () => act('toggle_ready'), false, 'primary'));
  }
  if (s.phase === 'answer' && !wordMode) {
    if (wyr) for (const k of ['a', 'b']) out.push(btn(s.question[k], () => act('submit', { p_body: k, p_named: false }), false, 'choice'));
    else {
      const t = field('answer', 'Your answer', 300, 'textarea');
      const c = el('input', { type: 'checkbox', checked: named, onchange: () => named = c.checked });
      out.push(t, el('label', {}, c, ' Show my name (only named answers earn points)'), btn('Submit answer', () => act('submit', { p_body: t.value, p_named: named }), false, 'primary'));
    }
    if (s.sent) out.push(el('p', { textContent: '✓ Saved. You can change it until answers close.' }));
  }
  if (s.phase === 'vote') for (const a of answers) out.push(card(a, s));
  if (s.phase === 'results' && !wordMode) {
    if (wyr) for (const k of ['a', 'b']) {
      const n = answers.filter(x => x.body === k).length, pct = Math.round(n * 100 / (answers.length || 1));
      out.push(el('div', { className: 'card' }, el('p', { textContent: `${s.question[k]}: ${n} (${pct}%)` }), el('div', { className: 'bar' }, el('i', { style: `width:${pct}%` }))));
    } else for (const a of [...answers].sort((x, y) => y.votes - x.votes)) out.push(card(a, s));
  }
  if (s.phase === 'final') out.push(el('h2', { className: 'question', textContent: wyr ? 'Game over. Thanks for playing!' : 'Final leaderboard' }));
  if (chessMode) out.push(...chessView(s));
  if (wordMode) out.push(...wordView(s));
  const ranked = !wyr && s.mode !== 'taboo' && ['results', 'final'].includes(s.phase);
  const people = ranked ? [...s.players].sort((a, b) => b.score - a.score) : s.players;
  const need = Math.ceil((people.length - 1) / 2);
  out.push(el('ul', { className: s.phase === 'final' && !wyr ? 'winner' : '' }, ...people.map(p => el('li', { className: p.online ? 'on' : '' },
    el('span', { textContent: `${ranked ? '#' + (1 + people.filter(q => q.score > p.score).length) + ' ' : ''}${p.name}${p.host ? ' (host)' : ''}${p.me ? ' (you)' : ''}${wyr || chessMode || s.mode === 'taboo' ? '' : ' · ' + p.score}${s.phase === 'lobby' && p.ready ? ' · ready' : ''}${s.phase === 'answer' && p.done ? ' · answered' : ''}${p.online ? '' : ' · offline'}` }),
    !p.host && !s.poll && btn('Propose host', () => act('host_poll', { p_target: p.id })),
    s.host && !p.me && btn('Kick', () => confirm(`Kick ${p.name}?`) && act('moderate', { p_pid: p.id, p_action: 'kick' })),
    s.host && !p.me && btn('Ban', () => { const why = prompt(`Reason for banning ${p.name}?`); return why?.trim() && act('moderate', { p_pid: p.id, p_action: 'ban', p_reason: why }); }),
    !s.host && !p.me && !p.host && btn(`Vote kick ${p.kicks}/${need}`, () => confirm(`Vote to kick ${p.name}?`) && act('vote_kick', { p_pid: p.id }))))));
  for (const b of s.banned ?? []) out.push(btn(`Unban ${b.name} (${b.reason})`, () => act('moderate', { p_pid: b.id, p_action: 'unban' })));
  if (s.host) {
    if (s.phase === 'final') out.push(btn('Play again (back to lobby)', () => act('to_lobby'), false, 'primary'));
    else {
      if (!chessMode && !({ answer: set.answer, vote: set.vote, results: 1 })[s.phase]) out.push(btn({ lobby: 'Start game', answer: wordMode ? 'End turn' : 'Close answers', vote: 'Close voting', results: s.remaining ? (wordMode ? 'Next turn' : 'Next question') : 'Show final leaderboard' }[s.phase], () => act('advance', { p_from: s.phase }), false, 'primary'));
      if (s.phase !== 'lobby' && (chessMode || !set.answer)) out.push(btn('End game', () => confirm('End this game and reset scores?') && act('to_lobby')));
    }
  } else if (['lobby', 'results', 'final'].includes(s.phase)) out.push(el('p', { textContent: 'Waiting for the host…' }));
  out.push(btn(s.host ? 'End room' : 'Leave room', async () => {
    if (!confirm(s.host ? 'End the room for everyone?' : 'Leave this room?')) return;
    await rpc('leave_room', { p_code: code }); poke(); await home();
  }));
  show(out, fresh);
  if (id) { const f = $(id); f?.focus(); if (caret != null) try { f.setSelectionRange(caret, caret); } catch {} }
  if (fresh && s.phase === 'final') recordFinal(s);
  if (fresh && s.phase === 'final') for (let i = 0; i < 45; i++) {
    const c = el('i', { className: 'confetti' });
    c.style.cssText = `left:${Math.random() * 100}%;animation-delay:${Math.random()}s;background:hsl(${Math.random() * 360} 70% 60%)`;
    document.body.append(c); setTimeout(() => c.remove(), 4500);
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
