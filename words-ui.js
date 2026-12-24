const pad = document.getElementById('pad'), tools = document.getElementById('tools'), ctx = pad.getContext('2d');
let strokes = [], turn = 0, stroke = null, sent = 0, canDraw = false, erasing = false;
const sendDraw = (event, payload) => channel?.send({ type: 'broadcast', event, payload });
const sendAll = () => sendDraw('all', { t: turn, strokes });
function line(st, from = 0) {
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
  stroke = { c: erasing ? '#ffffff' : document.getElementById('pen').value, s: Number(document.getElementById('size').value), p: point(e) };
  strokes.push(stroke); sent = 0; line(stroke);
};
pad.onpointermove = e => { if (!stroke) return; const from = stroke.p.length - 2; stroke.p.push(...point(e)); line(stroke, from); };
pad.onpointerup = pad.onpointercancel = () => { flush(); stroke = null; };
document.getElementById('erase').onclick = e => { erasing = !erasing; e.target.className = erasing ? 'primary' : ''; };
document.getElementById('undo').onclick = () => { strokes.pop(); paint(); sendAll(); };
document.getElementById('clear').onclick = () => { strokes = []; paint(); sendAll(); };
function hidePad() { pad.hidden = tools.hidden = true; canDraw = false; stroke = null; }

function wordView(s) {
  const g = s.game, draw = s.mode === 'draw', roster = s.roster ?? [], out = [];
  const inGame = g && s.phase !== 'lobby' && s.phase !== 'final';
  if (inGame && g.turn !== turn) { turn = g.turn; strokes = []; stroke = null; paint(); }
  canDraw = draw && s.phase === 'answer' && !!g?.mine;
  if (!canDraw) stroke = null;
  pad.hidden = !draw || !inGame; tools.hidden = !canDraw;
  const teams = () => [0, 1].map(n => el('p', { textContent: `Team ${'AB'[n]}: ${roster.filter(r => r[1] === n).map(r => r[0]).join(', ') || 'nobody yet'}` }));
  if (s.phase === 'lobby') {
    if (!draw) out.push(el('p', { textContent: 'Pick a team (at least 2 in each). Anyone who doesn’t pick is placed automatically.' }), ...teams(),
      el('div', { className: 'row' }, ...[0, 1].map(n => btn('Join Team ' + 'AB'[n], () => act('set_team', { p_team: n }), s.myTeam === n))));
    return out;
  }
  if (!draw && s.game) out.push(el('h3', { textContent: `Team A ${s.game.scores[0]} · Team B ${s.game.scores[1]}` }));
  if (!draw) out.push(...teams());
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
    out.push(el('p', { textContent: g.mine ? (draw ? 'Your turn to draw!' : 'You give the clues.') : `${g.perf ?? 'Nobody'} is ${draw ? 'drawing' : 'giving clues'}` }));
    if (!draw && s.question.a) out.push(el('p', { className: 'banner', textContent: 'Banned words: ' + s.question.a }));
    const skip = () => act('taboo_act', { p_action: 'skip', p_q: g.card });
    if (!draw && g.mine) out.push(entry('Type a clue', 'clue', 'Send'), btn('Skip card', skip));
    if (!g.mine && !g.got && (draw || myTeamPlays)) out.push(entry('Your guess', 'guess', 'Guess'));
    if (!draw && !myTeamPlays) out.push(btn('Buzz! They broke a rule', () => act('taboo_act', { p_action: 'buzz', p_q: g.card }), false, 'primary'));
    if (g.got) out.push(el('p', { className: 'tag', textContent: 'You got it!' }));
  }
  out.push(el('div', { className: 'card' }, ...g.log.slice(-8).map(x => el('p', { textContent: `${x.n}: ${x.t}` }))));
  return out;
}
