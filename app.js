const $ = id => document.getElementById(id);
const app = $('app'), msg = $('msg'), chat = $('chat'), log = $('log');
const db = supabase.createClient(CFG.url, CFG.key);
let code = '', last = '', lastChat = '', phase = '', draft = '', named = false;
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(Boolean)); return n; };
const fail = e => msg.textContent = e.message;
const btn = (text, fn, off) => el('button', { type: 'button', textContent: text, disabled: !!off, onclick: () => fn()?.catch(fail) });
async function rpc(fn, args) { msg.textContent = ''; const { data, error } = await db.rpc(fn, args); if (error) throw error; return data; }
async function act(fn, args = {}) { await rpc(fn, { p_code: code, ...args }); await refresh(true); }
function show(nodes, animate) { nodes.forEach((n, i) => n.style.setProperty('--i', i)); app.className = animate ? 'enter' : ''; app.replaceChildren(...nodes); }

function home(prefill = '') {
  code = phase = last = lastChat = ''; chat.hidden = true; log.replaceChildren();
  const name = el('input', { placeholder: 'Your name', maxLength: 24, ariaLabel: 'Your name' });
  const join = el('input', { placeholder: 'Room code', maxLength: 6, value: prefill, ariaLabel: 'Room code' });
  const mode = el('select', { ariaLabel: 'Game mode' }, el('option', { value: 'truth', textContent: 'Truth Room' }), el('option', { value: 'wyr', textContent: 'Would You Rather' }));
  const go = async (fn, args) => { code = await rpc(fn, args); location.hash = code; await refresh(true); };
  show([name, mode, btn('Create room', () => go('create_room', { p_name: name.value, p_mode: mode.value })),
    el('hr'), join, btn('Join room', () => go('join_room', { p_code: join.value, p_name: name.value }))], true);
}

async function refresh(force) {
  const asked = code;
  const { data: s, error } = await db.rpc('get_state', { p_code: asked });
  if (asked !== code) return;
  if (error) {
    if (error.message !== 'Room not available') return msg.textContent = 'Reconnecting…';
    if (phase) msg.textContent = 'You are no longer in that room.';
    return home(asked);
  }
  if (msg.textContent === 'Reconnecting…') msg.textContent = '';
  const { chat: lines, ...game } = s;
  renderChat(lines ?? []);
  const key = JSON.stringify(game);
  if (force || key !== last) { last = key; render(s); }
}

function renderChat(lines) {
  chat.hidden = false;
  const key = JSON.stringify(lines);
  if (key === lastChat) return;
  lastChat = key;
  log.replaceChildren(...lines.map(l => el('p', {}, el('b', { textContent: l.name + ': ' }), l.body,
    el('small', { textContent: ' ' + new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }))));
  log.scrollTop = log.scrollHeight;
}

function render(s) {
  const fresh = s.phase !== phase;
  if (fresh) { phase = s.phase; draft = ''; named = false; }
  const typing = document.activeElement?.id === 'answer';
  const out = [el('h2', { textContent: `Room ${s.code}` }), btn('Copy invite link', () => navigator.clipboard.writeText(location.href).then(() => { msg.textContent = 'Link copied'; }))];
  const answers = s.answers ?? [];
  const card = (a, ...extra) => el('div', { className: 'card' }, el('p', { textContent: a.body }), ...extra);
  if (s.paused && !s.host) out.push(el('p', { className: 'banner', textContent: 'Paused: waiting for the host to reconnect.' }));
  if (s.phase !== 'lobby') out.push(el('h3', { textContent: s.question.body }));
  if (s.phase === 'answer') {
    if (s.mode === 'wyr') for (const k of ['a', 'b']) out.push(btn(s.question[k], () => act('submit', { p_body: k, p_named: false })));
    else {
      const t = el('textarea', { id: 'answer', value: draft, maxLength: 300, placeholder: 'Your answer', ariaLabel: 'Your answer', oninput: () => draft = t.value });
      const c = el('input', { type: 'checkbox', checked: named, onchange: () => named = c.checked });
      out.push(t, el('label', {}, c, ' Show my name'), btn('Submit answer', () => act('submit', { p_body: draft, p_named: named })));
      if (typing) queueMicrotask(() => t.focus());
    }
    if (s.sent) out.push(el('p', { textContent: '✓ Saved. You can change it until answers close.' }));
  }
  if (s.phase === 'vote') for (const a of answers) out.push(card(a, el('small', { textContent: a.name ?? 'Anonymous' }),
    a.mine ? btn(a.name ? 'Hide my name' : 'Show my name (people may remember it)', () => act('set_named', { p_named: !a.name }))
           : btn(a.voted ? '♥ Liked' : '♡ Like (permanent)', () => act('cast_vote', { p_answer: a.id }), a.voted)));
  if (s.phase === 'results') {
    if (s.mode === 'wyr') for (const k of ['a', 'b']) {
      const n = answers.filter(x => x.body === k).length, pct = Math.round(n * 100 / (answers.length || 1));
      out.push(el('div', {}, el('p', { textContent: `${s.question[k]}: ${n} (${pct}%)` }), el('div', { className: 'bar' }, el('i', { style: `width:${pct}%` }))));
    } else for (const a of [...answers].sort((x, y) => y.votes - x.votes)) out.push(card(a, el('small', { textContent: `${a.name ?? 'Anonymous'} · ${a.votes} likes` })));
  }
  const people = s.phase === 'results' ? [...s.players].sort((a, b) => b.score - a.score) : s.players;
  out.push(el('ul', {}, ...people.map(p => el('li', { className: p.online ? 'on' : '' },
    el('span', { textContent: `${s.phase === 'results' && s.mode === 'truth' ? '#' + (1 + people.filter(q => q.score > p.score).length) + ' ' : ''}${p.name}${p.host ? ' (host)' : ''}${p.me ? ' (you)' : ''} · ${p.score}${p.done ? ' · answered' : ''}${p.online ? '' : ' · offline'}` }),
    s.host && !p.me && btn('Kick', () => confirm(`Kick ${p.name}?`) ? act('moderate', { p_pid: p.id, p_action: 'kick' }) : null),
    s.host && !p.me && btn('Ban', () => { const why = prompt(`Reason for banning ${p.name}?`); return why?.trim() ? act('moderate', { p_pid: p.id, p_action: 'ban', p_reason: why }) : null; })))));
  for (const b of s.banned ?? []) out.push(btn(`Unban ${b.name} (${b.reason})`, () => act('moderate', { p_pid: b.id, p_action: 'unban' })));
  if (s.host) {
    out.push(btn({ lobby: 'Start game', answer: 'Close answers', vote: 'Close voting', results: 'Next question' }[s.phase], () => act('advance', { p_from: s.phase })));
    if (s.phase !== 'lobby') out.push(btn('Return to lobby', () => confirm('Return to lobby and reset scores?') ? act('to_lobby') : null));
  } else if (s.phase === 'lobby' || s.phase === 'results') out.push(el('p', { textContent: 'Waiting for the host…' }));
  show(out, fresh);
}

$('say').onsubmit = e => {
  e.preventDefault();
  const line = $('line');
  if (line.value.trim()) rpc('say', { p_code: code, p_body: line.value }).then(() => { line.value = ''; return refresh(); }).catch(fail);
};
(async () => {
  const { data } = await db.auth.getSession();
  if (!data.session) { const { error } = await db.auth.signInAnonymously(); if (error) return fail(error); }
  const wanted = location.hash.slice(1);
  if (wanted) { code = wanted; await refresh(true); } else home();
  setInterval(() => code && refresh(), 2000);
})();
