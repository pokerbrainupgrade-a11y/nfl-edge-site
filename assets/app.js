/* NFL Edge — desktop Command Center + phone Companion (UI sprint 2026-10-10, Asana 1219380564320263).
   Plain JS, hash routing, renders from data/*.json only (D2: read-only; nothing here computes a tag, a rank, an edge,
   a weight or an angle status; see docs/ui/field_map.md for every path read).
   Routes: #/week[/<id>[/<game_id>]] | #/slate[/<id>] | #/angles | #/ledger | #/system[/<section>] | #/props (SPRINT 2026-10-11c P4: read-only board from data/props.json) | #/parlays (SPRINT 2026-11-29: read-only slips from data/parlays.json; SPRINT 2026-11-29b: the Same Game section from data/sgp.json) | #/results (SPRINT 2026-11-29c: every suggestion graded, from data/results.json)
   Old links keep rendering: #/dashboard -> #/week, #/weeks[/<id>[/<game>]] -> #/week/..., #/appendix[/<s>] -> #/system/<s>. */
(function () {
  'use strict';

  const TZ = 'America/Phoenix';
  const STALE_SCAN_DAYS = 8;
  const BETTORS = ['Q', 'Mike', 'Marques'];
  const LANES = ['BET', 'POSSIBLE BET', 'NO BET'];
  const TAG_CLASS = { 'BET': 'bet', 'POSSIBLE BET': 'possible', 'NO BET': 'nobet' };
  const state = { manifest: null, angles: null, shadow: null, clv: null, weeks: {}, viewWeek: null,
                  filter: 'all', nobetOpen: false, sort: 'rank', view: null, weekId: null, failed: {},
                  rendered: null, evidence: null, scrollBefore: 0 };   // rendered = {view, id}: the main canvas in place; evidence = open game id
  const $main = document.getElementById('main');
  const $sel = document.getElementById('wk-sel');
  const $asof = document.getElementById('asof');
  const $chip = document.getElementById('scan-chip');
  const $srcs = document.getElementById('srcs');

  // ------------------------------------------------------------ helpers
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function parts(iso) {
    if (!iso) return null;
    const d = new Date(iso);
    if (isNaN(d)) return null;
    const p = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
    const g = (t) => (p.find((x) => x.type === t) || {}).value || '';
    return { day: g('weekday'), date: g('year') + '-' + g('month') + '-' + g('day'), time: g('hour') + ':' + g('minute'), ms: d.getTime() };
  }
  const tsFull = (iso) => { const p = parts(iso); return p ? p.date + ' ' + p.time + ' MST' : 'Timestamp unavailable'; };
  const tsShort = (iso) => { const p = parts(iso); return p ? p.day + ' ' + p.time + ' MST' : 'Timestamp unavailable'; };
  const kick = (iso) => { const p = parts(iso); return p ? p.day + ' ' + p.date + ' · ' + p.time + ' MST' : 'Kickoff unavailable'; };
  const kickDay = (iso) => { const p = parts(iso); return p ? p.day + ' ' + p.date : 'Kickoff unavailable'; };
  const ageHours = (iso) => { const p = parts(iso); return p ? (Date.now() - p.ms) / 36e5 : null; };
  // HIT-3 fresh (2026-12-13, Asana 1221449750644292): every ticket and props row says how old its prices are, as of the moment
  // the page is read; a ticket file whose prices passed references/freshness_rule.yaml's limit shows the reason, never the ticket.
  const FRESH_MAX_AGE_H = 24;   // the rule's max_price_age_hours, for a file written before meta.fresh existed
  const ageWords = (h) => { if (h == null) return 'age unknown'; const n = Math.max(0, Math.floor(h)); return n === 0 ? 'under an hour old' : n + ' hour' + (n === 1 ? '' : 's') + ' old'; };
  const priceAge = (iso) => { const p = parts(iso); return p ? 'Prices from ' + p.day + ' ' + p.time + ', ' + ageWords(ageHours(iso)) : 'Price time unknown'; };
  const ageLine = (iso, cls) => '<div class="page small muted' + (cls ? ' ' + cls : '') + '">' + esc(priceAge(iso)) + '</div>';
  const freshLimit = (m) => (m && m.fresh && m.fresh.max_price_age_hours) || FRESH_MAX_AGE_H;
  const tooOld = (m) => { const h = ageHours(m && m.pull_at); return h == null || h > freshLimit(m); };
  const staleWhy = (m) => { const p = parts(m && m.pull_at); return p ? 'No ticket: prices are from ' + p.day + ' ' + p.time + ', too old to trust.' : 'No ticket: the time these prices were taken is unknown.'; };
  function staleBox(m, id, what) {
    const h = ageHours(m.pull_at), f = m.fresh || {};
    return '<div class="empty" id="' + id + '"><b>' + esc(staleWhy(m)) + '</b>' + esc(priceAge(m.pull_at) + (h != null && h > freshLimit(m) ? ' now' : '') + '; ' + what + ' are built only from prices up to ' + freshLimit(m) + ' hours old' +
      (f.max_hours_before_kickoff ? ', taken within ' + f.max_hours_before_kickoff + ' hours of the game' : '') + '. New ones come with the next publish after a fresh price pull.') + '</div>';
  }
  const signed = (v, digits) => v == null || isNaN(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(Number(v)).toFixed(digits == null ? 1 : digits).replace(/\.0+$/, '');
  const price = (v) => v == null ? '—' : (v > 0 ? '+' : '−') + Math.abs(Number(v));
  const pct = (v) => v == null ? '—' : Number(v).toFixed(1) + '%';
  const score = (v) => v == null ? '—' : (Number(v) === 0 ? '0' : Number(v).toFixed(2).replace(/\.?0+$/, ''));   // strength score, no unit
  const lineText = (market, side, line) => line == null || !side ? '—' : (market === 'spread' ? side + ' ' + signed(line) : side + ' ' + line);
  const tagHtml = (tag) => tag ? '<span class="tag ' + (TAG_CLASS[tag] || 'unknown') + '">' + esc(tag) + '</span>' : '<span class="tag unknown">Not classified</span>';
  const pill = (cls, text) => '<span class="pill ' + esc(cls) + '">' + esc(text || cls) + '</span>';
  const chip = (cls, text) => '<span class="chip ' + esc(cls) + '">' + esc(text) + '</span>';
  // reskin 2026-10-13: machine identifiers (off_thursday) display as readable labels (Off Thursday); the original stays in title=
  const label = (s) => esc(String(s == null ? '' : s).replace(/_/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase()));
  const named = (s, cls) => '<span class="' + esc(cls || 'nm') + '" title="' + esc(s) + '">' + label(s) + '</span>';
  const bookTile = (b) => { const t = String(b || '').replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).map((x) => x[0]).join('').slice(0, 2).toUpperCase() || '?'; return '<span class="bk" aria-hidden="true">' + esc(t) + '</span>'; };
  function fetchJSON(path) {
    return fetch(path + (path.indexOf('?') < 0 ? '?' : '&') + 'v=' + Math.floor(Date.now() / 60000), { cache: 'no-store' }).then((r) => {
      if (!r.ok) throw new Error(path + ' -> HTTP ' + r.status);
      return r.json();
    });
  }
  const ICON = {
    check: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>',
    bolt: '<svg viewBox="0 0 24 24"><path d="M13 3L5 14h6l-1 7 9-11h-6z"/></svg>',
    eye: '<svg viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    db: '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></svg>',
    target: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/></svg>',
    chev: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    chart: '<svg viewBox="0 0 24 24"><path d="M4 19V5M4 19h16M8 15l4-5 3 3 5-7"/></svg>',
    archive: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v10a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V9M10 13h4"/></svg>',
    shield: '<svg viewBox="0 0 24 24"><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/></svg>',
    shieldx: '<svg viewBox="0 0 24 24"><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M12 8v5M12 16h.01"/></svg>',
    list: '<svg viewBox="0 0 24 24"><path d="M4 7h3M4 12h3M4 17h3M10 7h10M10 12h10M10 17h10"/></svg>'
  };

  // ------------------------------------------------------------ data access
  function weekEntry(id) { return (state.manifest.weeks || []).find((w) => w.id === id) || null; }
  function latestId() { return state.manifest && state.manifest.latest_week; }
  function loadWeek(id) {
    if (state.weeks[id]) return Promise.resolve(state.weeks[id]);
    const entry = weekEntry(id);
    if (!entry) return Promise.reject(new Error('No scan on file for ' + id));
    return fetchJSON('data/' + entry.file).then((d) => { state.weeks[id] = d; return d; });
  }
  const cardFor = (w, gid) => (w.bet_cards || []).find((c) => c.game_id === gid) || null;
  const gameById = (w, gid) => (w.games || []).find((g) => g.game_id === gid) || null;
  const lanes = (w) => (w.counts && w.counts.lanes) || null;
  const byRank = (a, b) => ((a.tag_rank == null ? 1e9 : a.tag_rank) - (b.tag_rank == null ? 1e9 : b.tag_rank)) || String(a.kickoff_phoenix).localeCompare(String(b.kickoff_phoenix));
  const byKick = (a, b) => String(a.kickoff_phoenix).localeCompare(String(b.kickoff_phoenix)) || byRank(a, b);
  function shop(g) { const m = g[g.tag_market || 'spread']; return m && m.number_to_shop ? m.number_to_shop : null; }
  function allPlayed(w) { return (w.games || []).length > 0 && (w.games || []).every((g) => { const p = parts(g.kickoff_phoenix); return p && p.ms < Date.now(); }); }

  // ------------------------------------------------------------ freshness (H6: scan time, odds time, verification are separate)
  function oddsState(w) {
    const lp = w.odds_pull || {};
    if (!lp.succeeded) return { cls: 'bad', word: 'Failed', detail: lp.detail || 'odds capture failed or missing' };
    const limit = (w.rules || {}).stale_after_hours;
    const age = ageHours(lp.fetched_at);
    if (lp.stale) return { cls: 'warn', word: 'Stale', detail: lp.detail || 'stale at scan time' };
    if (limit != null && age != null && age > limit && !allPlayed(w)) return { cls: 'warn', word: 'Stale', detail: 'captured ' + Math.floor(age) + ' h ago, past the ' + limit + ' h window' };
    if (allPlayed(w)) return { cls: 'archive', word: 'Captured', detail: lp.detail || 'captured odds from the saved scan' };
    return { cls: 'ok', word: 'Current', detail: lp.detail || '' };
  }
  function scanState(w) {
    if (!w) return { cls: 'bad', word: 'Missing', detail: 'Latest weekly scan unavailable' };
    const age = ageHours(w.generated_at);
    if (age != null && age > STALE_SCAN_DAYS * 24 && !allPlayed(w)) return { cls: 'warn', word: 'Stale', detail: 'scan is ' + Math.floor(age / 24) + ' days old' };
    if (allPlayed(w)) return { cls: 'archive', word: 'Saved', detail: 'saved scan ' + tsFull(w.generated_at) };
    return { cls: 'ok', word: 'Current', detail: 'scan ' + tsFull(w.generated_at) };
  }
  function verifyState(w) {
    const wr = w.week_resolution;
    if (!wr) return { cls: 'neutral', word: 'Not recorded', detail: 'Week verification not recorded for this scan' };
    if (wr.flag) return { cls: 'warn', word: 'Unverified', detail: wr.flag + ': ' + (wr.detail || '') };
    return { cls: 'ok', word: 'Verified', detail: wr.detail || '' };
  }
  // H8 severity: source failure > stale / unverified > a positive suggestion. One banner block, worst first.
  function banners(w) {
    const out = [];
    if (!w) return '<div class="banner bad" id="banner-missing"><b>Latest weekly scan unavailable.</b> No week file could be read. Nothing is suggested.</div>';
    if (!(w.games || []).length) out.push('<div class="banner bad"><b>Latest weekly scan unavailable.</b> The scan for ' + esc(w.id) + ' holds no games. Nothing is suggested.</div>');
    const os = oddsState(w);
    if (os.cls === 'bad') out.push('<div class="banner bad" id="banner-odds"><b>Odds capture failed.</b> ' + esc(os.detail) + '. Prices below are not current; nothing to shop.</div>');
    else if (os.cls === 'warn') out.push('<div class="banner warn" id="banner-odds"><b>Odds last captured ' + esc(tsShort((w.odds_pull || {}).fetched_at)) + '</b> (' + esc(os.detail) + ') — check the sportsbook before recording a bet.</div>');
    const vs = verifyState(w);
    if (vs.cls === 'warn') out.push('<div class="banner warn" id="banner-week"><b>' + esc(w.week_resolution.flag) + '.</b> ' + esc(w.week_resolution.detail || '') + '</div>');
    if (allPlayed(w)) out.push('<div class="banner hist" id="banner-hist">' + ICON.archive + '<span><b>Historical week.</b> Every kickoff in ' + esc(w.id) + ' has passed. What follows is the latest saved scan and its captured odds, not current live data.</span></div>');
    return out.join('');
  }

  // ------------------------------------------------------------ chrome: week selector, as-of, chip, sidebar sources
  function renderChrome(w) {
    const weeks = state.manifest.weeks || [];
    $sel.innerHTML = weeks.map((e) => '<option value="' + esc(e.id) + '"' + (w && e.id === w.id ? ' selected' : '') + '>' + esc(e.season) + ' · Week ' + esc(e.week) +
      (e.counts && e.counts.lanes ? ' · BET ' + esc(e.counts.lanes['BET']) : '') + '</option>').join('');
    if (!weeks.length) $sel.innerHTML = '<option>No scan on file</option>';
    $asof.textContent = w ? 'Data as of ' + tsFull(w.generated_at) : 'No scan on file';
    const ss = scanState(w);
    $chip.className = 'chip ' + ss.cls; $chip.textContent = 'Scan ' + ss.word.toLowerCase();
    const os = w ? oddsState(w) : { cls: 'bad', word: 'Missing' };
    const scanT = w ? tsShort(w.generated_at) : '—';
    const oddsT = w ? tsShort((w.odds_pull || {}).fetched_at) : '—';
    const led = state.clv ? { cls: 'ok', word: 'Connected', t: tsShort(state.clv.generated_at) } : { cls: 'neutral', word: 'Not connected', t: 'no export yet' };
    $srcs.innerHTML = '<div class="tiny">Data sources</div>' +
      '<div class="src"><span class="k">Scanner</span>' + chip(ss.cls, ss.word) + '<span class="t">Last run ' + esc(scanT) + '</span></div>' +
      '<div class="src"><span class="k">Odds feed</span>' + chip(os.cls, os.word) + '<span class="t">Last capture ' + esc(oddsT) + '</span></div>' +
      '<div class="src"><span class="k">Ledger</span>' + chip(led.cls, led.word) + '<span class="t">' + esc(led.t) + '</span></div>';
  }
  function setNav(name) {
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.getAttribute('data-nav') === name));
  }
  $sel.addEventListener('change', () => { if ($sel.value) location.hash = '#/' + (state.view === 'slate' ? 'slate' : 'week') + '/' + $sel.value; });
  // H5.3: on the phone the header chip opens a sheet with the scanner / odds / ledger capture times (the sidebar block)
  const $sheet = document.getElementById('status-sheet');
  $chip.addEventListener('click', () => {
    if (!$sheet) return;
    if (!$sheet.hidden) { $sheet.hidden = true; return; }
    $sheet.innerHTML = '<div class="tiny">Data sources · all times America/Phoenix (MST)</div>' + $srcs.innerHTML.replace('<div class="tiny">Data sources</div>', '') +
      '<div class="small sec" style="margin-top:6px">Data as of ' + esc($asof.textContent.replace(/^Data as of /, '')) + '</div><button type="button" class="btn" id="sheet-close">Close</button>';
    $sheet.hidden = false;
    document.getElementById('sheet-close').addEventListener('click', () => { $sheet.hidden = true; });
  });

  // ------------------------------------------------------------ shared pieces
  function headRow(w, title, ctl) {
    const hist = allPlayed(w), vs = verifyState(w), books = (w.books || []).join(', ');
    // SESSION 10-24 Lane C C2 (Asana 1219855073629866): one subline, " · " separated, reading "Scan <time> · Odds <time>" as the UI
    // sprint specified (L2); the reskin's flex row of "Captured odds" spans (5ca8837, unrecorded) had no .subl and no separators.
    const meta = ['<span>NFL ' + esc(w.season) + ' regular season</span>',
      '<span>' + ICON.clock + (hist ? 'Saved scan ' : 'Scan ') + '<span class="num">' + esc(tsFull(w.generated_at)) + '</span></span>',
      '<span>' + ICON.clock + 'Odds <span class="num">' + esc(tsFull((w.odds_pull || {}).fetched_at)) + '</span></span>',
      '<span class="' + (vs.cls === 'ok' ? 'v-ok' : 'v-warn') + '">' + (vs.cls === 'ok' ? ICON.shield : ICON.shieldx) + 'Week ' + esc(vs.word.toLowerCase()) + '</span>'];
    if (books) meta.push('<span>' + esc(books) + '</span>');
    return '<div class="head"><div><h1>' + esc(title) + (hist ? ' <span class="apill">' + ICON.archive + 'Archived · Week ' + esc(w.week) + '</span>' : '') + '</h1>' +
      '<div class="subl meta">' + meta.join(' · ') + '</div></div>' + (ctl ? '<div class="ctl">' + ctl + '</div>' : '') + '</div>';
  }
  function suggestion(w, g) {
    // the scanner's own words only: the bet card for BET / POSSIBLE BET rows; NO BET rows have no card
    const c = cardFor(w, g.game_id);
    // C2 (L7): a card with no posted number (4.6 S2, line_no_number) has bet null; its own THE LINE sentence is the text
    if (c) return { text: c.bet != null ? c.bet : (((c.lines || []).find((ln) => ln.label === 'THE LINE') || {}).text || 'No number posted yet'), price: c.price, book: c.book, card: c, q: c.market + ' · ' + c.place_label, mk: c.market };
    if (g.tag === 'NO BET') return { text: 'No suggested wager', price: null, book: null, card: null, q: g.tag_reason || '' };
    return { text: 'No recommendation recorded', price: null, book: null, card: null, q: w.bet_cards ? '' : 'this scan predates bet cards' };
  }
  function offerHtml(w, g) {
    const n = shop(g);
    if (!n) return '<span class="muted">Price unavailable</span>';
    const mk = g.tag_market || 'spread', m = g[mk] || {};
    return '<div class="price">' + esc(lineText(mk, m.lean_side, n.line)) + ' <span class="pr">' + esc(price(n.price)) + '</span></div><div class="q bq">' + bookTile(n.book) + esc(n.book) + '<span class="cap">' + ICON.clock + esc(tsShort((w.odds_pull || {}).fetched_at)) + '</span></div>';
  }
  function angleCell(g) {
    const f = g.angles_fired || [];
    if (!f.length) return '<span class="muted">No angle fired</span>';
    const cnt = f.filter((a) => a.tier === 'survivor').length;
    const more = f.length - 1;
    return named(f[0].name, 'n1') + ' ' + pill(f[0].tier) + (more > 0 ? '<div class="q evc"><span class="evchip">' + more + ' more angle' + (more === 1 ? '' : 's') + '</span>' + (cnt ? '<span class="evchip surv">' + cnt + ' survivor</span>' : '') + '</div>' : '');
  }
  function coverage(w) {
    const wr = w.week_resolution || null;
    const scanned = (w.counts || {}).games;
    if (!wr || wr.slate_games == null) return { value: '—', sub: 'Coverage unavailable · ' + (scanned != null ? scanned + ' games scanned' : 'scan count unavailable') };
    return { value: scanned + ' / ' + wr.slate_games, sub: 'scanned / on the odds board · ' + wr.matched + ' matched to the schedule' };
  }
  function clvTile() {
    const c = state.clv && state.clv.all;
    if (!c) return { value: '—', sub: 'No system-sourced bets logged · CLV appears once real bets are graded', cls: '' };   // C2 (L8)
    return { value: signed(c.mean_clv_prob, 4), sub: 'mean CLV (probability) · n ' + c.graded + ' graded of ' + c.bets + ' real bets', cls: '' };
  }

  // ------------------------------------------------------------ view: Command Center (#/week)
  function viewWeek(id, gameId) {
    setNav('week');
    const target = id || latestId();
    if (!target) { renderChrome(null); $main.innerHTML = banners(null); announce('week', null); return; }
    loadWeek(target).then((w) => {
      renderChrome(w);
      const ln = lanes(w) || {};
      const cov = coverage(w), clv = clvTile();
      if (gameId) { const g = gameById(w, gameId); if (g && g.tag === 'NO BET' && state.filter === 'all') state.nobetOpen = true; }   // a deep link to a NO BET game shows its row
      let html = headRow(w, 'Week ' + w.week + ' — Command Center', '<span class="dsort">Ranked by the scanner (tag rank)</span>');
      html += banners(w);
      html += '<div class="kpis desk">' +
        '<div class="kpi bet" id="kpi-bet"><div class="k">BET</div><div class="v">' + esc(ln['BET'] != null ? ln['BET'] : '—') + '</div><div class="s">Qualified by the latest scan</div>' + ICON.target.replace('<svg', '<svg class="ic"') + '</div>' +
        '<div class="kpi possible" id="kpi-possible"><div class="k">POSSIBLE BET</div><div class="v">' + esc(ln['POSSIBLE BET'] != null ? ln['POSSIBLE BET'] : '—') + '</div><div class="s">Watch / conditional review</div>' + ICON.eye.replace('<svg', '<svg class="ic"') + '</div>' +
        '<div class="kpi quiet" id="kpi-cov"><div class="k">Slate coverage</div><div class="v">' + esc(cov.value) + '</div><div class="s">' + esc(cov.sub) + '</div>' + ICON.list.replace('<svg', '<svg class="ic"') + '</div>' +
        '<div class="kpi quiet" id="kpi-clv"><div class="k">Real-bet CLV</div><div class="v ' + esc(clv.cls) + '" id="kpi-clv-v">' + esc(clv.value) + '</div><div class="s">' + esc(clv.sub) + '</div>' + ICON.chart.replace('<svg', '<svg class="ic"') + '</div>' +
        '</div>';
      html += phoneFeed(w);   // S5: the phone Week feed (hidden on desktop by CSS; the desktop panels are hidden on the phone)
      html += '<div class="grid2 desk"><div class="col">' + oppsPanel(w) + '</div><div class="col">' + integrityPanel(w) + angleEvidencePanel(w) + '</div></div>';
      html += '<div class="grid2 lower desk"><div class="col">' + movementPanel(w) + '</div><div class="col">' + clvPanel() + '</div></div>';
      html += '<div class="desk">' + matrixPanel(w) + '</div>';
      $main.innerHTML = html;
      bindWeek(w);
      bindFeed(w);
      state.rendered = { view: 'week', id: w.id };
      window.scrollTo(0, state.keepScroll != null ? state.keepScroll : 0);
      state.keepScroll = null;
      announce('week', w);
      if (gameId) openEvidence(w, gameId);
    }).catch(fail);
  }
  // a filter, sort or NO BET toggle re-renders the canvas in place: same route, scroll kept
  function rerender() { state.keepScroll = window.scrollY; state.rendered = null; route(); }

  // ------------------------------------------------------------ S5: the phone Week feed (H5.2-H5.6, H5.10)
  // Same facts as the desktop table: tag, matchup, kickoff, the card's bet and price, the captured offer, the angle strip.
  function feedCard(w, g) {
    const s = suggestion(w, g), n = shop(g), os = oddsState(w), f = g.angles_fired || [];
    const href = '#/week/' + esc(w.id) + '/' + esc(g.game_id);
    if (g.tag === 'NO BET') {
      return '<div class="card fc thin" id="fc-' + esc(g.game_id) + '"><div class="l1">' + tagHtml(g.tag) + '<span class="small muted num">#' + esc(g.tag_rank != null ? g.tag_rank : '—') + '</span></div>' +
        '<div class="mu">' + esc(g.away) + ' @ ' + esc(g.home) + '</div><div class="ko">' + esc(kick(g.kickoff_phoenix)) + '</div>' +
        '<div class="off">No qualified play' + (g.tag_reason ? ' · ' + esc(g.tag_reason) : '') + '</div>' +
        '<a class="cta rev-link" href="' + href + '">Scanner reasons ›</a></div>';
    }
    let h = '<div class="card fc" id="fc-' + esc(g.game_id) + '"><div class="l1">' + tagHtml(g.tag) + '<span class="small muted num">#' + esc(g.tag_rank != null ? g.tag_rank : '—') + '</span></div>';
    h += '<div class="mu">' + esc(g.away) + ' @ ' + esc(g.home) + '</div><div class="ko">' + esc(kick(g.kickoff_phoenix)) + '</div>';
    h += '<div class="cap">Suggested market</div><div class="sug">' + esc(s.text) + (s.price != null ? ' <span class="muted">(' + esc(price(s.price)) + ')</span>' : '') + '</div>';
    if (s.card) h += '<div class="off">' + esc(s.card.market) + ' · ' + esc(s.card.place_label) + '</div>';
    if (n) h += '<div class="off">Best captured offer: <span class="num">' + esc(lineText(g.tag_market || 'spread', (g[g.tag_market || 'spread'] || {}).lean_side, n.line)) + ' (' + esc(price(n.price)) + ')</span> · ' + esc(n.book) + '</div>';
    else h += '<div class="off">Quote unavailable</div>';
    h += '<div class="off">Odds captured ' + esc(tsShort((w.odds_pull || {}).fetched_at)) + (os.cls === 'warn' || os.cls === 'bad' ? ' · ' + pill('stale', 'STALE — recheck before betting') : '') + '</div>';
    h += '<div class="ev">' + (f.length ? named(f[0].name, 'n1') + pill(f[0].tier) + (f.length > 1 ? '<span class="muted">+' + (f.length - 1) + ' more</span>' : '') : '<span class="muted">Evidence unavailable</span>') + '</div>';
    h += '<a class="cta rev-link" href="' + href + '">Review evidence ›</a></div>';
    return h;
  }
  function phoneFeed(w) {
    const ln = lanes(w) || {}, cov = coverage(w);
    const games = (w.games || []).slice().sort(byRank);
    const shown = games.filter((g) => state.filter === 'all' || g.tag === state.filter);
    let h = '<div class="feed" id="feed">';
    h += '<div class="chips"><div class="chipc bet" id="chip-bet"><div class="v">' + esc(ln['BET'] != null ? ln['BET'] : '—') + '</div><div class="k">BET</div></div>' +
      '<div class="chipc possible" id="chip-possible"><div class="v">' + esc(ln['POSSIBLE BET'] != null ? ln['POSSIBLE BET'] : '—') + '</div><div class="k">POSSIBLE</div></div>' +
      '<div class="chipc cov" id="chip-cov"><div class="v">' + esc(cov.value) + '</div><div class="k">GAMES SCANNED</div></div></div>';
    h += '<div class="pills" id="pills">' + ['all'].concat(LANES).map((o) => '<button type="button" data-f="' + esc(o) + '" class="' + (state.filter === o ? 'on' : '') + '">' + esc(o === 'all' ? 'All' : o === 'POSSIBLE BET' ? 'POSSIBLE' : o) + '</button>').join('') + '</div>';
    h += '<div class="small muted" style="margin:-4px 0 10px">Sorted by scanner tag rank · ' + games.length + ' games</div>';
    if (!games.length) h += '<div class="empty"><b>No games in this scan.</b></div>';
    else if ((ln['BET'] || 0) === 0 && state.filter === 'all') h += '<div class="banner info" id="nobet-week-phone"><b>No BET suggestions this week.</b> A valid result of the scan.</div>';
    if (games.length && !shown.length) h += '<div class="empty">No game carries that tag this week.</div>';
    shown.forEach((g) => { h += feedCard(w, g); });
    return h + '</div>';
  }
  function bindFeed(w) {
    const pills = document.getElementById('pills');
    if (pills) pills.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { state.filter = b.getAttribute('data-f'); rerender(); }));
  }
  function oppsPanel(w) {
    const games = (w.games || []).slice().sort(state.sort === 'kick' ? byKick : byRank);
    const ln = lanes(w) || {};
    const shown = games.filter((g) => state.filter === 'all' ? g.tag !== 'NO BET' || state.nobetOpen : g.tag === state.filter);
    const nobet = games.filter((g) => g.tag === 'NO BET');
    const seg = ['all'].concat(LANES).map((o) => '<button type="button" data-f="' + esc(o) + '" class="' + (state.filter === o ? 'on' : '') + '">' + esc(o === 'all' ? 'All' : o === 'POSSIBLE BET' ? 'POSSIBLE' : o) + '</button>').join('');
    let h = '<div class="panel opps" id="opps"><div class="ph"><h2>' + ICON.target + 'Ranked Opportunities</h2><div class="ctl"><span class="seg" id="seg">' + seg + '</span><span class="gcount">' + games.length + ' games</span></div></div><div class="pb">';
    if (!games.length) { h += '<div class="empty"><b>No games in this scan.</b></div></div></div>'; return h; }
    if ((ln['BET'] || 0) === 0 && state.filter === 'all') h += '<div class="banner info" id="nobet-week"><b>No BET suggestions this week.</b> A valid result of the scan: POSSIBLE BET and NO BET games are listed below.</div>';
    h += '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Matchup</th><th>Status</th><th>Suggested market</th><th>Angle evidence</th><th class="num">Captured odds</th><th></th></tr></thead><tbody>';
    if (!shown.length) h += '<tr><td colspan="6"><div class="empty">No game carries that tag this week.</div></td></tr>';
    shown.forEach((g) => { h += oppRow(w, g); });
    h += '</tbody></table></div>';
    if (state.filter === 'all' && nobet.length) h += '<div class="nobet-sum"><span>' + (state.nobetOpen ? nobet.length + ' NO BET games shown above' : nobet.length + ' NO BET games — no qualified play') + '</span><button type="button" class="btn" id="nobet-toggle">' + (state.nobetOpen ? 'Hide NO BET games' : 'Show ' + nobet.length + ' NO BET games') + '</button></div>';
    h += '<div class="dsort" style="margin-top:8px">Order: ' + (state.sort === 'kick' ? 'display sort by kickoff (does not change a tag)' : "the scanner's tag rank") + ' · <a href="#" id="sort-toggle">' + (state.sort === 'kick' ? 'back to scanner order' : 'sort by kickoff') + '</a></div>';
    return h + '</div></div>';
  }
  function oppRow(w, g) {
    const s = suggestion(w, g);
    return '<tr class="row" id="g-' + esc(g.game_id) + '" data-game="' + esc(g.game_id) + '"><td><div class="mu">' + esc(g.away) + ' @ ' + esc(g.home) + '</div><div class="ko">' + esc(kick(g.kickoff_phoenix)) + '</div></td>' +
      '<td class="st">' + tagHtml(g.tag) + (g.tag_rank != null ? '<span class="rank num">#' + esc(g.tag_rank) + '</span>' : '') + '</td>' +
      '<td><div class="sug">' + esc(s.text) + (s.price != null ? ' <span class="muted">(' + esc(price(s.price)) + ')</span>' : '') + '</div><div class="q">' + esc(s.q) + '</div></td>' +   // C2 (L7): bet + price on the row as on the phone card; the reskin moved the price to the sub line
      '<td class="ang">' + angleCell(g) + '</td><td class="off">' + offerHtml(w, g) + '</td>' +
      '<td><a class="rev" href="#/week/' + esc(w.id) + '/' + esc(g.game_id) + '" aria-label="Review ' + esc(g.matchup) + '">' + ICON.chev + '</a></td></tr>';
  }
  function integrityPanel(w) {
    const ss = scanState(w), os = oddsState(w), vs = verifyState(w), cov = coverage(w);
    const led = state.clv ? { cls: 'ok', word: 'Connected', d: state.clv.all.bets + ' real bets · exported ' + tsShort(state.clv.generated_at) } : { cls: 'neutral', word: 'Not connected', d: 'No system-sourced bets logged' };
    const sh = state.shadow ? { cls: 'ok', word: 'Available', d: state.shadow.counts.rows + ' rows · ' + state.shadow.counts.settled + ' settled · graded ' + tsShort(state.shadow.generated_at) } : { cls: 'neutral', word: 'Not available', d: 'no shadow summary' };
    const wx = w.weather ? { cls: w.weather.status === 'ok' ? 'ok' : 'warn', word: w.weather.status === 'ok' ? 'Current' : w.weather.status, d: (w.weather.detail || '') + ' · ' + tsShort(w.weather.fetched_at) } : { cls: 'neutral', word: 'Not checked', d: 'no forecast in this scan' };
    return '<div class="panel compact" id="integrity"><div class="ph"><h2>' + ICON.db + 'Data Integrity</h2></div><div class="pb">' +
      '<div class="istat">' + chip(ss.cls, 'Scan ' + ss.word.toLowerCase()) + chip(os.cls, 'Odds ' + os.word.toLowerCase()) + chip(vs.cls, vs.word) + '</div>' +
      '<div class="tile"><div class="k">' + ICON.clock + 'Scanner run</div><div class="v num">' + esc(tsFull(w.generated_at)) + '</div><div class="d">' + esc(ss.word === 'Current' || ss.word === 'Saved' ? 'Completed · ' + (w.counts || {}).games + ' games tagged' : ss.detail) + '</div><div class="d">' + ICON.shieldx + 'Verification not connected (the 4-check gate is read by a human)</div></div>' +
      '<details class="disc idet"><summary>Details</summary><div class="rows">' +
      '<div class="row2"><span class="k">Weekly scanner</span>' + chip(ss.cls, ss.word) + '<span class="d">' + esc(ss.detail) + '</span></div>' +
      '<div class="row2"><span class="k">Odds capture</span>' + chip(os.cls, os.word) + '<span class="d">' + esc(tsFull((w.odds_pull || {}).fetched_at)) + (os.detail ? ' · ' + esc(os.detail) : '') + '</span></div>' +
      '<div class="row2"><span class="k">' + (vs.cls === 'ok' ? ICON.shield : ICON.shieldx) + 'Week verification</span>' + chip(vs.cls, vs.word) + '<span class="d">' + esc(vs.detail) + '</span></div>' +
      '<div class="row2"><span class="k">Game coverage</span>' + chip(cov.value === '—' ? 'neutral' : 'ok', cov.value === '—' ? 'Unknown' : cov.value) + '<span class="d">' + esc(cov.sub) + '</span></div>' +
      '<div class="row2"><span class="k">Weather fetch</span>' + chip(wx.cls, wx.word) + '<span class="d">' + esc(wx.d) + '</span></div>' +
      '<div class="row2"><span class="k">Real-bet ledger</span>' + chip(led.cls, led.word) + '<span class="d">' + esc(led.d) + '</span></div>' +
      '<div class="row2"><span class="k">Shadow ledger</span>' + chip(sh.cls, sh.word) + '<span class="d">' + esc(sh.d) + ' · zero stake, separate</span></div>' +
      '</div></details></div><div class="pfoot">Scheduled odds pulls: Tue / Thu / Sun mornings · Phoenix time. Next pull time is not exposed by the scheduler.</div></div>';
  }
  // S3: Angle Evidence (H4.8). Registry counts from angles.json; "fired this week" aggregated from games[].angles_fired.
  function angleEvidencePanel(w) {
    const lib = state.angles || {}, c = lib.counts || {};
    const fired = {};
    (w.games || []).forEach((g) => (g.angles_fired || []).forEach((a) => { fired[a.name] = fired[a.name] || { tier: a.tier, n: 0 }; fired[a.name].n += 1; }));
    const names = Object.keys(fired).sort((a, b) => fired[b].n - fired[a].n || a.localeCompare(b));
    const nGames = (w.games || []).length || 1;
    let h = '<div class="panel" id="angle-evidence"><div class="ph"><h2>' + ICON.target + 'Angle Evidence</h2><a class="btn" href="#/angles">Full registry</a></div><div class="pb">';
    h += '<div class="cnts"><div class="cnt"><div class="v">' + esc(c.survivor != null ? c.survivor : '—') + '</div><div class="k">SURVIVOR</div></div><div class="cnt"><div class="v">' + esc(c.watch != null ? c.watch : '—') + '</div><div class="k">WATCH</div></div><div class="cnt"><div class="v">' + esc(c.dead != null ? c.dead : '—') + '</div><div class="k">DEAD</div></div></div>';
    h += '<div class="tiny" style="margin:6px 0">Fired this week in the scan · games out of ' + esc(nGames) + '</div>';
    if (!names.length) h += '<div class="empty">No angle fired on any game this week.</div>';
    names.forEach((n) => {
      const f = fired[n], ticks = Array.from({ length: Math.min(nGames, 16) }, (_, i) => '<i class="' + (i < f.n ? 'on' : '') + '"></i>').join('');
      h += '<div class="arow">' + named(n, 'nm') + pill(f.tier) + '<span class="ticks" aria-hidden="true">' + ticks + '</span><span class="ct">' + esc(f.n) + '</span></div>';
    });
    const nw = w.not_wired || [];
    if (nw.length) h += '<div class="note small muted" style="margin-top:8px">Not wired this week: ' + nw.map((x) => label(x.name)).join(', ') + ' (forecast wind is shown for reading only).</div>';
    h += '<div class="note small muted" style="margin-top:6px">Registry: ' + esc((lib.harness_log || {}).distinct_expressions != null ? lib.harness_log.distinct_expressions + ' expressions tested over ' + lib.harness_log.runs + ' runs' : 'harness log unavailable') + '. More expressions tested does not strengthen any one of them.</div>';
    return h + '</div></div>';
  }
  // S3: Market Movement (H4.9). The data holds two dated points per market (open, latest): a dated snapshot table, never a curve.
  function stamp(s) {
    const m = /^(\d{4}-\d{2}-\d{2})_(\d{2})(\d{2})/.exec(String(s || ''));
    return m ? m[1] + ' ' + m[2] + ':' + m[3] + ' MST' : (s ? String(s) : 'Timestamp unavailable');
  }
  function movementTable(g) {
    const mv = g.movement || {};
    let h = '';
    ['spread', 'total'].forEach((mk) => {
      const f = mv[mk];
      if (!f || f.open == null || f.latest == null) { h += '<div class="small muted" style="margin:6px 0">' + esc(mk) + ': no snapshot history</div>'; return; }
      const fmt = (x) => mk === 'spread' ? signed(x) : String(x);
      h += '<div class="tiny" style="margin:8px 0 4px">' + esc(mk) + ' · ' + esc(mk === 'spread' ? f.side : 'the ' + f.side) + ' · ' + esc(f.snapshots) + ' snapshots</div>';
      h += '<table class="snap"><thead><tr><th>Captured</th><th>Line</th><th>Price</th><th>Books</th></tr></thead><tbody>' +
        '<tr><td>' + esc(stamp(f.open_at)) + ' <span class="muted">open</span></td><td>' + esc(fmt(f.open)) + '</td><td>' + esc(price(f.open_price)) + '</td><td>' + esc(f.open_books) + '</td></tr>' +
        '<tr><td>' + esc(stamp(f.latest_at)) + ' <span class="muted">latest</span></td><td>' + esc(fmt(f.latest)) + '</td><td>' + esc(price(f.latest_price)) + '</td><td>' + esc(f.latest_books) + '</td></tr></tbody></table>';
      h += '<div class="small sec" style="margin-top:4px">Move ' + esc(signed(f.move)) + (f.direction ? ' · ' + esc(f.direction) : '') + (f.key_crossed && f.key_crossed.length ? ' · key numbers crossed: ' + esc(f.key_crossed.join(', ')) : ' · no key number crossed') + '</div>';
    });
    return h;
  }
  function movementPanel(w) {
    const games = (w.games || []).slice().sort(byRank);
    if (!games.length) return '<div class="panel" id="movement"><div class="ph"><h2>' + ICON.chart + 'Market Movement</h2></div><div class="pb"><div class="empty">No games in this scan.</div></div></div>';
    const sel = gameById(w, state.moveGame) || games[0];
    state.moveGame = sel.game_id;
    return '<div class="panel" id="movement"><div class="ph"><h2>' + ICON.chart + 'Market Movement</h2><span class="sub">Captured snapshots — not a continuous feed</span></div><div class="pb">' +
      '<div class="ctl" style="margin-bottom:8px"><select id="move-sel" aria-label="Game" class="btn">' + games.map((g) => '<option value="' + esc(g.game_id) + '"' + (g.game_id === sel.game_id ? ' selected' : '') + '>' + esc(g.away + ' @ ' + g.home) + ' · ' + esc(g.tag || '') + '</option>').join('') + '</select>' +
      '<span class="small muted">consensus of the books in the pull (' + esc((w.books || []).join(', ')) + ')</span></div><div id="move-body">' + movementTable(sel) + '</div></div></div>';
  }
  // S3: CLV Performance (H4.10). Actual bets only; at n = 0 the designed empty state, never a chart of nothing.
  function clvPanel() {
    const c = state.clv;
    let h = '<div class="panel" id="clv-perf"><div class="ph"><h2>' + ICON.chart + 'CLV Performance</h2><span class="sub">Actual bets only</span></div><div class="pb">';
    if (!c || !c.all) return h + '<div class="empty" id="clv-empty"><div class="big">—</div><b>No system-sourced bets logged yet</b>CLV available after real bets are recorded and closing lines exist.<div class="axis" aria-hidden="true"></div></div></div></div>';
    const a = c.all;
    h += '<div class="cnts"><div class="cnt"><div class="v">' + esc(signed(a.mean_clv_prob, 4)) + '</div><div class="k">MEAN CLV (PROBABILITY)</div></div><div class="cnt"><div class="v">' + esc(a.graded) + '</div><div class="k">N GRADED</div></div><div class="cnt"><div class="v">' + esc(pct(a.beat_close_pct)) + '</div><div class="k">BEAT THE CLOSE</div></div></div>';
    h += '<div class="rows">' + Object.keys(c.by_bettor || {}).map((b) => { const x = c.by_bettor[b]; return '<div class="row2"><span class="k">' + esc(b) + '</span><span class="num">' + esc(signed(x.mean_clv_prob, 4)) + '</span><span class="d">' + esc(x.bets) + ' bets · ' + esc(x.graded) + ' graded · ' + esc(x.record) + '</span></div>'; }).join('') + '</div>';
    h += '<div class="note small muted" style="margin-top:8px">' + esc(c.source) + ' · season ' + esc(c.season) + ' · exported ' + esc(tsFull(c.generated_at)) + '</div>';
    return h + '</div></div>';
  }
  // S3: the full Weekly Game Matrix (H4.11): every game, NO BET included, grouped by actual kickoff slot.
  function slot(iso) {
    const p = parts(iso);
    if (!p) return 'Kickoff unavailable';
    const hour = Number(p.time.slice(0, 2));
    if (p.day === 'Sun') return hour < 12 ? 'Sunday Early' : hour < 16 ? 'Sunday Late' : 'Sunday Night';
    return { Thu: 'Thursday', Mon: 'Monday', Sat: 'Saturday', Fri: 'Friday', Tue: 'Tuesday', Wed: 'Wednesday' }[p.day] || p.day;
  }
  function matrixPanel(w) {
    const games = (w.games || []).slice().sort(byKick);
    let h = '<div class="panel" id="matrix"><div class="ph"><h2>' + ICON.clock + 'Complete Weekly Game Matrix</h2><span class="sub">' + games.length + ' games by kickoff · NO BET included · ' + esc(tsShort(w.generated_at)) + ' scan</span></div><div class="pb">';
    if (!games.length) return h + '<div class="empty"><b>No games in this scan.</b></div></div></div>';
    h += '<div class="tbl-wrap"><table class="tbl mxt"><thead><tr><th>Kickoff</th><th>Road at home</th><th>Scanner tag</th><th>Suggested market</th><th class="num">Angles fired</th><th>Line status</th><th></th></tr></thead><tbody>';
    let cur = null;
    games.forEach((g) => {
      const sl = slot(g.kickoff_phoenix);
      if (sl !== cur) { cur = sl; h += '<tr><td colspan="7" class="dayhead">' + esc(sl) + '</td></tr>'; }
      const s = suggestion(w, g), n = shop(g), os = oddsState(w);
      const ls = !n ? 'Price unavailable' : (os.cls === 'ok' || os.cls === 'archive' ? 'Captured ' + tsShort((w.odds_pull || {}).fetched_at) : os.word + ' · captured ' + tsShort((w.odds_pull || {}).fetched_at));
      h += '<tr id="mx-' + esc(g.game_id) + '"><td class="num">' + esc(kick(g.kickoff_phoenix)) + '</td><td><b>' + esc(g.away) + ' @ ' + esc(g.home) + '</b></td><td>' + tagHtml(g.tag) + '</td>' +
        '<td class="num">' + esc(s.text) + (s.price != null ? ' (' + esc(price(s.price)) + ')' : '') + '</td><td class="num">' + esc((g.angles_fired || []).length) + '</td><td class="small">' + esc(ls) + '</td>' +
        '<td><a class="rev" href="#/week/' + esc(w.id) + '/' + esc(g.game_id) + '" aria-label="Review ' + esc(g.matchup) + '">' + ICON.chev + '</a></td></tr>';
    });
    return h + '</tbody></table></div></div></div>';
  }
  function bindWeek(w) {
    const ms = document.getElementById('move-sel');
    if (ms) ms.addEventListener('change', () => { state.moveGame = ms.value; const g = gameById(w, ms.value); const body = document.getElementById('move-body'); if (g && body) body.innerHTML = movementTable(g); });
    const seg = document.getElementById('seg');
    if (seg) seg.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { state.filter = b.getAttribute('data-f'); rerender(); }));
    const nb = document.getElementById('nobet-toggle');
    if (nb) nb.addEventListener('click', () => { state.nobetOpen = !state.nobetOpen; rerender(); });
    const st = document.getElementById('sort-toggle');
    if (st) st.addEventListener('click', (ev) => { ev.preventDefault(); state.sort = state.sort === 'kick' ? 'rank' : 'kick'; rerender(); });
    document.querySelectorAll('.opps tr.row').forEach((tr) => tr.addEventListener('click', (ev) => {
      if (ev.target.closest('a')) return;
      location.hash = '#/week/' + w.id + '/' + tr.getAttribute('data-game');
    }));
  }

  // ------------------------------------------------------------ view: Weekly Slate (#/slate)
  function viewSlate(id, gameId) {
    setNav('slate');
    const target = id || latestId();
    if (!target) { renderChrome(null); $main.innerHTML = banners(null); announce('slate', null); return; }
    loadWeek(target).then((w) => {
      renderChrome(w);
      let html = headRow(w, 'Week ' + w.week + ' — Weekly Slate', '<span class="dsort">Every game by kickoff · ' + (w.games || []).length + ' games</span>');
      html += banners(w);
      const games = (w.games || []).slice().sort(byKick);
      let day = null;
      html += '<div class="panel" id="slate"><div class="ph"><h2>' + ICON.clock + 'All games</h2><span class="sub">grouped by kickoff day (America/Phoenix)</span></div><div class="pb">';
      if (!games.length) html += '<div class="empty"><b>No games in this scan.</b></div>';
      games.forEach((g) => {
        const d = kickDay(g.kickoff_phoenix);
        if (d !== day) { day = d; html += '<div class="dayhead">' + esc(d) + '</div>'; }
        const s = suggestion(w, g);
        html += '<div class="card" id="g-' + esc(g.game_id) + '"><div class="game-line"><h3>' + esc(g.away) + ' @ ' + esc(g.home) + '</h3><span class="small num sec">' + esc(kick(g.kickoff_phoenix)) + '</span>' + tagHtml(g.tag) +
          '<span class="small"><span class="num">' + esc(s.text) + (s.price != null ? ' (' + esc(price(s.price)) + ')' : '') + '</span></span>' +
          '<span class="small muted">' + esc((g.angles_fired || []).length) + ' angle' + ((g.angles_fired || []).length === 1 ? '' : 's') + ' fired</span>' +
          '<a class="btn rev-link" href="#/slate/' + esc(w.id) + '/' + esc(g.game_id) + '">Review</a></div></div>';
      });
      html += '</div></div>';
      $main.innerHTML = html;
      state.rendered = { view: 'slate', id: w.id };
      window.scrollTo(0, 0);
      announce('slate', w);
      if (gameId) openEvidence(w, gameId);
    }).catch(fail);
  }

  // ------------------------------------------------------------ S4: the evidence view. ONE content function (H4.6 drawer order,
  // H5.7 page order), two presentations: a right-side drawer over the canvas on desktop, a full-height page with Back on
  // the phone. Opening and closing never re-render the canvas, so the scroll position and the filter survive.
  const $drawer = document.getElementById('drawer');
  const $backdrop = document.getElementById('backdrop');
  function angleRows(list, against) {
    if (!list || !list.length) return '';
    return list.map((a) => {
      const win = a.windows || {};
      const wtv = score(a.points);   // the configured strength-score contribution (a count of agreeing evidence, no unit)
      const wv = Object.keys(win).map((k) => k + ' ' + pct(win[k].pct) + ' (n ' + win[k].n + ')').join(' · ');
      return '<div class="ang">' + named(a.name, 'nm') + ' ' + pill(against ? 'against' : a.tier, against ? 'against' : a.tier) + ' <span class="small sec">' + esc(a.direction_label || '') + '</span>' +
        '<div class="win">' + esc(wv || 'windows unavailable') + ' · n ' + esc(a.n) + (a.tier === 'survivor' ? ' · weight ' + esc(wtv) : ' · no weight') + '</div>' +
        (a.mechanism ? '<div class="mech">' + esc(a.mechanism) + '</div>' : '') + '</div>';
    }).join('');
  }
  // SESSION 10-24 Lane C C3 (Asana 1219855073629866; audit F5, HIGH 1219847672114983, Q 2026-10-23: hide the edge number, do
  // not relabel it). The export still carries edge_pts and the scanner's OUR EDGE / WATCH wording (Lane A's contract); the site
  // ignores them: THE LINE and WHAT IT MEANS render as exported, the third line is the counted angle's historical record
  // (cover rate, window, n) labelled as such, and the place line is built from the card's fields without the edge clause.
  // No edge figure reaches the page until a calibrated probability exists.
  function cardLines(c) {
    const out = (c.lines || []).filter((ln) => ln.label === 'THE LINE' || ln.label === 'WHAT IT MEANS').map((ln) => ({ label: ln.label, text: ln.text }));
    const e = c.estimate || {};
    out.push({ label: 'ANGLE RECORD', text: e.angle ? e.angle + ': covered ' + pct(e.pct) + ' in ' + (e.window || 'the recent window') + ' (n ' + (e.n != null ? e.n : '—') + '). Historical record, not a probability.' : 'No counted angle recorded. Historical record only, not a probability.' });
    let place;
    if (c.bet == null) place = 'Nothing to place yet.';
    else if (c.place_label === 'PLACE THIS BET') place = 'Take ' + c.bet + '.' + (c.worst_line != null ? ' Only at ' + lineText(c.market, c.side, c.worst_line) + ' or better.' : '');
    else place = 'Watch — not a bet at this price.' + (c.becomes_bet_line != null ? ' Becomes a bet at ' + lineText(c.market, c.side, c.becomes_bet_line) + ' or better.' : '');
    out.push({ label: c.place_label || 'WATCH', text: place });
    return out;
  }
  function evidenceHtml(w, g) {
    const s = suggestion(w, g), c = s.card, n = shop(g), os = oddsState(w);
    const mk = g.tag_market || 'spread', m = g[mk] || {};
    const sl = (w.shortlist || []).find((x) => x.game_id === g.game_id) || null;
    const wx = g.weather || null;
    let h = '<div class="ev" id="evidence" data-game="' + esc(g.game_id) + '">';
    h += '<div class="evh"><div><div class="tiny">' + tagHtml(g.tag) + ' <span class="num sec">#' + esc(g.tag_rank != null ? g.tag_rank : '—') + '</span></div><h2>' + esc(g.away) + ' @ ' + esc(g.home) + '</h2>' +
      '<div class="ko">' + esc(kick(g.kickoff_phoenix)) + '</div><div class="note">Scan ' + esc(tsFull(w.generated_at)) + '</div></div>' +
      '<button type="button" class="close" id="ev-close" aria-label="Close the evidence view"><span class="only-desk">Close</span><span class="only-phone">‹ Back</span></button></div>';
    // 1. the recommendation
    h += '<section><h3>Suggested market</h3>';
    if (c) {
      h += '<div class="rec">' + esc(c.bet) + ' <small>(' + esc(price(c.price)) + ') · ' + esc(c.book) + '</small></div>' +
        '<div class="small sec" style="margin-top:4px">' + esc(c.market) + ' · ' + esc(c.place_label) + ' · captured ' + esc(tsFull((w.odds_pull || {}).fetched_at)) + (os.cls === 'warn' || os.cls === 'bad' ? ' · ' + pill('stale', 'STALE — recheck before betting') : '') + '</div>';
      if (c.worst_line != null) h += '<div class="small sec">Only at ' + esc(lineText(c.market, c.side, c.worst_line)) + ' or better (the card\'s own limit).</div>';
    } else {
      h += '<div class="rec">' + esc(s.text) + '</div><div class="small sec">' + esc(s.q) + '</div>';
    }
    h += '</section>';
    // 2. why it appears, in the scan's own words
    h += '<section><h3>Why it appears</h3><div class="small sec">' + esc(g.tag_reason || 'No reason recorded') + '</div>';
    if (c) h += '<ul class="lines">' + cardLines(c).map((ln) => '<li class="' + (ln.label === 'PLACE THIS BET' ? 'place' : ln.label === 'WATCH' ? 'watch' : '') + '"><b>' + esc(ln.label) + '</b>' + esc(ln.text) + '</li>').join('') + '</ul>';   // C3: no edge figure
    if (sl && sl.interpretation && sl.interpretation.what_this_means) h += '<ul class="lines">' + sl.interpretation.what_this_means.map((x) => '<li><b>' + esc(x.label) + '</b>' + esc(x.text) + '</li>').join('') + '</ul>';
    h += '</section>';
    // 3. evidence: the angles that fired, then every angle checked
    const fired = g.angles_fired || [];
    h += '<section><h3>Evidence · ' + esc(fired.length) + ' angle' + (fired.length === 1 ? '' : 's') + ' fired</h3>';
    h += fired.length ? angleRows(fired, false) + angleRows(m.angles_against, true) : '<div class="small sec">No angle fired on this game. Evidence not available.</div>';
    h += '<div class="note" style="margin-top:6px">Percentages are ATS cover rates in the named five-season windows (overlapping). Historical result ≠ calibrated chance of this bet winning.</div>';
    if (g.matrix && g.matrix.angles && g.matrix.angles.length) {
      const mx = g.matrix, wins = mx.windows || [];
      h += '<details class="disc mx"><summary>Every angle checked (' + mx.angles.length + ')</summary><div class="tbl-wrap"><table class="tbl stack"><thead><tr><th>Angle</th><th>Result</th><th>Values this game</th>' + wins.map((x) => '<th class="num">' + esc(x) + '</th>').join('') + '</tr></thead><tbody>' +
        mx.angles.map((a) => '<tr><td data-k="Angle"><b title="' + esc(a.name) + '">' + label(a.name) + '</b> ' + pill(a.tier) + '<div class="q small sec">' + esc(a.direction_text || '') + '</div></td><td data-k="Result"><span class="res ' + ({ 'FIRED': 'fired', 'NOT FIRED': 'notfired', 'NOT WIRED': 'notwired', 'OUT OF SEASON': 'season' }[a.result] || 'notfired') + '">' + esc(a.result) + '</span>' + (a.note ? '<div class="q small muted">' + esc(a.note) + '</div>' : '') + '</td>' +
          '<td data-k="Values" class="mono">' + (a.values || []).map(esc).join('<br>') + '</td>' + wins.map((x) => { const v = (a.windows || {})[x]; return '<td data-k="' + esc(x) + '" class="num">' + (v ? pct(v.pct) + ' <span class="muted">(n ' + esc(v.n) + ')</span>' : '—') + '</td>'; }).join('') + '</tr>').join('') +
        '</tbody></table></div>' + (mx.lean_math ? '<div class="small sec" style="margin-top:8px">' + ['spread', 'total'].map((k) => mx.lean_math[k] ? '<div><b>' + k + '</b>: ' + esc(mx.lean_math[k].net) + ' · ' + esc(mx.lean_math[k].verdict) + '</div>' : '').join('') + '</div>' : '') + '</details>';
    }
    h += '</section>';
    // 4. prices captured: the best number in the pull; per-book quotes are not in the data
    h += '<section><h3>Prices captured</h3>';
    if (n) h += '<div class="small"><span class="num">' + esc(lineText(mk, m.lean_side, n.line)) + ' (' + esc(price(n.price)) + ')</span> at ' + esc(n.book) + ' · best of ' + esc(n.books_quoting) + ' books quoting · consensus <span class="num">' + esc(n.consensus) + '</span> · reachable by ' + esc((n.reachable_by || []).join(', ') || 'nobody') + ' · captured ' + esc(tsFull((w.odds_pull || {}).fetched_at)) + '</div>';
    else h += '<div class="small sec">Quote unavailable for this game in the ' + esc(tsShort((w.odds_pull || {}).fetched_at)) + ' pull.</div>';
    h += '<div class="note" style="margin-top:4px">Odds comparison not available (the pull carries one best number per market, not the quote of every book).</div></section>';
    // 5. market snapshots
    h += '<section><h3>Market snapshots</h3>' + movementTable(g) + '</section>';
    // 6. data checks
    h += '<section><h3>Data checks</h3><div class="kv">';
    if (wx && wx.status === 'forecast') h += '<div class="k">Weather</div><div class="v">wind <span class="num">' + esc(wx.wind_mph) + ' mph</span>' + (wx.gust_mph != null ? ', gusts <span class="num">' + esc(wx.gust_mph) + '</span>' : '') + (wx.temp_f != null ? ', <span class="num">' + esc(wx.temp_f) + '°F</span>' : '') + ' · ' + esc(wx.venue || '') + (wx.roof ? ' (' + esc(wx.roof) + ')' : '') + ' · forecast fetched ' + esc(tsFull(wx.fetched_at)) + ' · information only</div>';
    else if (wx && wx.status === 'dome') h += '<div class="k">Weather</div><div class="v">Indoor venue' + (wx.venue ? ' · ' + esc(wx.venue) : '') + ' · ' + esc(wx.detail || '') + '</div>';
    else if (wx) h += '<div class="k">Weather</div><div class="v">' + esc(wx.badge || 'unknown') + (wx.detail ? ' · ' + esc(wx.detail) : '') + '</div>';
    else h += '<div class="k">Weather</div><div class="v">Not checked</div>';
    h += '<div class="k">Injuries</div><div class="v">Not checked</div>';
    h += '<div class="k">Odds capture</div><div class="v">' + esc(tsFull((w.odds_pull || {}).fetched_at)) + ' · ' + esc(os.word) + (os.detail ? ' · ' + esc(os.detail) : '') + '</div>';
    h += '<div class="k">Week</div><div class="v">' + esc(verifyState(w).word) + '</div></div></section>';
    // 7. shadow lean, zero stake
    const sh = g.shadow_lean && (g.shadow_lean.spread || g.shadow_lean.total);
    if (sh) h += '<section><h3>Shadow research — zero stake</h3>' + ['spread', 'total'].map((k) => { const x = g.shadow_lean[k]; return x ? '<div class="small sec">' + esc(k) + ': ' + esc(x.line != null ? lineText(k, x.side, x.line) : x.side + ' (no line posted)') + ' (' + esc(price(x.price)) + ') · tier ' + esc(x.tier) + (x.forced_default ? ' · default side, no signal' : '') + ' · tracking only, never a bet</div>' : ''; }).join('') + '</section>';
    // 8. decision & logging: the Log control is bets.js's (S8), only when the entry path works; nothing else here
    h += '<section id="ev-log"><h3>Decision &amp; logging</h3><div class="small sec" id="ev-log-state">' + esc(window.NFL_EDGE_FIREBASE && window.NFL_EDGE_FIREBASE.enabled ? 'Sign in to log a manually placed bet.' : 'Bet logging not connected. Every bet is placed by a human at the sportsbook.') + '</div></section>';
    // 9. source record
    h += '<section><h3>Source record</h3><div class="small sec">Scan ' + esc(w.id) + ' · ' + esc(tsFull(w.generated_at)) + ' · ' + esc((w.source || {}).file || 'scan file unknown') + ' · odds ' + esc(tsFull((w.odds_pull || {}).fetched_at)) + '</div><div class="note">Source link unavailable (the scan report is not served beside the site data).</div></section>';
    return h + '</div>';
  }
  function openEvidence(w, gameId) {
    const g = gameById(w, gameId);
    if (!g) { closeEvidence(false); return; }
    if (!state.evidence) state.scrollBefore = window.scrollY;
    state.evidence = gameId;
    $drawer.innerHTML = evidenceHtml(w, g);
    $drawer.hidden = false; $backdrop.hidden = false;
    document.body.classList.add('ev-open');
    requestAnimationFrame(() => { $drawer.classList.add('show'); $backdrop.classList.add('show'); });
    $drawer.scrollTop = 0;
    document.getElementById('ev-close').addEventListener('click', () => closeEvidence(true));
    try { window.dispatchEvent(new CustomEvent('nfl-edge:evidence', { detail: { week: w.id, game: gameId } })); } catch (e) {}
  }
  function closeEvidence(navigate) {
    if (!state.evidence) return;
    state.evidence = null;
    $drawer.classList.remove('show'); $backdrop.classList.remove('show');
    document.body.classList.remove('ev-open');
    const y = state.scrollBefore;
    setTimeout(() => { $drawer.hidden = true; $backdrop.hidden = true; $drawer.innerHTML = ''; }, 160);
    if (navigate && state.rendered) location.hash = state.rendered.view === 'props' || state.rendered.view === 'parlays' || state.rendered.view === 'results' ? '#/' + state.rendered.view : '#/' + state.rendered.view + '/' + state.rendered.id;   // SPRINT 11-04 T4: never #/props/<id>
    window.scrollTo(0, y);
  }
  $backdrop.addEventListener('click', () => closeEvidence(true));
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && state.evidence) closeEvidence(true); });

  // ------------------------------------------------------------ view: Angle Library (#/angles)
  function viewAngles() {
    setNav('angles');
    const lib = state.angles || {};
    const latest = latestId();
    const go = (w) => {
      renderChrome(w);
      const c = lib.counts || {};
      let html = '<div class="head"><div><h1>Angle Library</h1><div class="subl">Registry from ' + esc(lib.source || 'config/angles.yaml') + ' · generated ' + esc(lib.generated || '—') + ' · sample ' + esc(lib.sample || '—') + '</div></div></div>';
      html += '<div class="kpis">' +
        '<div class="kpi"><div class="k">Survivor</div><div class="v">' + esc(c.survivor != null ? c.survivor : '—') + '</div><div class="s">both recent windows at or above ' + esc((lib.alive_rule || {}).min_recent_window_pct) + '%, n ≥ ' + esc((lib.alive_rule || {}).min_recent_n) + '</div></div>' +
        '<div class="kpi"><div class="k">Watch</div><div class="v">' + esc(c.watch != null ? c.watch : '—') + '</div><div class="s">thin samples · no weight</div></div>' +
        '<div class="kpi"><div class="k">Dead</div><div class="v">' + esc(c.dead != null ? c.dead : '—') + '</div><div class="s">tested and retired · never hidden</div></div>' +
        '<div class="kpi"><div class="k">Expressions tested</div><div class="v">' + esc((lib.harness_log || {}).distinct_expressions != null ? lib.harness_log.distinct_expressions : '—') + '</div><div class="s">' + esc((lib.harness_log || {}).runs != null ? lib.harness_log.runs + ' harness runs · the multiple-comparison guard' : 'harness log unavailable') + '</div></div></div>';
      html += '<div class="panel" id="registry"><div class="ph"><h2>' + ICON.target + 'Registry</h2><span class="sub">' + (lib.angles || []).length + ' angles</span></div><div class="pb"><div class="tbl-wrap"><table class="tbl stack"><thead><tr><th>Angle</th><th>Status</th><th>Direction · market</th><th class="num">Weight</th><th class="num">n</th><th>2020-2024</th><th>2021-2025</th><th>Mechanism</th></tr></thead><tbody>';
      (lib.angles || []).forEach((a) => {
        const bt = a.backtest || {}, win = bt.windows || {};
        const wv = (k) => win[k] ? pct(win[k].pct) + ' <span class="muted">(n ' + esc(win[k].n) + ')</span>' : '—';
        html += '<tr class="' + esc(a.status) + '"><td data-k="Angle"><b title="' + esc(a.name) + '">' + label(a.name) + '</b><div class="q"><code>' + esc(a.name) + '</code> <code>' + esc(a.expression) + '</code></div></td><td data-k="Status">' + pill(a.status) + (a.not_wired_reason ? ' ' + pill('against', 'not wired') : '') + '</td>' +
          '<td data-k="Direction">' + esc(a.direction ? a.direction + ' · ' + a.market : '—') + '</td><td data-k="Weight" class="num">' + esc(a.status === 'dead' ? '—' : score(a.weight_points)) + '</td><td data-k="n" class="num">' + esc(bt.n_full != null ? bt.n_full : '—') + '</td>' +
          '<td data-k="2020-2024" class="num">' + wv('2020-2024') + '</td><td data-k="2021-2025" class="num">' + wv('2021-2025') + '</td><td data-k="Mechanism" class="small sec">' + esc(a.description || '') + (a.not_wired_reason ? '<div class="q">Not wired: ' + esc(a.not_wired_reason) + '</div>' : '') + '</td></tr>';
      });
      html += '</tbody></table></div><p class="small muted">Percentages are ATS cover rates in the named five-season window (the two windows overlap). Historical result ≠ calibrated chance of this bet winning. Weights change only through the 1999-2025 backtest.</p></div></div>';
      if (lib.method && lib.method.strength_score) html += '<div class="panel"><div class="ph"><h2>' + ICON.chart + 'How the strength score is built</h2></div><div class="pb"><p class="sec">' + esc(lib.method.strength_score) + '</p>' +
        (lib.method.movement_rule ? '<p class="small muted"><b>Movement rule (' + esc(lib.method.movement_rule.name) + ', ' + esc(lib.method.movement_rule.status) + ', ' + esc(lib.method.movement_rule.dated) + ').</b> ' + esc(lib.method.movement_rule.statement) + '</p>' : '') + '</div></div>';
      $main.innerHTML = html;
      window.scrollTo(0, 0);
      announce('angles', w);
    };
    (latest ? loadWeek(latest) : Promise.resolve(null)).then(go).catch(() => go(null));
  }

  // ------------------------------------------------------------ view: Bet Ledger (#/ledger)
  function viewLedger() {
    setNav('ledger');
    const latest = latestId();
    const go = (w) => {
      renderChrome(w);
      const c = state.clv;
      let html = '<div class="head"><div><h1>Bet Ledger</h1><div class="subl">Real bets · closing line value · ' + (c ? 'season ' + esc(c.season) + ' · exported ' + esc(tsFull(c.generated_at)) : 'no export yet') + '</div></div></div>';
      html += '<div class="grid2"><div class="col">';
      html += '<div class="panel" id="real-bets"><div class="ph"><h2>' + ICON.db + 'Real bets</h2><span class="sub">actual bets only · n ' + esc(c ? c.all.bets : 0) + '</span></div><div class="pb">';
      if (!c) {
        html += '<div class="empty" id="clv-empty"><div class="big">—</div><b>No system-sourced bets logged</b>CLV available after real bets are recorded and closing lines exist. The ledger lives on the Mac (tracker/bets.sqlite); its summary is exported by make settle.<div class="axis" aria-hidden="true"></div></div>';
      } else {
        const a = c.all;
        html += '<div class="kv"><div class="k">mean CLV (probability)</div><div class="v num">' + esc(signed(a.mean_clv_prob, 4)) + '</div><div class="k">beat the close</div><div class="v num">' + esc(pct(a.beat_close_pct)) + '</div>' +
          '<div class="k">bets / settled / graded</div><div class="v num">' + esc(a.bets) + ' / ' + esc(a.settled) + ' / ' + esc(a.graded) + '</div><div class="k">record</div><div class="v num">' + esc(a.record) + '</div></div>' +
          '<div class="tbl-wrap"><table class="tbl" style="margin-top:12px"><thead><tr><th>Bettor</th><th class="num">bets</th><th class="num">graded</th><th class="num">mean CLV</th><th class="num">beat %</th></tr></thead><tbody>' +
          Object.keys(c.by_bettor || {}).map((b) => { const x = c.by_bettor[b]; return '<tr><td>' + esc(b) + '</td><td class="num">' + esc(x.bets) + '</td><td class="num">' + esc(x.graded) + '</td><td class="num">' + esc(signed(x.mean_clv_prob, 4)) + '</td><td class="num">' + esc(pct(x.beat_close_pct)) + '</td></tr>'; }).join('') +
          '</tbody></table></div><p class="small muted">' + esc(c.source) + '. Bet-by-bet history is not exported to the site.</p>';
      }
      html += '</div></div>';
      html += '<div class="panel" id="bet-logging"><div class="ph"><h2>' + ICON.check + 'Bet logging</h2></div><div class="pb"><div id="bets-logged" class="card ph"><div class="kv">' + BETTORS.map((b) => '<div class="k">' + esc(b) + '</div><div class="v">—</div>').join('') + '</div></div><p class="small muted" id="logging-state">' + esc(window.NFL_EDGE_FIREBASE && window.NFL_EDGE_FIREBASE.enabled ? 'Bet logging connected: sign in to log a manually placed bet.' : 'Bet logging not connected') + '</p></div></div>';
      html += '</div><div class="col">' + shadowPanel() + '</div></div>';
      $main.innerHTML = html;
      window.scrollTo(0, 0);
      announce('ledger', w);
    };
    (latest ? loadWeek(latest) : Promise.resolve(null)).then(go).catch(() => go(null));
  }
  function shadowPanel() {
    const s = state.shadow;
    let h = '<div class="panel" id="shadow"><div class="ph"><h2>' + ICON.eye + 'Shadow research — zero stake</h2><span class="sub">never in real-bet totals</span></div><div class="pb">';
    if (!s || !s.tiers) return h + '<div class="empty"><b>Shadow summary not available.</b></div></div></div>';
    h += '<p class="small sec">One zero-stake lean per game, graded on CLV like a real bet but never counted as one. Rows <span class="num">' + esc(s.counts.rows) + '</span> · settled <span class="num">' + esc(s.counts.settled) + '</span> · pending <span class="num">' + esc(s.counts.pending) + '</span> · graded ' + esc(tsShort(s.generated_at)) + '.</p>';
    h += '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Tier</th><th class="num">n</th><th class="num">mean CLV</th><th class="num">beat %</th><th>ATS</th></tr></thead><tbody>' +
      s.tiers.map((t) => '<tr><td>' + esc(t.tier) + '</td><td class="num">' + esc(t.rows) + '</td><td class="num">' + esc(signed(t.mean_clv, 4)) + '</td><td class="num">' + esc(pct(t.beat_close_pct)) + '</td><td class="num">' + esc(t.ats) + '</td></tr>').join('') + '</tbody></table></div>';
    h += '<p class="small muted">Tiers: A shortlist rule (a) met · B survivor lean, rule (a) not met · C watch angles only · D forced default (no signal). Stale entries are excluded from the CLV means.</p>';
    return h + '</div></div>';
  }

  // ------------------------------------------------------------ view: System Status (#/system[/<section>])
  const SYS_SECTIONS = [['how-we-grade', 'How we grade'], ['how-to-read', 'How to read the scan'], ['glossary', 'Glossary'], ['house-rules', 'House rules'], ['data-sources', 'Data sources and freshness'], ['market-baseline', 'Market baseline (7.1)'], ['changelog', 'Changelog']];
  function viewSystem(section) {
    setNav('system');
    const latest = latestId();
    const go = (w) => {
      renderChrome(w);
      const m = state.manifest;
      let html = '<div class="head"><div><h1>System Status</h1><div class="subl">Scan, odds, verification, weather, publish · words, not percentages</div></div></div>';
      html += '<div class="grid2"><div class="col"><div class="panel" id="sys"><div class="ph"><h2>' + ICON.db + 'Status</h2></div><div class="pb"><div class="rows">';
      if (w) {
        const ss = scanState(w), os = oddsState(w), vs = verifyState(w);
        html += '<div class="row2"><span class="k">Weekly scan</span>' + chip(ss.cls, ss.word) + '<span class="d">' + esc(w.id) + ' · ' + esc(tsFull(w.generated_at)) + ' · ' + esc((w.counts || {}).games) + ' games · schedule refresh ' + esc(w.data_refresh || 'not recorded') + '</span></div>';
        html += '<div class="row2"><span class="k">Odds capture</span>' + chip(os.cls, os.word) + '<span class="d">' + esc(tsFull((w.odds_pull || {}).fetched_at)) + ' · ' + esc((w.books || []).join(', ')) + (os.detail ? ' · ' + esc(os.detail) : '') + '</span></div>';
        html += '<div class="row2"><span class="k">Week verification</span>' + chip(vs.cls, vs.word) + '<span class="d">' + esc(vs.detail) + (w.week_resolution && w.week_resolution.schedule ? ' · schedule pulled ' + esc(w.week_resolution.schedule.pulled_at) : '') + '</span></div>';
        html += '<div class="row2"><span class="k">Weather fetch</span>' + (w.weather ? chip(w.weather.status === 'ok' ? 'ok' : 'warn', w.weather.status === 'ok' ? 'Current' : w.weather.status) + '<span class="d">' + esc(w.weather.detail || '') + ' · ' + esc(tsFull(w.weather.fetched_at)) + ' · ' + esc(w.weather.host || '') + '</span>' : chip('neutral', 'Not checked') + '<span class="d">no forecast in this scan</span>') + '</div>';
      } else {
        html += '<div class="row2"><span class="k">Weekly scan</span>' + chip('bad', 'Missing') + '<span class="d">Latest weekly scan unavailable</span></div>';
      }
      html += '<div class="row2"><span class="k">Last publish</span>' + (m.last_publish ? chip('ok', 'Published') + '<span class="d">' + esc(m.last_publish.week) + ' · ' + esc(m.last_publish.published_at) + ' · engine ' + esc(m.last_publish.engine_head) + '</span>' : chip('neutral', 'Not published') + '<span class="d">Not published yet</span>') + '</div>';
      html += '<div class="row2"><span class="k">Real-bet ledger</span>' + (state.clv ? chip('ok', 'Connected') + '<span class="d">exported ' + esc(tsFull(state.clv.generated_at)) + '</span>' : chip('neutral', 'Not connected') + '<span class="d">No system-sourced bets logged</span>') + '</div>';
      html += '<div class="row2"><span class="k">Bet logging</span>' + (window.NFL_EDGE_FIREBASE && window.NFL_EDGE_FIREBASE.enabled ? chip('ok', 'Connected') + '<span class="d">' + esc(window.NFL_EDGE_FIREBASE.reason) + '</span>' : chip('neutral', 'Not connected') + '<span class="d">' + esc((window.NFL_EDGE_FIREBASE || {}).reason || 'not configured') + '</span>') + '</div>';
      html += '<div class="row2"><span class="k">Site data</span>' + chip('ok', 'Schema ' + esc(m.site_schema_version)) + '<span class="d">exported ' + esc(tsFull(m.exported_at)) + ' · ' + esc((m.weeks || []).length) + ' week file' + ((m.weeks || []).length === 1 ? '' : 's') + '</span></div>';
      html += '</div></div><div class="pfoot">Scheduled odds pulls: Tue / Thu / Sun mornings · Tuesday scan 07:30 · Phoenix time. Next pull time is not exposed by the scheduler.</div></div>';
      html += '<div class="panel"><div class="ph"><h2>' + ICON.clock + 'Scans on file</h2></div><div class="pb"><div class="rows">' + (m.weeks || []).map((e) => '<div class="row2"><span class="k"><a href="#/week/' + esc(e.id) + '">' + esc(e.id) + '</a></span>' + chip('neutral', 'Week ' + esc(e.week)) + '<span class="d">scan ' + esc(tsFull(e.generated_at)) + ' · odds ' + esc(tsFull(e.odds_pull_at)) + (e.counts && e.counts.lanes ? ' · BET ' + esc(e.counts.lanes['BET']) + ' · POSSIBLE BET ' + esc(e.counts.lanes['POSSIBLE BET']) + ' · NO BET ' + esc(e.counts.lanes['NO BET']) : '') + '</span></div>').join('') + '</div></div></div>';
      html += '</div><div class="col">' + referencePanel(section) + '</div></div>';
      $main.innerHTML = html;
      bindReference();
      if (section) { const el = document.getElementById(section); if (el) el.scrollIntoView({ block: 'start' }); } else window.scrollTo(0, 0);
      announce('system', w);
    };
    (latest ? loadWeek(latest) : Promise.resolve(null)).then(go).catch(() => go(null));
  }
  function breakevenPct(american) { const p = american < 0 ? (-american) / ((-american) + 100) : 100 / (american + 100); return p * 100; }
  function referencePanel(section) {
    const lib = state.angles || {};
    const latest = latestId();
    let h = '<div class="panel" id="reference"><div class="ph"><h2>' + ICON.eye + 'Reference</h2></div><div class="pb">';
    h += '<div class="pills" style="display:flex">' + SYS_SECTIONS.map((s) => '<button type="button" class="btn' + (section === s[0] ? ' on' : '') + '" data-sec="' + s[0] + '">' + esc(s[1]) + '</button>').join('') + '</div>';
    h += '<details class="disc" id="how-we-grade"' + (section === 'how-we-grade' ? ' open' : '') + '><summary>How we grade</summary>' +
      '<p class="small sec"><b>Closing line value (CLV) comes first.</b> A call is graded by whether the number we took beat the number the market closed at, measured as no-vig probability, not by whether it won. At a true 55% win rate it takes several hundred bets before a record separates from luck, while CLV converges in weeks.</p>' +
      '<table class="snap"><thead><tr><th>Price</th><th>Win rate needed to break even</th></tr></thead><tbody>' + [-105, -110, -115, -120].map((a) => '<tr><td>' + esc(price(a)) + '</td><td>' + breakevenPct(a).toFixed(1) + '%</td></tr>').join('') + '</tbody></table>' +
      '<p class="small muted">Computed as |price| / (|price| + 100) for negative prices.</p>' +
      '<p class="small sec"><b>Strength score.</b> ' + esc((lib.method || {}).strength_score || 'Method text not exported.') + '</p>' +
      '<p class="small sec"><b>Bet cards.</b> Every row tagged BET or POSSIBLE BET is printed as four lines: THE LINE, WHAT IT MEANS, ANGLE RECORD (the backtested cover rate of the row\'s strongest counted angle in its worst recent window, with n: a historical record, not a probability) and PLACE THIS BET or WATCH. The scanner\'s edge figure is not shown anywhere on this site until a calibrated probability exists (audit F5, 2026-10-23); the tag and the place line are the scanner\'s.</p>' +
      '<p class="small sec"><b>Gates.</b> Week 9 gate, Tue 2026-11-10: first read of the production ledger, CLV by source and by bettor. Nothing is promoted or demoted on win/loss.</p></details>';
    h += '<details class="disc" id="how-to-read"' + (section === 'how-to-read' ? ' open' : '') + '><summary>How to read the scan</summary>' +
      '<p class="small sec"><b>Lean.</b> The strength score of a market: survivor weights summed by side and netted, capped at 1.5. A count of agreeing evidence, never a projected margin.</p>' +
      '<p class="small sec"><b>Survivor.</b> An angle whose two most recent five-season backtest windows both cleared the alive rule, in the direction its stated mechanism predicts. <b>Watch.</b> A plausible mechanism whose sample is still too small to promote; no weight.</p>' +
      '<p class="small sec"><b>Shortlist rules.</b> (a) two or more survivors lean the same way, or one survivor plus one watch angle, with no survivor leaning harder the other way; (b) the best available number has not already moved past the lean since the opener. An empty shortlist is a valid output.</p>' +
      '<p class="small sec"><b>Numbers to shop, never stakes.</b> The site names the line and the book where the best number sits and who can reach it. Sizing is yours.</p></details>';
    h += '<details class="disc" id="glossary"' + (section === 'glossary' ? ' open' : '') + '><summary>Glossary</summary><dl class="small sec">' +
      '<dt><b>CLV</b></dt><dd>The difference between the number you took and the number the market closed at, in no-vig probability.</dd>' +
      '<dt><b>Opener</b></dt><dd>The first line this system saw for a game: the earliest odds pull that carried it.</dd>' +
      '<dt><b>Closing line</b></dt><dd>The last available line before kickoff; bets are graded against it.</dd>' +
      '<dt><b>Expression</b></dt><dd>A situational flag or combination the backtest harness evaluated; every expression ever tested is logged, and the count is the multiple-comparison guard.</dd>' +
      '<dt><b>Backtest window</b></dt><dd>A five-season slice of 1999-2025. Two overlapping windows (2020-2024 and 2021-2025) must both pass for an angle to survive.</dd>' +
      '<dt><b>Number to shop</b></dt><dd>The best available line on the leaned side across the books the bettors can reach, with the book that posts it.</dd></dl></details>';
    h += '<details class="disc" id="house-rules"' + (section === 'house-rules' ? ' open' : '') + '><summary>House rules</summary><ul class="small sec">' +
      '<li>The system suggests numbers. Humans place every bet. Entertainment-budget stakes only.</li><li>Weekly win/loss is never a learning signal at this sample size; the backtest and CLV are the only two inputs that change anything.</li>' +
      '<li>No code adjusts angle weights from recent results.</li><li>Three bettors: Q, Mike, Marques. A fourth never requires a migration.</li><li>All timestamps are America/Phoenix (MST, no daylight saving).</li></ul></details>';
    h += '<details class="disc" id="data-sources"' + (section === 'data-sources' ? ' open' : '') + '><summary>Data sources and freshness</summary><dl class="small sec">' +
      '<dt><b>nflverse (via nfl_data_py)</b></dt><dd>Schedules, results, closing spreads and totals, 1999 to the live season; refreshed at each Tuesday scan.</dd>' +
      '<dt><b>The Odds API</b></dt><dd>Current and opening lines from the books listed on the week. Pulled Tue / Thu / Sun mornings; a pull older than ' + esc((state.viewWeek && state.viewWeek.rules || {}).stale_after_hours || 36) + ' hours is flagged stale.</dd>' +
      '<dt><b>Open-Meteo</b></dt><dd>Kickoff wind and temperature forecast, information only (the wind angles are not wired to it).</dd>' +
      '<dt><b>Firebase (bet entry)</b></dt><dd>The Firebase JS SDK 11.10.0 (compat build), pinned, from www.gstatic.com: the only external request this site makes. Signed out, nothing is sent anywhere.</dd>' +
      '<dt><b>Fonts</b></dt><dd>Manrope and IBM Plex Mono, self-hosted (SIL Open Font License, texts beside the files).</dd>' +
      '<dt><b>Latest scan</b></dt><dd>' + (latest ? '<a href="#/week/' + esc(latest) + '">' + esc(latest) + '</a>' : '—') + '. A scan older than ' + STALE_SCAN_DAYS + ' days is flagged stale.</dd></dl></details>';
    h += '<details class="disc" id="market-baseline"' + (section === 'market-baseline' ? ' open' : '') + '><summary>Market baseline (7.1)</summary>' + marketBaseline() + '</details>';
    h += '<details class="disc" id="changelog"' + (section === 'changelog' ? ' open' : '') + '><summary>Changelog</summary><p class="small muted">The build log in the source repo (claude/build-log.md) is the record. 2026-10-10: interface rebuilt as the desktop Command Center and phone Companion.</p></details>';
    return h + '</div></div>';
  }
  function bindReference() {
    document.querySelectorAll('[data-sec]').forEach((b) => b.addEventListener('click', () => { location.hash = '#/system/' + b.getAttribute('data-sec'); }));
  }
  // 7.1: reports/market_baseline.md copied to data/market_baseline.md by make site; a deliberately small markdown subset
  function mdToHtml(md) {
    const lines = md.split(/\r?\n/), out = []; let para = [], table = null;
    const inline = (t) => esc(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    const flushP = () => { if (para.length) { out.push('<p class="small sec">' + inline(para.join(' ')) + '</p>'); para = []; } };
    const flushT = () => {
      if (!table) return;
      out.push('<div class="tbl-wrap"><table class="snap"><thead><tr>' + table.head.map((c) => '<th>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>' +
        table.rows.map((r) => '<tr>' + r.map((c) => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>');
      table = null;
    };
    lines.forEach((ln) => {
      let m;
      if (/^\s*\|/.test(ln)) {
        const cells = ln.replace(/^\s*\||\|\s*$/g, '').split('|').map((c) => c.trim());
        if (/^\s*\|?\s*:?-{2,}/.test(ln)) return;
        flushP();
        if (!table) table = { head: cells, rows: [] }; else table.rows.push(cells);
        return;
      }
      flushT();
      if ((m = ln.match(/^(#{1,4})\s+(.*)$/))) { flushP(); out.push('<h4 class="small" style="margin-top:10px">' + inline(m[2]) + '</h4>'); return; }
      if ((m = ln.match(/^\s*[-*]\s+(.*)$/))) { flushP(); out.push('<ul class="small sec"><li>' + inline(m[1]) + '</li></ul>'); return; }
      if (!ln.trim()) { flushP(); return; }
      para.push(ln.trim());
    });
    flushP(); flushT();
    return out.join('\n').replace(/<\/ul>\n<ul class="small sec">/g, '');
  }
  function marketBaseline() {
    const file = state.manifest && state.manifest.reports && state.manifest.reports.market_baseline;
    if (!file) return '<div class="empty">Market baseline report not exported to the site.</div>';
    fetch('data/' + file + '?v=' + Math.floor(Date.now() / 60000), { cache: 'no-store' }).then((r) => r.text()).then((t) => {
      const el = document.getElementById('mb'); if (el) el.innerHTML = mdToHtml(t);
    }).catch(() => { const el = document.getElementById('mb'); if (el) el.innerHTML = '<div class="banner bad">Could not load the report.</div>'; });
    return '<p class="small muted">How far closing spreads and totals miss, by season, week bucket, spread size, favourite side, primetime and divisional. Infrastructure, not a tested angle; nothing here is a suggestion to bet.</p><div id="mb"><div class="loading">Loading…</div></div>';
  }

  // ------------------------------------------------------------ view: Props (#/props) — SPRINT 2026-10-11c P4 (Asana 1219402058853465)
  // Read-only board from data/props.json (written by `make props-board`, never by the scanner or the exporter). D1: no prop
  // carries a tag or a "PLACE THIS BET" line; the research-only banner sits above everything. D4: every edge is a win %
  // against the % the price needs. A missing or empty file renders "No prop capture yet" and touches nothing else.
  const PROPS_FILE = 'data/props.json';
  const PROPS_BANNER = 'Research only. The system does not issue prop bets before the Nov 10 review.';
  const PROPS_STALE_HOURS = 36;
  const BOOK_NAMES = { draftkings: 'DraftKings', fanduel: 'FanDuel', betmgm: 'BetMGM', williamhill_us: 'Caesars', espnbet: 'ESPN Bet', fanatics: 'Fanatics',
                       betrivers: 'BetRivers', hardrockbet: 'Hard Rock Bet', bovada: 'Bovada', betonlineag: 'BetOnline', lowvig: 'LowVig', mybookieag: 'MyBookie', betus: 'BetUS', ballybet: 'Bally Bet' };
  const bookName = (k) => BOOK_NAMES[k] || String(k || 'book unknown');
  const propsState = { market: 'all', ours: false };
  // SPRINT 2026-11-04 PROPS TAB (Asana 1220234298381370): what is open or closed on the Props view, held for the visit so a
  // filter change or a re-render keeps it; d / w are the file and week on screen (the pick drawer reads them)
  const propsUi = { sec: { research: true, prices: true, hit: true, shadow: true }, games: {}, players: {}, groups: {}, rungs: {}, base: {}, rf: 'all', d: null, w: null };
  const PROPS_SEC = { research: 'props-research', prices: 'props-prices', hit: 'props-hit', shadow: 'props-shadow' };
  const PROPS_GATE_N = 40;   // the program gate's settled-pick count (#props-gate)
  // T1: four tiles on desktop (the Week view's .kpis shape), three chips on the phone (.chips); each opens its section
  function propsTiles(d, w) {
    const sh = d.shadow || {}, rec = sh.record || {}, picks = sh.research_picks || [], games = d.this_week || [];
    const fr = propsFreshness(d, w), pulled = !!(d.meta || {}).pull_stamp;
    const settled = rec.settled != null ? rec.settled : null;
    const bar = '<span class="pbar" aria-hidden="true"><i style="width:' + (settled == null ? 0 : Math.min(100, settled / PROPS_GATE_N * 100)) + '%"></i></span>';
    const clvN = rec.clv_n != null ? rec.clv_n : 0;
    const clvV = rec.avg_clv_pts == null ? '—' : signed(rec.avg_clv_pts, 2);
    const clvCls = rec.avg_clv_pts == null || clvN < 10 ? '' : rec.avg_clv_pts > 0 ? ' up' : rec.avg_clv_pts < 0 ? ' down' : '';
    const hm = (rec.hits != null ? rec.hits : '—') + '–' + (rec.misses != null ? rec.misses : '—');
    const recV = settled == null ? '—' : esc(settled) + '<small> / ' + PROPS_GATE_N + '</small>';
    const capV = pulled && fr.age != null ? Math.floor(fr.age) + ' h' : '—';
    const ic = (k) => ICON[k].replace('<svg', '<svg class="ic" aria-hidden="true"');
    const rv = esc(sh.rule_version || '—');
    let h = '<div class="kpis desk ptiles">' +
      '<button type="button" class="kpi" id="ptl-picks" data-go="research"><span class="k">Research picks</span><span class="v">' + esc(picks.length) + '</span><span class="s">zero stake · rule ' + rv + '</span>' + ic('eye') + '</button>' +
      '<button type="button" class="kpi" id="ptl-record" data-go="shadow"><span class="k">Counted record</span><span class="v">' + recV + '</span><span class="s">' + bar + esc(hm) + ' hits–misses</span>' + ic('chart') + '</button>' +
      '<button type="button" class="kpi" id="ptl-clv" data-go="shadow"><span class="k">Avg closing value</span><span class="v' + clvCls + '">' + esc(clvV) + '</span><span class="s">' + esc(clvN) + ' reading' + (clvN === 1 ? '' : 's') + '</span>' + ic('target') + '</button>' +
      '<button type="button" class="kpi' + (fr.stale ? ' warn' : '') + '" id="ptl-capture" data-go="prices"><span class="k">Price capture</span><span class="v">' + esc(capV) + '</span><span class="s">' + esc(games.length) + ' game' + (games.length === 1 ? '' : 's') + (pulled ? ' · ' + esc(fr.when) + (fr.stale ? ' · past the ' + esc(fr.limit) + ' h window' : '') : ' · no capture yet') + '</span>' + ic('clock') + '</button></div>';
    h += '<div class="chips pchips pp-phone">' +
      '<button type="button" class="chipc" id="pc-picks" data-go="research"><span class="v">' + esc(picks.length) + '</span><span class="k">PICKS</span></button>' +
      '<button type="button" class="chipc" id="pc-record" data-go="shadow"><span class="v">' + recV + '</span><span class="k">RECORD ' + esc(hm) + '</span></button>' +
      '<button type="button" class="chipc" id="pc-clv" data-go="shadow"><span class="v' + clvCls + '">' + esc(clvV) + '</span><span class="k">CLOSING · n ' + esc(clvN) + '</span></button></div>';
    return h;
  }
  // T2: every block has a header button that collapses or expands its body (chevron, icon, title, count bubble)
  const secHid = (k) => propsUi.sec[k] ? '' : ' hidden';
  function secHead(k, icon, title, n) {
    return '<button type="button" class="psh" data-sec="' + k + '" aria-expanded="' + (propsUi.sec[k] ? 'true' : 'false') + '" aria-controls="psb-' + k + '"><span class="chev" aria-hidden="true">' + ICON.chev + '</span>' +
      ICON[icon].replace('<svg', '<svg aria-hidden="true"') + '<span class="t">' + esc(title) + '</span>' + (n != null ? '<span class="bub">' + esc(n) + '</span>' : '') + '</button>';
  }
  function setSec(k, open) {
    propsUi.sec[k] = open;
    const b = $main.querySelector('.psh[data-sec="' + k + '"]'), body = document.getElementById('psb-' + k);
    if (b) b.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (body) body.hidden = !open;
  }
  // a <details> carrying data-bag / data-k records its open state in propsUi[bag][k]; absent = the block's default
  const held = (bag, k, dflt) => Object.prototype.hasOwnProperty.call(propsUi[bag], k) ? propsUi[bag][k] : dflt;
  const heldAttr = (bag, k, dflt) => ' data-bag="' + bag + '" data-k="' + esc(k) + '"' + (held(bag, k, dflt) ? ' open' : '');
  function goSec(key) {
    setSec(key, true);
    const el = document.getElementById(PROPS_SEC[key]);
    if (!el) return;
    window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - (document.querySelector('.topbar') || { offsetHeight: 64 }).offsetHeight - 8));
  }
  function bindProps(w, d) {
    $main.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => goSec(b.getAttribute('data-go'))));
    $main.querySelectorAll('.psh').forEach((b) => b.addEventListener('click', () => setSec(b.getAttribute('data-sec'), b.getAttribute('aria-expanded') !== 'true')));
    $main.querySelectorAll('details[data-bag]').forEach((el) => el.addEventListener('toggle', () => { propsUi[el.getAttribute('data-bag')][el.getAttribute('data-k')] = el.open; }));
    const all = (open) => $main.querySelectorAll('#props-prices details.pgame, #props-prices details.pplayer').forEach((el) => { el.open = open; propsUi[el.getAttribute('data-bag')][el.getAttribute('data-k')] = open; });
    const ex = document.getElementById('pf-expand'), co = document.getElementById('pf-collapse');
    if (ex) ex.addEventListener('click', () => all(true));
    if (co) co.addEventListener('click', () => all(false));
    $main.querySelectorAll('#rpills button').forEach((b) => b.addEventListener('click', () => { propsUi.rf = b.getAttribute('data-rf'); state.keepScroll = window.scrollY; renderProps(w, d, null); }));
    $main.querySelectorAll('[data-key]').forEach((el) => el.addEventListener('click', (ev) => { if (ev.target.closest('a')) return; location.hash = '#/props/' + el.getAttribute('data-key'); }));
  }
  const BAND_WORDS = { '<= -200': 'at −200 or shorter', '-199..-110': 'between −199 and −110', '-109..+109': 'between −109 and +109',
                       '+110..+199': 'between +110 and +199', '+200..+499': 'between +200 and +499', '+500 and up': 'at +500 or longer' };
  const bandWords = (b) => BAND_WORDS[b] || String(b);
  const cap1 = (s) => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  const fmtN = (n) => n == null ? '—' : Number(n).toLocaleString('en-US');
  // a side's quote under the filter: with "our books only" the best price at one of our books, else the board's best
  function pq(q) {
    if (!q) return null;
    if (propsState.ours) return q.best && q.best.cand ? q.best : (q.ours || null);
    return q.best || null;
  }
  const quoteText = (q) => q ? price(q.price) + ' at ' + bookName(q.book) : null;
  function marketVisible(m) {
    if (propsState.market === 'all') return true;
    return m.market === propsState.market;
  }
  // SPRINT 11-04 T5: each market is a tile - the line, an Over and an Under bubble (best price and book; "ours" beside it when
  // it differs), the market's fair-chance bar with its book count. The plain sentence the board printed before stays as the
  // tile's accessible text (.psr); the visible tile is aria-hidden. Rungs stay behind a collapsed details.rungs.
  const oursOf = (side, q) => !propsState.ours && q && !q.cand && side && side.ours ? side.ours : null;
  function sideBub(word, q, ours) {
    if (!q) return '<span class="sb none"><span class="w">' + esc(word) + '</span><span class="num">—</span><span class="bkn">not posted</span></span>';
    return '<span class="sb"><span class="w">' + esc(word) + '</span><span class="num">' + esc(price(q.price)) + '</span><span class="bkn">' + esc(bookName(q.book)) + (q.be != null ? ' · needs ' + esc(Number(q.be).toFixed(1)) + '%' : '') + '</span>' +
      (ours ? '<span class="ours">ours ' + esc(price(ours.price)) + ' · ' + esc(bookName(ours.book)) + '</span>' : '') + '</span>';
  }
  const tileWrap = (m, sentence, body, extra) => '<div class="mtile pline" data-mk="' + esc(m.market) + '"><span class="psr">' + sentence + '</span><div class="mt" aria-hidden="true">' + body + '</div>' + (extra || '') + '</div>';
  const tileHead = (m, ln) => '<div class="mh">' + mkChip(m.market, m.label) + (ln != null ? '<span class="ln">' + esc(ln) + '</span>' : '') + '</div>';
  function rungLines(m, k) {
    const rungs = (m.rungs || []).map((r) => {
      const o = pq(r.over), u = pq(r.under);
      if (!o && !u) return null;
      const parts = [];
      if (o) parts.push('over ' + quoteText(o) + ' (' + Number(o.be).toFixed(1) + '% needed)');
      if (u) parts.push('under ' + quoteText(u) + ' (' + Number(u.be).toFixed(1) + '% needed)');
      return '<div class="rung"><span class="num">' + esc(r.line) + '</span> · ' + esc(parts.join(' · ')) + '</div>';
    }).filter(Boolean);
    if (!rungs.length) return '';
    return '<details class="rungs"' + heldAttr('rungs', k, false) + '><summary>' + rungs.length + ' more line' + (rungs.length === 1 ? '' : 's') + ' <span class="muted">(one-sided prices: the vig stays in; "needed" is the raw breakeven)</span></summary>' + rungs.join('') + '</details>';
  }
  function marketTile(m, k) {
    if (m.market === 'player_anytime_td') {
      const y = pq(m.yes);
      if (!y) return propsState.ours ? tileWrap(m, '<b>anytime touchdown:</b> <span class="muted">not posted at our books</span>', tileHead(m, null) + '<div class="fair">not posted at our books</div>') : '';
      const ours = oursOf(m.yes, y);
      const s = '<b>anytime touchdown:</b> best <span class="num">' + esc(quoteText(y)) + '</span>, price needs <span class="num">' + esc(Number(y.be).toFixed(1)) + '%</span>' + (ours ? ' <span class="muted">(ours ' + esc(quoteText(ours)) + ')</span>' : '') + '. <span class="muted">One-sided: the vig stays in.</span>';
      return tileWrap(m, s, tileHead(m, null) + '<div class="sbs one">' + sideBub('Yes', y, ours) + '</div><div class="fair"><div class="mbar"><i style="width:' + Math.max(0, Math.min(100, Number(y.be))) + '%"></i></div>price needs <span class="num">' + esc(Number(y.be).toFixed(1)) + '%</span> · one-sided, the vig stays in</div>');
    }
    if (m.market === 'player_tds_over') {
      const rs = (m.rungs || []).map((r) => { const o = pq(r.over); return o ? { r: r, o: o } : null; }).filter(Boolean);
      if (!rs.length) return '';
      const s = '<b>touchdowns ladder:</b> <span class="num">' + esc(rs.map((x) => Math.ceil(Number(x.r.line)) + '+ at ' + quoteText(x.o) + ' (' + Number(x.o.be).toFixed(1) + '% needed)').join(' · ')) + '</span> <span class="muted">One-sided.</span>';
      return tileWrap(m, s, tileHead(m, null) + '<div class="sbs">' + rs.map((x) => sideBub(Math.ceil(Number(x.r.line)) + '+', x.o, null)).join('') + '</div><div class="fair">one-sided prices: the vig stays in</div>');
    }
    const main = m.main;
    let s = null, body = '';
    if (main) {
      const o = pq(main.over), u = pq(main.under);
      if (!o && !u) {
        if (propsState.ours) { s = '<b>' + esc(m.label) + ' ' + esc(main.line) + ':</b> <span class="muted">not posted at our books in this pull</span>'; body = tileHead(m, main.line) + '<div class="fair">not posted at our books in this pull</div>'; }
      } else {
        const oo = oursOf(main.over, o), uo = oursOf(main.under, u), bits = [];
        if (o) bits.push('best over <span class="num">' + esc(quoteText(o)) + '</span>' + (oo ? ' <span class="muted">(ours ' + esc(quoteText(oo)) + ')</span>' : ''));
        if (u) bits.push('best under <span class="num">' + esc(quoteText(u)) + '</span>' + (uo ? ' <span class="muted">(ours ' + esc(quoteText(uo)) + ')</span>' : ''));
        s = '<b>' + esc(m.label) + ' ' + esc(main.line) + ':</b> ' + bits.join(', ') + '.';
        if (main.cons != null) s += " Market's fair chance of the over: <span class=\"num\">" + esc(Number(main.cons).toFixed(0)) + '%</span> <span class="muted">(' + esc(main.ncons) + ' books, vig removed)</span>.';
        else s += ' <span class="muted">Fair chance unavailable (one book at this line).</span>';
        body = tileHead(m, main.line) + '<div class="sbs">' + sideBub('Over', o, oo) + sideBub('Under', u, uo) + '</div>' +
          (main.cons != null ? '<div class="fair"><div class="mbar"><i style="width:' + Math.max(0, Math.min(100, Number(main.cons))) + '%"></i></div>fair chance of the over <span class="num">' + esc(Number(main.cons).toFixed(0)) + '%</span> · ' + esc(main.ncons) + ' books, vig removed</div>' : '<div class="fair">fair chance unavailable (one book at this line)</div>');
      }
    }
    const rungs = rungLines(m, k);
    if (s == null && !rungs) return '';
    if (s == null) { s = '<b>' + esc(m.label) + ':</b> ladder lines only'; body = tileHead(m, null); }
    // MATCHUP P3 (2026-12-13): what the opposing defense allows, from the file, whether or not it moves the projection
    if (m.matchup && m.matchup.text) { s += ' <span class="muted">' + esc(m.matchup.text) + '.</span>'; body += '<div class="mline">' + esc(m.matchup.text) + '</div>'; }
    return tileWrap(m, s, body, rungs);
  }
  // a player is an expanding row; the market chips show while it is closed
  function playerRow(g, p, age) {
    const k = g.event_id + '|' + p.player;
    const tiles = (p.markets || []).filter(marketVisible).map((m) => ({ m: m, t: marketTile(m, k + '|' + m.market) })).filter((x) => x.t);
    if (!tiles.length) return '';
    // MATCHUP P1 (2026-12-13): a game whose spread adjustment did not run says so on every player row
    const moff = g.matchup && g.matchup.on === false ? '<span class="lb moff">matchup adjustment: off</span>' : '';
    // HIT-4 ELIGIBLE (2026-12-13): snap share, touches and injury status in plain words on every row, pass or fail
    const pe = p.eligibility;
    const pel = pe && pe.text ? '<span class="pel small ' + (pe.passes ? 'muted' : 'fail') + '">' + esc(cap1(pe.text)) + '.' + (pe.passes ? '' : ' Left out of parlays: ' + esc(pe.reason || '') + '.') + '</span>' : '';
    return '<details class="pplayer prow"' + heldAttr('players', k, false) + '><summary><span class="pname">' + esc(p.player) + '</span>' + moff + '<span class="mks">' + tiles.map((x) => mkChip(x.m.market, x.m.label)).join('') + '</span>' + pel + (age ? '<span class="page small muted">' + esc(age) + '</span>' : '') + '</summary>' +
      '<div class="mtiles">' + tiles.map((x) => x.t).join('') + '</div></details>';
  }
  function marketOptions(d) {
    const seen = {};
    (d.this_week || []).forEach((g) => (g.players || []).forEach((p) => (p.markets || []).forEach((m) => { seen[m.market] = m.label; })));
    const keys = Object.keys(seen).sort();
    return '<option value="all"' + (propsState.market === 'all' ? ' selected' : '') + '>All markets</option>' +
      keys.map((k) => '<option value="' + esc(k) + '"' + (propsState.market === k ? ' selected' : '') + '>' + esc(cap1(seen[k])) + '</option>').join('');
  }
  function propsFreshness(d, w) {
    const m = d.meta || {};
    const age = ageHours(m.pull_at);
    const limit = (w && w.rules && w.rules.stale_after_hours) || PROPS_STALE_HOURS;
    const stale = age != null && age > limit;
    return { age: age, limit: limit, stale: stale, when: tsShort(m.pull_at) };
  }
  function pricesPanel(d, w) {
    const m = d.meta || {}, fr = propsFreshness(d, w);
    const games = d.this_week || [];
    let h = '<div class="panel" id="props-prices"><div class="ph"><h2>' + secHead('prices', 'target', "This week's prop prices", games.length) + '</h2><span class="sub">' + esc(games.length) + ' game' + (games.length === 1 ? '' : 's') + ' · ' + esc(games.reduce((n, g) => n + (g.players || []).length, 0)) + ' players · captured ' + esc(fr.when) + '</span></div><div class="pb" id="psb-prices"' + secHid('prices') + '>';
    h += '<div class="pctl"><label class="small sec" for="pf-market">Market</label><select id="pf-market" class="btn" aria-label="Market">' + marketOptions(d) + '</select>' +
      '<button type="button" class="btn' + (propsState.ours ? ' on' : '') + '" id="pf-ours" aria-pressed="' + (propsState.ours ? 'true' : 'false') + '">Our books only</button>' +
      '<button type="button" class="btn" id="pf-expand">Expand all</button><button type="button" class="btn" id="pf-collapse">Collapse all</button>' +
      '<span class="small muted">Best price on the board; "ours" = the best of ' + esc((m.books_seen || []).filter((b) => (d.shadow && d.shadow.candidate_books || []).indexOf(b) >= 0).map(bookName).join(', ') || 'DraftKings, FanDuel, BetMGM') + '.</span></div>';
    if (!games.length) return h + '<div class="empty" id="props-empty"><b>No prop capture yet</b>' + esc(m.note || '') + '</div></div></div>';
    games.forEach((g) => {
      const rows = (g.players || []).map((p) => playerRow(g, p, priceAge(m.pull_at))).filter(Boolean);
      h += '<details class="pgame" id="pg-' + esc(g.event_id) + '"' + heldAttr('games', g.event_id, !g.started) + '><summary><span class="mu">' + esc(g.away) + ' @ ' + esc(g.home) + '</span><span class="small num sec">' + esc(kick(g.kickoff)) + '</span>' +
        (g.started ? pill('neutral', 'Kicked off — prices are the record of the pull') : pill('watch', 'Not started')) + '<span class="bub">' + esc(rows.length) + '</span><span class="small muted">player' + (rows.length === 1 ? '' : 's') + (g.week != null ? ' · week ' + esc(g.week) : '') + '</span></summary>';
      if (g.matchup && g.matchup.text) h += '<div class="small ' + (g.matchup.on ? 'muted' : 'sec') + ' pmatch" id="pm-' + esc(g.event_id) + '">' + esc(cap1(g.matchup.text)) + '.</div>';
      h += rows.length ? '<div class="pplayers">' + rows.join('') + '</div>' : '<div class="empty">No price in this pull matches the filter.</div>';
      h += '</details>';
    });
    if (m.size_note) h += '<div class="note small muted" style="margin-top:8px">File trimmed to the size budget: ' + esc(m.size_note) + '</div>';
    return h + '</div></div>';
  }
  function hitPanel(d) {
    const hr = d.hit_rate || {}, tbl = hr.table || [];
    let h = '<div class="panel" id="props-hit"><div class="ph"><h2>' + secHead('hit', 'chart', 'How props have actually hit', tbl.length) + '</h2><span class="sub">every captured price, graded on the real stat line · ' + esc(fmtN(hr.rows)) + ' rows</span></div><div class="pb" id="psb-hit"' + secHid('hit') + '>';
    h += '<p class="small sec">Each row: the share of prices in that band that cashed against the share the price needed. "Price needed" has the vig removed where the same book quoted the other side (two-sided), else it is the raw breakeven. Rows with fewer than ' + esc(hr.small_sample_n || 100) + ' graded are greyed: too few to trust. Descriptive, not an angle.</p>';
    if (!tbl.length) return h + '<div class="empty" id="props-hit-empty"><b>Nothing graded yet.</b>' + esc(hr.note || '') + '</div></div></div>';
    // SPRINT 11-04 T6: market groups (collapsed by default) expand to their price bands; each band shows hit % against
    // needed % as two bars, W / L / P and a diff bubble; the plain sentence stays as the row's accessible text
    const groups = [];
    tbl.forEach((r) => { let g = groups[groups.length - 1]; if (!g || g.market !== r.market) { g = { market: r.market, label: r.label, rows: [] }; groups.push(g); } g.rows.push(r); });
    const wd = (x) => x == null ? 0 : Math.max(0, Math.min(100, Number(x)));
    groups.forEach((g) => {
      h += '<details class="hgroup"' + heldAttr('groups', g.market, false) + '><summary>' + mkChip(g.market, g.label || g.market) + '<span class="bub">' + esc(g.rows.length) + '</span><span class="small muted">price band' + (g.rows.length === 1 ? '' : 's') + '</span></summary>';
      g.rows.forEach((r) => {
        const n = Number(r.wins) + Number(r.losses);
        const s = cap1(r.label || r.market) + ' ' + bandWords(r.band) + ': hit ' + (r.hit_pct == null ? '—' : Number(r.hit_pct).toFixed(1) + '%') + ' of the time, price needed ' + (r.implied_pct == null ? '—' : Number(r.implied_pct).toFixed(1) + '%') + '. ' + fmtN(n) + ' graded.';
        const cls = r.diff_pts > 0 ? 'up' : r.diff_pts < 0 ? 'down' : '';
        h += '<div class="hrow' + (r.small_sample ? ' small' : '') + '"><span class="s psr">' + esc(s) + '</span><div class="hv" aria-hidden="true"><span class="band">' + esc(cap1(bandWords(r.band))) + '</span>' +
          '<div class="hbars"><div class="hb"><span>hit</span><span class="track"><i class="' + cls + '" style="width:' + wd(r.hit_pct) + '%"></i></span><span class="num">' + esc(r.hit_pct == null ? '—' : Number(r.hit_pct).toFixed(1) + '%') + '</span></div>' +
          '<div class="hb"><span>needed</span><span class="track"><i class="need" style="width:' + wd(r.implied_pct) + '%"></i></span><span class="num">' + esc(r.implied_pct == null ? '—' : Number(r.implied_pct).toFixed(1) + '%') + '</span></div></div>' +
          '<span class="nums">W ' + esc(r.wins) + ' · L ' + esc(r.losses) + ' · P ' + esc(r.pushes) + ' · two-sided ' + esc(r.two_sided) + '</span><span class="bub2 ' + cls + '">diff ' + esc(signed(r.diff_pts)) + ' pts</span></div>' +
          (r.small_sample ? pill('watch', 'too few to trust') : '') + '</div>';
      });
      h += '</details>';
    });
    return h + '</div></div>';
  }
  // SPRINT 11-04 T7: the record as tiles (picks, settled, hit rate, avg price needed, avg closing value, readings, beat close)
  // plus a bar toward the gate's 40; the baseline record sits collapsed under its own label
  function recTiles(rec, id) {
    const t = (k, v, cls) => '<div class="cnt"><div class="v' + (cls ? ' ' + cls : '') + '">' + esc(v) + '</div><div class="k">' + k + '</div></div>';
    const clvN = rec.clv_n != null ? rec.clv_n : 0;
    const clvCls = rec.avg_clv_pts == null || clvN < 10 ? '' : rec.avg_clv_pts > 0 ? 'up' : rec.avg_clv_pts < 0 ? 'down' : '';
    return '<div class="cnts rtiles"' + (id ? ' id="' + id + '"' : '') + '>' + t('PICKS', rec.picks != null ? rec.picks : '—') + t('SETTLED', rec.settled != null ? rec.settled : '—') +
      t('HIT RATE', rec.hit_pct == null ? '—' : Number(rec.hit_pct).toFixed(1) + '%') + t('AVG PRICE NEEDED', rec.avg_breakeven_pct == null ? '—' : Number(rec.avg_breakeven_pct).toFixed(1) + '%') +
      t('AVG CLOSING VALUE', rec.avg_clv_pts == null ? '—' : signed(rec.avg_clv_pts, 2) + ' pts', clvCls) + t('READINGS', rec.clv_n != null ? rec.clv_n : '—') +
      t('BEAT CLOSE', rec.beat_close_pct == null ? '—' : Number(rec.beat_close_pct).toFixed(1) + '%') + '</div>';
  }
  function shadowCard(p) {
    const res = p.result ? pill(p.result === 'hit' ? 'survivor' : p.result === 'miss' ? 'against' : 'neutral', p.result === 'pending' ? 'pending' : p.result.replace('_', ' ')) : '';
    // PROPS v2.1 F4 (E1): rule-v2 rows are the labelled baseline and never count toward the Nov 10 gate
    const base = p.baseline ? '<span class="tag baseline">baseline — not counted</span>' : '';
    const key = pickKey(p);
    let h = '<div class="card sc" data-key="' + esc(key) + '"><div class="l1"><span class="tag nobet">SHADOW · $0</span>' + base + res + '<span class="small muted num">' + esc(kick(p.kickoff)) + '</span></div>';
    h += '<div class="mu">' + esc(p.game) + ' · ' + esc(p.player) + '</div>';
    h += '<ul class="lines">' + (p.card || []).map((c, i) => '<li class="' + (i === 3 ? 'shadow' : '') + '"><b>' + esc(c.label) + '</b>' + esc(c.text) + '</li>').join('') + '</ul>';
    if (p.clv_pts != null) h += '<div class="small sec" style="margin-top:6px">Closing-line value <span class="num">' + esc(signed(p.clv_pts, 2)) + ' pts</span> vs the ' + esc(stamp(p.close_stamp)) + ' pull</div>';
    else if (p.clv_note) h += '<div class="small muted" style="margin-top:6px">Closing-line value: ' + esc(p.clv_note) + '</div>';
    return h + '<a class="cta-l" href="#/props/' + esc(key) + '">Open the pick ›</a></div>';
  }
  function shadowPanel2(d) {
    const sh = d.shadow || {}, rec = sh.record || {};
    let h = '<div class="panel" id="props-shadow"><div class="ph"><h2>' + secHead('shadow', 'eye', 'Shadow picks (no money)', (sh.this_week || []).length) + '</h2><span class="sub">zero stake · logged before kickoff · graded on hit rate and closing-line value</span></div><div class="pb" id="psb-shadow"' + secHid('shadow') + '>';
    if (/^v2/.test(sh.rule_version || '')) h += '<p class="small sec">Rule ' + esc(sh.rule_version) + ': the model projects every quoted player (role baseline, own history, game script, injuries) as a full outcome distribution; a pick exists when its chance of a side at the posted line beats what the best price at one of our books (' + esc((sh.candidate_books || []).map(bookName).join(', ')) + ') needs by at least <span class="num">' + esc(sh.min_edge_pts) + '</span> points' + (sh.guard_pts != null ? ', and the model sits within <span class="num">' + esc(sh.guard_pts) + '</span> points of the market\'s own consensus' : '') + '. Nothing here is a bet.</p>';
    else h += '<p class="small sec">Rule ' + esc(sh.rule_version || '—') + ': a pick exists only when one of our books (' + esc((sh.candidate_books || []).map(bookName).join(', ')) + ') posts a price whose breakeven sits at least <span class="num">' + esc(sh.min_edge_pts) + '</span> points below the other books\' no-vig consensus at the same line' + (sh.min_edge_placeholder ? ' <span class="muted">(placeholder bar — Q decides)</span>' : '') + '. A price rule, not a prediction. Nothing here is a bet.</p>';
    const picks = sh.this_week || [];
    if (!picks.length) h += '<div class="empty" id="shadow-empty"><b>No shadow picks this week.</b>' + ((sh.evaluated_pulls || []).length ? esc((sh.evaluated_pulls || []).length) + ' pull' + ((sh.evaluated_pulls || []).length === 1 ? '' : 's') + ' evaluated (' + esc((sh.evaluated_pulls || []).map(stamp).join(', ')) + '); no price cleared the bar.' : 'No pull evaluated yet.') + '</div>';
    else picks.forEach((p) => { h += shadowCard(p); });
    h += '<div class="tiny" style="margin:12px 0 6px">Running record · all weeks' + (rec.rule_version ? ' · rule ' + esc(rec.rule_version) : '') + '</div>';
    h += recTiles(rec, 'props-record');
    h += '<div class="gbar"><span class="pbar" aria-hidden="true"><i style="width:' + (rec.settled == null ? 0 : Math.min(100, rec.settled / PROPS_GATE_N * 100)) + '%"></i></span><span>settled <span class="num">' + esc(rec.settled != null ? rec.settled : '—') + '</span> of ' + PROPS_GATE_N + ' toward the program gate</span></div>';
    // MATCHUP C2 (rule v2.2): an earlier counting rule keeps its own record, labelled counted, under the current one
    (sh.prior_records || []).forEach((x) => { h += '<details class="base prior"' + heldAttr('base', 'prior-' + x.version, false) + '><summary>Record · ' + esc(x.label || ('rule ' + x.version)) + '</summary>' + recTiles(x.record || {}) + '</details>'; });
    if (sh.baseline_record) h += '<details class="base"' + heldAttr('base', 'baseline', false) + '><summary>Baseline record · rule ' + esc(sh.baseline_record.rule_version || sh.baseline_version || '—') + ' — ' + esc(sh.baseline_label || 'baseline — not counted') + '</summary>' + recTiles(sh.baseline_record) + '</details>';
    // SESSION 10-24 Lane C C1 (Asana 1219855073629866; decision E2 on 1219842461346771): the 11-10 pass test is avg CLV > 0 on
    // >= 40 settled blind v2.1 picks; hit - implied stays on the page as information only, never a gate condition.
    h += '<p class="small muted" id="props-gate">Program gate (read 2026-11-10): at least 40 settled blind v2.1 picks and average closing-line value above 0. Hit rate vs what the prices needed is shown for information' + (rec.hit_minus_implied_pts != null ? ' (now ' + esc(signed(rec.hit_minus_implied_pts, 2)) + ' pts, informational)' : '') + '. ' + (sh.note ? esc(sh.note) : '') + '</p>';
    return h + '</div></div>';
  }
  // PROPS v2 P7 (SPRINT 2026-10-23, Asana 1219855016156419): the "Research picks" list sits directly under the research-only
  // banner. SPRINT 11-04 T3: it reads like Ranked Opportunities - a table on desktop, Week-feed cards on the phone, best edge
  // first (a display order), filter pills whose counts are the file's rows. No tag, no stake, no lane word (D1). A row or card
  // opens the pick drawer (T4). Market labels carry their own colour tokens (blue / teal / violet / steel).
  const MK_FAM = (mk) => /pass/.test(mk) ? 'pass' : /rush/.test(mk) ? 'rush' : /recep/.test(mk) ? 'rec' : /td/.test(mk) ? 'td' : 'other';
  const mkChip = (mk, lbl) => '<span class="mk mk-' + MK_FAM(String(mk || '')) + '">' + esc(cap1(lbl || mk || 'market')) + '</span>';
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const pickKey = (p) => slug([p.pull_stamp || 'nopull', p.player, p.market, p.side, p.line, p.rule_version].join(' '));
  const RF = [['all', 'All'], ['main', 'Main lines'], ['rung', 'Ladder rungs'], ['over', 'Over'], ['under', 'Under']];
  const isRung = (p) => p.pick_kind ? p.pick_kind === 'rung' : p.rung != null;
  const rfMatch = (f, p) => f === 'all' || (f === 'main' ? !isRung(p) : f === 'rung' ? isRung(p) : f === 'over' ? p.side === 'Over' : p.side === 'Under');
  // research rows joined to their shadow row (the shadow row carries pull_stamp, the card and the model inputs)
  function pickRows(d) {
    const sh = (d && d.shadow) || {}, tw = sh.this_week || [];
    const same = (a, b) => a.player === b.player && a.market === b.market && a.side === b.side && Number(a.line) === Number(b.line) && a.rule_version === b.rule_version;
    const rows = (sh.research_picks || []).map((p) => { const s = tw.find((x) => same(x, p)) || null; return { p: p, s: s, key: pickKey(s || p) }; });
    const only = tw.filter((s) => !rows.some((r) => r.s === s)).map((s) => ({ p: s, s: s, key: pickKey(s) }));
    return { research: rows, all: rows.concat(only) };
  }
  const resPill = (p) => { const r = p.result || 'pending'; return pill(r === 'hit' ? 'survivor' : r === 'miss' ? 'against' : r === 'pending' ? 'watch' : 'neutral', String(r).replace('_', ' ')); };
  const pickLabels = (p, sh) => '<span class="lbls">' + mkChip(p.market, p.label) + '<span class="lb">' + (isRung(p) ? 'Ladder rung' : 'Main line') + '</span>' +
    (p.baseline ? '<span class="tag baseline">' + esc(sh.baseline_label || 'baseline — not counted') + '</span>' : '<span class="lb">Counted</span>') + '<span class="tag nobet">SHADOW · $0</span></span>';
  const pickText = (p) => esc(p.side) + ' ' + esc(p.line) + ' <span class="muted">(' + esc(price(p.price)) + ')</span>';
  const clvText = (p) => p.clv_pts != null ? 'Closing value <span class="num">' + esc(signed(p.clv_pts, 2)) + ' pts</span>' : 'Closing value —';
  // model chance (anchored when the row carries it) against what the price needs: two bubbles and a thin bar (width = the %)
  function mvn(p, big) {
    const has = p.model_pct != null;
    const v = has ? (p.anchored_pct != null ? p.anchored_pct : p.model_pct) : p.consensus_pct, need = p.breakeven_pct;
    const cls = v == null || need == null ? '' : Number(v) > Number(need) ? 'up' : Number(v) < Number(need) ? 'down' : '';
    const wd = (x) => x == null ? 0 : Math.max(0, Math.min(100, Number(x)));
    return '<div class="mvn"><span class="bub2 ' + cls + '">' + (has ? (p.anchored_pct != null ? 'anchored ' : 'model ') : 'market ') + esc(pct(v)) + '</span><span class="bub2">needs ' + esc(pct(need)) + '</span></div>' +
      '<div class="mbar' + (big ? ' big' : '') + '" aria-hidden="true"><i class="' + cls + '" style="width:' + wd(v) + '%"></i><b style="left:' + wd(need) + '%"></b></div>' +
      '<div class="q small muted">' + (has && p.anchored_pct != null ? 'model ' + esc(pct(p.model_pct)) + ' · ' : '') + (has ? 'edge ' : 'gap ') + '<span class="num">' + esc(signed(p.edge_pts, 1)) + ' pts</span></div>';
  }
  function pickCard(r, sh) {
    const p = r.p;
    return '<div class="card fc rc" id="rc-' + esc(r.key) + '" data-key="' + esc(r.key) + '"><div class="l1">' + pickLabels(p, sh) + resPill(p) + '</div>' +
      '<div class="mu">' + esc(p.player) + '</div><div class="ko">' + esc(p.game) + ' · ' + esc(kick(p.kickoff)) + '</div>' +
      '<div class="cap">The pick</div><div class="sug">' + pickText(p) + '</div><div class="off">' + esc(cap1(p.label || p.market)) + ' · at ' + esc(bookName(p.book)) + '</div>' +
      '<div class="cap">Model vs what the price needs</div>' + mvn(p) + '<div class="off">' + clvText(p) + '</div>' +
      '<a class="cta" href="#/props/' + esc(r.key) + '">Open the pick ›</a></div>';
  }
  function researchList(d) {
    const sh = (d && d.shadow) || {};
    const rows = pickRows(d).research.slice().sort((a, b) => (b.p.edge_pts != null ? b.p.edge_pts : -1e9) - (a.p.edge_pts != null ? a.p.edge_pts : -1e9));
    const picks = rows.map((r) => r.p), f = propsUi.rf;
    const shown = rows.filter((r) => rfMatch(f, r.p));
    let h = '<section class="research" id="props-research" aria-label="Research picks"><div class="rhead"><h2 class="rh">' + secHead('research', 'eye', 'Research picks', picks.length) + '</h2><span class="tiny">zero stake · ' + (picks.length ? esc(picks.length) + ' this week' : 'none this week') + '</span>' +
      '<span class="small muted">' + (/^v2/.test(sh.rule_version || '') ? 'Rule ' + esc(sh.rule_version) + ': the model\'s chance of a side at the posted line vs what the price needs, bar ' + esc(sh.min_edge_pts) + ' pts' + (sh.guard_pts != null ? ', guard ' + esc(sh.guard_pts) + ' pts' : '') + (sh.baseline_version ? '; rule ' + esc(sh.baseline_version) + ' rows are the baseline and never count' : '') + '. Not bets.' : 'Rule ' + esc(sh.rule_version || '—') + '. Not bets.') + '</span></div><div class="psb" id="psb-research"' + secHid('research') + '>';
    if (!picks.length) return h + '<div class="rrow muted small">No research pick registered this week' + ((sh.evaluated_pulls || []).length ? ' (' + esc((sh.evaluated_pulls || []).length) + ' pull' + ((sh.evaluated_pulls || []).length === 1 ? '' : 's') + ' evaluated).' : '.') + '</div></div></section>';
    h += '<div class="rpills" id="rpills" role="group" aria-label="Filter research picks">' + RF.map((x) => '<button type="button" data-rf="' + x[0] + '" aria-pressed="' + (f === x[0] ? 'true' : 'false') + '" class="' + (f === x[0] ? 'on' : '') + '">' + esc(x[1]) + ' <span class="n">' + rows.filter((r) => rfMatch(x[0], r.p)).length + '</span></button>').join('') + '</div>';
    h += '<div class="small muted rnote">Sorted by edge over what the price needs, best first (a display order) · ' + shown.length + ' of ' + rows.length + ' shown</div>';
    if (!shown.length) h += '<div class="empty">No research pick matches that filter.</div>';
    else {
      h += '<div class="opps rboard desk"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Player</th><th>Labels</th><th>The pick</th><th>Model vs needs</th><th>Status</th><th></th></tr></thead><tbody>';
      shown.forEach((r) => {
        const p = r.p;
        h += '<tr class="row" id="rp-' + esc(r.key) + '" data-key="' + esc(r.key) + '"><td><div class="mu">' + esc(p.player) + '</div><div class="ko">' + esc(p.game) + ' · ' + esc(kick(p.kickoff)) + '</div></td>' +
          '<td>' + pickLabels(p, sh) + '</td><td><div class="sug">' + pickText(p) + '</div><div class="q">at ' + esc(bookName(p.book)) + '</div></td><td class="mvc">' + mvn(p) + '</td>' +
          '<td>' + resPill(p) + '<div class="q">' + clvText(p) + '</div></td>' +
          '<td><a class="rev" href="#/props/' + esc(r.key) + '" aria-label="Open the pick: ' + esc(p.player + ' ' + (p.label || p.market) + ' ' + String(p.side).toLowerCase() + ' ' + p.line) + '">' + ICON.chev + '</a></td></tr>';
      });
      h += '</tbody></table></div></div><div class="pp-phone rcards">' + shown.map((r) => pickCard(r, sh)).join('') + '</div>';
    }
    if (sh.record_line) h += '<div class="rrow small muted">' + esc(sh.record_line) + '</div>';
    (sh.prior_records || []).forEach((x) => { if (x.record_line) h += '<div class="rrow small muted">' + esc(x.record_line) + ' (counted, no longer registering)</div>'; });
    if (sh.baseline_record_line) h += '<div class="rrow small muted">' + esc(sh.baseline_record_line) + '</div>';
    return h + '</div></section>';
  }
  // T4: the pick drawer - the evidence view's $drawer and backdrop (right side on desktop, a full page with Back on the
  // phone), route #/props/<pick_key>. It never dispatches nfl-edge:evidence, so bets.js cannot add a Log control to a prop;
  // a pick_key the file does not hold closes quietly and leaves the board in place.
  const WHY = [['projection', 'Projection', (v) => v], ['proj_base', 'Role baseline', (v) => v], ['script_mult', 'Game script', (v) => '×' + v], ['injury_mult', 'Injury', (v) => '×' + v],
               ['role', 'Role', (v) => v], ['anchor_w', 'Market anchor weight', (v) => v], ['anchored_pct', 'Anchored chance', pct], ['model_pct', 'Raw model chance', pct]];
  function pickHtml(r, sh) {
    const p = Object.assign({}, r.s || {}, r.p), card = (r.s && r.s.card) || p.card || [];
    let h = '<div class="ev pk" id="pick" data-key="' + esc(r.key) + '">';
    h += '<div class="evh"><div><div class="tiny">' + pickLabels(p, sh) + '</div><h2>' + esc(p.player) + '</h2><div class="ko">' + esc(p.game) + ' · ' + esc(kick(p.kickoff)) + '</div>' +
      '<div class="note">' + esc(cap1(p.label || p.market)) + ' · ' + esc(p.side) + ' ' + esc(p.line) + ' (' + esc(price(p.price)) + ') at ' + esc(bookName(p.book)) + ' · pull ' + esc(p.pull_stamp ? stamp(p.pull_stamp) : '—') + ' · rule ' + esc(p.rule_version || '—') + '</div></div>' +
      '<button type="button" class="close" id="pd-close" aria-label="Close the pick"><span class="only-desk">Close</span><span class="only-phone">‹ Back</span></button></div>';
    h += '<section><h3>The card</h3>' + (card.length ? '<ul class="lines">' + card.map((c, i) => '<li class="' + (i === 3 ? 'shadow' : '') + '"><b>' + esc(c.label) + '</b>' + esc(c.text) + '</li>').join('') + '</ul>' : '<div class="small sec">No card in the file for this row.</div>') + '</section>';
    const why = WHY.filter((x) => p[x[0]] != null);
    h += '<section><h3>Why the model likes it</h3>' + (why.length ? '<div class="wtiles">' + why.map((x) => '<div class="wt"><div class="k">' + esc(x[1]) + '</div><div class="v">' + esc(x[2](p[x[0]])) + '</div></div>').join('') + '</div>' : '<div class="small sec">This row carries no model inputs (rule ' + esc(p.rule_version || '—') + ': a price rule, not a projection).</div>') + '</section>';
    if (p.matchup) h += '<section><h3>The matchup</h3><div class="small sec">' + esc(p.matchup) + '.' + (p.opp_mult != null && Number(p.opp_mult) !== 1 ? ' Projection adjusted x' + esc(Number(p.opp_mult).toFixed(2)) + ' for it.' : ' Shown for information: it does not move the projection.') + '</div></section>';
    h += '<section><h3>Model vs what the price needs</h3>' + mvn(p, true) + '</section>';
    h += '<section><h3>Closing value</h3><div class="small sec">' + (p.clv_pts != null ? 'Closing-line value <span class="num">' + esc(signed(p.clv_pts, 2)) + ' pts</span> vs the ' + esc(stamp(p.close_stamp)) + ' pull' : 'Closing-line value not available yet' + (p.clv_note && p.clv_note !== 'n/a' ? ': ' + esc(p.clv_note) : ' (the file records n/a).')) + '</div></section>';
    h += '<section><h3>Result</h3><div class="small sec">' + resPill(p) + ' · stat value <span class="num">' + esc(p.value != null ? p.value : '—') + '</span>' + (p.status ? ' · ' + esc(p.status) : '') + '</div></section>';
    return h + '</div>';
  }
  function openPick(key) {
    const d = propsUi.d, r = d ? pickRows(d).all.find((x) => x.key === key) : null;
    if (!r) { closeEvidence(false); if (location.hash !== '#/props') location.replace('#/props'); return; }
    if (!state.evidence) state.scrollBefore = window.scrollY;
    state.evidence = 'props:' + key;
    $drawer.innerHTML = pickHtml(r, d.shadow || {});
    $drawer.hidden = false; $backdrop.hidden = false;
    document.body.classList.add('ev-open');
    requestAnimationFrame(() => { $drawer.classList.add('show'); $backdrop.classList.add('show'); });
    $drawer.scrollTop = 0;
    document.getElementById('pd-close').addEventListener('click', () => closeEvidence(true));
  }
  function propsRendered(w, d) {
    propsUi.d = d; propsUi.w = w;
    state.rendered = { view: 'props', id: null };
    const k = propsUi.pending; propsUi.pending = null;
    if (k) openPick(k);
  }
  function renderProps(w, d, err) {
    const m = (d && d.meta) || {};
    const banner = '<div class="banner info" id="banner-props-research"><b>Research only.</b> ' + esc((m.banner || PROPS_BANNER).replace(/^Research only\.\s*/, '')) + '</div>';
    const sh0 = (d && d.shadow) || {};
    const subl = (m.week != null ? 'Week ' + esc(m.week) : 'Week —') + ' · prices captured ' + (m.pull_at ? esc(tsShort(m.pull_at)) : '—') + ' · rule ' + esc(sh0.rule_version || m.rule_version || '—');
    let html = '<div class="head"><div><h1>Props</h1><div class="subl" id="props-subl">' + subl + '</div></div></div>';
    html += banner;
    const empty = !d || !m.pull_stamp;
    if (empty) {
      if (d && d.shadow) html += propsTiles(d, w) + researchList(d);
      html += '<div class="empty" id="props-empty"><b>No prop capture yet</b>' + (err ? 'The props file could not be read. ' : '') + esc(m.note || 'Nothing to show until a prop pull is on disk and the board is built.') + '</div>';
      if (d && d.shadow) html += shadowPanel2(d);
      $main.innerHTML = html;
      if (d) bindProps(w, d);
      window.scrollTo(0, 0);
      announce('props', w);
      propsRendered(w, d);
      return;
    }
    const fr = propsFreshness(d, w);
    if (fr.stale) html += '<div class="banner warn" id="banner-props-odds"><b>Prop prices last captured ' + esc(fr.when) + '</b> (captured ' + esc(Math.floor(fr.age)) + ' h ago, past the ' + esc(fr.limit) + ' h window) — the books have moved; check the sportsbook before relying on a price.</div>';
    html += '<div class="asofline" id="props-asof">Prop prices captured ' + esc(tsFull(m.pull_at)) + ' · pull ' + esc(stamp(m.pull_stamp)) + ' · ' + esc((m.books_seen || []).map(bookName).join(', ') || 'books unavailable') + (m.credits_remaining != null ? ' · Odds API credits remaining ' + esc(fmtN(m.credits_remaining)) : '') + (m.week != null ? ' · week ' + esc(m.week) : '') + '</div>';
    html += propsTiles(d, w) + researchList(d);
    html += pricesPanel(d, w) + hitPanel(d) + shadowPanel2(d);
    $main.innerHTML = html;
    bindProps(w, d);
    const sel = document.getElementById('pf-market');
    if (sel) sel.addEventListener('change', () => { propsState.market = sel.value; state.keepScroll = window.scrollY; renderProps(w, d, null); });
    const ours = document.getElementById('pf-ours');
    if (ours) ours.addEventListener('click', () => { propsState.ours = !propsState.ours; state.keepScroll = window.scrollY; renderProps(w, d, null); });
    window.scrollTo(0, state.keepScroll != null ? state.keepScroll : 0);
    state.keepScroll = null;
    announce('props', w);
    propsRendered(w, d);
  }
  function viewProps(key) {
    setNav('props');
    propsUi.pending = key || null;
    const latest = latestId();
    const go = (w) => {
      renderChrome(w);
      fetchJSON(PROPS_FILE).then((d) => renderProps(w, d, null)).catch((err) => renderProps(w, null, err));
    };
    (latest ? loadWeek(latest) : Promise.resolve(null)).then(go).catch(() => go(null));
  }

  // ------------------------------------------------------------ view: Parlays (#/parlays) — SPRINT 2026-11-29 PARLAYS TAB
  // Read-only board from data/parlays.json (written by `make parlays` on every publish; src/parlays.py combines the props
  // model's own anchored probabilities into per-book slips in three odds tiers). D1 holds: the research-only banner sits above
  // everything, no slip carries a tag or a bet instruction. Every number on the page is the file's (R3): no odds math here.
  // A missing or empty file renders "No parlays built yet" and touches nothing else.
  const PARLAYS_FILE = 'data/parlays.json';
  const TIER_ORDER = ['good_chance', 'medium_shot', 'long_shot'];
  const TIER_FALLBACK = { good_chance: 'Good Chance', medium_shot: 'Medium Shot', long_shot: 'Long Shot' };
  const parlayUi = { book: null, d: null, section: 'all' };
  const money = (v) => v == null || isNaN(v) ? '—' : '$' + Number(v).toFixed(2);
  const slipCount = (tiers) => TIER_ORDER.reduce((n, k) => n + ((tiers && tiers[k]) || []).length, 0);
  // the default book is the FIRST book (in the file's order) that holds any slip; a visit's own choice is kept
  function defaultBook(d) {
    const books = (d.meta && d.meta.books) || Object.keys(d.books || {});
    if (parlayUi.book && d.books && d.books[parlayUi.book]) return parlayUi.book;
    const first = books.find((b) => slipCount((d.books || {})[b]));
    return first || books[0] || null;
  }
  function legRow(l, pays) {
    const p = l.anchored_pct != null ? l.anchored_pct : l.model_pct;
    const cls = p == null || l.breakeven_pct == null ? '' : Number(p) > Number(l.breakeven_pct) ? 'up' : 'down';
    return '<li class="leg"><div class="lh"><span class="lp">' + esc(l.player) + '</span><span class="lpr num">' + esc(price(l.price)) + '</span></div>' +
      '<div class="lm">' + esc(cap1(String(l.side || '').toLowerCase())) + ' <span class="num">' + esc(l.line) + '</span> ' + esc(l.label || l.market) + (l.pick_kind === 'rung' ? ' <span class="lb">alt line</span>' : '') + '</div>' +
      '<div class="lg">' + esc(l.game) + ' · ' + esc(kick(l.kickoff)) + '</div>' + (l.matchup ? '<div class="lmx">' + esc(l.matchup) + '</div>' : '') + (pays || '') +
      '<div class="lv"><span class="bub2 ' + cls + '">model ' + esc(pct(p)) + '</span><span class="bub2">needs ' + esc(pct(l.breakeven_pct)) + '</span></div></li>';
  }
  // PARLAY PAYOUT (2026-12-06): how to place a ticket and which book pays most for the same legs, both from the file. A file
  // written before those fields existed shows neither.
  const placeChip = (t) => t.placement ? '<div class="placerow"><span class="lb place ' + esc(t.placement) + '">Place as: ' + esc(t.placement.toUpperCase()) + '</span></div>' : '';
  function bestLine(t, fmt) {
    const b = t.books_priced || [];
    if (!b.length) return '';
    const text = b.length === 1 ? 'Only ' + bookName(t.book) + ' quotes every leg at these lines.'
      : t.gain_vs_this_book_on_10 > 0 ? 'Pays most at ' + bookName(t.best_book) + ': +' + fmtN(t.best_american) + ' (' + fmt(t.best_pays_on_10) + ' on $10). ' + fmt(t.gain_vs_this_book_on_10) + ' more than here.' : 'Best price is here.';
    // the comparison prices one straight bet; a Trixie's doubles can pay more at a different book (Codex P2)
    return '<div class="bestb">' + (t.placement === 'trixie' && b.length > 1 ? 'All three as one straight bet: ' : '') + esc(text) + (b.length > 1 ? '<div class="num">' + b.slice(0, 3).map((x) => esc(bookName(x.book)) + ' +' + esc(fmtN(x.american))).join(' · ') + '</div>' : '') + '</div>';
  }
  function trixieBlock(s) {
    const n = (id) => (s.legs || []).findIndex((l) => l.id === id) + 1, each = s.placement_stake_total / s.lines.length;
    return '<div class="trixie"><div>4 bets of $' + esc(each) + ', $' + esc(s.placement_stake_total) + ' total. In the app: Round Robin, by 2s and 3s.</div><ul>' +
      s.lines.map((x) => '<li><span>Legs ' + esc(x.legs.map(n).join(' + ')) + ' <span class="num muted">' + esc(price(x.american)) + '</span></span><span>returns <b class="num">' + esc(money(x.returns_on_line_stake)) + '</b></span></li>').join('') + '</ul>' +
      '<div>Any two legs hit: returns <b class="num">' + esc(money(s.returns_if_two_hit_min)) + '</b> to <b class="num">' + esc(money(s.returns_if_two_hit_max)) + '</b> on $' + esc(s.placement_stake_total) + '. All three: returns <b class="num">' + esc(money(s.returns_if_all_hit)) + '</b>.</div>' +
      (s.returns_if_two_hit_max < s.placement_stake_total ? '<div class="short">Two hits do not win back the $' + esc(s.placement_stake_total) + ' on this one.</div>' : '') + '</div>';
  }
  // HIT-2 legs (2026-12-13): the stated chance in plain words, as the file carries it ("about 1 in 6"); an older file has none: no line
  function chanceLine(words, p, id) {
    if (!words) return '';
    return '<div class="chance small" id="' + esc(id) + '">Chance: <b>' + esc(words) + '</b> <span class="muted num">(' + esc(pct(p)) + ')</span></div>';
  }
  function slipCard(s, at) {
    const mcls = s.model_pct == null || s.market_pct == null ? '' : Number(s.model_pct) > Number(s.market_pct) ? 'up' : 'down';
    const s10 = s.stake_10 || {}, s25 = s.stake_25 || {};
    return '<div class="card slip' + (s.fallback ? ' fb' : '') + '" id="slip-' + esc(s.id) + '" data-tier="' + esc(s.tier) + '"><div class="sl1"><span class="lb">' + esc(s.n_legs) + ' legs</span><span class="lb">' + esc(bookName(s.book)) + '</span>' + (s.fallback ? '<span class="lb fbl">shortest available</span>' : '') +
      '<span class="odds num">' + esc(price(s.american)) + '</span></div>' + chanceLine(s.chance_words, s.model_pct, 'ch-' + s.id) + ageLine(at) + placeChip(s) +
      (s.placement === 'trixie' ? trixieBlock(s) : '<div class="pay"><span class="p10">$10 pays <b class="num">' + esc(money(s10.returns)) + '</b></span> <span class="muted">(to win ' + esc(money(s10.profit)) + ')</span> · <span class="p25">$25 pays <b class="num">' + esc(money(s25.returns)) + '</b></span></div>') + bestLine(s, money) +
      '<ol class="legs">' + (s.legs || []).map((l) => legRow(l)).join('') + '</ol>' +
      '<div class="mvn slipmvn"><span class="bub2 ' + mcls + '">model ' + esc(pct(s.model_pct)) + '</span><span class="bub2">market ' + esc(pct(s.market_pct)) + '</span><span class="small muted">decimal ' + esc(s.decimal != null ? Number(s.decimal).toFixed(2) : '—') + '</span></div>' +
      '<div class="mbar" aria-hidden="true"><i class="' + mcls + '" style="width:' + Math.max(0, Math.min(100, Number(s.model_pct) || 0)) + '%"></i><b style="left:' + Math.max(0, Math.min(100, Number(s.market_pct) || 0)) + '%"></b></div>' +
      '<p class="why">' + esc(s.why || '') + '</p></div>';
  }
  function tierPanel(d, book, k) {
    const meta = ((d.meta || {}).tiers || {})[k] || {};
    const tiers = (d.books || {})[book] || {};
    const slips = tiers[k] || [], note = (tiers.notes || {})[k];
    let h = '<div class="panel ptier" id="tier-' + esc(k) + '"><div class="ph"><h2>' + ICON.list.replace('<svg', '<svg aria-hidden="true"') + '<span class="t">' + esc(meta.label || TIER_FALLBACK[k] || k) + '</span><span class="bub">' + esc(slips.length) + '</span></h2>' +
      '<span class="sub tw">' + esc(meta.words || '') + '</span></div><div class="pb">';
    const pwhy = ((d.meta || {}).placement || {}).why;
    if (slips.length && pwhy) h += '<p class="small muted placewhy">' + esc(pwhy) + '</p>';
    if (!slips.length) h += '<div class="empty" id="empty-' + esc(k) + '"><b>No ' + esc(meta.label || TIER_FALLBACK[k] || k) + ' slip at ' + esc(bookName(book)) + '.</b>' + esc(note || 'Nothing fits this window in the newest pull.') + '</div>';
    else {
      h += '<div class="slips">' + slips.map((s) => slipCard(s, (d.meta || {}).pull_at)).join('') + '</div>';
      if (note) h += '<div class="note small muted" id="note-' + esc(k) + '">' + esc(note) + '</div>';
    }
    return h + '</div></div>';
  }
  // LONG LEGS SINGLES 2026-12-06: the book's best long-priced legs, each its own bet. A file from before them has no `singles`: no panel.
  function singlesPanel(d, book) {
    const bk = (d.books || {})[book] || {}, rows = bk.singles, note = (bk.notes || {}).singles, why = ((d.meta || {}).singles || {}).singles_why;
    if (!rows) return '';
    return '<div class="panel ptier" id="singles"><div class="ph"><h2>' + ICON.list.replace('<svg', '<svg aria-hidden="true"') + '<span class="t">Best long legs - bet each on its own</span><span class="bub">' + esc(rows.length) + '</span></h2></div><div class="pb">' +
      (why ? '<p class="small muted placewhy">' + esc(why) + '</p>' : '') +
      (rows.length ? '<div class="card slip solo">' + ageLine((d.meta || {}).pull_at) + placeChip(rows[0]) + '<ol class="legs">' + rows.map((l) => legRow(l, '<div class="lw">$' + esc(l.placement_stake_total) + ' pays <b class="num">' + esc(money(l.pays)) + '</b></div>')).join('') + '</ol></div>' +
        (note ? '<div class="note small muted" id="note-singles">' + esc(note) + '</div>' : '')
        : '<div class="empty" id="empty-singles"><b>No long legs at ' + esc(bookName(book)) + '.</b>' + esc(note || '') + '</div>') + '</div></div>';
  }
  function parlaysFreshness(d, w) {
    const m = d.meta || {};
    const age = ageHours(m.pull_at);
    const limit = (w && w.rules && w.rules.stale_after_hours) || PROPS_STALE_HOURS;
    return { age: age, limit: limit, stale: age != null && age > limit, when: tsShort(m.pull_at) };
  }
  const bookPills = (books, book, count) => '<div class="rpills bookpills" id="parlays-books" role="group" aria-label="Book">' + books.map((b) => {
    const n = count(b);
    return '<button type="button" id="pb-' + esc(b) + '" data-book="' + esc(b) + '" aria-pressed="' + (b === book ? 'true' : 'false') + '" class="' + (b === book ? 'on' : '') + '">' + esc(bookName(b)) + (n == null ? '' : ' <span class="n">' + esc(n) + '</span>') + '</button>';
  }).join('') + '</div>';
  const focusId = (id) => { const el = document.getElementById(id); if (el) el.focus({ preventScroll: true }); };   // a re-render drops keyboard focus
  function bindBooks(w, d, err) {
    $main.querySelectorAll('#parlays-books button').forEach((b) => b.addEventListener('click', () => { parlayUi.book = b.getAttribute('data-book'); state.keepScroll = window.scrollY; renderParlays(w, d, err); focusId('pb-' + parlayUi.book); }));
  }
  function renderParlays(w, d, err) {
    const m = (d && d.meta) || {};
    const subl = (m.week != null ? 'Week ' + esc(m.week) : 'Week —') + ' · prices captured ' + (m.pull_at ? esc(tsShort(m.pull_at)) : '—') + ' · rule ' + esc(m.rule_version || '—');
    let html = '<div class="head"><div><h1>Parlays</h1><div class="subl" id="parlays-subl">' + subl + '</div></div></div>';
    html += '<div class="banner info" id="banner-parlays-research"><b>Research only.</b> ' + esc((m.banner || PROPS_BANNER).replace(/^Research only\.\s*/, '')) +
      ' Even a Good Chance slip loses most of the time: outside the Millionaire Maker, every number here is the props model\'s own chance of each leg, multiplied once per leg, against what the book\'s price needs.</div>';
    const empty = !d || !m.pull_stamp;
    if (empty) {
      html += '<div class="empty" id="parlays-empty"><b>No parlays built yet</b>' + (err ? 'The parlays file could not be read. ' : '') + esc(m.note || 'Nothing to show until a prop pull is on disk and the board is built.') + '</div>';
      // the Millionaire Maker has its own file: with no slips on the page it still shows its ticket (with the book switcher) or its reason
      const mb = millBooks(), tickets = mb.filter((b) => (millUi.d.books[b] || {}).ticket);
      const book = mb.indexOf(parlayUi.book) >= 0 ? parlayUi.book : tickets[0] || mb[0] || null;
      if (tickets.length) html += bookPills(mb, book, () => null);
      html += millPanel(book);
      $main.innerHTML = html;
      bindBooks(w, d, err);
      window.scrollTo(0, state.keepScroll != null ? state.keepScroll : 0);
      state.keepScroll = null;
      announce('parlays', w);
      state.rendered = { view: 'parlays', id: null };
      return;
    }
    const fr = parlaysFreshness(d, w);
    if (fr.stale && !tooOld(m)) html += '<div class="banner warn" id="banner-parlays-odds"><b>Prop prices last captured ' + esc(fr.when) + '</b> (captured ' + esc(Math.floor(fr.age)) + ' h ago, past the ' + esc(fr.limit) + ' h window) — the books have moved; a slip priced here may not be on the board.</div>';
    const books = m.books || Object.keys(d.books || {});
    const book = defaultBook(d);
    parlayUi.book = book;
    const c = m.candidates || {};
    html += '<div class="asofline" id="parlays-asof">Prop prices captured ' + esc(tsFull(m.pull_at)) + ' · pull ' + esc(stamp(m.pull_stamp)) + (c.positive_edge != null ? ' · ' + esc(fmtN(c.positive_edge)) + ' positive-edge legs across ' + esc(books.map(bookName).join(', ')) : '') + (m.week != null ? ' · week ' + esc(m.week) : '') + '</div>';
    html += bookPills(books, book, (b) => tooOld(m) ? 0 : slipCount((d.books || {})[b]));   // HIT-3 fresh: a slip too old to show is not counted
    const sec = parlayUi.section, show = (k) => sec === 'all' || sec === k;
    html += '<div class="rpills bookpills" id="parlays-sections" role="group" aria-label="Section">' + [['all', 'All']].concat(TIER_ORDER.map((k) => [k, TIER_FALLBACK[k]]), [['millionaire', 'Millionaire Maker']])
      .map((x) => '<button type="button" id="ps-' + x[0] + '" data-section="' + x[0] + '" aria-pressed="' + (x[0] === sec ? 'true' : 'false') + '" class="' + (x[0] === sec ? 'on' : '') + '">' + esc(x[1]) + '</button>').join('') + '</div>';
    if (sec !== 'millionaire') html += '<p class="small sec" id="parlays-rule">One book per slip, one leg per game, one leg per player, positive model edge only; the slip shown is the highest-chance combination inside each odds window. "Pays" is the total back on the stake, stake included. Books round each leg on their own, so the posted parlay price can differ by a few numbers.</p>';
    // MATCHUP P1 (2026-12-13): games left out because their point spread was not paired with the player prices
    const ns = m.no_spread || {};
    if (sec !== 'millionaire' && (ns.games || []).length) html += '<div class="note small sec" id="parlays-nospread">' + ns.games.map((g) => '<div><b>' + esc(g.game) + ':</b> ' + esc(g.reason) + (g.legs_left_out ? ' <span class="muted">(' + esc(g.legs_left_out) + ' leg' + (g.legs_left_out === 1 ? '' : 's') + ' left out)</span>' : '') + '</div>').join('') + '</div>';
    // HIT-3 fresh: games the build left out because their prices were too old, then the page's own check of the price age now
    const fg = (m.fresh || {}).games || [];
    const stale = tooOld(m) || (fg.length && !books.some((b) => slipCount((d.books || {})[b]) || (((d.books || {})[b] || {}).singles || []).length));
    if (sec !== 'millionaire' && stale) html += staleBox(m, 'parlays-stale', 'slips');
    if (sec !== 'millionaire' && fg.length) html += '<div class="note small sec" id="parlays-fresh"><b>' + esc(fg[0].reason) + '</b> ' + esc(fg.length) + ' game' + (fg.length === 1 ? '' : 's') + ' left out: ' + esc(fg.map((g) => g.game).join(', ')) + '.</div>';
    const sr = m.script_rule || {};
    if (sec !== 'millionaire' && (sr.games || []).length) html += '<div class="note small sec" id="parlays-blocked">' + sr.games.map((g) => '<div><b>' + esc(g.game) + ':</b> ' + esc(cap1(g.line)) + '.</div>').join('') + '</div>';
    // HIT-4 ELIGIBLE (2026-12-13): legs left out because the player may not play or get the ball, one plain line per game
    const elg = m.eligibility || {};
    if (sec !== 'millionaire' && (elg.games || []).length) html += '<div class="note small sec" id="parlays-eligible">' + elg.games.map((g) => '<div><b>' + esc(g.game) + ':</b> ' + esc(cap1(g.line)) + '.</div>').join('') + '</div>';
    if (!stale) TIER_ORDER.forEach((k) => { if (show(k)) html += tierPanel(d, book, k); });
    if (!stale && show('long_shot')) html += singlesPanel(d, book);
    if (show('millionaire')) html += millPanel(book);
    if (sec === 'all') html += sgpPanel(book);
    $main.innerHTML = html;
    bindSgp();
    bindBooks(w, d, null);
    $main.querySelectorAll('#parlays-sections button').forEach((b) => b.addEventListener('click', () => { parlayUi.section = b.getAttribute('data-section'); state.keepScroll = window.scrollY; renderParlays(w, d, null); focusId('ps-' + parlayUi.section); }));
    window.scrollTo(0, state.keepScroll != null ? state.keepScroll : 0);
    state.keepScroll = null;
    announce('parlays', w);
    state.rendered = { view: 'parlays', id: null };
  }
  function viewParlays() {
    setNav('parlays');
    const latest = latestId();
    const go = (w) => {
      renderChrome(w);
      // the same-game file is optional like the parlays file: a missing one leaves the section saying so and the tiers untouched
      const sgpLoad = fetchJSON(SGP_FILE).then((s) => { sgpUi.d = s; sgpUi.err = null; }).catch((err) => { sgpUi.d = null; sgpUi.err = err; });
      const millLoad = fetchJSON(MILL_FILE).then((x) => { millUi.d = x; millUi.err = null; }).catch((err) => { millUi.d = null; millUi.err = err; });
      Promise.all([sgpLoad, millLoad]).then(() => fetchJSON(PARLAYS_FILE)).then((d) => { parlayUi.d = d; renderParlays(w, d, null); }).catch((err) => renderParlays(w, null, err));
    };
    (latest ? loadWeek(latest) : Promise.resolve(null)).then(go).catch(() => go(null));
  }

  // ------------------------------------------------------------ Millionaire Maker (#millionaire) — SPRINT 2026-12-06 MILLIONAIRE MAKER
  // Read-only from data/millionaire.json (src/millionaire.py: one 6-leg ticket per book, price-shopped, no model). Every number
  // is the file's; no edge and no model chance exists for it. No ticket = the file's reason, never a blank panel. A ticket whose
  // first game has started says so (the page can be open hours after the build).
  const MILL_FILE = 'data/millionaire.json';
  const millUi = { d: null, err: null };
  const millBooks = () => (millUi.d && millUi.d.books && ((millUi.d.meta || {}).books || Object.keys(millUi.d.books))) || [];
  const dollars = (v) => v == null || isNaN(v) ? '—' : '$' + Math.floor(Number(v)).toLocaleString('en-US');   // whole dollars, never rounded up
  function millLeg(l) {
    return '<li class="leg"><div class="lh"><span class="lp">' + esc(l.player) + '</span><span class="lpr num">' + esc(price(l.price)) + '</span></div>' +
      '<div class="lm">' + esc(l.label) + '</div><div class="lg">' + esc(l.game) + ' · ' + esc(kick(l.kickoff)) + '</div>' +
      '<div class="lw">Typical price elsewhere <span class="num">' + esc(price(l.median_other_price)) + '</span></div>' +
      // a quarterback handles every snap: his carries + targets would read as "1 touch a game"
      '<div class="lw">Plays ' + esc(Math.round(l.snap_pct_last3)) + '% of snaps, ' + (l.position === 'QB' ? 'quarterback' : esc(l.touches_last3) + ' touches a game') + '</div>' +
      '<div class="lw">Hit this in ' + esc(l.hit_games) + ' of ' + esc(l.games_played) + ' games</div></li>';
  }
  function millPanel(book) {
    const d = millUi.d, m = (d && d.meta) || {}, rule = m.rule || {}, e = ((d && d.books) || {})[book] || {}, t = e.ticket;
    let h = '<div class="panel ptier" id="millionaire"><div class="ph"><h2>' + ICON.target.replace('<svg', '<svg aria-hidden="true"') + '<span class="t">Millionaire Maker</span></h2>' +
      (rule.legs ? '<span class="sub tw">' + esc(rule.legs) + ' legs, one per game; $' + esc(rule.stake) + ' pays ' + esc(dollars(rule.payout_min)) + ' to ' + esc(dollars(rule.payout_max)) + '</span>' : '') + '</div><div class="pb">';
    if (t && d && tooOld(m)) h += staleBox(m, 'millionaire-stale', 'Millionaire Maker tickets');
    else if (!t) h += '<div class="empty" id="millionaire-empty"><b>No Millionaire Maker ticket' + (book ? ' at ' + esc(bookName(book)) : '') + '.</b>' + esc(e.reason || (millUi.err ? 'The ticket file could not be read.' : 'Nothing has been built yet.')) + '</div>';
    else {
      if (Date.parse(t.earliest_kickoff) <= Date.now()) h += '<div class="banner warn" id="millionaire-started"><b>A game on this ticket has already kicked off.</b> It can no longer be placed as shown.</div>';
      h += '<div class="card slip mill" id="mill-' + esc(t.id) + '"><div class="sl1"><span class="lb">' + esc(t.n_legs) + ' legs</span><span class="lb">' + esc(bookName(t.book)) + '</span></div>' + placeChip(t) +
        ageLine(m.pull_at) + '<div class="millh">$' + esc(rule.stake) + ' pays <b class="num">' + esc(dollars(t.pays_on_10)) + '</b></div><div class="pay">Combined odds <b class="num">+' + esc(fmtN(t.american)) + '</b></div>' + bestLine(t, dollars) +
        '<ol class="legs">' + (t.legs || []).map(millLeg).join('') + '</ol>' +
        '<p class="why" id="millionaire-honest">Market puts this at about 1 in ' + esc(fmtN(t.market_chance_1_in)) + '. The system does not price touchdowns - this ticket is price-shopped, not model-built. Entertainment stake.</p>' +
        '<div class="why" id="millionaire-checks"><b>Before placing</b><ol><li>These prices are from ' + esc(tsShort(m.pull_at)) + '. Books move them.</li><li>The slip’s “to win” must read at or above ' + esc(dollars(rule.payout_min)) + '.</li>' +
        '<li>A leg missing from the book’s app means the player is out.</li>' + (m.note ? '<li>' + esc(m.note) + '</li>' : '') + '</ol></div></div>';
    }
    if (m.math) h += '<p class="small muted" id="millionaire-math">' + esc(m.math) + '</p>';
    return h + '</div></div>';
  }

  // ------------------------------------------------------------ Same Game section (#sgp) — SPRINT 2026-11-29b SAME GAME PARLAY
  // Read-only from data/sgp.json (src/sgp.py: same-game tickets priced with the fitted correlation table). Every number is the
  // file's except the one the viewer types: the book's quoted same-game price for a ticket, kept in this browser only
  // (localStorage, wrapped: a blocked store just means the field starts empty). Its verdict is the quote against the file's
  // fair price - the only arithmetic here. Missing or empty file: the section says so and the three tiers above are untouched.
  const SGP_FILE = 'data/sgp.json';
  const sgpUi = { d: null, err: null, games: {} };
  const QUOTE_KEY = (id) => 'nfl-edge:sgp-quote:' + id;
  function quoteGet(id) { try { const v = window.localStorage.getItem(QUOTE_KEY(id)); return v == null || v === '' ? null : Number(v); } catch (e) { return null; } }
  function quoteSet(id, v) { try { if (v == null || v === '' || isNaN(v)) window.localStorage.removeItem(QUOTE_KEY(id)); else window.localStorage.setItem(QUOTE_KEY(id), String(v)); } catch (e) {} }
  // American -> decimal, the one conversion the verdict needs (a quote the viewer typed, never a file number)
  const amerToDec = (a) => { const p = Number(a); if (!isFinite(p) || Math.abs(p) < 100) return null; return p > 0 ? 1 + p / 100 : 1 + 100 / -p; };
  function quoteVerdict(t, q) {
    const dec = amerToDec(q);
    if (dec == null) return { cls: 'muted', text: 'Type the book’s quoted price for this exact ticket (American, e.g. +450) to see its edge against fair.' };
    const pc = Number(t.p_corr_pct) / 100;
    const ev = pc * dec - 1;
    const vs = dec / Number(t.fair_decimal);
    const word = ev > 0 ? 'above fair' : ev < 0 ? 'below fair' : 'at fair';
    return { cls: ev > 0 ? 'up' : ev < 0 ? 'down' : '', text: 'Quote ' + price(Number(q)) + ' is ' + word + ' (' + Math.round(vs * 100) + '% of the fair price): expected ' + (ev >= 0 ? '+' : '−') + '$' + Math.abs(10 * ev).toFixed(2) + ' per $10 at the model’s ' + pct(t.p_corr_pct) + '.' };
  }
  function sgpLeg(l) {
    const p = l.anchored_pct != null ? l.anchored_pct : l.model_pct;
    const cls = p == null || l.breakeven_pct == null ? '' : Number(p) > Number(l.breakeven_pct) ? 'up' : 'down';
    return '<li class="leg"><div class="lh"><span class="lp">' + esc(l.player) + '</span><span class="lpr num">' + esc(price(l.price)) + '</span></div>' +
      '<div class="lm">' + esc(cap1(String(l.side || '').toLowerCase())) + ' <span class="num">' + esc(l.line) + '</span> ' + esc(l.label || l.market) + (l.pick_kind === 'rung' ? ' <span class="lb">alt line</span>' : '') + '</div>' +
      '<div class="lg">' + esc((l.team || '?') + ' ' + (l.pos || '')) + '</div>' + (l.matchup ? '<div class="lmx">' + esc(l.matchup) + '</div>' : '') +
      '<div class="lv"><span class="bub2 ' + cls + '">model ' + esc(pct(p)) + '</span><span class="bub2">needs ' + esc(pct(l.breakeven_pct)) + '</span></div></li>';
  }
  function sgpPairs(t) {
    const ps = (t.pairs || []).filter((p) => p.cell);
    if (!ps.length) return '<div class="small muted sgp-pairs">No fitted correlation for these pairs: priced as independent.</div>';
    return '<div class="small sec sgp-pairs">' + ps.map((p) => esc(p.a) + ' × ' + esc(p.b) + ': <span class="num">' + esc(signed(p.rho_sides, 2)) + '</span> <span class="muted">(' + esc(p.relation.replace('_', ' ')) + ', ' + esc(fmtN(p.n)) + ' games)</span>').join('<br>') + '</div>';
  }
  function ticketCard(t) {
    const lift = Number(t.lift), lcls = lift > 1.02 ? 'up' : lift < 0.98 ? 'down' : '';
    const q = quoteGet(t.id), v = quoteVerdict(t, q);
    return '<div class="card slip sgpt" id="sgpt-' + esc(t.id) + '"><div class="sl1"><span class="lb">' + esc(t.n_legs) + ' legs</span><span class="lb">' + esc(bookName(t.book)) + '</span><span class="lb">same game</span>' +
      '<span class="odds num" title="fair price">' + esc(price(t.fair_american)) + '</span></div>' + chanceLine(t.chance_words, t.p_corr_pct, 'ch-' + t.id) + ageLine(((sgpUi.d || {}).meta || {}).pull_at) + placeChip(t) +
      '<div class="pay"><span class="fairl">Fair price</span> <b class="num">' + esc(price(t.fair_american)) + '</b> · <span class="straightl">straight parlay would pay</span> <b class="num">' + esc(price(t.american_product)) + '</b></div>' +
      '<ol class="legs">' + (t.legs || []).map(sgpLeg).join('') + '</ol>' +
      '<div class="mvn slipmvn"><span class="bub2 ' + lcls + '">together ' + esc(pct(t.p_corr_pct)) + '</span><span class="bub2">apart ' + esc(pct(t.p_ind_pct)) + '</span><span class="bub2 ' + lcls + '">×' + esc(lift.toFixed(2)) + '</span></div>' +
      sgpPairs(t) +
      '<p class="why">' + esc(t.why || '') + '</p>' +
      '<div class="quote"><label class="small sec" for="q-' + esc(t.id) + '">Book’s quoted price</label><input type="number" step="1" inputmode="numeric" class="btn sgp-quote" id="q-' + esc(t.id) + '" data-id="' + esc(t.id) + '" placeholder="+450" value="' + (q == null ? '' : esc(q)) + '" aria-describedby="qv-' + esc(t.id) + '">' +
      '<div class="small qv ' + v.cls + '" id="qv-' + esc(t.id) + '">' + esc(v.text) + '</div></div></div>';
  }
  function sgpGame(g, book) {
    const k = book + '|' + g.event_id;
    const open = Object.prototype.hasOwnProperty.call(sgpUi.games, k) ? sgpUi.games[k] : true;
    let h = '<details class="pgame sgpg" id="sg-' + esc(g.event_id) + '" data-k="' + esc(k) + '"' + (open ? ' open' : '') + '><summary><span class="mu">' + esc(g.game) + '</span><span class="small num sec">' + esc(kick(g.kickoff)) + '</span><span class="bub">' + esc((g.tickets || []).length) + '</span><span class="small muted">ticket' + ((g.tickets || []).length === 1 ? '' : 's') + ' · ' + esc(g.legs_available) + ' legs in play</span></summary>';
    // MATCHUP P2 (2026-12-13): one plain line when the game-script rule left legs out of this game
    if (g.blocked_line) h += '<div class="small sec sgp-blocked" id="sgb-' + esc(g.event_id) + '">' + esc(cap1(g.blocked_line)) + '.</div>';
    // HIT-4 ELIGIBLE (2026-12-13): one plain line when the sure-to-play check left legs out of this game
    if (g.eligible_line) h += '<div class="small sec sgp-eligible" id="sge2-' + esc(g.event_id) + '">' + esc(cap1(g.eligible_line)) + '.</div>';
    if (g.stale) h += '<div class="empty sgp-empty sgp-stale" id="sge-' + esc(g.event_id) + '"><b>' + esc(g.note || '') + '</b></div>';   // HIT-3 fresh: the game's prices were too old to build from
    // HIT-2 legs (2026-12-13): a game whose settings left no ticket says why in one plain line; an older file keeps its note
    else if (!(g.tickets || []).length && g.no_ticket_line) h += '<div class="empty sgp-empty" id="sge-' + esc(g.event_id) + '"><b>' + esc(g.no_ticket_line) + '</b></div>';
    else if (!(g.tickets || []).length) h += '<div class="empty sgp-empty" id="sge-' + esc(g.event_id) + '"><b>No same-game ticket for ' + esc(g.game) + ' at ' + esc(bookName(book)) + '.</b>' + esc(g.note || '') + '</div>';
    else h += '<div class="slips">' + g.tickets.map(ticketCard).join('') + '</div>';
    return h + '</details>';
  }
  function legsRange(m) {      // the file's own leg range (references/sgp_rule.yaml since HIT-2 legs); an older file: 2 to 4
    const l = m && m.legs;
    return Array.isArray(l) && l.length === 2 ? l[0] + ' to ' + l[1] : '2 to 4';
  }
  function sgpPanel(book) {
    const d = sgpUi.d, m = (d && d.meta) || {}, c = m.corr || {};
    let h = '<div class="panel ptier" id="sgp"><div class="ph"><h2>' + ICON.target.replace('<svg', '<svg aria-hidden="true"') + '<span class="t">Same Game</span>' + (d ? '<span class="bub">' + esc(tooOld(m) && m.pull_stamp ? 0 : ((d.books || {})[book] || { games: [] }).games.reduce((n, g) => n + (g.tickets || []).length, 0)) + '</span>' : '') + '</h2>' +
      '<span class="sub tw">' + esc(legsRange(m)) + ' legs from one game, priced with the fitted correlations; fair price vs what a straight parlay would pay</span></div><div class="pb">';
    if (!d || !m.pull_stamp) {
      h += '<div class="empty" id="sgp-empty"><b>No same-game tickets yet</b>' + (sgpUi.err ? 'The same-game file could not be read. ' : '') + esc(m.note || 'Nothing to show until a prop pull is on disk and the tickets are built.') + '</div>';
      return h + '</div></div>';
    }
    h += '<p class="small sec" id="sgp-rule">' + esc(m.pricing_note || '') + (c.seasons ? ' Correlations fitted on ' + esc(c.seasons[0]) + '–' + esc(c.seasons[c.seasons.length - 1]) + ' (' + esc(c.cells) + ' pair types' + (m.min_p_corr_pct != null ? '; tickets under a ' + esc(m.min_p_corr_pct) + '% chance are not listed' : '') + ').' : '') + '</p>';
    if (tooOld(m)) return h + staleBox(m, 'sgp-stale', 'same-game tickets') + '</div></div>';
    const bk = (d.books || {})[book];
    if (!bk || !(bk.games || []).length) return h + '<div class="empty" id="sgp-empty"><b>No same-game ticket at ' + esc(bookName(book)) + '.</b>' + esc((bk && bk.note) || '') + '</div></div></div>';
    bk.games.forEach((g) => { h += sgpGame(g, book); });
    return h + '</div></div>';
  }
  function bindSgp() {
    $main.querySelectorAll('details.sgpg').forEach((el) => el.addEventListener('toggle', () => { sgpUi.games[el.getAttribute('data-k')] = el.open; }));
    $main.querySelectorAll('input.sgp-quote').forEach((inp) => inp.addEventListener('input', () => {
      const id = inp.getAttribute('data-id');
      const t = sgpTicket(id);
      quoteSet(id, inp.value);
      const out = document.getElementById('qv-' + id);
      if (t && out) { const v = quoteVerdict(t, inp.value === '' ? null : inp.value); out.className = 'small qv ' + v.cls; out.textContent = v.text; }
    }));
  }
  function sgpTicket(id) {
    const d = sgpUi.d;
    if (!d) return null;
    for (const b of Object.keys(d.books || {})) for (const g of (d.books[b].games || [])) for (const t of (g.tickets || [])) if (t.id === id) return t;
    return null;
  }
  // ------------------------------------------------------------ view: Results (#/results) — SPRINT 2026-11-29c RESULTS TRACKER
  // Read-only from data/results.json (src/results.py: every suggested card, shadow prop pick, straight-parlay slip and same-game
  // ticket graded after the week; a flat $10 per item). Every number on the page is the file's; the charts are inline SVG drawn
  // from the file's summary (no library, no off-origin request). A record, never a learning signal. A missing or empty file
  // renders "No results graded yet" and touches nothing else.
  const RESULTS_FILE = 'data/results.json';
  const RS_GROUPS = [['all', 'All'], ['cards', 'Cards'], ['props', 'Props'], ['parlays', 'Parlays'], ['singles', 'Long legs'], ['sgp', 'Same game'], ['baseline', 'Baseline']];
  const RS_RESULTS = [['all', 'All'], ['hit', 'Hits'], ['miss', 'Misses'], ['pending', 'Pending']];
  const RS_KIND_LABEL = { card_bet: 'BET card', card_possible: 'POSSIBLE BET card', prop: 'Prop pick', prop_baseline: 'Prop (baseline)', parlay_good_chance: 'Good Chance parlay',
                          parlay_medium_shot: 'Medium Shot parlay', parlay_long_shot: 'Long Shot parlay', single_long: 'Best long leg (single)', sgp: 'Same-game ticket', sgp_quoted: 'Same game (real quotes)' };
  // [key in by_week[].cumulative, name, end-label name]. BET and POSSIBLE cards are two lines (SPRINT 2026-12-03 RESULTS SPLIT);
  // same-game tickets have dollars only at a real book quote and stay off the money chart
  const RS_SERIES = [['card_bet', 'BET cards', 'BET'], ['card_possible', 'Possible cards', 'Possible'], ['props', 'Props', 'Props'], ['parlays', 'Parlays', 'Parlays'], ['singles', 'Long legs (singles)', 'Long legs']];
  const RS_SHORT = { card_bet: 'BET card', card_possible: 'POSSIBLE card', prop: 'Prop', prop_baseline: 'Prop (base)', parlay_good_chance: 'Good Chance', parlay_medium_shot: 'Medium Shot', parlay_long_shot: 'Long Shot', single_long: 'Long legs', sgp: 'Same game', sgp_quoted: 'SG quoted' };
  const RS_PAGE = 60;
  const resUi = { d: null, err: null, group: 'all', week: 'all', result: 'all', shown: RS_PAGE };
  const smoney = (v) => v == null || isNaN(v) ? '—' : (v < 0 ? '−' : v > 0 ? '+' : '') + '$' + Math.abs(Number(v)).toFixed(2);   // signed, unlike the Parlays view's money()
  const resWord = (r) => ({ hit: 'HIT', miss: 'MISS', push: 'PUSH', pending: 'PENDING', no_match: 'VOID', no_number: 'NO NUMBER' }[r] || String(r || '').toUpperCase());
  const resPillCls = (r) => ({ hit: 'survivor', miss: 'against', push: 'neutral', pending: 'watch', no_match: 'neutral', no_number: 'dead' }[r] || 'neutral');
  const hitText = (s) => s && s.hit_pct != null ? Number(s.hit_pct).toFixed(1) + '%' : '—';
  const svgEsc = esc;
  // --- charts: plain SVG from the summary. Thin marks, 4 px rounded data ends, a table view beside every figure.
  function chartWrap(id, title, sub, svg, table) {
    return '<figure class="chart" id="' + esc(id) + '"><figcaption><b>' + esc(title) + '</b>' + (sub ? ' <span class="small muted">' + esc(sub) + '</span>' : '') + '</figcaption>' + svg +
      '<details class="ctable"><summary>Table view</summary>' + table + '</details></figure>';
  }
  // horizontal bars, one hue (magnitude): hit rate by kind, each with its n
  function barsHitRate(kinds) {
    const rows = Object.keys(RS_KIND_LABEL).map((k) => ({ k: k, label: RS_SHORT[k], s: kinds[k] || {} })).filter((r) => (r.s.n || 0) > 0);
    const W = 360, rowH = 24, left = 96, right = 78, H = rows.length * rowH + 14;
    let g = '<svg class="cv" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Hit rate by kind">';
    g += '<line class="axis" x1="' + left + '" y1="6" x2="' + left + '" y2="' + (H - 6) + '"/>';
    [25, 50, 75].forEach((t) => { const x = left + (W - left - right) * t / 100; g += '<line class="grid" x1="' + x + '" y1="6" x2="' + x + '" y2="' + (H - 6) + '"/><text class="tick" x="' + x + '" y="' + (H - 0) + '" text-anchor="middle">' + t + '%</text>'; });
    rows.forEach((r, i) => {
      const y = 8 + i * rowH, v = r.s.hit_pct == null ? 0 : Number(r.s.hit_pct), w = Math.max(0, (W - left - right) * v / 100);
      g += '<text class="lbl" x="' + (left - 6) + '" y="' + (y + 12) + '" text-anchor="end">' + svgEsc(r.label) + '</text>' +
        '<rect class="bar mag" x="' + left + '" y="' + y + '" width="' + w.toFixed(1) + '" height="12" rx="3"><title>' + svgEsc(RS_KIND_LABEL[r.k] + ': ' + hitText(r.s) + ' of ' + (r.s.hits + r.s.misses) + ' decided (n ' + r.s.n + ')') + '</title></rect>' +
        '<text class="val" x="' + (left + w + 5).toFixed(1) + '" y="' + (y + 11) + '">' + svgEsc(hitText(r.s)) + ' <tspan class="muted">n ' + r.s.n + '</tspan></text>';
    });
    g += '</svg>';
    const t = '<table class="tbl"><thead><tr><th>Kind</th><th class="num">n</th><th class="num">hits</th><th class="num">misses</th><th class="num">hit %</th><th class="num">profit</th></tr></thead><tbody>' +
      rows.map((r) => '<tr><td>' + esc(RS_KIND_LABEL[r.k]) + '</td><td class="num">' + esc(r.s.n) + '</td><td class="num">' + esc(r.s.hits) + '</td><td class="num">' + esc(r.s.misses) + '</td><td class="num">' + esc(hitText(r.s)) + '</td><td class="num">' + esc(smoney(r.s.profit)) + '</td></tr>').join('') + '</tbody></table>';
    return chartWrap('ch-hit', 'Hit rate by kind', 'share of decided items that hit; pushes and pending excluded', g, t);
  }
  // cumulative flat-$10 profit by week: BET cards, Possible cards, Props, Parlays; legend + direct end labels + a dash and point shape
  // for Possible cards (identity never by colour alone)
  function linesCumulative(byWeek) {
    const weeks = byWeek.map((w) => w.week);
    if (!weeks.length) return '';
    const W = 360, H = 190, left = 44, right = 112, top = 12, bottom = 24, gap = 16;
    const vals = [].concat.apply([], RS_SERIES.map((s) => byWeek.map((w) => Number((w.cumulative || {})[s[0]] || 0))));
    let lo = Math.min(0, Math.min.apply(null, vals)), hi = Math.max(0, Math.max.apply(null, vals));
    if (hi === lo) hi = lo + 10;
    const x = (i) => left + (W - left - right) * (weeks.length === 1 ? 0.5 : i / (weeks.length - 1));
    const y = (v) => top + (H - top - bottom) * (1 - (v - lo) / (hi - lo));
    let g = '<svg class="cv" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Cumulative flat $10 profit by week">';
    const ticks = [lo, 0, hi].filter((v, i, a) => a.indexOf(v) === i);
    // axis ticks in whole dollars so "+$464.89" never runs past the left edge; week labels thin to every second (the last week always
    // labelled) once they sit closer than 24 units, so W10 W11 W12 W13 never run together on a phone; the table view lists every week
    const wdollar = (v) => (v < 0 ? '−' : v > 0 ? '+' : '') + '$' + Math.abs(Math.round(v));
    ticks.forEach((v) => { g += '<line class="' + (v === 0 ? 'axis' : 'grid') + '" x1="' + left + '" y1="' + y(v).toFixed(1) + '" x2="' + (W - right) + '" y2="' + y(v).toFixed(1) + '"/><text class="tick" x="' + (left - 6) + '" y="' + (y(v) + 4).toFixed(1) + '" text-anchor="end">' + svgEsc(wdollar(v)) + '</text>'; });
    const wstep = weeks.length > 1 ? Math.max(1, Math.ceil(24 / ((W - left - right) / (weeks.length - 1)))) : 1;
    weeks.forEach((w, i) => { if ((weeks.length - 1 - i) % wstep === 0) g += '<text class="tick" x="' + x(i).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">W' + w + '</text>'; });
    // end labels: stacked at least `gap` apart (top to bottom in value order) and kept inside the plot, so close lines never overprint.
    // Pass 1 pushes each label down below the one above it (the first no higher than `top`); pass 2 walks back up from the floor
    // (H - bottom), lifting a label only as far as the one below it needs. Only a crowded cluster moves: a lone high label stays at
    // its own line (Codex P2: shifting every label by the bottom overrun put BET +9.09 above the chart when the rest ended at 0).
    // Five labels x 16 units fit in the 154-unit plot, so neither pass can push a label past the other bound.
    const ends = RS_SERIES.map((s) => ({ s: s, v: Number((byWeek[byWeek.length - 1].cumulative || {})[s[0]] || 0) }));
    ends.forEach((e) => { e.ly = y(e.v); });
    const order = ends.slice().sort((a, b) => a.ly - b.ly);
    order.forEach((e, i) => { e.ly = Math.max(e.ly, i ? order[i - 1].ly + gap : top); });
    for (let i = order.length - 1; i >= 0; i--) order[i].ly = Math.min(order[i].ly, i === order.length - 1 ? H - bottom : order[i + 1].ly - gap);
    ends.forEach((e) => {
      const s = e.s, pts = byWeek.map((w, i) => [x(i), y(Number((w.cumulative || {})[s[0]] || 0))]);
      g += '<polyline class="ln ln-' + s[0] + '" points="' + pts.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ') + '"><title>' + svgEsc(s[1]) + '</title></polyline>';
      const last = pts[pts.length - 1];
      g += (s[0] === 'card_possible'
        ? '<rect class="pt pt-' + s[0] + '" x="' + (last[0] - 3.5).toFixed(1) + '" y="' + (last[1] - 3.5).toFixed(1) + '" width="7" height="7"/>'
        : '<circle class="pt pt-' + s[0] + '" cx="' + last[0].toFixed(1) + '" cy="' + last[1].toFixed(1) + '" r="4"/>') +
        '<text class="lbl lbl-' + s[0] + '" x="' + (last[0] + 8).toFixed(1) + '" y="' + (e.ly + 4).toFixed(1) + '">' + svgEsc(s[2]) + ' ' + svgEsc(smoney(e.v).replace('.00', '')) + '</text>';
    });
    g += '</svg><div class="legend">' + RS_SERIES.map((s) => '<span class="lg"><i class="sw sw-' + s[0] + '"></i>' + esc(s[1]) + '</span>').join('') + '</div>';
    const t = '<table class="tbl"><thead><tr><th>Week</th>' + RS_SERIES.map((s) => '<th class="num">' + esc(s[1]) + '</th>').join('') + '</tr></thead><tbody>' +
      byWeek.map((w) => '<tr><td>W' + esc(w.week) + '</td>' + RS_SERIES.map((s) => '<td class="num">' + esc(smoney((w.cumulative || {})[s[0]])) + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
    return chartWrap('ch-cum', 'Cumulative profit by week', 'flat $10 per item; same-game tickets left out', g, t);
  }
  // hits up, misses down, per week, for the selected group (status colours carry the words HIT / MISS in the legend)
  function mirrorWeeks(byWeek, group) {
    const rows = byWeek.map((w) => { const s = group === 'all' ? w.groups && sumGroups(w.groups) : (w.groups || {})[group] || {}; return { week: w.week, hits: s.hits || 0, misses: s.misses || 0 }; });
    if (!rows.length) return '';
    const W = 360, H = 180, left = 30, right = 8, top = 12, bottom = 22, mid = top + (H - top - bottom) / 2;
    const mx = Math.max(1, Math.max.apply(null, rows.map((r) => Math.max(r.hits, r.misses))));
    const bw = Math.min(22, (W - left - right) / rows.length - 5), half = (H - top - bottom) / 2 - 14;   // 14: room for the longest bar's own number above the week label
    let g = '<svg class="cv" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Hits and misses by week">';
    g += '<line class="axis" x1="' + left + '" y1="' + mid + '" x2="' + (W - right) + '" y2="' + mid + '"/>';
    g += '<text class="tick" x="' + (left - 6) + '" y="' + (top + 10) + '" text-anchor="end">' + mx + '</text><text class="tick" x="' + (left - 6) + '" y="' + (H - bottom) + '" text-anchor="end">' + mx + '</text>';
    rows.forEach((r, i) => {
      const cx = left + (W - left - right) * (i + 0.5) / rows.length, hh = half * r.hits / mx, mh = half * r.misses / mx;
      g += '<rect class="bar up" x="' + (cx - bw / 2).toFixed(1) + '" y="' + (mid - hh).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hh.toFixed(1) + '" rx="3"><title>W' + r.week + ': ' + r.hits + ' hit</title></rect>' +
        '<rect class="bar down" x="' + (cx - bw / 2).toFixed(1) + '" y="' + (mid + 2).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + mh.toFixed(1) + '" rx="3"><title>W' + r.week + ': ' + r.misses + ' missed</title></rect>' +
        '<text class="tick" x="' + cx.toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">W' + r.week + '</text>' +
        (r.hits ? '<text class="val" x="' + cx.toFixed(1) + '" y="' + (mid - hh - 3).toFixed(1) + '" text-anchor="middle">' + r.hits + '</text>' : '') +
        (r.misses ? '<text class="val" x="' + cx.toFixed(1) + '" y="' + (mid + mh + 12).toFixed(1) + '" text-anchor="middle">' + r.misses + '</text>' : '');
    });
    g += '</svg><div class="legend"><span class="lg"><i class="sw sw-hit"></i>HIT (up)</span><span class="lg"><i class="sw sw-miss"></i>MISS (down)</span></div>';
    const t = '<table class="tbl"><thead><tr><th>Week</th><th class="num">hits</th><th class="num">misses</th></tr></thead><tbody>' + rows.map((r) => '<tr><td>W' + esc(r.week) + '</td><td class="num">' + esc(r.hits) + '</td><td class="num">' + esc(r.misses) + '</td></tr>').join('') + '</tbody></table>';
    return chartWrap('ch-weeks', 'Hits and misses by week', group === 'all' ? 'every kind' : (RS_GROUPS.find((x) => x[0] === group) || [])[1], g, t);
  }
  function sumGroups(groups) {
    const o = { hits: 0, misses: 0 };
    Object.keys(groups).forEach((g) => { if (g === 'baseline') return; o.hits += groups[g].hits || 0; o.misses += groups[g].misses || 0; });
    return o;
  }
  function barsTiers(byTier) {
    const keys = ['good_chance', 'medium_shot', 'long_shot', 'single_long'].filter((k) => byTier[k]);
    if (!keys.length) return '';
    const rows = keys.map((k) => ({ k: k, label: { good_chance: 'Good Chance', medium_shot: 'Medium Shot', long_shot: 'Long Shot', single_long: 'Long legs' }[k], s: byTier[k] }));
    const W = 360, rowH = 24, left = 86, right = 120, H = rows.length * rowH + 14;
    let g = '<svg class="cv" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Parlay tiers">';
    rows.forEach((r, i) => {
      const y = 8 + i * rowH, v = r.s.hit_pct == null ? 0 : Number(r.s.hit_pct), w = Math.max(0, (W - left - right) * v / 100);
      g += '<text class="lbl" x="' + (left - 6) + '" y="' + (y + 12) + '" text-anchor="end">' + svgEsc(r.label) + '</text><rect class="bar mag" x="' + left + '" y="' + y + '" width="' + w.toFixed(1) + '" height="12" rx="3"><title>' + svgEsc(r.label + ': ' + hitText(r.s)) + '</title></rect>' +
        '<text class="val" x="' + (left + w + 5).toFixed(1) + '" y="' + (y + 11) + '">' + svgEsc(hitText(r.s)) + ' <tspan class="muted">' + r.s.hits + '–' + r.s.misses + ' · ' + svgEsc(smoney(r.s.profit)) + '</tspan></text>';
    });
    g += '</svg>';
    const t = '<table class="tbl"><thead><tr><th>Tier</th><th class="num">n</th><th class="num">hits</th><th class="num">misses</th><th class="num">hit %</th><th class="num">profit</th></tr></thead><tbody>' +
      rows.map((r) => '<tr><td>' + esc(r.label) + '</td><td class="num">' + esc(r.s.n) + '</td><td class="num">' + esc(r.s.hits) + '</td><td class="num">' + esc(r.s.misses) + '</td><td class="num">' + esc(hitText(r.s)) + '</td><td class="num">' + esc(smoney(r.s.profit)) + '</td></tr>').join('') + '</tbody></table>';
    return chartWrap('ch-tiers', 'Straight parlays by tier', 'hit rate, record and flat-$10 profit' + (byTier.single_long ? '; long legs are single bets' : ''), g, t);
  }
  // HIT-2 legs (2026-12-13): one line per same-game / parlay settings version, so tickets built under new settings are read on
  // their own line. The file says which versions exist and in what words; an older file has no by_settings: no panel.
  function resSettings(rows) {
    if (!Array.isArray(rows) || !rows.length) return '';
    const line = (r) => '<div class="rset" id="rset-' + esc(r.group) + '-' + esc(r.version) + '"><div class="rs1"><b>' + esc(r.label) + '</b> <span class="lb">settings v' + esc(r.version) + '</span>' + (r.current ? '<span class="lb on">now</span>' : '') + '</div>' +
      '<div class="small sec rsw">' + esc(cap1(r.words)) + '</div>' +
      '<div class="rsn">' + (r.settled ? '<b class="num">' + esc(r.hits) + '</b> of <b class="num">' + esc(r.settled) + '</b> settled hit · <b class="num">' + esc(hitText(r)) + '</b>' + (r.stated_pct != null ? ' <span class="muted">(the page said ' + esc(pct(r.stated_pct)) + ')</span>' : '') : '<span class="muted">none settled yet</span>') +
      (r.pending ? ' <span class="muted">· ' + esc(r.pending) + ' pending</span>' : '') + '</div></div>';
    return '<div class="panel" id="res-settings"><div class="ph"><h2>' + ICON.list + 'Before and after the settings</h2><span class="sub">each settings version on its own line</span></div><div class="pb">' + rows.map(line).join('') + '</div></div>';
  }
  // --- tiles, filters, the list
  function resTiles(s) {
    const g = s.groups || {}, ex = s.overall_ex_sgp || {};
    const tile = (id, k, v, sub, cls) => '<div class="kpi' + (cls ? ' ' + cls : '') + '" id="' + id + '"><div class="k">' + esc(k) + '</div><div class="v">' + v + '</div><div class="s">' + esc(sub) + '</div></div>';
    const rec = (x) => (x.hits != null ? x.hits : '—') + '–' + (x.misses != null ? x.misses : '—') + (x.pushes ? '–' + x.pushes : '');
    let h = '<div class="kpis desk rtiles">' +
      tile('rt-cards', 'Cards hit', esc(hitText(g.cards)), rec(g.cards || {}) + ' · n ' + ((g.cards || {}).n || 0)) +
      tile('rt-props', 'Props hit', esc(hitText(g.props)), rec(g.props || {}) + ' · n ' + ((g.props || {}).n || 0)) +
      tile('rt-parlays', 'Parlays hit', esc(hitText(g.parlays)), rec(g.parlays || {}) + ' · n ' + ((g.parlays || {}).n || 0)) +
      tile('rt-profit', 'Flat $10 profit', '<span class="' + (ex.profit > 0 ? 'up' : ex.profit < 0 ? 'down' : '') + '">' + esc(smoney(ex.profit)) + '</span>', 'cards + props + parlays · ' + (ex.roi_pct == null ? 'no ROI yet' : 'ROI ' + signed(ex.roi_pct, 1) + '%')) + '</div>';
    h += '<div class="chips pchips pp-phone rchips">' +
      '<div class="chipc" id="rc-cards"><span class="v">' + esc(hitText(g.cards)) + '</span><span class="k">CARDS ' + esc(rec(g.cards || {})) + '</span></div>' +
      '<div class="chipc" id="rc-props"><span class="v">' + esc(hitText(g.props)) + '</span><span class="k">PROPS ' + esc(rec(g.props || {})) + '</span></div>' +
      '<div class="chipc" id="rc-profit"><span class="v' + (ex.profit > 0 ? ' up' : ex.profit < 0 ? ' down' : '') + '">' + esc(smoney(ex.profit)) + '</span><span class="k">FLAT $10 · EX SAME GAME</span></div></div>';
    return h;
  }
  function resMatch(i) {
    if (resUi.group !== 'all' && i.group !== resUi.group) return false;
    if (resUi.week !== 'all' && String(i.week) !== String(resUi.week)) return false;
    if (resUi.result === 'hit' && i.result !== 'hit') return false;
    if (resUi.result === 'miss' && i.result !== 'miss') return false;
    if (resUi.result === 'pending' && i.result !== 'pending') return false;
    return true;
  }
  function resRow(i) {
    const legs = (i.legs || []).length > 1 ? '<ul class="rlegs">' + i.legs.map((l) => '<li><span class="pill ' + resPillCls(l.result) + '">' + esc(resWord(l.result)) + '</span> ' + esc(l.text) + ' <span class="num muted">' + esc(price(l.price)) + '</span>' + (l.value != null ? ' <span class="muted">→ ' + esc(l.value) + '</span>' : '') + (l.game ? ' <span class="muted">' + esc(l.game) + '</span>' : '') + '</li>').join('') + '</ul>' : '';
    const pcls = i.profit > 0 ? 'up' : i.profit < 0 ? 'down' : '';
    return '<div class="card fc rrow" id="r-' + esc(i.id) + '" data-kind="' + esc(i.kind) + '" data-result="' + esc(i.result) + '"><div class="l1"><span class="pill ' + resPillCls(i.result) + ' rp">' + esc(resWord(i.result)) + '</span><span class="lb">' + esc(RS_KIND_LABEL[i.kind] || i.kind) + '</span><span class="lb">W' + esc(i.week) + '</span>' + (i.backfilled ? '<span class="lb fbl">backfilled</span>' : '') + '<span class="num rpf ' + pcls + '">' + esc(i.result === 'hit' || i.result === 'miss' ? smoney(i.profit) : '—') + '</span></div>' +
      '<div class="mu">' + esc(i.label) + '</div><div class="ko">' + esc(i.game || '') + (i.kickoff ? ' · ' + esc(kick(i.kickoff)) : '') + '</div>' + legs +
      (i.detail ? '<div class="small sec rdet">' + esc(i.detail) + (i.group === 'sgp' && i.priced_at ? ' · ' + esc(i.priced_at) : '') + '</div>' : '') + '</div>';
  }
  function renderResults(w, d, err) {
    const m = (d && d.meta) || {}, s = (d && d.summary) || {};
    const subl = (m.weeks && m.weeks.length ? 'Weeks ' + esc(m.weeks[0]) + '–' + esc(m.weeks[m.weeks.length - 1]) : 'No weeks') + ' · graded ' + (m.built_at ? esc(tsShort(m.built_at)) : '—') + ' · flat $' + esc(m.stake != null ? m.stake : 10) + ' per item';
    let html = '<div class="head"><div><h1>Results</h1><div class="subl" id="results-subl">' + subl + '</div></div></div>';
    html += '<div class="banner info" id="banner-results"><b>A record, not a learning signal.</b> Every suggested card, prop pick, parlay slip, long-leg single and same-game ticket graded after the week on the final score or stat line. Parlay, long-leg and same-game rows before 2026-11-29 were rebuilt as of each week\'s board (marked backfilled). Same-game tickets count hits and misses; dollars are shown only for a ticket with a real book quote. The flat $10 profit counts cards, props and parlay slips, not the long-leg singles.</div>';
    const empty = !d || !(d.items || []).length;
    if (empty) {
      html += '<div class="empty" id="results-empty"><b>No results graded yet</b>' + (err ? 'The results file could not be read. ' : '') + esc(m.note || 'Nothing to show until make results has run on a published week.') + '</div>';
      $main.innerHTML = html; window.scrollTo(0, 0); announce('results', w); state.rendered = { view: 'results', id: null };
      return;
    }
    html += resTiles(s);
    const weeks = (m.weeks || []).slice().reverse();
    html += '<div class="pctl rctl"><div class="rpills" id="res-groups" role="group" aria-label="Kind">' + RS_GROUPS.map((x) => '<button type="button" data-g="' + x[0] + '" aria-pressed="' + (resUi.group === x[0] ? 'true' : 'false') + '" class="' + (resUi.group === x[0] ? 'on' : '') + '">' + esc(x[1]) + '</button>').join('') + '</div>' +
      '<div class="rpills" id="res-results" role="group" aria-label="Result">' + RS_RESULTS.map((x) => '<button type="button" data-r="' + x[0] + '" aria-pressed="' + (resUi.result === x[0] ? 'true' : 'false') + '" class="' + (resUi.result === x[0] ? 'on' : '') + '">' + esc(x[1]) + '</button>').join('') + '</div>' +
      '<label class="small sec" for="res-week">Week</label><select id="res-week" class="btn" aria-label="Week"><option value="all"' + (resUi.week === 'all' ? ' selected' : '') + '>All weeks</option>' + weeks.map((x) => '<option value="' + esc(x) + '"' + (String(resUi.week) === String(x) ? ' selected' : '') + '>Week ' + esc(x) + '</option>').join('') + '</select></div>';
    html += '<div class="panel" id="res-charts"><div class="ph"><h2>' + ICON.chart + 'Charts</h2><span class="sub">drawn from the graded record</span></div><div class="pb"><div class="charts">' +
      barsHitRate(s.kinds || {}) + linesCumulative(s.by_week || []) + mirrorWeeks(s.by_week || [], resUi.group) + barsTiers(s.by_tier || {}) + '</div></div></div>';
    html += resSettings(s.by_settings);
    const rows = (d.items || []).filter(resMatch);
    const shown = rows.slice(0, resUi.shown);
    html += '<div class="panel" id="res-list"><div class="ph"><h2>' + ICON.list + 'Every suggestion</h2><span class="sub" id="res-count">' + esc(rows.length) + ' of ' + esc((d.items || []).length) + ' · newest week first</span></div><div class="pb">';
    html += rows.length ? '<div class="rrows">' + shown.map(resRow).join('') + '</div>' : '<div class="empty" id="res-none">No item matches that filter.</div>';
    if (rows.length > shown.length) html += '<button type="button" class="btn" id="res-more">Show ' + Math.min(RS_PAGE, rows.length - shown.length) + ' more</button>';
    html += '</div></div>';
    $main.innerHTML = html;
    $main.querySelectorAll('#res-groups button').forEach((b) => b.addEventListener('click', () => { resUi.group = b.getAttribute('data-g'); resUi.shown = RS_PAGE; state.keepScroll = window.scrollY; renderResults(w, d, null); }));
    $main.querySelectorAll('#res-results button').forEach((b) => b.addEventListener('click', () => { resUi.result = b.getAttribute('data-r'); resUi.shown = RS_PAGE; state.keepScroll = window.scrollY; renderResults(w, d, null); }));
    const sel = document.getElementById('res-week');
    if (sel) sel.addEventListener('change', () => { resUi.week = sel.value; resUi.shown = RS_PAGE; state.keepScroll = window.scrollY; renderResults(w, d, null); });
    const more = document.getElementById('res-more');
    if (more) more.addEventListener('click', () => { resUi.shown += RS_PAGE; state.keepScroll = window.scrollY; renderResults(w, d, null); });
    window.scrollTo(0, state.keepScroll != null ? state.keepScroll : 0);
    state.keepScroll = null;
    announce('results', w);
    state.rendered = { view: 'results', id: null };
  }
  function viewResults() {
    setNav('results');
    const latest = latestId();
    const go = (w) => {
      renderChrome(w);
      fetchJSON(RESULTS_FILE).then((d) => { resUi.d = d; renderResults(w, d, null); }).catch((err) => renderResults(w, null, err));
    };
    (latest ? loadWeek(latest) : Promise.resolve(null)).then(go).catch(() => go(null));
  }

  // ------------------------------------------------------------ failure + the bets.js hook
  function fail(err) {
    state.rendered = null;
    renderChrome(null);
    $main.innerHTML = '<div class="banner bad" id="banner-missing"><b>Latest weekly scan unavailable.</b> Nothing is suggested. <code>' + esc(err && err.message ? err.message : err) + '</code></div>';
    announce(state.view, null);
  }
  window.NFLEdge = { currentWeek: () => state.viewWeek, bettors: BETTORS.slice() };
  function announce(view, w) {
    state.viewWeek = w || null;
    try { window.dispatchEvent(new CustomEvent('nfl-edge:rendered', { detail: { view: view, week: w ? w.id : null } })); } catch (e) {}
  }

  // ------------------------------------------------------------ router
  function route() {
    const h = location.hash || '#/week';
    const p = h.replace(/^#\/?/, '').split('/').filter(Boolean);
    const page = p[0] || 'week';
    // old links (the 09-20 interface) land on a rendered view
    if (page === 'dashboard') return location.replace('#/week');
    if (page === 'weeks') return location.replace('#/week' + (p[1] ? '/' + p[1] + (p[2] ? '/' + p[2] : '') : ''));
    if (page === 'appendix') return location.replace('#/system' + (p[1] ? '/' + (p[1] === 'angle-library' ? '' : p[1]) : ''));
    state.view = page;
    // the canvas for this week is already in place: only the evidence changes (open / switch / close), the scroll stays
    const id = p[1] || latestId();
    if ((page === 'week' || page === 'slate') && state.rendered && state.rendered.view === page && state.rendered.id === id && state.weeks[id]) {
      if (p[2]) openEvidence(state.weeks[id], p[2]); else closeEvidence(false);
      return;
    }
    // SPRINT 11-04 T4: the Props board is in place: only the pick drawer opens, switches or closes
    if (page === 'props' && state.rendered && state.rendered.view === 'props') {
      if (p[1]) openPick(p[1]); else closeEvidence(false);
      return;
    }
    closeEvidence(false);
    state.rendered = null;   // every other render replaces the canvas; viewWeek / viewSlate record theirs after rendering
    if (page === 'week') return viewWeek(p[1] || null, p[2] || null);
    if (page === 'slate') return viewSlate(p[1] || null, p[2] || null);
    if (page === 'angles') return viewAngles();
    if (page === 'ledger') return viewLedger();
    if (page === 'props') return viewProps(p[1] || null);
    if (page === 'parlays') return viewParlays();   // SPRINT 2026-11-29 PARLAYS TAB
    if (page === 'results') return viewResults();   // SPRINT 2026-11-29c RESULTS TRACKER
    if (page === 'system') return viewSystem(p[1] || null);
    location.replace('#/week');
  }

  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  Promise.all([fetchJSON('data/manifest.json'), fetchJSON('data/angles.json').catch(() => null),
               fetchJSON('data/shadow_summary.json').catch(() => null), fetchJSON('data/clv_summary.json').catch(() => null)])
    .then((res) => {
      state.manifest = res[0]; state.angles = res[1]; state.shadow = res[2]; state.clv = res[3];
      window.addEventListener('hashchange', route);
      route();
    })
    .catch((err) => {
      $asof.textContent = 'Data unavailable'; $chip.className = 'chip bad'; $chip.textContent = 'Scan missing';
      $main.innerHTML = '<div class="banner bad" id="banner-missing"><b>Latest weekly scan unavailable.</b> Nothing is suggested. <code>' + esc(err && err.message ? err.message : err) + '</code></div>';
    });
})();
