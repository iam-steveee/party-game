const byEl = id => document.getElementById(id);
const folded = new Map();
let lastSetup = null, lastStage = null, voteClocks = [], knownNames = null, turnSeen = 0, chatSeen = null, chatOpen = false;
function toast(text, kind) {
  const item = el('div', { className: 'toast ' + kind }, el('span', { textContent: ({ ok: '✅ ', bad: '⚠️ ', info: '👋 ', turn: '🎯 ', room: '⚙️ ', game: '🎮 ' })[kind] + text }));
  const shut = el('button', { type: 'button', textContent: '×', ariaLabel: 'Dismiss', hidden: true, onclick: () => item.remove() });
  item.append(shut); setTimeout(() => shut.hidden = false, 1000);
  byEl('toasts').append(item);
  setTimeout(() => item.remove(), kind === 'bad' ? 9000 : 5000);
}
function showVotes(list) {
  voteClocks = [];
  byEl('votes').replaceChildren(...list.map(m => {
    const id = m.kind + m.id, small = folded.get(id) ?? (m.voted !== null);
    const clock = el('b', { textContent: m.left + 's' });
    voteClocks.push([clock, Date.now() + m.left * 1000]);
    const tally = el('p', { textContent: `✅ ${m.yes}/${m.need}   ❌ ${m.no}/${m.need}` });
    const ballot = yes => async () => { folded.set(id, true); await act('cast_ballot', { p_kind: m.kind, p_yes: yes }); };
    return el('div', { className: 'vote ' + m.kind }, small ? tally : el('div', {},
      el('strong', { textContent: m.kind === 'kick' ? `${m.starter} wants to kick ${m.name}` : `${m.starter} wants ${m.name} as host` }), tally, el('p', {}, 'Time left: ', clock),
      m.eligible && m.voted === null && el('div', { className: 'row' }, btn('Approve', ballot(true), false, 'primary'), btn('Reject', ballot(false)))),
      btn(small ? 'Expand' : 'Collapse', () => { folded.set(id, !small); showVotes(list); }));
  }));
}
setInterval(() => { for (const [node, end] of voteClocks) node.textContent = Math.max(0, Math.ceil((end - Date.now()) / 1000)) + 's'; }, 500);
function announce(s) {
  const names = [...(s.players ?? []), ...(s.spectators ?? [])].map(p => p.name);
  if (knownNames) {
    for (const n of names.filter(n => !knownNames.includes(n))) toast(n + ' joined', 'info');
    for (const n of knownNames.filter(n => !names.includes(n))) toast(n + ' left', 'info');
  }
  knownNames = names;
  if (s.game?.turn && s.game.turn !== turnSeen) {
    turnSeen = s.game.turn;
    const verb = s.mode === 'draw' ? 'draw' : 'give clues';
    toast(s.game.mine ? `Your turn to ${verb}` : `${s.game.perf ?? 'Someone'}’s turn to ${verb}${s.mode === 'taboo' && s.game.side != null ? ` · Team ${['Red', 'Blue'][s.game.side]} guesses` : ''}`, 'turn');
  }
  const setup = JSON.stringify([s.mode, s.settings, s.team_lock, s.locked]), stage = s.phase === 'lobby' ? 'lobby' : s.phase === 'final' ? 'final' : 'playing';
  if (lastSetup !== null && setup !== lastSetup && !s.host) toast('The host changed the room settings', 'room');
  if (lastStage !== null && stage !== lastStage) toast({ lobby: 'Back in the lobby', playing: 'The game has started', final: 'Game over' }[stage], 'game');
  lastSetup = setup; lastStage = stage;
}
function peek(lines) {
  if (chatSeen !== null && !chatOpen) for (const l of lines.filter(l => l.at > chatSeen).slice(-3)) {
    const bubble = el('div', { className: 'bubble', textContent: `${l.name}: ${l.body}` });
    byEl('peek').append(bubble);
    while (byEl('peek').children.length > 3) byEl('peek').children[0].remove();
    setTimeout(() => bubble.remove(), 5000);
  }
  chatSeen = lines.at(-1)?.at ?? '';
}
function setChat(open) {
  chatOpen = open;
  byEl('chat').classList.toggle('open', open);
  byEl('veil').hidden = !open;
  byEl('peek').replaceChildren();
  if (open) { byEl('log').scrollTop = byEl('log').scrollHeight; byEl('line').focus(); }
}
function resetSocial() { setChat(false); byEl('fab').hidden = true; showVotes([]); knownNames = chatSeen = lastSetup = lastStage = null; turnSeen = 0; }
byEl('fab').onclick = () => setChat(!chatOpen);
byEl('close').onclick = byEl('veil').onclick = () => setChat(false);
// in-page pop-ups replace the browser's own dialogs
function modal(message, initial) {
  return new Promise(done => {
    const field = initial === undefined ? null : el('input', { value: initial, ariaLabel: message });
    const close = value => { back.remove(); done(value); };
    const cancel = () => close(field ? null : false);
    const back = el('div', { className: 'backdrop', onclick: e => { if (e.target === back) cancel(); } },
      el('form', { className: 'modal', onsubmit: e => { e.preventDefault(); close(field ? field.value : true); } }, el('p', { textContent: message }), field,
        el('div', { className: 'row' }, el('button', { textContent: 'OK', className: 'primary' }), el('button', { type: 'button', textContent: 'Cancel', onclick: cancel }))));
    document.body.append(back);
    field?.focus();
  });
}
function ask(message) { return modal(message); }
function askText(message, initial = '') { return modal(message, initial); }
function openActions(title, actions) {
  const back = el('div', { className: 'backdrop', onclick: e => { if (e.target === back || e.target.tagName === 'BUTTON') back.remove(); } },
    el('div', { className: 'modal' }, el('h3', { textContent: title }), ...actions, el('button', { type: 'button', textContent: 'Close' })));
  document.body.append(back);
}
