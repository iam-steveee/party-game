const pad = document.getElementById('pad'), tools = document.getElementById('tools'), ctx = pad.getContext('2d', { willReadFrequently: true });
let color = '#111111', filling = false, redo = [];
let strokes = [], turn = 0, stroke = null, sent = 0, canDraw = false, erasing = false;
const sendDraw = (event, payload) => channel?.send({ type: 'broadcast', event, payload });
const sendAll = () => sendDraw('all', { t: turn, strokes });
function flood(nx, ny, hex) {
  const w = 800, h = 600, x = Math.min(w - 1, Math.max(0, Math.round(nx * .8))), y = Math.min(h - 1, Math.max(0, Math.round(ny * .6)));
  const img = ctx.getImageData(0, 0, w, h), d = new Uint32Array(img.data.buffer), t = d[y * w + x], n = parseInt(hex.slice(1), 16);
  const fill = (0xff000000 | (n & 255) << 16 | (n & 0xff00) | n >> 16) >>> 0;
  const near = v => [0, 8, 16].reduce((sum, b) => sum + Math.abs((v >>> b & 255) - (t >>> b & 255)), 0) < 96;
  const stack = [y * w + x];
  while (stack.length) {
    const i = stack.pop();
    if (d[i] === fill || !near(d[i])) continue;
    d[i] = fill;
    if (i % w) stack.push(i - 1);
    if (i % w < w - 1) stack.push(i + 1);
    if (i >= w) stack.push(i - w);
    if (i < w * (h - 1)) stack.push(i + w);
  }
  ctx.putImageData(img, 0, 0);
}
function line(st, from = 0) {
  if (st.k === 'fill') return flood(st.p[0], st.p[1], st.c);
  const p = st.p;
  ctx.strokeStyle = st.c; ctx.lineWidth = st.s; ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(p[from] * .8, p[from + 1] * .6);
  for (let i = from; i < p.length; i += 2) ctx.lineTo(p[i] * .8 + .01, p[i + 1] * .6);
  ctx.stroke();
}
function paint() { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 800, 600); strokes.forEach(st => st && line(st)); }
function bindDraw(ch) {
  return ch.on('broadcast', { event: 'draw' }, ({ payload: m }) => {
    if (canDraw) return;
    if (m.t !== turn) { turn = m.t; strokes = []; paint(); }
    const st = strokes[m.i] ??= { c: m.c, s: m.s, p: [] };
    st.p.splice(m.at, m.p.length, ...m.p); line(st, Math.max(0, m.at - 2));
  }).on('broadcast', { event: 'all' }, ({ payload: m }) => { if (!canDraw) { turn = m.t; strokes = m.strokes; paint(); } })
    .on('broadcast', { event: 'sync' }, () => { if (canDraw) sendAll(); });
}
const point = e => { const b = pad.getBoundingClientRect(); return [Math.round((e.clientX - b.left) / b.width * 1000), Math.round((e.clientY - b.top) / b.height * 1000)]; };
function flush() {
  if (!stroke || sent >= stroke.p.length) return;
  sendDraw('draw', { t: turn, i: strokes.indexOf(stroke), c: stroke.c, s: stroke.s, at: sent, p: stroke.p.slice(sent) });
  sent = stroke.p.length;
}
setInterval(flush, 100);
pad.onpointerdown = e => {
  if (!canDraw) return;
  pad.setPointerCapture(e.pointerId);
  if (!strokes.length) sendAll();
  redo = [];
  if (filling) { strokes.push({ k: 'fill', c: color, p: point(e) }); paint(); return sendAll(); }
  stroke = { c: erasing ? '#ffffff' : color, s: Number(document.getElementById('size').value), p: point(e) };
  strokes.push(stroke); sent = 0; line(stroke);
};
pad.onpointermove = e => { if (!stroke) return; const from = stroke.p.length - 2; stroke.p.push(...point(e)); line(stroke, from); };
pad.onpointerup = pad.onpointercancel = () => { flush(); stroke = null; };
document.getElementById('erase').onclick = e => { erasing = !erasing; e.target.className = erasing ? 'primary' : ''; };
document.getElementById('undo').onclick = () => { if (strokes.length) redo.push(strokes.pop()); paint(); sendAll(); };
document.getElementById('clear').onclick = () => { strokes = []; paint(); sendAll(); };
function hidePad() { pad.hidden = tools.hidden = true; document.getElementById('picker').hidden = true; canDraw = false; stroke = null; }

function wordView(s) {
  const g = s.game, draw = s.mode === 'draw', roster = s.roster ?? [], out = [];
  const inGame = g && s.phase !== 'lobby' && s.phase !== 'final';
  if (inGame && g.turn !== turn) { turn = g.turn; strokes = []; stroke = null; paint(); }
  if (!draw && inGame) document.body.dataset.team = g.side;
  canDraw = draw && s.phase === 'answer' && !!g?.mine && !s.choosing;
  if (!canDraw) stroke = null;
  pad.hidden = !draw || !inGame; tools.hidden = !canDraw; if (!canDraw) document.getElementById('picker').hidden = true;
  const teams = () => [0, 1].map(n => el('p', { textContent: `Team ${['Red', 'Blue'][n]}: ${roster.filter(r => r[1] === n).map(r => r[0]).join(', ') || 'nobody yet'}` }));
  if (s.phase === 'lobby') {
    if (s.host) {
      const words = field('words', 'Your words, separated by commas: Cat, New York, Eiffel Tower', 20000, 'textarea');
      out.push(box(`Custom word pack (${s.pool})`, words,
        btn('Add words', async () => { if (!words.value.trim()) return note('Type some words first'); const n = await rpc('add_words', { p_code: code, p_list: words.value }); delete drafts.words; poke(); await refresh(true); note(`${n} words added`); }),
        s.pool > 0 && btn('Clear word pack', async () => await ask('Remove all custom words?') && act('add_words', { p_list: '' }))));
    }
    if (!draw && !s.settings.ffa) out.push(el('p', { textContent: 'Pick a team (at least 2 in each). Anyone who doesn’t pick is placed automatically.' }), ...teams(),
      !s.spectator && el('div', { className: 'row' }, ...[0, 1].map(n => btn('Join Team ' + ['Red', 'Blue'][n], () => act('set_team', { p_team: n }), s.myTeam === n))));
    if (!draw && s.host) {
      const format = el('select', { id: 'format', onchange: () => act('set_ffa', { p_on: format.value === 'ffa' }).catch(fail) }, ...opts([['team', 'Team Red vs Team Blue'], ['ffa', 'Free-for-All (4 or more)']]));
      format.value = s.settings.ffa ? 'ffa' : 'team';
      out.push(el('label', {}, 'Format', format));
    }
    if (!draw && s.host) {
      const quick = el('input', { type: 'checkbox', checked: !!s.settings.quick, onchange: () => act('set_quick', { p_on: quick.checked }).catch(fail) });
      out.push(el('label', {}, quick, ' Quick Six: 6 cards a turn worth 1 to 6, no banned words'));
    }
    return out;
  }
  if (!draw && !s.settings.ffa && s.game) out.push(el('h3', { textContent: `Red ${s.game.scores[0]} · Blue ${s.game.scores[1]}` }));
  if (!draw && !s.settings.ffa) out.push(...teams());
  if (!inGame) return out;
  const entry = (label, fn, action) => {
    const input = field('guess', label, 100);
    return el('form', { className: 'row', onsubmit: e => {
      e.preventDefault();
      const p_text = input.value.trim();
      if (!p_text) return;
      delete drafts.guess; input.value = '';
      act(fn, { p_text }).catch(fail);
    } }, input, el('button', { textContent: action }));
  };
  if (s.phase === 'answer') {
    const myTeamPlays = s.myTeam === g.side;
    if (!draw) out.push(el('p', { textContent: `${s.settings.quick ? `Card ${g.step} of 6 · ` : ''}Worth ${g.points} points` }));
    if (s.options) out.push(el('p', { textContent: 'Pick a word to draw (12 seconds)' }), ...s.options.map(o => btn(o.body, () => act('pick_word', { p_id: o.id }), false, 'primary')));
    out.push(el('p', { textContent: g.mine ? (draw ? 'Your turn to draw!' : 'You give the clues.') : `${g.perf ?? 'Nobody'} is ${draw ? 'drawing' : 'giving clues'}` }));
    if (!draw && s.question.a) out.push(el('p', { className: 'banner', textContent: 'Banned words: ' + s.question.a }));
    const skip = () => act('taboo_act', { p_action: 'skip', p_q: g.card });
    if (!draw && g.mine) out.push(entry('Type a clue', 'clue', 'Send'), !s.settings.quick && btn('Skip card', skip), btn('Skip my turn', () => act('skip_speaker')));
    if (!s.choosing && !s.spectator && !g.mine && !g.got && (draw || myTeamPlays)) out.push(entry('Your guess', 'guess', 'Guess'));
    if (!draw && !s.spectator && !myTeamPlays) out.push(btn('Buzz! They broke a rule', () => act('taboo_act', { p_action: 'buzz', p_q: g.card }), false, 'primary'));
    if (g.got) out.push(el('p', { className: 'tag', textContent: 'You got it!' }));
  }
  out.push(el('div', { className: 'card' }, ...g.log.slice(-8).map(x => el('p', { textContent: `${x.n}: ${x.t}` }))));
  return out;
}

const byId = id => document.getElementById(id);
const toHex = (h, s, v) => '#' + [5, 3, 1].map(n => { const k = (n + h / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))).toString(16).padStart(2, '0'); }).join('');
let sat = 1, val = 1, draft = '#ff0000';
function setColor(c) { color = c; if (erasing) setTool('pencil'); byId('palette').style.borderColor = c; }
for (const c of ['#111111', '#ffffff', '#808080', '#e03131', '#f76707', '#ffd43b', '#2f9e44', '#12b886', '#1c7ed6', '#4c3bcf', '#ae3ec9', '#f783ac', '#8b5a2b', '#ffcc99']) {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: 'swatch', ariaLabel: 'Colour ' + c, onclick: () => setColor(c) });
  b.style.background = c; byId('colours').append(b);
}
function showDraft(c) { draft = c; byId('hex').value = c; byId('preview').style.background = c; square(); }
function square() {
  const g = byId('sv').getContext('2d');
  for (const [x1, y1, a, b] of [[200, 0, '#fff', toHex(Number(byId('hue').value), 1, 1)], [0, 140, '#0000', '#000']]) {
    const grad = g.createLinearGradient(0, 0, x1, y1); grad.addColorStop(0, a); grad.addColorStop(1, b); g.fillStyle = grad; g.fillRect(0, 0, 200, 140);
  }
  g.beginPath(); g.arc(sat * 200, (1 - val) * 140, 7, 0, 7);
  g.lineWidth = 4; g.strokeStyle = '#000'; g.stroke(); g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke();
}
byId('hue').oninput = () => { square(); showDraft(toHex(Number(byId('hue').value), sat, val)); };
byId('sv').onpointerdown = byId('sv').onpointermove = e => {
  if (!e.buttons) return;
  const b = byId('sv').getBoundingClientRect(), clamp = n => Math.min(1, Math.max(0, n));
  sat = clamp((e.clientX - b.left) / b.width); val = 1 - clamp((e.clientY - b.top) / b.height);
  showDraft(toHex(Number(byId('hue').value), sat, val));
};
byId('hex').onchange = () => /^#[0-9a-f]{6}$/i.test(byId('hex').value) ? showDraft(byId('hex').value.toLowerCase()) : showDraft(draft);
byId('palette').onclick = () => { byId('picker').hidden = !byId('picker').hidden; square(); showDraft(draft); };
byId('pick').onclick = () => { setColor(draft); byId('picker').hidden = true; };
byId('shut').onclick = () => byId('picker').hidden = true;
byId('bucket').onclick = e => { filling = !filling; e.target.className = filling ? 'primary' : ''; };
byId('redo').onclick = () => { if (redo.length) { strokes.push(redo.pop()); paint(); sendAll(); } };

// one tool at a time, and a picker marker that follows the colour
function setTool(name) {
  erasing = name === 'eraser'; filling = name === 'bucket';
  for (const [id, tool] of [['pencil', 'pencil'], ['erase', 'eraser'], ['bucket', 'bucket']]) byId(id).className = tool === name ? 'primary' : '';
}
function syncPicker(c) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255), v = Math.max(r, g, b), d = v - Math.min(r, g, b);
  const h = !d ? 0 : v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4;
  byId('hue').value = h * 60; sat = v ? d / v : 0; val = v; showDraft(c);
}
byId('pencil').onclick = () => setTool('pencil');
byId('erase').onclick = () => setTool('eraser');
byId('bucket').onclick = () => setTool('bucket');
byId('hex').onchange = () => syncPicker(/^#[0-9a-f]{6}$/i.test(byId('hex').value) ? byId('hex').value.toLowerCase() : draft);
byId('palette').onclick = () => { byId('picker').hidden = !byId('picker').hidden; syncPicker(draft); };
setTool('pencil');
