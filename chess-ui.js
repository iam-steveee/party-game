let Chess, picked = null, promoting = null, ply = -1, flipped = false, view = null, turnStart = 0, clock = null, nextFlag = 0;
const NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
addEventListener('load', () => import('https://cdn.jsdelivr.net/npm/chess.js@1.0.0/+esm')
  .then(m => { Chess = m.Chess; refresh(true); }).catch(() => note('Chess rules failed to load. Reload the page.')));
const piece = key => el('img', { src: `assets/chess-pieces/${key}.png`, alt: '', draggable: false });
const fmt = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
function remaining(side) { return Math.max(0, clock[side] - (clock.turn === side ? Date.now() - turnStart : 0)); }
setInterval(() => {
  if (!clock || !$('clk-w')) return;
  for (const side of ['w', 'b']) $('clk-' + side).textContent = fmt(remaining(side));
  if (clock.turn && !remaining(clock.turn) && Date.now() > nextFlag) {
    nextFlag = Date.now() + 2000;
    db.rpc('chess_flag', { p_code: code }).then(() => { poke(); refresh(); });
  }
}, 200);

function chessView(s) {
  if (!Chess) return [el('p', { textContent: 'Loading chess rules…' })];
  if (s.phase === 'lobby') {
    if (!s.host) return [];
    const tc = el('select', { id: 'tc', ariaLabel: 'Time control', onchange: () => drafts.tc = tc.value },
      ...opts([['600|0', '10 minutes'], ['300|0', '5 minutes'], ['180|2', '3 min + 2 s'], ['60|0', '1 minute'], ['900|10', '15 min + 10 s'], ['0|0', 'No clock']]));
    tc.value = drafts.tc ?? '600|0';
    return [tc, btn('Start chess', () => { const [p_secs, p_inc] = tc.value.split('|').map(Number); return act('chess_start', { p_secs, p_inc }); }, false, 'primary')];
  }
  const c = s.chess;
  if (!c) return [];
  if (c.moves.length !== ply) { ply = c.moves.length; picked = promoting = view = null; }
  const game = new Chess();
  let broken = false;
  for (const m of c.moves) {
    try { game.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] }); } catch { broken = true; break; }
  }
  const side = game.turn(), winner = loser => loser === 'w' ? c.black : c.white;
  const [who, why] = (c.result ?? '').split('_');
  const over = broken ? 'An illegal move was received. Game void.'
    : game.isCheckmate() ? `Checkmate. ${winner(side)} wins!`
    : game.isStalemate() ? 'Draw by stalemate'
    : game.isInsufficientMaterial() ? 'Draw: not enough material'
    : game.isThreefoldRepetition() ? 'Draw by threefold repetition'
    : game.isDraw() ? 'Draw by the fifty-move rule'
    : who === 'agreed' ? 'Draw agreed'
    : why ? `${winner(who)} wins ${why === 'time' ? 'on time' : 'by resignation'}` : '';
  const mine = !over && c.you === side;
  clock = c.timed ? { w: c.wms, b: c.bms, turn: over ? null : side } : null;
  const send = (from, to, promo = '') => { picked = promoting = null; return act('chess_move', { p_move: from + to + promo, p_ply: c.moves.length }).catch(fail); };
  const at = view ?? c.moves.length, pos = new Chess();
  for (const m of c.moves.slice(0, at)) { try { pos.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] }); } catch { break; } }
  const targets = mine && view === null && picked ? game.moves({ square: picked, verbose: true }) : [];
  const flip = (c.you === 'b') !== flipped, previous = c.moves[at - 1] ?? '';
  const board = el('div', { className: 'board' });
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const file = flip ? 7 - col : col, rank = flip ? row + 1 : 8 - row, sq = 'abcdefgh'[file] + rank, p = pos.get(sq);
    const cls = ['sq', (file + rank) % 2 ? 'dark' : 'light', (previous.slice(0, 2) === sq || previous.slice(2, 4) === sq) && 'last', picked === sq && 'sel',
      targets.some(t => t.to === sq) && 'hint', p && p.type === 'k' && p.color === pos.turn() && pos.isCheck() && 'check'].filter(Boolean).join(' ');
    const b = el('button', { type: 'button', id: 'sq-' + sq, className: cls, ariaLabel: sq + (p ? ` ${p.color === 'w' ? 'white' : 'black'} ${NAMES[p.type]}` : '') }, p && piece(p.color + p.type.toUpperCase()), el('small', { textContent: sq.toUpperCase() }));
    b.onclick = () => {
      if (!mine || view !== null) return;
      const move = targets.find(t => t.to === sq);
      if (move && move.promotion) promoting = [picked, sq];
      else if (move) return send(picked, sq);
      else picked = p && p.color === side ? sq : null;
      render(s);
    };
    board.append(b);
  }
  const bar = colour => el('div', { className: 'clock' + (!over && side === colour ? ' active' : '') },
    el('span', { textContent: colour === 'w' ? `White: ${c.white}` : `Black: ${c.black}` }), el('b', { id: 'clk-' + colour, textContent: clock ? fmt(remaining(colour)) : '' }));
  const sans = game.history();
  const moves = sans.map((m, i) => (i % 2 ? '' : `${i / 2 + 1}. `) + m).join(' ');
  const out = [el('h3', { textContent: over || (mine ? 'Your turn' : `${side === 'w' ? 'White' : 'Black'} to move`) + (game.isCheck() ? ' · check' : '') }),
    bar(flip ? 'w' : 'b'), board, bar(flip ? 'b' : 'w')];
  if (promoting && mine) out.push(el('div', { className: 'row' }, ...['q', 'r', 'b', 'n'].map(k => {
    const x = btn('', () => send(...promoting, k));
    x.ariaLabel = 'Promote to ' + NAMES[k];
    x.append(piece(side + k.toUpperCase()));
    return x;
  })));
  if (c.you && !over) out.push(el('div', { className: 'row' },
    btn(c.offer && c.offer !== c.you ? 'Accept draw' : c.offer === c.you ? 'Draw offered' : 'Offer draw', () => act('chess_action', { p_action: 'draw' }), c.offer === c.you),
    btn('Resign', () => confirm('Resign this game?') && act('chess_action', { p_action: 'resign' }))));
  const go = n => { view = n >= c.moves.length ? null : Math.max(0, n); picked = null; render(s); };
  const nav = [['⏮', 0], ['◀', at - 1], ['▶', at + 1], ['⏭', c.moves.length]].map(([t, n], i) => Object.assign(btn(t, () => go(n)), { id: 'nav' + i }));
  out.push(el('div', { className: 'row' }, ...nav), el('small', { textContent: view === null ? 'Live position' : `Reviewing move ${at} of ${c.moves.length}` }));
  out.push(btn('Flip board', () => { flipped = !flipped; render(s); }), el('p', { textContent: moves }),
    btn('Copy PGN', () => navigator.clipboard.writeText(game.pgn()).then(() => note('PGN copied'))));
  return out;
}
addEventListener('keydown', e => {
  if (e.target.matches('input, textarea, select')) return;
  if (e.key === 'ArrowLeft') document.getElementById('nav1')?.click();
  if (e.key === 'ArrowRight') document.getElementById('nav2')?.click();
});
