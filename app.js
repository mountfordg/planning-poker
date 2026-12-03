const $ = selector => document.querySelector(selector);
const app = { token: null, roomId: null, state: null, version: -1, joining: false, polling: false, theme: localStorage.getItem('point-theme') || 'light', selected: null, sliderPosition: 50, lastCelebrated: null, lastStarred: null };
const params = new URLSearchParams(location.search);
app.roomId = params.get('room');
document.documentElement.dataset.theme = app.theme;

function showError(selector, message = '') { $(selector).textContent = message; }
async function api(path, data, method = 'POST') {
  const response = await fetch(path, { method, headers: { 'content-type': 'application/json', ...(app.token ? { 'x-player-token': app.token } : {}) }, ...(data ? { body: JSON.stringify(data) } : {}) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Something went wrong.');
  return result;
}
function setTheme(theme) { app.theme = theme; localStorage.setItem('point-theme', theme); document.documentElement.dataset.theme = theme; $('#theme-toggle').setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'); }
setTheme(app.theme);
function showRoom() { $('#welcome-view').classList.add('hidden'); $('#room-view').classList.remove('hidden'); $('#share-strip').classList.add('hidden'); startPolling(); }
function showWelcome() {
  $('#room-view').classList.add('hidden'); $('#welcome-view').classList.remove('hidden');
  if (app.roomId) { switchEntryMode('join'); $('#room-id').value = app.roomId; }
}
function switchEntryMode(join) {
  app.joining = join;
  $('#join-field').classList.toggle('hidden', !join);
  $('#join-tab').classList.toggle('active', join); $('#create-tab').classList.toggle('active', !join);
  $('#join-tab').setAttribute('aria-selected', String(join)); $('#create-tab').setAttribute('aria-selected', String(!join));
  $('#entry-submit').innerHTML = join ? 'Join session <span class="button-glyph">✳</span>' : 'Start a session <span class="button-glyph">✳</span>';
}
$('#create-tab').addEventListener('click', () => switchEntryMode(false));
$('#join-tab').addEventListener('click', () => switchEntryMode(true));
$('#entry-form').addEventListener('submit', async event => {
  event.preventDefault(); showError('#entry-error');
  const name = $('#player-name').value.trim();
  try {
    const result = app.joining ? await api('/api/join', { name, roomId: $('#room-id').value.trim().toLowerCase() }) : await api('/api/session', { name });
    app.token = result.token; app.roomId = result.roomId;
    sessionStorage.setItem(`point:${app.roomId}`, app.token);
    sessionStorage.setItem(`point-name:${app.roomId}`, name);
    history.replaceState({}, '', `?room=${encodeURIComponent(app.roomId)}`);
    showRoom();
  } catch (error) { showError('#entry-error', error.message); }
});

function deckValues() {
  const setting = app.state?.settings || { deck: 'fibonacci' };
  if (setting.deck === 'sequential') return ['0','1','2','3','4','5','6','7','8','9','10','12','14','16','18','20','22','24','26'];
  if (setting.deck === 'custom') return setting.customDeck.split(',').map(value => value.trim()).filter(Boolean);
  return ['0','1','2','3','5','8','13','21','34'];
}
function sliderEstimate(position) {
  const settings = app.state.settings;
  const progress = position / 100;
  const value = settings.sliderCurve === 'exponential' ? settings.sliderMax * (2 ** progress - 1) : settings.sliderMax * progress;
  return Number(value.toFixed(2));
}
function sliderPositionFromEstimate(value) {
  const settings = app.state.settings;
  const ratio = Number(value) / settings.sliderMax;
  const progress = settings.sliderCurve === 'exponential' ? Math.log2(1 + ratio) : ratio;
  return Math.max(0, Math.min(100, Math.round(progress * 100)));
}
function esc(text) { return String(text ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[char])); }
function makeDeck() {
  const deck = $('#deck'); deck.replaceChildren();
  const settings = app.state?.settings;
  if (settings?.deck === 'slider') {
    const wrap = document.createElement('div'); wrap.className = 'estimate-slider';
    const range = document.createElement('input'); range.type = 'range'; range.min = '0'; range.max = '100'; range.step = '1'; range.value = String(typeof app.selected === 'number' ? sliderPositionFromEstimate(app.selected) : app.sliderPosition); range.disabled = !app.state?.round || app.state.round.reveal; range.setAttribute('aria-label', 'Select an estimate on a hidden numeric scale');
    const labelLine = document.createElement('div'); labelLine.className = 'slider-labels';
    const labels = settings.sliderLabels.split(',').map(label => label.trim()).filter(Boolean);
    labels.forEach((label, index) => { const item = document.createElement('span'); item.textContent = label; item.style.left = `${labels.length < 2 ? 0 : index / (labels.length - 1) * 100}%`; labelLine.append(item); });
    range.addEventListener('input', () => { app.sliderPosition = Number(range.value); });
    const submit = document.createElement('button'); submit.type = 'button'; submit.className = 'primary-button slider-submit'; submit.textContent = app.selected === null ? 'Lock estimate' : 'Update estimate'; submit.disabled = !app.state?.round || app.state.round.reveal; submit.addEventListener('click', () => vote(sliderEstimate(Number(range.value))));
    wrap.append(range, labelLine, submit); deck.append(wrap);
  }
  if (settings?.deck !== 'slider') for (const value of deckValues()) {
    const button = document.createElement('button'); button.type = 'button'; button.className = `estimate-card${String(app.selected) === value ? ' selected' : ''}`; button.textContent = value; button.setAttribute('aria-label', `Choose estimate ${value}`);
    button.disabled = !app.state?.round || app.state.round.reveal;
    button.addEventListener('click', () => vote(Number(value)));
    deck.append(button);
  }
  const abstain = document.createElement('button'); abstain.type = 'button'; abstain.className = `estimate-card abstain-card${app.selected === '?' ? ' selected' : ''}`; abstain.textContent = '?'; abstain.setAttribute('aria-label', 'Abstain or unsure'); abstain.title = 'Abstain / I don’t know'; abstain.disabled = !app.state?.round || app.state.round.reveal; abstain.addEventListener('click', () => vote('?')); deck.append(abstain);
}
async function vote(value) { try { app.selected = value; makeDeck(); await api('/api/action', { type: 'vote', value }); } catch (error) { toast(error.message); } }
function toast(message) {
  let node = $('#toast'); if (!node) { node = document.createElement('div'); node.id = 'toast'; node.className = 'toast'; document.body.append(node); }
  node.textContent = message; node.classList.add('visible'); clearTimeout(toast.timer); toast.timer = setTimeout(() => node.classList.remove('visible'), 2800);
}
function renderPeople(state) {
  $('#member-count').textContent = `${state.members.length} ${state.members.length === 1 ? 'member' : 'members'}`;
  $('#people-total').textContent = `(${state.members.length})`;
  $('#people-list').innerHTML = state.members.map((member, index) => {
    const value = state.round?.valuesByName?.[member.name];
    const status = state.round ? (member.voted ? (state.round.reveal ? 'Revealed' : 'Voted') : 'Thinking') : 'Here';
    const detail = member.voted && state.round?.reveal && value !== undefined ? ` · ${value === '?' ? 'Unsure' : esc(value)}` : '';
    const removeButton = member.memberId && member.role !== 'organiser' ? `<button class="remove-person" type="button" data-member-id="${esc(member.memberId)}" data-member-name="${esc(member.name)}" aria-label="Remove ${esc(member.name)}" title="Remove ${esc(member.name)}">×</button>` : '';
    return `<div class="person-row"><div class="avatar avatar-${index % 6}">${esc(member.name.slice(0,1).toUpperCase())}</div><div class="person-name">${esc(member.name)}${member.role === 'organiser' ? '<span class="organiser-tag">HOST</span>' : ''}${member.starred ? '<span class="matched-star" title="Matched the round average">★</span>' : ''}</div><div class="person-status"><span class="person-indicator ${member.voted ? 'done' : ''}"></span>${status}${detail}</div>${removeButton}</div>`;
  }).join('') || '<p class="empty-note">Waiting for people to join.</p>';
}
function renderResults(state) {
  const round = state.round, result = $('#results');
  if (!round?.reveal) { result.classList.add('hidden'); result.innerHTML = ''; return; }
  const values = round.valuesByName || {};
  const cards = Object.entries(values).map(([name, value]) => `<div class="revealed-card"><span>${esc(name)}</span><strong>${value === '?' ? '?' : esc(value)}</strong></div>`).join('');
  const statistic = state.history.find(item => item.id === round.id)?.statistic;
  result.classList.remove('hidden');
  result.innerHTML = `<div class="result-topline"><div><div class="section-kicker">ESTIMATE SUMMARY</div><h3>${statistic === null || statistic === undefined ? 'No numeric estimates' : `Team estimate <span>${esc(statistic)}</span>`}</h3></div>${round.timedOut ? '<div class="timeout-chip">TIME IS UP</div>' : ''}</div>${cards ? `<div class="revealed-grid">${cards}</div>` : `<p class="muted-copy">Individual estimates stay private for this session.</p>`}${round.unanimity ? '<div class="unanimous-note">✳ Everyone landed on the same estimate.</div>' : ''}`;
  if (round.unanimity && app.lastCelebrated !== round.id) { app.lastCelebrated = round.id; celebrate(); }
}
function celebrate() {
  const emojis = ['🎉','✨','🎈','⭐','🙌','🎊']; const holder = $('#celebration');
  for (let i = 0; i < 22; i++) { const item = document.createElement('span'); item.textContent = emojis[i % emojis.length]; item.style.left = `${Math.random() * 100}%`; item.style.setProperty('--drift', `${Math.round(Math.random() * 240 - 120)}px`); item.style.animationDelay = `${Math.random() * 0.8}s`; holder.append(item); setTimeout(() => item.remove(), 3200); }
}
function renderHistory(state) {
  $('#history-count').textContent = state.history.length;
  if (!state.history.length) { $('#history-list').innerHTML = '<p class="empty-note">Completed estimates will appear here.</p>'; return; }
  $('#history-list').innerHTML = state.history.map(round => {
    const votes = round.votes ? Object.entries(round.votes).map(([name, value]) => `<span class="history-vote" title="${esc(name)}">${value === '?' ? '?' : esc(value)}</span>`).join('') : '<span class="private-history">Estimates kept private</span>';
    return `<article class="history-item"><div class="history-title"><strong>${esc(round.id)}</strong><span>${round.statistic === null ? '—' : esc(round.statistic)}</span></div><div class="history-votes">${votes}</div></article>`;
  }).join('');
}
function renderTimer(state) {
  const banner = $('#timer-banner'), callout = $('#waiting-callout'), round = state.round;
  banner.classList.add('hidden'); callout.classList.add('hidden'); document.body.classList.remove('time-warning'); clearInterval(renderTimer.interval);
  if (!round || round.reveal) {
    if (round?.timedOut && !round.votes?.[myName()] && !isOrganiser()) { callout.textContent = 'Time’s up — you didn’t get a vote in this round.'; callout.classList.remove('hidden'); document.body.classList.add('time-warning'); }
    return;
  }
  if (!state.timerExpiresAt) return;
  const localExpiry = Date.now() + (state.timerExpiresAt - state.serverNow);
  const tick = () => {
    const remaining = Math.max(0, Math.ceil((localExpiry - Date.now()) / 1000));
    banner.textContent = `⏱  ${remaining}s left in this round`;
    banner.classList.remove('hidden');
    const me = state.members.find(person => person.name === myName());
    if (remaining <= 8 && me && !me.voted) { callout.textContent = 'Quick, choose your estimate before time runs out.'; callout.classList.remove('hidden'); document.body.classList.add('time-warning'); }
  };
  tick(); renderTimer.interval = setInterval(tick, 1000);
}
function isOrganiser() { return app.state?.members.some(person => person.name === myName() && person.role === 'organiser'); }
function myName() { return sessionStorage.getItem(`point-name:${app.roomId}`) || ''; }
function render(state) {
  const oldRound = app.state?.round, oldReveal = oldRound?.reveal;
  app.state = state; app.version = state.version;
  const current = state.round;
  $('#room-title').textContent = `Session ${state.id.toUpperCase()}`;
  $('#round-id').textContent = current ? current.id : 'Ready when you are';
  $('#round-state').innerHTML = current ? current.reveal ? '<span class="state-dot revealed-state"></span> Estimates revealed' : '<span class="state-dot active-state"></span> Voting is open' : '<span class="state-dot"></span> No active round';
  const organiser = isOrganiser();
  $('#leave-button').classList.toggle('end-session', organiser);
  $('#exit-label').textContent = organiser ? 'End session' : 'Leave session';
  $('#exit-icon').textContent = organiser ? '■' : '↪';
  $('#leave-button').setAttribute('aria-label', organiser ? 'End session' : 'Leave session');
  $('#leave-button').title = organiser ? 'End session for everyone' : 'Leave session';
  $('#organiser-panel').classList.toggle('hidden', !organiser);
  $('#settings-button').classList.toggle('hidden', !organiser);
  $('#reveal-button').classList.toggle('hidden', !organiser || !current || current.reveal);
  $('#round-form button').disabled = Boolean(current && !current.reveal);
  $('#ticket-id').disabled = Boolean(current && !current.reveal);
  $('#deck-hint').textContent = !current ? 'Start a round to deal the cards.' : current.reveal ? 'Ready for the next estimate? Start another round.' : 'Choose a card. Your estimate stays hidden until reveal.';
  app.selected = current?.myVote ?? null;
  if (typeof current?.myVote === 'number' && state.settings.deck === 'slider') app.sliderPosition = sliderPositionFromEstimate(current.myVote);
  makeDeck();
  $('#vote-status').textContent = current ? current.reveal ? 'This round is complete.' : `${Object.keys(current.votes || {}).length} of ${state.members.length} voted · your vote is private` : 'Votes are private until reveal.';
  if (current && !oldReveal && current.reveal && current.unanimity && app.lastCelebrated !== current.id) { app.lastCelebrated = current.id; celebrate(); }
  renderPeople(state); renderResults(state); renderHistory(state); renderTimer(state); showAverageStar(current);
  syncSettings(state.settings);
}
function showAverageStar(round) {
  if (!round?.reveal || !round.myStar || app.lastStarred === round.id) return;
  app.lastStarred = round.id;
  const overlay = $('#star-celebration'); overlay.classList.remove('hidden'); overlay.classList.remove('star-pop'); void overlay.offsetWidth; overlay.classList.add('star-pop');
  setTimeout(() => { overlay.classList.remove('star-pop'); overlay.classList.add('hidden'); }, 2200);
}
async function poll() {
  if (!app.token || app.polling) return;
  app.polling = true;
  try {
    const state = await api(`/api/state?version=${app.version}`, null, 'GET');
    if (state.ended) return exitSession('The organiser ended this session.');
    if (state.removed) return exitSession('The organiser removed you from this session.');
    if (state.version !== app.version || !app.state) render(state);
  } catch (error) {
    if (error.message.includes('expired')) exitSession('Your session has ended. Start or join a room to continue.');
    else await new Promise(resolve => setTimeout(resolve, 1800));
  } finally { app.polling = false; if (app.token) poll(); }
}
function startPolling() { if (!app.polling) poll(); }
$('#round-form').addEventListener('submit', async event => {
  event.preventDefault(); showError('#round-error');
  try { await api('/api/action', { type: 'start', id: $('#ticket-id').value.trim() }); $('#ticket-id').value = ''; }
  catch (error) { showError('#round-error', error.message); }
});
$('#reveal-button').addEventListener('click', async () => { try { await api('/api/action', { type: 'reveal' }); } catch (error) { toast(error.message); } });
$('#share-button').addEventListener('click', () => { const strip = $('#share-strip'); strip.classList.toggle('hidden'); $('#session-link').value = `${location.origin}${location.pathname}?room=${app.roomId}`; if (!strip.classList.contains('hidden')) $('#session-link').focus(); });
$('#copy-button').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#session-link').value); $('#copy-status').textContent = 'Copied'; }
  catch { $('#session-link').select(); document.execCommand('copy'); $('#copy-status').textContent = 'Copied'; }
  setTimeout(() => { $('#copy-status').textContent = ''; }, 1800);
});
function exitSession(message = '') {
  sessionStorage.removeItem(`point:${app.roomId}`); sessionStorage.removeItem(`point-name:${app.roomId}`);
  app.token = null; app.roomId = null; app.state = null; app.version = -1;
  history.replaceState({}, '', '/'); showWelcome();
  if (message) showError('#entry-error', message);
}
$('#leave-button').addEventListener('click', async () => {
  const organiser = isOrganiser();
  if (organiser && !confirm('End this session for everyone? This will disconnect all team members.')) return;
  try { await api('/api/action', { type: organiser ? 'end' : 'leave' }); }
  catch (error) { toast(error.message); return; }
  exitSession(organiser ? 'Session ended.' : 'You left the session.');
});
$('#people-list').addEventListener('click', async event => {
  const button = event.target.closest('.remove-person');
  if (!button || !isOrganiser()) return;
  const name = button.dataset.memberName;
  if (!confirm(`Remove ${name} from this session?`)) return;
  button.disabled = true;
  try { await api('/api/action', { type: 'remove', memberId: button.dataset.memberId }); }
  catch (error) { button.disabled = false; toast(error.message); }
});
$('#settings-button').addEventListener('click', () => { $('#settings-modal').classList.remove('hidden'); $('#deck-setting').focus(); });
document.querySelectorAll('.close-modal').forEach(button => button.addEventListener('click', () => $('#settings-modal').classList.add('hidden')));
$('#settings-modal').addEventListener('click', event => { if (event.target === $('#settings-modal')) $('#settings-modal').classList.add('hidden'); });
$('#deck-setting').addEventListener('change', () => $('#custom-deck-wrap').classList.toggle('hidden', $('#deck-setting').value !== 'custom'));
$('#deck-setting').addEventListener('change', () => $('#slider-deck-wrap').classList.toggle('hidden', $('#deck-setting').value !== 'slider'));
$('#timer-enabled-setting').addEventListener('change', () => $('#timer-options').classList.toggle('hidden', !$('#timer-enabled-setting').checked));
function syncSettings(settings) {
  if (!settings || $('#settings-modal').classList.contains('saving')) return;
  $('#deck-setting').value = settings.deck; $('#custom-deck').value = settings.customDeck; $('#custom-deck-wrap').classList.toggle('hidden', settings.deck !== 'custom');
  $('#slider-max-setting').value = settings.sliderMax; $('#slider-curve-setting').value = settings.sliderCurve; $('#slider-labels-setting').value = settings.sliderLabels; $('#slider-deck-wrap').classList.toggle('hidden', settings.deck !== 'slider');
  $('#stat-setting').value = settings.statistic; $('#reveal-all-setting').checked = settings.revealAll;
  $('#timer-enabled-setting').checked = settings.timerEnabled; $('#timer-seconds-setting').value = settings.timerSeconds; $('#timer-trigger-setting').value = settings.timerTrigger; $('#timer-options').classList.toggle('hidden', !settings.timerEnabled);
}
$('#settings-form').addEventListener('submit', async event => {
  event.preventDefault(); const modal = $('#settings-modal'); modal.classList.add('saving');
  try {
    await api('/api/action', { type: 'settings', settings: { deck: $('#deck-setting').value, customDeck: $('#custom-deck').value, sliderMax: Number($('#slider-max-setting').value), sliderCurve: $('#slider-curve-setting').value, sliderLabels: $('#slider-labels-setting').value, statistic: $('#stat-setting').value, revealAll: $('#reveal-all-setting').checked, timerEnabled: $('#timer-enabled-setting').checked, timerSeconds: Number($('#timer-seconds-setting').value), timerTrigger: $('#timer-trigger-setting').value } });
    modal.classList.add('hidden');
  } catch (error) { toast(error.message); }
  finally { modal.classList.remove('saving'); }
});
$('#theme-toggle').addEventListener('click', () => setTheme(app.theme === 'dark' ? 'light' : 'dark'));

async function resumeRoom() {
  const saved = app.roomId && sessionStorage.getItem(`point:${app.roomId}`);
  if (!saved) return showWelcome();
  app.token = saved;
  try {
    const state = await api('/api/state?version=-1', null, 'GET');
    showRoom(); render(state);
  } catch {
    sessionStorage.removeItem(`point:${app.roomId}`); app.token = null; showWelcome();
  }
}
if (app.roomId) switchEntryMode('join');
resumeRoom();
