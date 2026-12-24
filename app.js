const app = document.getElementById('app'), msg = document.getElementById('msg');
const db = supabase.createClient(CFG.url, CFG.key);
let code = '', last = '', phase = '', draft = '', named = false;
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(Boolean)); return n; };
const btn = (text, fn, off) => el('button', { textContent: text, disabled: !!off, onclick: () => fn().catch(e => msg.textContent = e.message) });
async function rpc(fn, args) { msg.textContent = ''; const { data, error } = await db.rpc(fn, args); if (error) throw error; return data; }
async function act(fn, args = {}) { await rpc(fn, { p_code: code, ...args }); await refresh(true); }

function home(prefill = '') {
  code = '';
  const name = el('input', { placeholder: 'Your name', maxLength: 24, ariaLabel: 'Your name' });
  const join = el('input', { placeholder: 'Room code', maxLength: 6, value: prefill, ariaLabel: 'Room code' });
  const mode = el('select', { ariaLabel: 'Game mode' }, el('option', { value: 'truth', textContent: 'Truth Room' }), el('option', { value: 'wyr', textContent: 'Would You Rather' }));
  const go = async (fn, args) => { code = await rpc(fn, args); location.hash = code; await refresh(true); };
  app.replaceChildren(name, mode, btn('Create room', () => go('create_room', { p_name: name.value, p_mode: mode.value })),
    el('hr'), join, btn('Join room', () => go('join_room', { p_code: join.value, p_name: name.value })));
}

async function refresh(force) {
  const { data: s, error } = await db.rpc('get_state', { p_code: code });
  if (error) { if (error.message === 'Room not available') home(code); else msg.textContent = 'Reconnecting…'; return; }
  if (msg.textContent === 'Reconnecting…') msg.textContent = '';
  const key = JSON.stringify(s);
  if (force || key !== last) { last = key; render(s); }
}

function render(s) {
  if (s.phase !== phase) { phase = s.phase; draft = ''; named = false; }
  const typing = document.activeElement?.tagName === 'TEXTAREA';
  const out = [el('h2', { textContent: `Room ${s.code}` }), btn('Copy invite link', () => navigator.clipboard.writeText(location.href))];
  const card = (a, ...extra) => el('div', { className: 'card' }, el('p', { textContent: a.body }), ...extra);
  const answers = s.answers ?? [];
  if (s.phase !== 'lobby') out.push(el('h3', { textContent: s.question.body }));
  if (s.phase === 'answer') {
    if (s.mode === 'wyr') for (const k of ['a', 'b']) out.push(btn(s.question[k], () => act('submit', { p_body: k, p_named: false })));
    else {
      const t = el('textarea', { value: draft, maxLength: 300, placeholder: 'Your answer', oninput: () => draft = t.value });
      const c = el('input', { type: 'checkbox', checked: named, onchange: () => named = c.checked });
      out.push(t, el('label', {}, c, ' Show my name'), btn('Submit answer', () => act('submit', { p_body: draft, p_named: named })));
      if (typing) queueMicrotask(() => t.focus());
    }
    if (s.sent) out.push(el('p', { textContent: '✓ Saved. You can change it until the host closes answers.' }));
  }
  if (s.phase === 'vote') for (const a of answers) out.push(card(a, el('small', { textContent: a.name ?? 'Anonymous' }),
    a.mine ? btn(a.name ? 'Hide my name' : 'Show my name (people may remember it)', () => act('set_named', { p_named: !a.name }))
           : btn(a.voted ? 'Liked' : 'Like (permanent)', () => act('cast_vote', { p_answer: a.id }), a.voted)));
  if (s.phase === 'results') {
    if (s.mode === 'wyr') for (const k of ['a', 'b']) out.push(el('p', { textContent: `${s.question[k]}: ${answers.filter(x => x.body === k).length}` }));
    else for (const a of answers) out.push(card(a, el('small', { textContent: `${a.name ?? 'Anonymous'} · ${a.votes} likes` })));
  }
  out.push(el('ul', {}, ...s.players.map(p => el('li', { textContent: `${p.name} · ${p.score}${p.done ? ' · answered' : ''}` }))));
  if (s.host) {
    out.push(btn({ lobby: 'Start game', answer: 'Close answers', vote: 'Close voting', results: 'Next question' }[s.phase], () => act('advance', { p_from: s.phase })));
    if (s.phase !== 'lobby') out.push(btn('Return to lobby', () => act('to_lobby')));
  } else if (s.phase === 'lobby' || s.phase === 'results') out.push(el('p', { textContent: 'Waiting for the host…' }));
  app.replaceChildren(...out);
}

(async () => {
  const { data } = await db.auth.getSession();
  if (!data.session) { const { error } = await db.auth.signInAnonymously(); if (error) return msg.textContent = error.message; }
  const wanted = location.hash.slice(1);
  if (wanted) { code = wanted; await refresh(true); } else home();
  setInterval(() => code && refresh(), 2000);
})();
