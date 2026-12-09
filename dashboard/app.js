'use strict';
/* Token Launch Radar dashboard. Reads window.RADAR from ../data.js (written by
   main.ts from the sealed snapshot). No network, no framework. */
const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (x) => x >= 1e9 ? '$' + (x / 1e9).toFixed(2) + 'B'
  : x >= 1e6 ? '$' + (x / 1e6).toFixed(1) + 'M'
  : x >= 1e3 ? '$' + (x / 1e3).toFixed(0) + 'k' : '$' + Math.round(x);
const pct = (x) => x === null ? '—' : (x >= 0 ? '+' : '') + x.toFixed(1) + '%';
const pctClass = (x) => x === null ? 'flat' : x > 0.05 ? 'up' : x < -0.05 ? 'down' : 'flat';
const bySlug = new Map(R.rows.map((r) => [r.slug, r]));
const maxImplied = Math.max(...R.rows.map((r) => r.implied_value_usd));
const state = { q: '', cat: '', chain: '', minTvl: 0, sort: 'implied', watchOnly: false, risingOnly: false, compare: [] };

/* ---------- header, stats, model ---------- */
$('meta').innerHTML =
  'Snapshot as of <strong>' + esc(R.asOf) + '</strong><br>' +
  esc(R.protocolCount) + ' protocols · watchlist floor ' + money(R.floorUsd) + '<br>' +
  'Source: DefiLlama, sealed at fetch';
const totalImplied = R.rows.reduce((a, r) => a + r.implied_value_usd, 0);
const watchRows = R.rows.filter((r) => r.watchlist);
const stats = [
  ['On the board', R.rows.length + ' protocols', 'whole watchlist (' + R.watchlistCount + ') + best below the floor'],
  ['Combined implied value', money(totalImplied), 'if every one launched against today’s record'],
  ['Watchlist implied', money(watchRows.reduce((a, r) => a + r.implied_value_usd, 0)), watchRows.length + ' protocols at or above ' + money(R.floorUsd) + ' TVL'],
  ['Global multiple', R.globalMultiple.toFixed(3) + '× TVL', 'median mcap/TVL of ' + R.tradedComps + ' traded protocols'],
  ['Pre-token candidates', R.candidateCount + ' of ' + R.protocolCount, 'record no token, not a wrapped/staked product'],
];
$('stats').innerHTML = stats.map((s) =>
  '<div class="stat"><div class="k">' + esc(s[0]) + '</div><div class="v">' + esc(s[1]) +
  '</div><div class="d">' + esc(s[2]) + '</div></div>').join('');

$('compTable').innerHTML = '<table><thead><tr><th>Category</th><th>Traded comps</th>' +
  '<th>Median mcap/TVL</th><th>Multiple used (shrunk)</th></tr></thead><tbody>' +
  R.comps.map((c) => '<tr><td>' + esc(c.category) + '</td><td>' + c.n + '</td><td>' +
    c.median.toFixed(3) + '×</td><td><strong>' + c.used.toFixed(3) + '×</strong></td></tr>').join('') +
  '</tbody></table><p class="fineprint">Categories with no traded comp use the global median ' +
  R.globalMultiple.toFixed(3) + '×. Protocols whose token already trades set the multiples; ' +
  'they are never ranked on the board.</p>';
$('modelToggle').addEventListener('click', () => {
  const el = $('compTable');
  el.hidden = !el.hidden;
  $('modelToggle').textContent = el.hidden ? 'Category multiples' : 'Hide multiples';
});

/* ---------- controls ---------- */
const fillSelect = (id, values, allLabel) => {
  $(id).innerHTML = '<option value="">' + allLabel + '</option>' +
    values.map((v) => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join('');
};
fillSelect('cat', [...new Set(R.rows.map((r) => r.category))].sort(), 'All categories');
const chainCounts = new Map();
for (const r of R.rows) for (const c of r.chains) chainCounts.set(c, (chainCounts.get(c) || 0) + 1);
fillSelect('chain', [...chainCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map((e) => e[0]), 'All chains');

const SORTS = {
  implied: (a, b) => b.implied_value_usd - a.implied_value_usd,
  score: (a, b) => b.score - a.score || a.rank - b.rank,
  tvl: (a, b) => b.tvl_usd - a.tvl_usd,
  growth: (a, b) => (b.change_7d ?? -Infinity) - (a.change_7d ?? -Infinity),
  age: (a, b) => (b.age_months ?? -1) - (a.age_months ?? -1),
  multiple: (a, b) => b.multiple - a.multiple || a.rank - b.rank,
};
function visibleRows() {
  const q = state.q.trim().toLowerCase();
  return R.rows.filter((r) =>
    (!q || (r.name + ' ' + r.slug + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().includes(q)) &&
    (!state.cat || r.category === state.cat) &&
    (!state.chain || r.chains.includes(state.chain)) &&
    r.tvl_usd >= state.minTvl &&
    (!state.watchOnly || r.watchlist) &&
    (!state.risingOnly || (r.change_7d !== null && r.change_7d > 0))
  ).sort(SORTS[state.sort]);
}
const ring = (score) => {
  const deg = Math.round(score * 3.6);
  const col = score >= 70 ? 'var(--accent)' : score >= 50 ? 'var(--blue)' : 'var(--accent2)';
  return '<span class="ring" style="background:conic-gradient(' + col + ' ' + deg +
    'deg,var(--line) 0)"><span style="background:var(--panel);border-radius:50%;width:26px;height:26px;display:grid;place-items:center">' +
    score + '</span></span>';
};

function renderBoard() {
  const rows = visibleRows();
  $('boardCount').textContent = rows.length + ' of ' + R.rows.length + ' protocols' +
    (state.watchOnly ? ' · watchlist only' : '') + (state.cat ? ' · ' + state.cat : '') +
    (state.chain ? ' · on ' + state.chain : '');
  $('boardTitle').textContent = state.cat || state.chain || state.q || state.watchOnly || state.risingOnly
    ? 'Filtered board' : 'The board';
  $('empty').hidden = rows.length > 0;
  $('rows').innerHTML = rows.map((r) =>
    '<tr data-slug="' + esc(r.slug) + '"' + (r.rank <= 3 ? ' class="top3"' : '') + '>' +
    '<td class="rank">' + r.rank + '</td>' +
    '<td class="proto"><span class="name">' + esc(r.name) + '</span>' +
      (r.watchlist ? '<span class="tag watch">watchlist</span>' : '') +
      '<div class="sub2">' + esc(r.category) + ' · ' + esc(r.chains.slice(0, 3).join(', ')) +
      (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') +
      (r.age_months !== null ? ' · tracked ' + r.age_months + ' mo' : '') + '</div></td>' +
    '<td><span class="money">' + money(r.implied_value_usd) + '</span>' +
      '<div class="bar"><i style="width:' + Math.max(2, Math.round(100 * r.implied_value_usd / maxImplied)) + '%"></i></div></td>' +
    '<td class="num">' + money(r.tvl_usd) + '</td>' +
    '<td class="num ' + pctClass(r.change_7d) + '">' + pct(r.change_7d) + '</td>' +
    '<td class="num">' + r.multiple.toFixed(3) + '×</td>' +
    '<td><span class="score">' + ring(r.score) + '</span></td>' +
    '<td class="farmcell">' + esc(r.capital.split(' ').slice(0, 2).join(' ')) + '<br>' +
      esc(r.time.split(',')[0]) + '</td>' +
    '<td><button class="pin' + (state.compare.includes(r.slug) ? ' on' : '') +
      '" data-pin="' + esc(r.slug) + '" type="button">' +
      (state.compare.includes(r.slug) ? 'Pinned' : 'Compare') + '</button></td></tr>'
  ).join('');
}

/* ---------- side panels ---------- */
function renderSide() {
  const byCat = new Map();
  for (const r of R.rows) byCat.set(r.category, (byCat.get(r.category) || 0) + r.implied_value_usd);
  const cats = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 9);
  const max = cats[0][1];
  $('catChart').innerHTML = cats.map(([c, v]) =>
    '<div class="catbar"><span>' + esc(c) + '</span><span class="track"><i style="width:' +
    Math.max(2, Math.round(100 * v / max)) + '%"></i></span><span class="amt">' + money(v) + '</span></div>').join('');
  const mini = (rows, fmt) => rows.map((r) =>
    '<li data-slug="' + esc(r.slug) + '"><span class="n">#' + r.rank + ' ' + esc(r.name) +
    '</span><span class="x">' + fmt(r) + '</span></li>').join('');
  $('risers').innerHTML = mini(
    [...R.rows].filter((r) => r.change_7d !== null && r.change_7d < 200 && r.tvl_usd >= 20000000)
      .sort((a, b) => b.change_7d - a.change_7d).slice(0, 6),
    (r) => '<span class="up">' + pct(r.change_7d) + '</span> · ' + money(r.implied_value_usd));
  $('oldest').innerHTML = mini(
    [...R.rows].filter((r) => r.age_months !== null).sort((a, b) => b.age_months - a.age_months).slice(0, 6),
    (r) => r.age_months + ' mo · ' + money(r.implied_value_usd));
}
function renderCompare() {
  const rows = state.compare.map((s) => bySlug.get(s)).filter(Boolean);
  $('comparePanel').hidden = rows.length === 0;
  if (!rows.length) return;
  const line = (label, fmt) => '<tr><td>' + label + '</td>' + rows.map((r) => '<td>' + fmt(r) + '</td>').join('') + '</tr>';
  $('compare').innerHTML = '<table><tr><th></th>' + rows.map((r) => '<th>' + esc(r.name) + '</th>').join('') + '</tr>' +
    line('Rank', (r) => '#' + r.rank) + line('Implied', (r) => money(r.implied_value_usd)) +
    line('TVL', (r) => money(r.tvl_usd)) + line('7d', (r) => pct(r.change_7d)) +
    line('Multiple', (r) => r.multiple.toFixed(3) + '×') + line('Radar', (r) => r.score) +
    line('Capital', (r) => esc(r.capital)) + '</table>';
}

/* ---------- detail drawer ---------- */
function openDetail(slug) {
  const r = bySlug.get(slug);
  if (!r) return;
  $('detail').innerHTML =
    '<div class="rankline">RANK #' + r.rank + ' OF ' + R.rows.length +
      (r.watchlist ? ' · WATCHLIST' : ' · BELOW THE FLOOR, ON THE RADAR') + '</div>' +
    '<h2>' + esc(r.name) + '</h2>' +
    '<p class="catline">' + esc(r.category) + ' · records no token in the snapshot · slug ' + esc(r.slug) + '</p>' +
    '<div class="bigvalue">' + money(r.implied_value_usd) +
      '<small>Implied launch value if the record stayed as it is</small></div>' +
    '<div class="chips"><span class="chip">Farm capital <strong>' + esc(r.capital) + '</strong></span>' +
      '<span class="chip">Time <strong>' + esc(r.time) + '</strong></span>' +
      '<span class="chip">Radar score <strong>' + r.score + '/100</strong></span></div>' +
    '<div class="kv">' +
      '<div><div class="k">TVL</div><div class="v">' + money(r.tvl_usd) + '</div></div>' +
      '<div><div class="k">7-day TVL change</div><div class="v ' + pctClass(r.change_7d) + '">' + pct(r.change_7d) + '</div></div>' +
      '<div><div class="k">Category multiple</div><div class="v">' + r.multiple.toFixed(3) + '× (' + r.comp_n + ' traded comps)</div></div>' +
      '<div><div class="k">Tracked since</div><div class="v">' + (r.listed_at ? esc(r.listed_at) + ' · ' + r.age_months + ' months' : 'unreported') + '</div></div>' +
      '<div><div class="k">Capture / growth / maturity / breadth</div><div class="v">' +
        r.capture_factor.toFixed(2) + ' / ' + r.growth_factor.toFixed(2) + ' / ' +
        r.maturity_factor.toFixed(2) + ' / ' + r.breadth_factor.toFixed(2) + '</div></div>' +
      '<div><div class="k">Chains</div><div class="v">' + r.chains.length + '</div></div>' +
    '</div>' +
    '<p class="chainlist">' + esc(r.chains.join(' · ')) + '</p>' +
    '<h3>Why this value</h3><ul class="why">' +
      r.why.map((w) => '<li>' + esc(w) + '</li>').join('') + '</ul>' +
    '<h3>Farm plan</h3><ol class="steps">' +
      r.farm_steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' +
    '<p class="fineprint">Costs and times are planning estimates, not quotes. Verify ' + esc(r.name) +
      ' from its official channels, test withdrawals with a small amount, and never farm with money you cannot lock up.</p>';
  $('drawer').hidden = false;
  $('backdrop').hidden = false;
  $('drawer').scrollTop = 0;
}
function closeDetail() { $('drawer').hidden = true; $('backdrop').hidden = true; }
$('closeDrawer').addEventListener('click', closeDetail);
$('backdrop').addEventListener('click', closeDetail);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDetail(); });

/* ---------- wiring ---------- */
$('q').addEventListener('input', (e) => { state.q = e.target.value; renderBoard(); });
$('cat').addEventListener('change', (e) => { state.cat = e.target.value; renderBoard(); });
$('chain').addEventListener('change', (e) => { state.chain = e.target.value; renderBoard(); });
$('minTvl').addEventListener('change', (e) => { state.minTvl = Number(e.target.value); renderBoard(); });
$('sort').addEventListener('change', (e) => { state.sort = e.target.value; renderBoard(); });
$('watchOnly').addEventListener('change', (e) => { state.watchOnly = e.target.checked; renderBoard(); });
$('risingOnly').addEventListener('change', (e) => { state.risingOnly = e.target.checked; renderBoard(); });
$('reset').addEventListener('click', () => {
  Object.assign(state, { q: '', cat: '', chain: '', minTvl: 0, sort: 'implied', watchOnly: false, risingOnly: false });
  $('q').value = ''; $('cat').value = ''; $('chain').value = ''; $('minTvl').value = '0';
  $('sort').value = 'implied'; $('watchOnly').checked = false; $('risingOnly').checked = false;
  renderBoard();
});
document.querySelectorAll('#board th[data-sort]').forEach((th) =>
  th.addEventListener('click', () => { state.sort = th.dataset.sort; $('sort').value = state.sort; renderBoard(); }));
document.addEventListener('click', (e) => {
  const pin = e.target.closest('[data-pin]');
  if (pin) {
    const slug = pin.dataset.pin;
    state.compare = state.compare.includes(slug)
      ? state.compare.filter((s) => s !== slug)
      : [...state.compare.slice(-2), slug];
    renderBoard(); renderCompare();
    return;
  }
  const row = e.target.closest('[data-slug]');
  if (row) openDetail(row.dataset.slug);
});
$('clearCompare').addEventListener('click', () => { state.compare = []; renderBoard(); renderCompare(); });
$('footSource').textContent = 'Data: ' + R.source + ' · watchlist floor ' + money(R.floorUsd) +
  ' · ' + R.rows.length + ' ranked of ' + R.candidateCount + ' pre-token candidates.';

/* Deep links for screenshots and sharing a view: ?detail=<slug>&cat=<category>&watch=1&sort=score */
const params = new URLSearchParams(location.search);
if (params.get('cat')) { state.cat = params.get('cat'); $('cat').value = state.cat; }
if (params.get('chain')) { state.chain = params.get('chain'); $('chain').value = state.chain; }
if (params.get('q')) { state.q = params.get('q'); $('q').value = state.q; }
if (params.get('sort') && SORTS[params.get('sort')]) { state.sort = params.get('sort'); $('sort').value = state.sort; }
if (params.get('watch') === '1') { state.watchOnly = true; $('watchOnly').checked = true; }
if (params.get('rising') === '1') { state.risingOnly = true; $('risingOnly').checked = true; }
renderBoard();
renderSide();
renderCompare();
if (params.get('detail')) openDetail(params.get('detail'));
