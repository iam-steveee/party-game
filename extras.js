const AVATARS = ['🐱', '🐶', '🦊', '🐼', '🐸', '🐵', '🦄', '👻', '🤖', '👽', '🐙', '🦁'];
const ICONS = { truth: '🤫', wyr: '⚖️', draw: '🎨', chess: '♟️', taboo: '🚫' };
function record(s, won, result) {
  const id = [s.code, s.mode, s.mode === 'chess' ? s.chess.moves.join() : s.players.map(p => p.score).join() + ':' + s.total].join('|');
  const games = store.get('history', []);
  if (!games.some(g => g.id === id)) store.set('history', [...games, { id, mode: s.mode, won, result, at: Date.now() }].slice(-100));
}
function recordFinal(s) {
  const me = s.players.find(p => p.me);
  if (!me) return;
  if (s.mode === 'wyr') return record(s, false, 'Played');
  if (s.mode === 'taboo' && !s.settings.ffa) {
    const score = s.game?.scores;
    if (!score || s.myTeam == null) return record(s, false, 'Played');
    const won = score[s.myTeam] > score[1 - s.myTeam];
    return record(s, won, `${won ? 'Won' : 'Played'} ${score[0]}–${score[1]}`);
  }
  const won = me.score > 0 && me.score === Math.max(...s.players.map(p => p.score));
  record(s, won, `${won ? 'Won' : 'Finished'} with ${me.score} points`);
}
function statsBox() {
  const games = store.get('history', []), wins = games.filter(g => g.won).length;
  const per = Object.keys(ICONS).map(m => {
    const list = games.filter(g => g.mode === m);
    return list.length > 0 && el('p', { textContent: `${ICONS[m]} ${GAMES[m]}: ${list.length} played, ${list.filter(g => g.won).length} won` });
  });
  const badges = [[games.length >= 1, '🎉 First game'], [wins >= 1, '🏆 First win'], [games.length >= 10, '🔥 10 games'], [wins >= 10, '👑 10 wins'],
    [new Set(games.map(g => g.mode)).size === 5, '🌈 Played all five']].filter(b => b[0]).map(b => b[1]);
  return el('details', { className: 'card' }, el('summary', { textContent: `Stats and history · ${games.length} games · ${wins} wins` }), ...per,
    el('p', { textContent: badges.join('  ') || 'Finish a game to earn badges.' }),
    ...games.slice(-10).reverse().map(g => el('p', { textContent: `${new Date(g.at).toLocaleDateString()} · ${GAMES[g.mode]} · ${g.result}` })),
    games.length > 0 && btn('Clear history', async () => { if (await ask('Clear your history on this device?')) { store.set('history', []); return home(); } }));
}
