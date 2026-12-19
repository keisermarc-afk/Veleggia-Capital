// AFK Capital app: edit range levels and the weekly plan. Plain JS, no build step.
// Every value from the server is shown with textContent / .value, never as HTML.
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const mk = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== undefined && v !== null) e.setAttribute(k, v);
    }
    kids.flat().forEach(k => k != null && e.append(k));
    return e;
  };

  const ASSETS = [
    { id: 'BTC', label: 'BTC', sub: 'Bitcoin' },
    { id: 'ETH', label: 'ETH', sub: 'Ethereum' },
    { id: 'SPX', label: 'ES (S&P)', sub: 'ES1! futures levels' },
    { id: 'NDX', label: 'NQ (est.)', sub: 'NQ1! futures levels' },
    { id: 'INJ', label: 'INJ', sub: 'Injective' },
    { id: 'ANT', label: 'ANT', sub: 'Anthropic (Nasdaq stock; daily alerts)' },
  ];
  const SECTIONS = [
    { id: 'headline', title: 'Headline', hint: 'The week in one or two sentences', max: 1 },
    { id: 'long', title: 'Long setups to watch', hint: 'Trigger, stop, target, risk class' },
    { id: 'exit', title: 'Exits', hint: 'Exits under your rules' },
    { id: 'short', title: 'Shorts', hint: 'Setups, or "None qualify" with the reason' },
    { id: 'rule', title: 'Rules for the week', hint: 'For example no front-running' },
    { id: 'risk', title: 'Event risk', hint: 'High-impact events and your action item' },
  ];
  const RISK_CLASSES = ['Normal', 'Setup Only', 'Probably Setup Only', 'Setup Only, counter-trend'];
  const fmtDate = (d) => d ? new Date(d.length === 10 ? d + 'T12:00:00Z' : d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Europe/Zurich' }) : '—';
  const fmtTime = (d) => d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' }) : '—';
  const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const mondayOf = (day) => addDays(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7));
  const zurichDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date());
  const isoWeek = (day) => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 3); const f = new Date(Date.UTC(d.getUTCFullYear(), 0, 4)); return 1 + Math.round(((d - f) / 864e5 - 3 + ((f.getUTCDay() + 6) % 7)) / 7); };

  // ---------- server ----------
  async function api(path, opts = {}) {
    // A request that hangs (weak signal) gives up after 15 s with a clear message instead of leaving the screen stuck (4 Dec 2026).
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
    let res;
    try { res = await fetch(path, { credentials: 'same-origin', headers: opts.body ? { 'Content-Type': 'application/json' } : {}, signal: ctl.signal, ...opts }); }
    catch (e) { const err = new Error(e.name === 'AbortError' ? 'The app did not answer within 15 seconds. Check your connection and try again.' : 'No connection to the app. If this keeps happening, close and reopen the app (your sign-in may have expired).'); err.errors = []; throw err; }
    finally { clearTimeout(timer); }
    let data = null; try { data = await res.json(); } catch { /* not JSON */ }
    if (!res.ok) { const err = new Error((data && data.error) || `Request failed (${res.status}).`); err.status = res.status; err.errors = (data && data.errors) || []; throw err; }
    return data;
  }
  function banner(text, ok) {
    const b = $('#banner'); b.textContent = text || ''; b.hidden = !text; b.classList.toggle('ok', !!ok);
    if (ok) setTimeout(() => { if (b.textContent === text) b.hidden = true; }, 3500);
  }

  // ---------- tabs ----------
  // 20 Dec 2026: five tabs (Today, Setups, Journal, Levels, Plan) plus a ⋯ menu for Alerts and History; Prep sits
  // inside Plan (switches This week / Prep / Edit plan).
  const tabs = document.querySelectorAll('.tabs button');
  const moreBtn = $('.tabs [data-tab="more"]'), moreMenu = $('#more-menu');
  const markSeg = (which) => document.querySelectorAll('.plan-seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.seg === which)));
  function show(tab) {
    const navTab = tab === 'prep' ? 'plan' : tab === 'alerts' || tab === 'history' ? 'more' : tab;
    tabs.forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === navTab)));
    moreMenu.hidden = true; moreBtn.setAttribute('aria-expanded', 'false');
    document.querySelectorAll('.tab').forEach(s => { s.hidden = s.id !== 'tab-' + tab; });
    try { localStorage.setItem('afk.tab', tab); } catch { /* storage may be blocked */ }
    if (tab === 'history') loadHistory();
    if (tab === 'alerts') loadAlerts();
    if (tab === 'daily') loadDaily();
    if (tab === 'setups') loadSetups();
    if (tab === 'journal') loadJournal();
    if (tab === 'levels') { loadLevels(); loadMacro().then(loadTrendlines); }
    if (tab === 'plan') { planEditor(false); markSeg('week'); }
    if (tab === 'prep') { markSeg('prep'); if (plan.rows.length || prepLoaded) loadPrep(); else loadPlan().then(loadPrep); }
  }
  function planSeg(which) {
    if (which === 'prep') { show('prep'); return; }
    show('plan');
    if (which === 'edit') { planEditor(true); markSeg('edit'); }
  }
  tabs.forEach(b => b.addEventListener('click', () => {
    if (b.dataset.tab !== 'more') { show(b.dataset.tab); return; }
    moreMenu.hidden = !moreMenu.hidden; moreBtn.setAttribute('aria-expanded', String(!moreMenu.hidden));
  }));
  moreMenu.querySelectorAll('button').forEach(b => b.addEventListener('click', () => show(b.dataset.go)));
  document.addEventListener('click', (e) => { if (!moreMenu.hidden && !moreMenu.contains(e.target) && e.target !== moreBtn) { moreMenu.hidden = true; moreBtn.setAttribute('aria-expanded', 'false'); } });
  document.querySelectorAll('.plan-seg button').forEach(b => b.addEventListener('click', () => planSeg(b.dataset.seg)));

  // ---------- form field helper ----------
  function field(label, name, value, opts = {}) {
    const input = opts.textarea ? mk('textarea', { name, rows: opts.rows || 2 }) : mk(opts.list ? 'input' : 'input', { name, type: 'text', inputmode: opts.numeric ? 'decimal' : null, autocomplete: 'off', list: opts.list || null, placeholder: opts.placeholder || '' });
    input.value = value ?? '';
    const wrap = mk('label', { class: 'f' }, label, input, opts.hint ? mk('span', { class: 'hint', text: opts.hint }) : null, mk('span', { class: 'msg' }));
    return wrap;
  }
  function tfField(value) {
    const sel = mk('select', { name: 'trigger_tf' });
    for (const [v, t] of [['', '4H closes'], ['1H', '1H closes']]) { const o = mk('option', { value: v, text: t }); if ((value || '') === v) o.selected = true; sel.append(o); }
    return mk('label', { class: 'f' }, 'Timeframe', sel, mk('span', { class: 'msg' }));
  }
  function showErrors(container, errors, map = (f) => f) {
    container.querySelectorAll('.f').forEach(f => { f.classList.remove('err'); $('.msg', f).textContent = ''; });
    for (const e of errors) {
      const input = container.querySelector(`[name="${CSS.escape(map(e.field))}"]`);
      if (input) { const f = input.closest('.f'); f.classList.add('err'); $('.msg', f).textContent = e.message; }
    }
  }

  // ---------- levels ----------
  // 20 Dec 2026: one compact row per market (low / mid / high, where price is); tap a row to open its edit form.
  const LV = { rows: [], positions: [], open: null };
  async function loadLevels() {
    try { const r = await api('/api/levels'); LV.rows = r.rows; LV.positions = r.positions || []; } catch (e) { banner(e.message); return; }
    renderLevelList();
  }
  const priceOf = (asset) => MACRO.prices[asset]?.close ?? LV.positions.find(p => p.asset === asset)?.close ?? null;
  function renderLevelList() {
    const box = $('#level-list'); box.textContent = '';
    for (const a of ASSETS) {
      const r = LV.rows.find(x => x.asset === a.id) || { asset: a.id };
      const p = LV.positions.find(x => x.asset === a.id);
      const has = r.range_high && r.range_low;
      const pos = p && p.position != null ? Number(p.position) : null;
      const bar = mk('div', { class: 'mbar lv-bar' });
      if (has && r.mid) bar.append(mk('span', { class: 'mbar-mid', style: `left:${((r.mid - r.range_low) / (r.range_high - r.range_low)) * 100}%` }));
      if (pos != null) bar.append(mk('span', { class: 'mbar-dot' + (pos < 0 || pos > 1 ? ' out' : ''), style: `left:${Math.max(0, Math.min(1, pos)) * 100}%` }));
      const det = mk('details', { class: 'trow-d lv' });
      if (LV.open === a.id) det.open = true;
      det.addEventListener('toggle', () => { if (det.open) LV.open = a.id; else if (LV.open === a.id) LV.open = null; });
      det.append(mk('summary', { class: 'trow' },
        mk('div', { class: 'tr-id' }, mk('span', { class: 'tr-asset', text: a.label })),
        mk('div', { class: 'tr-mid' }, mk('span', { class: 'lv-nums', text: has ? `${px(a.id, r.range_low)} · ${r.mid ? px(a.id, r.mid) : 'no mid'} · ${px(a.id, r.range_high)}` : 'No range yet' }), has ? bar : null),
        mk('div', { class: 'tr-res' }, mk('b', { text: p && p.close != null ? px(a.id, p.close) : '—' }), mk('span', { class: 'muted', text: p ? String(p.zone || '') : '' }))),
        mk('div', { class: 'lv-edit' }, levelCard(a, r)));
      box.append(det);
    }
  }
  function levelCard(a, r) {
    const form = mk('form', { class: 'card', novalidate: '' });
    const setOn = mk('small', { text: r.set_on ? 'set ' + fmtDate(r.set_on) : 'no levels yet' });
    [
      mk('h3', {}, a.label, setOn),
      mk('div', { class: 'row3' },
        field('Range high', 'range_high', r.range_high, { numeric: true }),
        field('Mid', 'mid', r.mid, { numeric: true, hint: 'Empty = no mid' }),
        field('Range low', 'range_low', r.range_low, { numeric: true })),
      field('Watch levels', 'watch_levels', (r.watch_levels || '').split(';').filter(Boolean).join('; '), { hint: 'Separate with ;', placeholder: 'e.g. 2178; 1985' }),
      a.id === 'BTC' || a.id === 'ETH' || a.id === 'INJ'
        ? mk('div', { class: 'row3' },
            field('Long trigger', 'long_trigger_4h', r.long_trigger_4h, { numeric: true, hint: 'Two closes above it' }),
            tfField(r.trigger_tf))
        : field('Long trigger', 'long_trigger_4h', r.long_trigger_4h, { numeric: true, hint: 'Two 4H closes above it (alerts on the daily close back above)' }),
      a.id === 'NDX' ? field('NQ ratio (NQ points per QQQ dollar)', 'proxy_ratio', r.proxy_ratio, { numeric: true, hint: 'Recalibrate every couple of months' }) : null,
      field('Note', 'note', r.note, { textarea: true }),
    ].filter(Boolean).forEach(x => form.append(x));
    const save = mk('button', { class: 'primary', type: 'submit', text: 'Save ' + a.label });
    const when = mk('span', { class: 'muted', text: r.updated_at ? 'Saved ' + fmtTime(r.updated_at) : '' });
    form.append(mk('div', { class: 'card-foot' }, when, save));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const body = Object.fromEntries(new FormData(form).entries());
      save.disabled = true;
      try {
        const { row } = await api('/api/levels/' + a.id, { method: 'PUT', body: JSON.stringify(body) });
        showErrors(form, []);
        setOn.textContent = 'set ' + fmtDate(row.set_on); when.textContent = 'Saved ' + fmtTime(row.updated_at);
        banner(a.label + ' levels saved.', true); loadLevels();
      } catch (e) { showErrors(form, e.errors); banner(e.message); }
      finally { save.disabled = false; }
    });
    return form;
  }

  // ---------- weekly plan ----------
  let plan = { rows: [] };
  const wsInput = $('#plan-week-start');
  function updateWeekLabel() {
    const ws = wsInput.value;
    $('#plan-week').textContent = ws ? `Week ${isoWeek(ws)} · ${fmtDate(ws)} to ${fmtDate(addDays(ws, 6))}${mondayOf(ws) !== ws ? ' · pick a Monday' : ''}` : '—';
  }
  wsInput.addEventListener('change', updateWeekLabel);

  async function loadPlan() {
    try { plan = await api('/api/plan'); } catch (e) { banner(e.message); return; }
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date());
    wsInput.value = plan.rows[0]?.week_start || mondayOf(today);
    updateWeekLabel();
    $('#plan-saved').textContent = plan.saved_at ? `Saved ${fmtTime(plan.saved_at)} · written ${fmtDate(plan.rows[0]?.written)}` : 'No plan saved yet.';
    renderPlan();
    renderPlanView();
  }

  // Plan, read view (6 Dec 2026): the week in short. Setups are listed on the Set Ups tab; the full editor opens on request.
  const firstSentence = (t) => { const s = String(t || '').trim(); const m = /^(.+?[.!?])(\s|$)/.exec(s); return m ? m[1] : s; };
  const shortRisk = (t) => String(t || '').split(/[:(]/)[0].trim();
  function renderPlanView() {
    const box = $('#plan-view'); box.textContent = '';
    const rows = plan.rows, ws = rows[0]?.week_start;
    const ended = rows[0] && rows[0].week_end < zurichDay();
    $('#plan-view-week').textContent = ws ? `Week ${isoWeek(ws)} · ${fmtDate(ws)} to ${fmtDate(addDays(ws, 6))}` + (ended ? ' · this week has ended' : ` · written ${fmtDate(rows[0].written)}`) : 'No plan yet';
    if (!rows.length) { box.append(mk('p', { class: 'muted', text: 'No plan saved yet. Open the editor to write one.' })); return; }
    const by = (s) => rows.filter(r => r.section === s);
    const head = by('headline')[0];
    if (head) box.append(mk('div', { class: 'card pv-head' }, mk('p', { text: head.title })));
    const sec = (title, hint, body) => box.append(mk('div', { class: 'sec' }, mk('div', { class: 'sec-head' }, mk('h2', { text: title }), hint ? mk('span', { class: 'muted', text: hint }) : null), body));
    // 20 Dec 2026: setups (Claude's plan rows and your prep, the open idea included) are listed on the Setups tab;
    // here one line with the count.
    const nPlan = by('long').length + by('short').length;
    const setupLine = mk('span', { text: `${nPlan} from the plan` });
    sec('Setups', '', mk('div', { class: 'pv-line' }, setupLine, mk('button', { class: 'small', type: 'button', text: 'Open Setups', onclick: () => show('setups') })));
    api('/api/prep?week=' + ws).then(r => {
      const mine = r.markets.reduce((n, m) => n + (m.data?.setups || []).length, 0);
      const names = r.markets.filter(m => (m.data?.setups || []).length).map(m => m.asset === 'IDEA' ? (m.data.symbol || 'Idea') : m.asset);
      setupLine.textContent = `${nPlan} from the plan, ${mine} from your prep${names.length ? ' (' + names.join(', ') + ')' : ''}.`;
    }).catch(() => {});
    const ex = mk('div', { class: 'pv-list' });
    by('exit').forEach(r => ex.append(mk('div', { class: 'pv-row' }, mk('b', { text: (ASSETS.find(a => a.id === r.asset) || {}).label || r.asset }), mk('span', { text: r.title }))));
    if (by('exit').length) sec('Positions and exits', '', ex);
    const ev = mk('div', { class: 'pv-list' });
    by('risk').forEach(r => { const t = String(r.title || ''); const i = t.indexOf(': '); const when = i > 0 && i < 40 ? t.slice(0, i) : ''; ev.append(mk('div', { class: 'pv-row' }, when ? mk('b', { text: when }) : null, mk('span', { text: firstSentence(when ? t.slice(i + 2) : t) }))); });
    if (by('risk').length) sec('Key dates', 'times are Zurich', ev);
    const rl = by('rule');
    if (rl.length) {
      const d = mk('details', { class: 'pv-rules' }, mk('summary', { text: `Rules for the week (${rl.length})` }));
      const ul = mk('ul'); rl.forEach(r => ul.append(mk('li', { text: r.title }))); d.append(ul);
      box.append(mk('div', { class: 'sec' }, d));
    }
  }
  const planEditor = (on) => { $('#plan-edit').hidden = !on; $('#plan-view').hidden = on; $('#plan-viewbar').hidden = on; };
  $('#plan-edit-close').addEventListener('click', async () => { planSeg('week'); await loadPlan(); });

  function renderPlan() {
    const box = $('#plan-sections'); box.textContent = '';
    SECTIONS.forEach(s => {
      const rows = plan.rows.filter(r => r.section === s.id);
      const add = mk('button', { class: 'small', type: 'button', text: '+ Add', onclick: () => { collect(); plan.rows.push(blankRow(s.id)); renderPlan(); } });
      if (s.max && rows.length >= s.max) add.disabled = true;
      const sec = mk('div', { class: 'sec', 'data-section': s.id }, mk('div', { class: 'sec-head' }, mk('h2', { text: s.title }), mk('span', { class: 'muted', text: s.hint }), add));
      rows.forEach(r => sec.append(planRow(r)));
      if (!rows.length) sec.append(mk('p', { class: 'muted', text: 'Nothing here yet.' }));
      box.append(sec);
    });
  }
  const blankRow = (section) => ({ _k: Math.random().toString(36).slice(2), id: '', section, asset: section === 'long' || section === 'exit' ? 'BTC' : '', market: '', title: '', trigger: '', stop: '', target: '', risk_class: section === 'long' ? 'Normal' : '', level: '', note: '' });

  function planRow(r) {
    if (!r._k) r._k = Math.random().toString(36).slice(2);
    const label = () => {
      const a = ASSETS.find(x => x.id === r.asset);
      const t = (r.title || '').trim() || 'New item';
      return (a && (r.section === 'long' || r.section === 'exit') ? a.label + ' · ' : '') + (t.length > 90 ? t.slice(0, 88) + '…' : t);
    };
    const sum = mk('summary', { text: label() });
    const el = mk('details', { class: 'prow', 'data-k': r._k }, sum);
    if (!(r.title || '').trim() || r.section === 'headline') el.open = true;
    el.addEventListener('input', (ev) => { if (ev.target.name === 'title' || ev.target.name === 'asset') { r[ev.target.name] = ev.target.value; sum.textContent = label(); } });
    el.addEventListener('change', (ev) => { if (ev.target.name === 'asset') { r.asset = ev.target.value; sum.textContent = label(); } });
    const sel = (name, value, options) => { const s = mk('select', { name }); options.forEach(([v, t]) => { const o = mk('option', { value: v, text: t }); if (v === value) o.selected = true; s.append(o); }); return mk('label', { class: 'f' }, name === 'asset' ? 'Market' : 'Risk class', s, mk('span', { class: 'msg' })); };
    const marketSel = () => sel('asset', r.asset, ASSETS.map(a => [a.id, a.label]));
    if (r.section === 'headline') el.append(field('Headline', 'title', r.title, { textarea: true, rows: 3 }));
    else if (r.section === 'long') {
      const risk = sel('risk_class', RISK_CLASSES.includes(r.risk_class) ? r.risk_class : '', [...RISK_CLASSES.map(x => [x, x]), ['', 'Other (type below)']]);
      el.append(mk('div', { class: 'prow-grid' }, marketSel(), field('Setup', 'title', r.title, { placeholder: 'e.g. Range low sweep' }), risk,
        field('Risk class (other)', 'risk_other', RISK_CLASSES.includes(r.risk_class) ? '' : r.risk_class, { placeholder: 'e.g. Setup Only (Uptrend weak)' })));
      el.append(mk('div', { class: 'prow-grid' }, field('Trigger', 'trigger', r.trigger, { textarea: true }), field('Stop', 'stop', r.stop, { textarea: true }), field('Target', 'target', r.target, { textarea: true })));
      el.append(mk('div', { class: 'prow-grid' }, field('Trigger level', 'level', r.level, { numeric: true, hint: 'One number; the dashboard shows the distance to it' }), field('Note', 'note', r.note, { textarea: true })));
    } else if (r.section === 'exit') {
      el.append(mk('div', { class: 'prow-grid' }, marketSel(), field('Status', 'title', r.title, { placeholder: 'e.g. Exit rule hit 30 Oct' }), field('Note', 'note', r.note, { textarea: true })));
    } else if (r.section === 'short') {
      el.append(mk('div', { class: 'prow-grid' }, field('Short setup', 'title', r.title), field('Reason / note', 'note', r.note, { textarea: true })));
    } else {
      el.append(field(r.section === 'rule' ? 'Rule' : 'Event or action item', 'title', r.title, { textarea: true }));
    }
    const move = (d) => { collect(); const i = plan.rows.findIndex(x => x._k === r._k); const same = plan.rows.map((x, j) => [x, j]).filter(([x]) => x.section === r.section).map(([, j]) => j); const p = same.indexOf(i), q = same[p + d]; if (q === undefined) return; [plan.rows[i], plan.rows[q]] = [plan.rows[q], plan.rows[i]]; renderPlan(); };
    el.append(mk('div', { class: 'prow-tools' },
      mk('button', { class: 'small', type: 'button', text: '↑', 'aria-label': 'Move up', onclick: () => move(-1) }),
      mk('button', { class: 'small', type: 'button', text: '↓', 'aria-label': 'Move down', onclick: () => move(1) }),
      mk('button', { class: 'small', type: 'button', text: 'Remove', onclick: () => { collect(); plan.rows = plan.rows.filter(x => x._k !== r._k); renderPlan(); } })));
    return el;
  }

  /** Read the edited values back into plan.rows (in on-screen order). */
  function collect() {
    const byK = Object.fromEntries(plan.rows.map(r => [r._k, r]));
    const out = [];
    document.querySelectorAll('#plan-sections .prow').forEach(el => {
      const r = byK[el.dataset.k]; if (!r) return;
      el.querySelectorAll('[name]').forEach(i => { if (i.name !== 'risk_other') r[i.name] = i.value; });
      if (r.section === 'long') { const other = $('[name="risk_other"]', el).value.trim(); if (!r.risk_class) r.risk_class = other; }
      out.push(r);
    });
    const order = SECTIONS.map(s => s.id);
    plan.rows = out.sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section));
  }

  $('#plan-save').addEventListener('click', async () => {
    collect();
    const btn = $('#plan-save'); btn.disabled = true;
    const rows = plan.rows.map(({ _k, ...r }) => r);
    try {
      const res = await api('/api/plan', { method: 'PUT', body: JSON.stringify({ week_start: wsInput.value, rows }) });
      plan = { ...res, rows: res.rows };
      banner('Weekly plan saved.', true); await loadPlan();
    } catch (e) {
      banner(e.message + (e.errors.length ? ' ' + e.errors.map(x => x.message).join(' ') : ''));
      // Point at the fields: errors name rows.<index>.<field> in the order sent.
      const els = [...document.querySelectorAll('#plan-sections .prow')];
      els.forEach(el => el.querySelectorAll('.f').forEach(f => { f.classList.remove('err'); $('.msg', f).textContent = ''; }));
      e.errors.forEach(x => { const m = /^rows\.(\d+)\.(\w+)$/.exec(x.field); if (!m) return; const el = els[Number(m[1])]; const inp = el && $(`[name="${m[2]}"]`, el); if (inp) { el.open = true; const f = inp.closest('.f'); f.classList.add('err'); $('.msg', f).textContent = x.message; } });
    } finally { btn.disabled = false; }
  });

  $('#plan-next').addEventListener('click', () => {
    collect();
    const base = wsInput.value || mondayOf(new Date().toISOString().slice(0, 10));
    wsInput.value = addDays(mondayOf(base), 7); updateWeekLabel();
    plan.rows = plan.rows.map(r => ({ ...r, id: '' }));
    renderPlan();
    banner('Copied into next week. Edit it, then press Save plan.', true);
  });


  // ---------- macro ranges (6 Dec 2026) ----------
  const MACRO = { rows: [], prices: {}, editing: null, ethbtc: null };
  const TF_NAME = { '1M': 'monthly', '1W': 'weekly', '3D': '3-day', '1D': 'daily' };
  const mpx = (v) => Number(v).toLocaleString('en-US', { maximumFractionDigits: Number(v) >= 10000 ? 0 : Number(v) >= 1 ? 2 : 5, minimumFractionDigits: Number(v) < 1 ? 4 : 0 });
  async function loadMacroData() { try { const r = await api('/api/macro'); MACRO.rows = r.rows; MACRO.prices = r.prices; MACRO.ethbtc = r.ethbtc; } catch { /* the Levels tab shows the error */ } }
  async function loadMacro() {
    try { const r = await api('/api/macro'); MACRO.rows = r.rows; MACRO.prices = r.prices; MACRO.ethbtc = r.ethbtc; } catch (e) { banner(e.message); return; }
    renderMacro();
  }
  function macroLadderJs(r) {
    const out = [{ price: +r.range_high, kind: 'high' }, { price: +r.range_low, kind: 'low' }];
    if (r.mid) out.push({ price: +r.mid, kind: 'mid' });
    r.levels.split(';').filter(Boolean).forEach(l => { if (!out.some(o => o.price === +l)) out.push({ price: +l, kind: 'level' }); });
    return out.sort((a, b) => b.price - a.price);
  }
  function renderMacro() {
    const box = $('#macro'); box.textContent = '';
    const cards = mk('div', { class: 'macro-cards' });
    for (const r of MACRO.rows) {
      const price = MACRO.prices[r.asset]?.close ?? null;
      const hi = +r.range_high, lo = +r.range_low, mid = r.mid ? +r.mid : (hi + lo) / 2;
      const pct = price != null ? (price - lo) / (hi - lo) : null;
      const where = price == null ? '' : price > hi ? 'above the range' : price < lo ? 'below the range' : price >= mid ? 'upper half' : 'lower half';
      const card = mk('div', { class: 'card macro' });
      card.append(mk('h3', {}, (r.asset === 'ETHBTC' ? 'ETH/BTC' : r.asset) + ' macro range', mk('small', { text: `${TF_NAME[r.timeframe] || r.timeframe} · set ${fmtDate(r.set_on)}` })));
      if (r.asset === 'ETHBTC' && MACRO.ethbtc) card.append(tiltBox(MACRO.ethbtc));
      if (price != null) {
        const bar = mk('div', { class: 'mbar', role: 'img', 'aria-label': `${r.asset} at ${Math.round(pct * 100)}% of the macro range` });
        if (r.mid) bar.append(mk('span', { class: 'mbar-mid', style: `left:${((mid - lo) / (hi - lo)) * 100}%` }));
        bar.append(mk('span', { class: 'mbar-dot', style: `left:${Math.max(0, Math.min(1, pct)) * 100}%` }));
        card.append(mk('div', { class: 'mpos' }, mk('b', { text: mpx(price) }), mk('span', { text: price < lo ? `${((1 - price / lo) * 100).toFixed(1)}% below the range low` : price > hi ? `${((price / hi - 1) * 100).toFixed(1)}% above the range high` : `${Math.round(pct * 100)}% of the range · ${where}` })), bar,
          mk('div', { class: 'mbar-ends muted' }, mk('span', { text: mpx(lo) }), mk('span', { text: mpx(hi) })));
      }
      const lad = mk('div', { class: 'ladder' });
      const levels = macroLadderJs(r);
      let placed = price == null;
      for (const l of levels) {
        if (!placed && price >= l.price) { lad.append(mk('div', { class: 'lrow here' }, mk('span', { text: mpx(price) }), mk('span', { text: 'price now' }))); placed = true; }
        const dist = price != null ? (l.price / price - 1) * 100 : null;
        lad.append(mk('div', { class: 'lrow ' + l.kind }, mk('span', { text: mpx(l.price) }),
          mk('span', { text: { high: 'Range high', low: 'Range low', mid: 'Mid', level: '' }[l.kind] }),
          mk('span', { class: 'muted', text: dist == null ? '' : (dist > 0 ? '+' : '') + dist.toFixed(1) + '%' })));
      }
      if (!placed) lad.append(mk('div', { class: 'lrow here' }, mk('span', { text: mpx(price) }), mk('span', { text: 'price now' })));
      card.append(lad);
      if (r.note) card.append(mk('p', { class: 'mnote', text: r.note }));
      card.append(mk('div', { class: 'card-foot' }, mk('button', { class: 'small', type: 'button', text: 'Edit', onclick: () => { MACRO.editing = r.asset; renderMacro(); } })));
      cards.append(MACRO.editing === r.asset ? macroForm(r) : card);
    }
    if (MACRO.editing === '__new') cards.append(macroForm({ asset: '', timeframe: '1M', range_high: '', mid: '', range_low: '', levels: '', note: '' }));
    box.append(mk('div', { class: 'sec-head' }, mk('h2', { text: 'Macro ranges' }), mk('span', { class: 'muted', text: 'context only, no alerts' }),
      mk('button', { class: 'small', type: 'button', text: 'Add', onclick: () => { MACRO.editing = '__new'; renderMacro(); } })), cards);
    // One-line summary on the folded section (20 Dec 2026).
    $('#sum-macro').textContent = MACRO.rows.map(r => {
      const pr = MACRO.prices[r.asset]?.close, hi = +r.range_high, lo = +r.range_low;
      const name = r.asset === 'ETHBTC' ? 'ETH/BTC' : r.asset;
      return pr == null ? name : pr < lo ? `${name} below` : pr > hi ? `${name} above` : `${name} ${Math.round((pr - lo) / (hi - lo) * 100)}%`;
    }).join(' · ');
  }
  // ETH/BTC directional guide (6 Dec 2026): the tilt from the last monthly close, the live ratio against the two levels.
  function tiltBox(eb) {
    const now = eb.ratio_now, L = eb.levels;
    const cls = eb.tilt === 'BTC' ? 'btc' : eb.tilt === 'ETH' ? 'eth' : 'mild';
    const how = eb.tilt === 'BTC' ? 'Prefer BTC longs and ETH shorts.' : eb.tilt === 'ETH' ? 'Prefer ETH longs and BTC shorts.' : 'When BTC and ETH both give a long, take ETH. Not a reason to trade on its own.';
    const live = now == null ? '' : now > L.up ? `Ratio is above ${L.up} now: a monthly close above it turns this to Favour ETH.` : now < L.down ? `Ratio is below ${L.down} now: a monthly close below it turns this to Favour BTC.` : `Ratio ${mpx(now)}: ${((L.up / now - 1) * 100).toFixed(1)}% to ${L.up}, ${((1 - L.down / now) * 100).toFixed(1)}% above ${L.down}.`;
    return mk('div', { class: 'tilt ' + cls }, mk('b', { text: eb.label }),
      mk('span', { text: `${how} From the ${new Date(eb.month + '-15T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })} monthly close (${mpx(eb.monthly_close)}). ${live}` }),
      mk('span', { class: 'muted', text: 'Untested guide: your BTC and ETH journal trades are tagged with it, so the edge table can show whether it pays.' }));
  }
  function macroForm(r) {
    const isNew = !r.asset;
    const form = mk('form', { class: 'card', novalidate: '' });
    const sel = (label, name, value, opts) => { const s = mk('select', { name }); opts.forEach(([v, t]) => { const o = mk('option', { value: v, text: t }); if (v === value) o.selected = true; s.append(o); }); return mk('label', { class: 'f' }, label, s, mk('span', { class: 'msg' })); };
    form.append(mk('h3', { text: isNew ? 'New macro range' : (r.asset === 'ETHBTC' ? 'ETH/BTC' : r.asset) + ' macro range' }));
    form.append(mk('div', { class: 'row3' },
      isNew ? sel('Asset', 'asset', 'BTC', [['BTC', 'BTC'], ['ETH', 'ETH'], ['ETHBTC', 'ETH/BTC'], ['SPX', 'S&P (ES)'], ['NDX', 'Nasdaq (NQ)'], ['INJ', 'INJ']]) : null,
      sel('Chart', 'timeframe', r.timeframe, [['1M', 'Monthly'], ['1W', 'Weekly'], ['3D', '3-day'], ['1D', 'Daily']]),
      field('Range high', 'range_high', r.range_high, { numeric: true }), field('Mid', 'mid', r.mid, { numeric: true }), field('Range low', 'range_low', r.range_low, { numeric: true })));
    form.append(field('Other levels', 'levels', (r.levels || '').split(';').join('; '), { hint: 'separate with ;' }));
    form.append(field('Note', 'note', r.note, { textarea: true, rows: 3 }));
    const save = mk('button', { class: 'primary', type: 'submit', text: 'Save' });
    form.append(mk('div', { class: 'card-foot' }, mk('button', { class: 'ghost', type: 'button', text: 'Cancel', onclick: () => { MACRO.editing = null; renderMacro(); } }), save));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const body = Object.fromEntries(new FormData(form).entries());
      const asset = isNew ? body.asset : r.asset;
      save.disabled = true;
      try { await api('/api/macro/' + asset, { method: 'PUT', body: JSON.stringify(body) }); MACRO.editing = null; banner('Macro range saved.', true); await loadMacro(); }
      catch (e) { showErrors(form, e.errors); banner(e.message); }
      finally { save.disabled = false; }
    });
    return form;
  }

  // ---------- trendline alerts (6 Dec 2026) ----------
  const TL = { rows: [], adding: false };
  const lineAt = (l, ms) => { const t1 = Date.parse(l.p1_date + 'T00:00:00Z'), t2 = Date.parse(l.p2_date + 'T00:00:00Z'); return +l.p1 + (+l.p2 - +l.p1) * (ms - t1) / (t2 - t1); };
  const tlFmt = (v) => Number(v).toLocaleString('en-US', { maximumFractionDigits: v < 100 ? 3 : 0 });
  async function loadTrendlines() {
    try { TL.rows = (await api('/api/trendlines')).rows; } catch (e) { banner(e.message); return; }
    renderTrendlines();
  }
  function renderTrendlines() {
    const box = $('#trendlines'); box.textContent = '';
    const watching = TL.rows.filter(l => l.status !== 'broken');
    $('#sum-trend').textContent = watching.length ? watching.map(l => `${l.asset} ${tlFmt(lineAt(l, Date.now()))}`).join(' · ') : TL.rows.length ? 'all broken' : 'none';
    box.append(mk('div', { class: 'sec-head' }, mk('h2', { text: 'Trendline alerts' }), mk('span', { class: 'muted', text: 'alert once on the first daily close through the line' }),
      mk('button', { class: 'small', type: 'button', text: 'Add', onclick: () => { TL.adding = true; renderTrendlines(); } })));
    const list = mk('div', { class: 'tl' });
    for (const l of TL.rows) {
      const now = lineAt(l, Date.now()), slope = (+l.p2 - +l.p1) / ((Date.parse(l.p2_date) - Date.parse(l.p1_date)) / 864e5);
      const price = MACRO.prices[l.asset]?.close ?? null;
      const gap = price != null ? (now / price - 1) * 100 : null;
      const broken = l.status === 'broken';
      const right = broken ? mk('div', { class: 'tr-res' }, mk('b', { class: l.direction === 'break_up' ? 'ok' : 'bad', text: 'Broken' }), mk('span', { class: 'muted', text: `${fmtDate(l.broken_on)} · close ${tlFmt(+l.broken_close)}` }))
        : mk('div', { class: 'tr-res' }, mk('b', { text: tlFmt(now) }), mk('span', { class: 'muted', text: 'line today' + (gap != null ? ` · ${gap > 0 ? '+' : ''}${gap.toFixed(1)}% from price` : '') }));
      const del = mk('button', { class: 'small', type: 'button', text: 'Delete', onclick: async (ev) => { ev.stopPropagation(); if (del.dataset.armed !== '1') { del.dataset.armed = '1'; del.textContent = 'Tap again'; return; } try { await api('/api/trendlines/' + l.id, { method: 'DELETE' }); loadTrendlines(); } catch (e) { banner(e.message); } } });
      list.append(mk('div', { class: 'trow' },
        mk('div', { class: 'tr-id' }, mk('span', { class: 'tr-asset', text: l.asset }), mk('span', { class: 'pill ' + (l.direction === 'break_up' ? 'long' : 'short'), text: l.direction === 'break_up' ? 'BREAK UP' : 'BREAK DOWN' })),
        mk('div', { class: 'tr-mid' }, mk('span', { text: l.label || 'Trendline' }),
          mk('span', { class: 'muted', text: `${tlFmt(+l.p1)} on ${fmtDate(l.p1_date)} → ${tlFmt(+l.p2)} on ${fmtDate(l.p2_date)} · ${slope > 0 ? '+' : ''}${tlFmt(slope)} a day` }),
          l.note ? mk('span', { class: 'muted', text: l.note }) : null, del),
        right));
    }
    if (!TL.rows.length) list.append(mk('div', { class: 'tl-empty', text: 'No trendlines yet. Add one with two points from your chart.' }));
    box.append(list);
    if (TL.adding) box.append(trendForm());
  }
  function trendForm() {
    const form = mk('form', { class: 'card', novalidate: '' });
    const sel = (label, name, opts) => { const s = mk('select', { name }); opts.forEach(([v, t]) => s.append(mk('option', { value: v, text: t }))); return mk('label', { class: 'f' }, label, s, mk('span', { class: 'msg' })); };
    const date = (label, name) => mk('label', { class: 'f' }, label, mk('input', { type: 'date', name }), mk('span', { class: 'msg' }));
    form.append(mk('h3', { text: 'New trendline alert' }));
    form.append(mk('div', { class: 'jgrid' },
      sel('Asset', 'asset', [['BTC', 'BTC'], ['ETH', 'ETH'], ['INJ', 'INJ'], ['SPX', 'S&P (ES)']]),
      sel('Alert when', 'direction', [['break_up', 'Daily close above (falling line)'], ['break_down', 'Daily close below (rising line)']]),
      date('Point 1 date', 'p1_date'), field('Point 1 price', 'p1', '', { numeric: true }),
      date('Point 2 date', 'p2_date'), field('Point 2 price', 'p2', '', { numeric: true })));
    form.append(field('Name', 'label', '', { placeholder: 'e.g. weekly downtrend from the October high' }));
    form.append(field('Note', 'note', ''));
    const save = mk('button', { class: 'primary', type: 'submit', text: 'Save trendline' });
    form.append(mk('div', { class: 'card-foot' }, mk('span', { class: 'muted', text: 'Use two highs for a falling line, two lows for a rising line.' }), mk('button', { class: 'ghost', type: 'button', text: 'Cancel', onclick: () => { TL.adding = false; renderTrendlines(); } }), save));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault(); save.disabled = true;
      try { await api('/api/trendlines', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(form).entries())) }); TL.adding = false; banner('Trendline saved.', true); loadTrendlines(); }
      catch (e) { showErrors(form, e.errors); banner(e.message); }
      finally { save.disabled = false; }
    });
    return form;
  }

  // ---------- trade journal (3 Dec 2026) ----------
  const J = { rows: [], account: null, editing: null, group: 'setup_type' };
  const SETUP_TYPES = ['Range Rejection', 'Deviation', 'Swing Failure', 'Diagonal Retest', 'EMA Breakout', 'Distribution Short'];
  const fmtR = (v) => v == null || !isFinite(v) ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + 'R';
  const fmtN = (v, d) => v == null || v === '' || !isFinite(v) ? '—' : Number(v).toLocaleString('en-US', { minimumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 0 : 2), maximumFractionDigits: d ?? (Math.abs(v) >= 1000 ? 2 : 4) });
  const toneOf = (v) => v == null || !isFinite(v) || v === 0 ? '' : v > 0 ? 'ok' : 'bad';
  function calcT(t) {
    const dir = t.direction === 'short' ? -1 : 1, closed = t.exit != null;
    const risk = t.stop != null ? (t.entry - t.stop) * dir : null;
    return { closed, r: closed && risk > 0 ? ((t.exit - t.entry) * dir) / risk : null,
      pnl: closed && t.qty != null ? dir * (t.exit - t.entry) * t.qty - (t.fees || 0) : null,
      // open risk at the current (trailed) stop; a stop in profit locks R and USD in (4 Dec 2026)
      ...(() => { const cur = t.stop_now ?? t.stop, rn = cur != null ? (t.entry - cur) * dir : null;
        return { risk_usd: rn != null && t.qty != null ? Math.max(0, rn) * t.qty : null,
          locked_r: rn != null && rn < 0 && risk > 0 ? -rn / risk : null, locked_usd: rn != null && rn < 0 && t.qty != null ? -rn * t.qty : null,
          at_be: rn === 0 }; })() };
  }
  function statsT(rows) {
    const cl = rows.filter(t => t.exit != null).sort((a, b) => (a.closed || a.opened).localeCompare(b.closed || b.opened));
    const rs = cl.map(t => calcT(t).r).filter(v => v != null), w = rs.filter(v => v > 0), l = rs.filter(v => v < 0);
    const gw = w.reduce((a, b) => a + b, 0), gl = -l.reduce((a, b) => a + b, 0);
    let cum = 0, peak = 0, dd = 0; rs.forEach(r => { cum += r; peak = Math.max(peak, cum); dd = Math.min(dd, cum - peak); });
    // Sharpe per trade = mean R / sample sd of R; annualised x sqrt(trades per year) once the trades span 90+ days (packages/data sharpeOf).
    const wr = cl.filter(t => calcT(t).r != null);
    let sharpe = null, sharpeAnn = null, spanDays = 0;
    if (rs.length >= 2) {
      const m = rs.reduce((a, b) => a + b, 0) / rs.length, sd = Math.sqrt(rs.reduce((a, b) => a + (b - m) ** 2, 0) / (rs.length - 1));
      sharpe = sd > 0 ? m / sd : null;
      spanDays = (Date.parse(wr.map(t => t.closed || t.opened).sort().slice(-1)[0]) - Date.parse(wr.map(t => t.opened).sort()[0])) / 864e5;
      if (sharpe != null && spanDays >= 90) sharpeAnn = sharpe * Math.sqrt(rs.length / (spanDays / 365));
    }
    return { n: cl.length, withR: rs.length, win: rs.length ? w.length / rs.length : null, avg: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null, pf: gl > 0 ? gw / gl : gw > 0 ? Infinity : null, total: rs.reduce((a, b) => a + b, 0), dd, sharpe, sharpeAnn, spanDays };
  }

  async function loadJournal() {
    try { const r = await api('/api/trades'); J.rows = r.rows; J.account = r.account_usd; } catch (e) { banner(e.message); return; }
    renderJournal();
  }

  function renderJournal() {
    const box = $('#journal'); box.textContent = '';
    const open = J.rows.filter(t => t.exit == null), s = statsT(J.rows);
    const openRisk = open.map(t => calcT(t).risk_usd).filter(v => v != null).reduce((a, b) => a + b, 0);
    const locked = open.map(t => calcT(t).locked_usd).filter(v => v != null).reduce((a, b) => a + b, 0);
    // 20 Dec 2026: four tiles up front; the other statistics, the account size and the CSV export are folded.
    const mkTiles = () => mk('div', { class: 'tiles' });
    const tile = (tiles, k, v, sub, cls) => tiles.append(mk('div', { class: 'tile' }, mk('div', { class: 'k', text: k }), mk('div', { class: 'v ' + (cls || ''), text: v }), sub ? mk('div', { class: 's', text: sub }) : null));
    const pct = J.account ? openRisk / J.account : null;
    const top = mkTiles();
    tile(top, 'Win rate', s.win == null ? '—' : Math.round(s.win * 100) + '%', `${s.n} closed · ${open.length} open`);
    tile(top, 'Average R', fmtR(s.avg), 'per trade', toneOf(s.avg));
    tile(top, 'Total', s.withR ? fmtR(s.total) : '—', '', toneOf(s.total));
    tile(top, 'Open risk', openRisk ? fmtN(openRisk, 0) + ' USD' : open.length ? '0 USD' : '—', locked ? `${fmtN(locked, 0)} USD locked in` : !open.length ? 'no open positions' : pct == null ? 'set your account size' : (pct * 100).toFixed(1) + '% of the account', pct != null && pct > 0.05 ? 'bad' : '');
    box.append(top);
    box.append(mk('div', { class: 'j-actions' }, mk('button', { class: 'primary', type: 'button', text: 'New trade', onclick: () => { J.editing = {}; renderJournal(); setTimeout(() => $('#j-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); } })));
    if (pct != null && pct > 0.05) box.append(mk('div', { class: 'banner', text: `Open risk is ${(pct * 100).toFixed(0)}% of the account. Your framework risks 1 to 2.5% per trade.` }));

    if (J.editing) box.append(tradeForm(J.editing));

    const sec = (title, hint, rows) => {
      const list = mk('div', { class: 'tl' });
      rows.forEach(t => list.append(tradeRow(t)));
      if (!rows.length) list.append(mk('div', { class: 'tl-empty', text: title === 'Open' ? 'No open positions.' : 'No closed trades yet. Close a trade by adding its exit and date.' }));
      box.append(mk('div', { class: 'sec' }, mk('div', { class: 'sec-head' }, mk('h2', { text: title }), mk('span', { class: 'muted', text: hint })), list));
    };
    sec('Open', 'tap a trade to edit or close it', open.sort((a, b) => b.opened.localeCompare(a.opened)));
    sec('Closed', 'newest first', J.rows.filter(t => t.exit != null).sort((a, b) => (b.closed || '').localeCompare(a.closed || '')));

    // Where is the edge?
    const groups = [['setup_type', 'Setup type'], ['tier', 'Tier'], ['conviction', 'Conviction'], ['process', 'Process'], ['align', 'With or against rule'], ['tilt_fit', 'ETH/BTC tilt'], ['asset', 'Asset'], ['direction', 'Direction']];
    const bar = mk('div', { class: 'seg', role: 'group', 'aria-label': 'Group by' });
    groups.forEach(([k, l]) => bar.append(mk('button', { type: 'button', 'aria-pressed': String(J.group === k), text: l, onclick: () => { J.group = k; renderJournal(); } })));
    const by = new Map(); J.rows.filter(t => t.exit != null).forEach(t => { const g = String(t[J.group] || '') || '(none)'; by.set(g, [...(by.get(g) || []), t]); });
    const tbl = mk('table', { class: 'jt' });
    tbl.append(mk('thead', {}, mk('tr', {}, ...['Group', 'Trades', 'Win', 'Avg R', 'Total R', 'PF'].map((h, i) => mk('th', { class: i ? 'r' : '', text: h })))));
    const tb = mk('tbody');
    [...by.entries()].sort((a, b) => b[1].length - a[1].length).forEach(([g, ts]) => {
      const st = statsT(ts);
      tb.append(mk('tr', { class: st.n < 30 ? 'thin' : '' }, mk('td', { text: g }), mk('td', { class: 'r', text: String(st.n) }), mk('td', { class: 'r', text: st.win == null ? '—' : Math.round(st.win * 100) + '%' }),
        mk('td', { class: 'r ' + toneOf(st.avg), text: fmtR(st.avg) }), mk('td', { class: 'r ' + toneOf(st.total), text: fmtR(st.total) }), mk('td', { class: 'r', text: st.pf == null ? '—' : st.pf === Infinity ? '∞' : st.pf.toFixed(2) })));
    });
    if (!by.size) tb.append(mk('tr', {}, mk('td', { colspan: '6', class: 'muted', text: 'Fills in as trades close.' })));
    tbl.append(tb);
    box.append(mk('details', { class: 'fold' }, mk('summary', {}, mk('span', { text: 'Where is the edge?' }), mk('span', { class: 'muted', text: 'results by group' })),
      mk('p', { class: 'muted', text: 'Closed trades with a stop. Under 30 trades is too few to judge.' }), bar, mk('div', { class: 'tscroll' }, tbl)));
    const more = mkTiles();
    tile(more, 'Profit factor', s.pf == null ? '—' : s.pf === Infinity ? 'all wins' : s.pf.toFixed(2), '', s.pf == null ? '' : s.pf >= 1 ? 'ok' : 'bad');
    tile(more, 'Sharpe ratio', s.sharpe == null ? '—' : s.sharpe.toFixed(2), s.sharpe == null ? 'needs 2 closed trades' : s.sharpeAnn != null ? `per trade · ${s.sharpeAnn.toFixed(2)} a year` : 'per trade', s.withR < 30 ? 'thin' : toneOf(s.sharpe));
    tile(more, 'Worst drawdown', s.withR ? fmtR(s.dd) : '—', 'peak to trough', s.dd < 0 ? 'bad' : '');
    tile(more, 'Closed trades', String(s.n), `${open.length} open`);
    const acct = mk('input', { type: 'text', inputmode: 'decimal', placeholder: 'e.g. 1800', 'aria-label': 'Account size in USD' }); acct.value = J.account ?? '';
    acct.addEventListener('change', async () => { try { const r = await api('/api/journal/settings', { method: 'PUT', body: JSON.stringify({ account_usd: acct.value }) }); J.account = r.account_usd; renderJournal(); } catch (e) { banner(e.message); } });
    box.append(mk('details', { class: 'fold' }, mk('summary', {}, mk('span', { text: 'More statistics and settings' })), more,
      mk('div', { class: 'plan-head j-bar' }, mk('label', { class: 'f' }, 'Account size (USD)', acct), mk('div', { class: 'plan-actions' }, mk('a', { href: '/api/export/trades.csv', class: 'muted', text: 'Export CSV' })))));
  }

  function tradeRow(t) {
    const c = calcT(t);
    const right = c.closed ? mk('div', { class: 'tr-res' }, mk('b', { class: toneOf(c.r), text: fmtR(c.r) }), mk('span', { class: 'muted', text: c.pnl != null ? fmtN(c.pnl, 0) + ' USD' : '' }))
      : c.locked_r != null ? mk('div', { class: 'tr-res' }, mk('b', { class: 'ok', text: '+' + c.locked_r.toFixed(2) + 'R' }), mk('span', { class: 'muted', text: 'locked' + (c.locked_usd != null ? ' · ' + fmtN(c.locked_usd, 0) + ' USD' : '') }))
      : c.at_be ? mk('div', { class: 'tr-res' }, mk('b', { text: '0 USD' }), mk('span', { class: 'muted', text: 'stop at break-even' }))
      : mk('div', { class: 'tr-res' }, mk('b', { text: c.risk_usd != null ? fmtN(c.risk_usd, 0) + ' USD' : '—' }), mk('span', { class: 'muted', text: 'at risk' + (J.account && c.risk_usd ? ' · ' + (c.risk_usd / J.account * 100).toFixed(1) + '%' : '') }));
    const el = mk('button', { type: 'button', class: 'trow', onclick: () => { J.editing = t; renderJournal(); setTimeout(() => $('#j-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); } },
      mk('div', { class: 'tr-id' }, mk('span', { class: 'tr-asset', text: t.asset }), mk('span', { class: 'pill ' + (t.direction === 'short' ? 'short' : 'long'), text: t.direction.toUpperCase() }), t.tier ? mk('span', { class: 'pill', text: 'Tier ' + t.tier }) : null),
      mk('div', { class: 'tr-mid' }, mk('span', { text: [t.setup_type, t.setup].filter(Boolean).join(' · ') || 'No setup noted' }),
        mk('span', { class: 'muted', text: `${fmtDate(t.opened)}${t.closed ? ' to ' + fmtDate(t.closed) : ''} · entry ${fmtN(t.entry)} · stop ${fmtN(t.stop)}${t.stop_now != null && t.stop_now !== t.stop && !c.closed ? ' → ' + fmtN(t.stop_now) : ''}${c.closed ? ' · exit ' + fmtN(t.exit) : ''}${t.process === 'Off-process' ? ' · off-process' : ''}` })),
      right);
    return el;
  }

  function tradeForm(t) {
    const isNew = !t.id;
    const form = mk('form', { class: 'card', id: 'j-form', novalidate: '' });
    const sel = (label, name, value, opts) => { const s = mk('select', { name }); opts.forEach(o => { const [v, txt] = Array.isArray(o) ? o : [o, o]; const op = mk('option', { value: v, text: txt }); if ((value ?? '') === v) op.selected = true; s.append(op); }); return mk('label', { class: 'f' }, label, s, mk('span', { class: 'msg' })); };
    const date = (label, name, value) => { const i = mk('input', { type: 'date', name }); i.value = value || ''; return mk('label', { class: 'f' }, label, i, mk('span', { class: 'msg' })); };
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date());
    // Break-even: tick it and the trailing stop is the entry price (4 Dec 2026). Untick to trail by hand again.
    const beInput = mk('input', { type: 'checkbox', name: 'be' });
    beInput.checked = t.stop_now != null && t.entry != null && t.stop_now === t.entry;
    const beBox = mk('label', { class: 'f chk' }, beInput, mk('span', { text: 'Stop at entry (break-even)' }));
    if (isNew) {
      // The per-trade checklist (from the daily routine), shown where it is used. Not saved.
      const ck = mk('div', { class: 'dl' });
      DAILY.find(g => g.id === 'trade').items.filter(i => i[0] !== 't6').forEach(([, lead, rest]) => { const cb = mk('input', { type: 'checkbox' }); const row = mk('label', {}, cb, mk('span', {}, mk('b', { text: lead }), rest ? ' ' + rest : '')); cb.addEventListener('change', () => row.classList.toggle('done', cb.checked)); ck.append(row); });
      form.append(mk('details', { class: 'fold', open: '' }, mk('summary', {}, mk('span', { text: 'Before you enter' }), mk('span', { class: 'muted', text: 'checklist, not saved' })), ck));
    }
    form.append(mk('h3', {}, isNew ? 'New trade' : t.asset + ' ' + t.direction, mk('small', { text: isNew ? 'leave exit empty while it is open' : (t.exit == null ? 'open' : 'closed') + (t.align ? ' · ' + t.align : '') })));
    form.append(mk('div', { class: 'jgrid' },
      date('Opened', 'opened', t.opened || today), date('Closed', 'closed', t.closed),
      sel('Market', 'market', t.market || 'Crypto', ['Crypto', 'Index', 'Stock', 'Commodity', 'FX']),
      field('Asset', 'asset', t.asset, { placeholder: 'BTC, ES1!, XAUUSD' }),
      sel('Direction', 'direction', t.direction || 'long', [['long', 'Long'], ['short', 'Short']]),
      sel('Trade type', 'trade_type', t.trade_type || 'swing', [['swing', 'Swing'], ['day', 'Day']]),
      sel('Setup type', 'setup_type', t.setup_type, [['', 'Choose'], ...SETUP_TYPES]),
      sel('Tier', 'tier', t.tier, [['', 'No tier'], 'A', 'B', 'C']),
      sel('Conviction', 'conviction', t.conviction, [['', 'Choose'], 'Setup Only', 'Setup + Catalyst']),
      sel('Macro cycle', 'macro_choice', t.macro_choice, [['', 'Not set'], 'Uptrend intact', 'Exhaustion warning', 'Uptrend weak']),
      sel('Process', 'process', t.process, [['', 'Choose'], 'On-process', 'Off-process']),
      sel('Focus (1 to 5)', 'focus', t.focus, [['', 'Choose'], '1', '2', '3', '4', '5']),
      field('Entry', 'entry', t.entry, { numeric: true }),
      field('Stop', 'stop', t.stop, { numeric: true, hint: 'your first stop; sets 1R' }),
      beBox,
      field('Trailing stop', 'stop_now', t.stop_now, { numeric: true, hint: 'move it here, also into profit' }),
      field('Exit', 'exit', t.exit, { numeric: true }),
      field('Size (units)', 'qty', t.qty, { numeric: true, hint: 'units of price movement: lots × contract size' }), field('Fees (USD)', 'fees', t.fees, { numeric: true })));
    form.append(field('Setup detail', 'setup', t.setup, { placeholder: 'e.g. sweep of 4,150 and reclaim' }));
    form.append(field('Notes', 'notes', t.notes, { textarea: true, rows: 4 }));
    const calcLine = mk('span', { class: 'muted j-calc' });
    const live = () => { const d = Object.fromEntries(new FormData(form).entries()); const num = (v) => v === '' ? null : Number(String(v).replace(/[\s,']/g, '')); const c = calcT({ direction: d.direction, entry: num(d.entry), stop: num(d.stop), stop_now: num(d.stop_now), exit: num(d.exit), qty: num(d.qty), fees: num(d.fees) });
      calcLine.textContent = [c.closed ? '' : c.locked_r != null ? `Stop in profit: +${c.locked_r.toFixed(2)}R${c.locked_usd != null ? ' / ' + fmtN(c.locked_usd, 0) + ' USD' : ''} locked` : c.at_be ? 'Stop at break-even' : '', !c.closed && c.risk_usd ? `Risk ${fmtN(c.risk_usd, 0)} USD${J.account ? ' (' + (c.risk_usd / J.account * 100).toFixed(1) + '% of the account)' : ''}` : '', c.r != null ? 'Result ' + fmtR(c.r) : '', c.pnl != null ? 'P&L ' + fmtN(c.pnl, 0) + ' USD' : ''].filter(Boolean).join(' · '); };
    const syncBe = () => { const sn = form.elements.stop_now, en = form.elements.entry;
      if (beInput.checked) { sn.value = en.value; sn.readOnly = true; } else sn.readOnly = false; };
    beInput.addEventListener('change', () => { if (!beInput.checked) form.elements.stop_now.value = ''; });
    form.addEventListener('input', () => { syncBe(); live(); }); syncBe(); live();
    const save = mk('button', { class: 'primary', type: 'submit', text: isNew ? 'Save trade' : 'Save changes' });
    const del = isNew ? null : mk('button', { class: 'small', type: 'button', text: 'Delete', onclick: async () => { if (del.dataset.armed !== '1') { del.dataset.armed = '1'; del.textContent = 'Tap again to delete'; return; } try { await api('/api/trades/' + t.id, { method: 'DELETE' }); J.editing = null; banner('Trade deleted.', true); loadJournal(); } catch (e) { banner(e.message); } } });
    form.append(mk('div', { class: 'card-foot' }, calcLine, del, mk('button', { class: 'ghost', type: 'button', text: 'Cancel', onclick: () => { J.editing = null; renderJournal(); } }), save));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const body = Object.fromEntries(new FormData(form).entries());
      if (body.be) body.stop_now = body.entry; delete body.be;
      const id = t.id || ('t-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6));
      save.disabled = true;
      try { await api('/api/trades/' + id, { method: 'PUT', body: JSON.stringify(body) }); J.editing = null; banner(isNew ? 'Trade saved.' : 'Changes saved.', true); await loadJournal(); }
      catch (e) { showErrors(form, e.errors); banner(e.message); }
      finally { save.disabled = false; }
    });
    return form;
  }

  // ---------- daily routine (2 Dec 2026) ----------
  // Marc's daily routine ("AFK Capital: daily routine", 30 Nov 2026). Ticks of the day and weekend steps are
  // saved per Zurich day on the server; the trade checklist is per trade and only kept until you clear it.
  const DAILY = [
    { id: 'day', title: 'Every day, in this order', saved: true, items: [
      ['m1', 'Morning, dashboard (5 min):', 'bias tiles, then the Weekly plan (distance to each trigger), then Your ranges, then the alerts log for the night.'],
      ['m2', 'Today\'s high-impact events:', 'no new entries in the hour around them.', 'events'],
      ['d1', 'During the day:', 'act only on a push alert. Open the chart and check your trigger (sweep and reclaim, two closes). An alert is a reason to look, not an entry.'],
      ['d2', 'Levels moved on your chart?', 'Type them into the Levels tab or send the chart to Claude. The dashboard follows within the hour.'],
      ['e1', '22:38, evening summary:', 'read the edge check line. Trend or range decides normal or smaller size for tomorrow.'],
    ] },
    { id: 'weekend', title: 'Weekend', saved: true, weekend: true, items: [
      ['w1', 'Send Claude your updated charts or levels.', 'They go into the app; the dashboard follows.'],
      ['w2', 'Read the weekly review.', 'The new weekly plan shows under Plan and on the dashboard.'],
      ['w3', 'Fill your prep (Plan, Prep) for BTC and ETH, about 5 min each:', 'zones, swings, your pro-trend call, up to 3 setups with a tier.'],
    ] },
    { id: 'trade', title: 'Before and after a trade', saved: false, items: [
      ['t1', 'On the Setups tab:', 'the setup is one of yours or one of Claude\'s for this week.'],
      ['t2', 'Tier and pro-trend call:', 'against your call or the weekly bias means Setup Only size.'],
      ['t3', 'Trigger met on your chart,', 'not only in an alert.'],
      ['t4', 'Stop first, size from the stop.', 'BTC and ETH count as one bet.'],
      ['t5', 'No high-impact event within the hour.', ''],
      ['t6', 'After the trade:', 'log it in the journal with the setup name and tier.'],
    ] },
  ];
  const WHO = [
    ['App (phone)', 'Enter levels, weekly plan and weekly prep. Tick off this routine. Hourly push alerts on candle closes.'],
    ['Dashboard (desk)', 'Overview: bias, your rules, your ranges, the plan, all alerts. Copied from the app every hour.'],
    ['Claude', 'Levels from your charts, weekly review and plan, evening summary, intraday and flow alerts every 2 hours.'],
  ];
  const RULES = [
    'Range or Transition regime: fewer trades, smaller size. Only the confirmed trend entry (step 3 of the build) has a tested edge.',
    'No log, no edge: tag every trade by setup and tier, or the tiers can never be tested.',
    'No alerts for a long time? The Alerts tab shows the last check and any failure.',
  ];

  // Week for the Daily prep block: Monday to Friday this week; at the weekend the coming week if it is prepped already.
  let dpCache = null;
  async function loadDailyPrep() {
    if (dpCache && Date.now() - dpCache.at < 5 * 60e3) return dpCache.r;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date());
    const wd = new Date(today + 'T00:00:00Z').getUTCDay(), thisMon = mondayOf(today);
    const has = (r) => r && r.markets.some(m => m.data && m.data.setups && m.data.setups.length);
    try {
      if (!MACRO.rows.length) await loadMacroData();
      let r = null;
      if (wd === 0 || wd === 6) { r = await api('/api/prep?week=' + addDays(thisMon, 7)); if (!has(r)) r = null; }
      if (!r) r = await api('/api/prep?week=' + thisMon);
      dpCache = { at: Date.now(), r };
      return r;
    } catch { return null; }
  }
  async function loadDaily() {
    // 20 Dec 2026: only today's list (weekday or weekend) is open; who does what and the other list are folded.
    // The per-trade checklist moved into the Journal's New trade form.
    const day = zurichDay();
    const wd = new Date(day + 'T12:00:00Z').getUTCDay(), weekend = wd === 0 || wd === 6;
    $('#daily-day').textContent = new Date(day + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'short', timeZone: 'UTC' });
    let res;
    try { res = await api('/api/daily?day=' + day); } catch (e) { banner(e.message); return; }
    const done = new Set(res.done);
    const box = $('#daily-sections'); box.textContent = '';
    const main = DAILY.find(g => g.id === (weekend ? 'weekend' : 'day')), other = DAILY.find(g => g.id === (weekend ? 'day' : 'weekend'));
    const progress = () => { const ids = main.items.map(i => i[0]); $('#daily-progress').textContent = `${ids.filter(i => done.has(i)).length} of ${ids.length} done`; };
    const list = (g) => {
      const dl = mk('div', { class: 'dl' });
      for (const [id, lead, rest, extra] of g.items) {
        const cb = mk('input', { type: 'checkbox' }); cb.checked = done.has(id);
        const text = mk('span', {}, mk('b', { text: lead }), rest ? ' ' + rest : '');
        if (extra === 'events') {
          if (res.events.length) res.events.forEach(e => text.append(mk('span', { class: 'ev', text: new Date(e.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' }) + ' · ' + e.event })));
          else text.append(mk('span', { class: 'ev none', text: res.calendar_at ? 'None today.' : 'The calendar loads with the next hourly check.' }));
        }
        const row = mk('label', { class: cb.checked ? 'done' : '' }, cb, text);
        cb.addEventListener('change', async () => {
          row.classList.toggle('done', cb.checked);
          cb.checked ? done.add(id) : done.delete(id); progress();
          try { await api('/api/daily', { method: 'PUT', body: JSON.stringify({ day, item: id, done: cb.checked }) }); }
          catch (e) { banner(e.message); cb.checked = !cb.checked; row.classList.toggle('done', cb.checked); cb.checked ? done.add(id) : done.delete(id); progress(); }
        });
        dl.append(row);
      }
      return dl;
    };
    box.append(list(main));
    const who = mk('div', { class: 'hist' });
    WHO.forEach(([t, d]) => who.append(mk('div', { class: 'h' }, mk('b', { text: t }), mk('span', { text: d }))));
    box.append(mk('details', { class: 'fold' }, mk('summary', {}, mk('span', { text: weekend ? 'Weekday list' : 'Weekend list' })), list(other)));
    box.append(mk('details', { class: 'fold' }, mk('summary', {}, mk('span', { text: 'Who does what' })), who));
    progress();
  }

  // ---------- Setups tab (20 Dec 2026): your prep setups and Claude's plan setups in one list, nearest first ----------
  async function loadSetups() {
    const box = $('#setups');
    if (!plan.rows.length) await loadPlan();
    if (!MACRO.rows.length) await loadMacroData();
    if (!LV.positions.length) await loadLevels();
    const prep = await loadDailyPrep();
    box.textContent = '';
    if (MACRO.ethbtc) {
      const eb = MACRO.ethbtc;
      box.append(mk('details', { class: 'fold tilt-line' }, mk('summary', {}, mk('span', { text: 'ETH or BTC?' }), mk('span', { class: 'muted', text: eb.label })), tiltBox(eb)));
    }
    const items = [];
    for (const m of prep?.markets || []) (m.data?.setups || []).forEach((s, i) => {
      const sug = m.suggestions?.[i];
      items.push({ src: 'You', asset: m.asset === 'IDEA' ? (m.data.symbol || 'Idea') : m.asset, key: m.asset, dir: s.dir, level: s.level, tier: s.tier,
        title: s.note || (s.dir === 'long' ? 'Long setup' : 'Short setup'),
        more: [['Your tier', s.tier || '—'], ['App suggests', sug ? `tier ${sug.tier}${sug.matches.length ? ' · ' + sug.matches.join(', ') : ''}` : '']] });
    });
    for (const r of plan.rows.filter(x => x.section === 'long' || x.section === 'short')) {
      items.push({ src: 'Claude', asset: (ASSETS.find(a => a.id === r.asset) || {}).label || r.asset || '', key: r.asset, dir: r.section, level: r.level ? Number(r.level) : null, tier: '',
        title: r.title, sub: shortRisk(r.risk_class), more: [['Trigger', r.trigger], ['Stop', r.stop], ['Target', r.target], ['Risk', r.risk_class], ['Note', r.note]] });
    }
    for (const it of items) { const pr = it.key ? priceOf(it.key) : null; it.dist = pr != null && it.level ? (it.level / pr - 1) * 100 : null; }
    // 20 Dec 2026 (Marc): your setups first, then Claude's; each in asset order (BTC, ETH, ES, NQ, INJ, ANT, then
    // any other asset), and by distance from price within an asset.
    const order = (it) => { const i = ASSETS.findIndex(a => a.id === it.key); return i < 0 ? ASSETS.length : i; };
    const sorted = (src) => items.filter(it => it.src === src).sort((a, b) => order(a) - order(b) || String(a.asset).localeCompare(String(b.asset))
      || (a.dist == null) - (b.dist == null) || Math.abs(a.dist ?? 0) - Math.abs(b.dist ?? 0));
    const wk = prep ? `Week ${isoWeek(prep.week_start)}` : '';
    const group = (title, hint, rows, empty) => {
    const list = mk('div', { class: 'tl' });
    for (const it of rows) {
      const det = mk('details', { class: 'trow-d' },
        mk('summary', { class: 'trow' },
          mk('div', { class: 'tr-id' }, it.asset ? mk('span', { class: 'tr-asset', text: it.asset }) : null, mk('span', { class: 'pill ' + (it.dir === 'short' ? 'short' : 'long'), text: it.dir === 'short' ? 'SHORT' : 'LONG' })),
          mk('div', { class: 'tr-mid' }, mk('span', { text: it.title }), mk('span', { class: 'muted', text: [it.tier ? 'tier ' + it.tier : '', it.sub || ''].filter(Boolean).join(' · ') })),
          mk('div', { class: 'tr-res' }, mk('b', { text: it.level ? px(it.key, it.level) : '—' }), mk('span', { class: 'muted', text: it.dist == null ? '' : `${it.dist > 0 ? '+' : ''}${it.dist.toFixed(1)}%` }))),
        mk('div', { class: 'trow-more' }, ...it.more.filter(([, v]) => v).map(([k, v]) => mk('p', {}, mk('b', { text: k + ' ' }), v))));
      list.append(det);
    }
    if (!rows.length) list.append(mk('div', { class: 'tl-empty', text: empty }));
    box.append(mk('div', { class: 'sec' }, mk('div', { class: 'sec-head' }, mk('h2', { text: title }), mk('span', { class: 'muted', text: hint })), list));
    };
    group('My setups', `${wk} · from your prep · tap for details`, sorted('You'), 'No setups in your prep this week. Add them under Plan, Prep.');
    group("Claude's setups", 'from the weekly plan · tap for trigger, stop, target', sorted('Claude'), 'No setups in the weekly plan.');
    const d = mk('details', { class: 'fold' }, mk('summary', {}, mk('span', { text: 'Rules of thumb' })));
    const ul = mk('ul', { class: 'pv-ul' }); RULES.forEach(r => ul.append(mk('li', { text: r }))); d.append(ul);
    box.append(d);
  }

  // ---------- BTC value levels (4 Dec 2026) ----------
  const usd = (v) => v == null || !isFinite(v) ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const shortDay = (d) => d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' }) : '';
  // The levels change once a day: keep the last answer for 10 minutes, so switching back to Daily shows them at once
  // instead of an empty box that fills in and pushes the page down (4 Dec 2026).
  let vlCache = null;
  async function loadValueLevels(box) {
    let r;
    if (vlCache && Date.now() - vlCache.at < 10 * 60e3) r = vlCache.r;
    else { try { r = await api('/api/onchain'); vlCache = { at: Date.now(), r }; } catch (e) { $('#vl-note').textContent = e.message; return; } }
    const L = r.latest || {}, live = r.btc_last?.close ?? L.btc_close?.value ?? null;
    const liveWhen = r.btc_last ? 'last hourly close' : L.btc_close ? 'daily close ' + shortDay(L.btc_close.day) : '';
    box.textContent = '';
    box.append(mk('div', { class: 'vl-t' }, mk('span', { class: 'muted', text: 'BTC' }), mk('b', { text: usd(live) }), mk('span', { class: 'muted', text: liveWhen })));
    const tiles = [
      ['Realized price', 'average cost of all coins', L.realized_price],
      ['LTH cost basis', 'held 155 days or more', L.lth_realized_price],
      ['Balanced price', 'realized minus transferred price', L.balanced_price],
    ];
    for (const [name, hint, x] of tiles) {
      const dist = x && live ? (live / x.value - 1) * 100 : null;
      const d = dist == null ? mk('span', { class: 'muted', text: '—' })
        : mk('span', { class: dist >= 0 ? 'ok' : 'bad', text: `BTC ${Math.abs(dist).toFixed(1)}% ${dist >= 0 ? 'above' : 'below'}` });
      box.append(mk('div', { class: 'vl-t' }, mk('span', { class: 'muted', text: name }), mk('b', { text: x ? usd(x.value) : '—' }), d,
        mk('span', { class: 'muted', text: x ? `${hint} · ${shortDay(x.day)}` : 'first values after the next daily fetch' })));
    }
    const st = r.status;
    const note = !st ? 'Daily from BGeometrics; first fetch after the next hourly check.'
      : !st.ok ? 'Last fetch failed: ' + (st.error || 'unknown') + ' Next try later today.'
      : st.plan === 'free' ? 'Daily, BGeometrics free data: realized prices run about a week behind. Balanced price anchored on 2 Dec (CoinGlass).'
      : 'Daily, BGeometrics. Balanced price worked out from the full history.';
    $('#vl-note').textContent = note;
  }

  // Levels tab, folded BTC value levels (20 Dec 2026): built the first time the section is opened.
  $('#fold-vl').addEventListener('toggle', () => {
    if (!$('#fold-vl').open) return;
    const holder = $('#vl-box');
    if (!holder.firstChild) { const vl = mk('div', { class: 'vl' }); holder.append(mk('p', { class: 'muted', id: 'vl-note', text: 'Loading…' }), vl); loadValueLevels(vl); }
  });
  $('#sum-vl').textContent = 'on-chain';

  // ---------- weekly prep (30 Nov 2026) ----------
  const PREP_ASSETS = ['BTC', 'ETH', 'ANT'];
  const prepWs = $('#prep-week-start');
  let prepLoaded = false;
  let PREP_SEL = 'BTC';
  const px = (a, v) => v == null || v === '' || isNaN(v) ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: Number(v) >= 10000 ? 0 : Number(v) >= 100 ? 2 : 3 });
  const zonesText = (z) => (z || []).map(x => `${x.lo}-${x.hi}`).join('; ');
  const levelsText = (l) => (l || []).join('; ');
  const yn = (ok) => mk('span', { class: 'yn ' + (ok ? 'y' : 'n'), text: ok ? 'Y' : 'N' });
  const kv = (ok, label, value) => mk('div', { class: 'kv' }, yn(ok), mk('span', { class: 'muted', text: label }), typeof value === 'string' ? mk('span', { class: 'v', text: value }) : mk('span', { class: 'v' }, value));
  const biasPill = (b) => mk('span', { class: 'pill ' + (b === 'Bullish' ? 'bull' : b === 'Bearish' ? 'bear' : ''), text: (b || '—').toUpperCase() });

  function updatePrepWeek() {
    const ws = prepWs.value;
    $('#prep-week').textContent = ws ? `Week ${isoWeek(ws)} · ${fmtDate(ws)} to ${fmtDate(addDays(ws, 6))}${mondayOf(ws) !== ws ? ' · pick a Monday' : ''}` : '—';
  }
  prepWs.addEventListener('change', () => { updatePrepWeek(); if (mondayOf(prepWs.value) === prepWs.value) loadPrep(); });

  async function loadPrep() {
    if (!prepWs.value) {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich' }).format(new Date());
      // The plan's week if it is current or coming, otherwise the coming Monday at the weekend.
      const pw = plan.rows[0]?.week_start;
      const wd = new Date(today + 'T00:00:00Z').getUTCDay();
      prepWs.value = pw && addDays(pw, 6) >= today ? pw : (wd === 0 || wd === 6 ? addDays(mondayOf(today), 7) : mondayOf(today));
    }
    updatePrepWeek();
    const box = $('#prep-cards'); box.textContent = '';
    let res;
    try { res = await api('/api/prep?week=' + prepWs.value); } catch (e) { banner(e.message); return; }
    prepLoaded = true;
    // 20 Dec 2026: one market at a time; ✓ marks a market already saved for this week.
    const bar = $('#prep-assets'); bar.textContent = '';
    if (!res.markets.some(m => m.asset === PREP_SEL)) PREP_SEL = res.markets[0]?.asset;
    for (const m of res.markets) {
      const name = m.asset === 'IDEA' ? (m.data?.symbol || 'Idea') : m.asset;
      bar.append(mk('button', { type: 'button', 'aria-pressed': String(m.asset === PREP_SEL), text: name + (m.data ? ' ✓' : ''), onclick: () => { PREP_SEL = m.asset; loadPrep(); } }));
    }
    const sel = res.markets.find(m => m.asset === PREP_SEL);
    if (sel) box.append(prepCard(sel));
    const cal = $('#prep-cal'); cal.textContent = '';
    $('#prep-cal-src').textContent = `${res.calendar.events.length} US event${res.calendar.events.length === 1 ? '' : 's'}`;
    res.calendar.events.forEach(e => cal.append(mk('div', { class: 'h' },
      mk('b', { text: new Date(e.at).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'Europe/Zurich' }) }),
      mk('span', { text: new Date(e.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' }) + ' · ' + e.event }))));
    if (!res.calendar.events.length) cal.append(mk('div', { class: 'h' }, mk('span', { text: res.calendar.at ? 'No high-impact US events in this week (or not yet published).' : 'The calendar loads with the next hourly check.' })));
  }

  function prepCard(m) {
    const a = m.asset, au = m.auto;
    const startedFrom = !m.data && m.previous ? m.previous.week_start : null;
    const d = m.data || (m.previous ? { ...m.previous.data, pro_trend: '', pro_trend_note: '', setups: [] } : { pro_trend: '', supply: [], demand: [], swing_highs: [], swing_lows: [], setups: [], notes: '' });
    const form = mk('form', { class: 'card', novalidate: '' });
    const filled = [!!d.pro_trend, (d.supply || []).length > 0, (d.demand || []).length > 0, (d.swing_highs || []).length > 0, (d.swing_lows || []).length > 0, (d.setups || []).length > 0].filter(Boolean).length;
    const status = mk('small', { text: `${filled} of 6 filled` + (m.updated_at ? ' · saved ' + fmtTime(m.updated_at) : startedFrom ? ' · from ' + fmtDate(startedFrom) : '') });
    const idea = a === 'IDEA'; // open slot (13 Dec 2026): an asset of your choice, same fields, no automatic part
    form.append(mk('h3', {}, idea ? (d.symbol ? d.symbol + ' · open idea' : 'Open idea') : a, status));
    if (idea) {
      const mkt = mk('select', { name: 'market' }); ['Crypto', 'Index', 'Stock', 'Commodity', 'FX'].forEach(v => { const o = mk('option', { value: v, text: v }); if ((d.market || 'Crypto') === v) o.selected = true; mkt.append(o); });
      form.append(mk('p', { class: 'muted', text: 'Any asset you want to plan this week. It shows in Set Ups and in the Plan, like the others. The app has no price data for it, so there is no bias or distance, and the tier suggestion counts only your zones and swings.' }));
      form.append(mk('div', { class: 'row3' }, field('Asset', 'symbol', d.symbol || '', { placeholder: 'e.g. SOL, XAUUSD, NVDA' }), mk('label', { class: 'f' }, 'Market', mkt, mk('span', { class: 'msg' }))));
    }
    if (startedFrom) form.append(mk('p', { class: 'muted', text: `Zones and swings carried over from the week of ${fmtDate(startedFrom)}. Check them and save.` }));

    // Bias (automatic, from your rules)
    const w = au.weekly, dl = au.daily;
    if (!idea) form.append(mk('div', { class: 'pgrp' }, mk('h4', { text: 'Bias · from your rules' }),
      kv(!!w, 'Weekly', mk('span', {}, biasPill(au.bias.weekly), ' ', w ? `close ${px(a, w.close)} ${w.side} EMA12 ${px(a, w.ema12)} / EMA21 ${px(a, w.ema21)}` : 'waiting for the next check')),
      kv(!!dl, 'Daily', mk('span', {}, biasPill(au.bias.daily), ' ', dl ? `${dl.confirmed || '—'} confirmed${dl.state !== dl.confirmed ? ', today ' + dl.state : ''}${dl.pending ? ', ' + dl.pending : ''}` : '—')),
      kv(!!au.macro_cycle, 'Macro cycle', au.macro_cycle || '—')));

    // Trade context
    const ptSel = mk('select', { name: 'pro_trend' });
    [['', 'Not set'], ['long', 'Long'], ['short', 'Short'], ['none', 'None']].forEach(([v, t]) => { const o = mk('option', { value: v, text: t }); if ((d.pro_trend || '') === v) o.selected = true; ptSel.append(o); });
    const useSugg = mk('button', { class: 'small', type: 'button', text: 'Use suggestion', onclick: () => { ptSel.value = au.pro_trend.dir; } });
    const setupsBox = mk('div', { class: 'pgrp' }, mk('h4', { text: 'Setups on radar' }),
      mk('span', { class: 'hint muted', text: 'Tier: A = 3+ confluences within 1% and with your pro-trend call; B = 2+; C = less. Your tier counts; the suggestion is stored next to it.' }));
    const rows = [...(d.setups || [])]; while (rows.length < 3) rows.push({ dir: '', level: '', tier: '', note: '' });
    rows.slice(0, 3).forEach((s, i) => {
      const dir = mk('select', { name: `setups.${i}.dir` }); [['', '—'], ['long', 'Long'], ['short', 'Short']].forEach(([v, t]) => { const o = mk('option', { value: v, text: t }); if ((s.dir || '') === v) o.selected = true; dir.append(o); });
      const tier = mk('select', { name: `setups.${i}.tier` }); [['', '—'], ['A', 'A'], ['B', 'B'], ['C', 'C']].forEach(([v, t]) => { const o = mk('option', { value: v, text: t }); if ((s.tier || '') === v) o.selected = true; tier.append(o); });
      const sg = m.suggestions && m.suggestions[i] && m.data ? m.suggestions[i] : null;
      setupsBox.append(mk('div', { class: 'setup' },
        mk('label', { class: 'f' }, `#${i + 1}`, dir, mk('span', { class: 'msg' })),
        field('Level', `setups.${i}.level`, s.level || '', { numeric: true }),
        mk('label', { class: 'f' }, 'Tier', tier, mk('span', { class: 'msg' })),
        mk('div', { class: 'f wide' }, field('Note', `setups.${i}.note`, s.note || '', { placeholder: 'e.g. range low sweep, 300W SMA under it' })),
        sg ? mk('div', { class: 'sugg' }, 'Suggested ', mk('b', { text: sg.tier }), ` · ${sg.matches.length} confluence${sg.matches.length === 1 ? '' : 's'}${sg.matches.length ? ': ' + sg.matches.join(', ') : ''}`) : null));
    });
    form.append(mk('div', { class: 'pgrp' }, mk('h4', { text: 'Trade context' }),
      mk('div', { class: 'row3' }, mk('label', { class: 'f' }, 'Pro-trend', ptSel, mk('span', { class: 'msg' })), idea ? null : mk('div', { class: 'f' }, 'Suggestion', mk('span', { class: 'hint', text: au.pro_trend.dir.toUpperCase() }), useSugg)),
      mk('span', { class: 'muted', text: au.pro_trend.why }),
      field('Why (your words)', 'pro_trend_note', d.pro_trend_note, { placeholder: 'e.g. into the range low, longs are the priority' })), setupsBox);

    // Mappings: your inputs, then the automatic ones
    const r = au.range;
    form.append(mk('div', { class: 'pgrp' }, mk('h4', { text: 'Mappings' }),
      field('Supply zones', 'supply', zonesText(d.supply), { placeholder: 'e.g. 64000-65000', hint: 'low-high, separate with ;' }),
      field('Demand zones', 'demand', zonesText(d.demand), { placeholder: 'e.g. 55000-57000' }),
      mk('div', { class: 'row3' }, field('Swing highs', 'swing_highs', levelsText(d.swing_highs), { placeholder: 'e.g. 66200' }), field('Swing lows', 'swing_lows', levelsText(d.swing_lows), { placeholder: 'e.g. 57000; 55000' })),
      ...(idea ? [] : [kv(!!r, 'Your range', r ? `${px(a, r.low)} / ${r.mid != null ? px(a, r.mid) : 'no mid'} / ${px(a, r.high)} · ${r.zone}` : 'no range levels'),
      kv(!!au.monthly_open, 'Monthly open', au.monthly_open ? px(a, au.monthly_open.open) : 'with the next check'),
      kv(!!dl, 'Daily EMA12/21', dl ? `${px(a, dl.ema12)} / ${px(a, dl.ema21)} · 50 ${px(a, dl.ema50)} · 200 ${px(a, dl.ema200)}` : '—'),
      kv(!!w, 'Weekly EMA12/21', w ? `${px(a, w.ema12)} / ${px(a, w.ema21)} (week of ${fmtDate(w.week)})` : '—'),
      au.close != null ? mk('span', { class: 'muted', text: `Last daily close ${px(a, au.close)} (${fmtDate(au.day)}).` }) : null])));
    form.append(field('Notes', 'notes', d.notes, { textarea: true }));

    const save = mk('button', { class: 'primary', type: 'submit', text: idea ? 'Save idea' : 'Save ' + a + ' prep' });
    form.append(mk('div', { class: 'card-foot' }, mk('span', { class: 'muted', text: '' }), save));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = Object.fromEntries(new FormData(form).entries());
      const body = { week_start: prepWs.value, pro_trend: fd.pro_trend, pro_trend_note: fd.pro_trend_note, supply: fd.supply, demand: fd.demand, swing_highs: fd.swing_highs, swing_lows: fd.swing_lows, notes: fd.notes, symbol: fd.symbol, market: fd.market, setups: [0, 1, 2].map(i => ({ dir: fd[`setups.${i}.dir`], level: fd[`setups.${i}.level`], tier: fd[`setups.${i}.tier`], note: fd[`setups.${i}.note`] })) };
      save.disabled = true;
      try {
        await api('/api/prep/' + a, { method: 'PUT', body: JSON.stringify(body) });
        banner((idea ? (fd.symbol || 'Idea').toUpperCase() : a) + ' prep saved.', true); dpCache = null; await loadPrep();
      } catch (e) { showErrors(form, e.errors); banner(e.message); }
      finally { save.disabled = false; }
    });
    return form;
  }

  // ---------- alerts and push ----------
  const NAME = (a, type) => a === 'SPX' ? (type === 'Range' ? 'ES (S&P)' : 'S&P 500') : a === 'NDX' ? 'NQ (est.)' : a;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const b64uToBytes = (s) => { const p = '='.repeat((4 - s.length % 4) % 4); const b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); };

  async function pushState() {
    const on = $('#push-on'), off = $('#push-off'), test = $('#push-test'), help = $('#push-help'), st = $('#push-state');
    [on, off, test].forEach(b => { b.hidden = true; });
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      st.textContent = 'not available';
      help.textContent = isIOS && !standalone
        ? 'On iPhone, alerts work only in the installed app: in Safari tap Share, then "Add to Home Screen", and open AFK Capital from that icon.'
        : 'This browser does not support push alerts.';
      return;
    }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub && Notification.permission === 'granted') {
      st.textContent = 'on'; st.className = 'ok';
      help.textContent = 'This device gets an alert within minutes of a closed candle: crypto daily close, every 4H close, the US close and the futures close.';
      off.hidden = false; test.hidden = false;
    } else if (Notification.permission === 'denied') {
      st.textContent = 'blocked'; st.className = 'bad';
      help.textContent = isIOS ? 'Notifications are blocked. Turn them on in iPhone Settings > Notifications > AFK Capital.' : 'Notifications are blocked for this site in the browser settings.';
    } else {
      st.textContent = 'off'; st.className = '';
      help.textContent = 'Turn on alerts to get range and rule signals on this device.';
      on.hidden = false;
    }
  }

  $('#push-on').addEventListener('click', async () => {
    const msg = $('#push-msg'); msg.textContent = '';
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { await pushState(); return; }
      const { publicKey } = await api('/api/push/key');
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(publicKey) });
      await api('/api/push/subscribe', { method: 'POST', body: JSON.stringify({ subscription: sub.toJSON() }) });
      banner('Alerts are on for this device.', true);
    } catch (e) { banner('Could not turn on alerts: ' + e.message); }
    await pushState();
  });
  $('#push-off').addEventListener('click', async () => {
    try {
      const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription();
      if (sub) { await api('/api/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint }) }); await sub.unsubscribe(); }
      banner('Alerts are off for this device.', true);
    } catch (e) { banner(e.message); }
    await pushState();
  });
  $('#push-test').addEventListener('click', async () => {
    try { const r = await api('/api/push/test', { method: 'POST', body: '{}' }); $('#push-msg').textContent = r.sent ? 'Test sent.' : 'No device got it.'; }
    catch (e) { banner(e.message); }
  });

  async function loadAlerts() {
    pushState().catch(() => {});
    const list = $('#alert-list'); list.textContent = '';
    try {
      const [al, st] = await Promise.all([api('/api/alerts?limit=60'), api('/api/status')]);
      const last = st.runs[0];
      const cs = $('#check-status'); cs.textContent = '';
      if (!st.fmp_key_set) cs.append(mk('span', { class: 'bad', text: 'The FMP key is not set in Cloudflare yet, so no checks run.' }));
      else if (!last) cs.append(mk('span', { text: 'No check has run yet. The first one runs at the next full hour plus 5 minutes.' }));
      else cs.append(mk('span', { class: last.ok ? 'ok' : 'bad', text: last.ok ? '● ' : '● ' }), `Last check ${fmtTime(last.at)}: ${last.ok ? 'ok' : 'failed'}${last.error ? ' · ' + last.error : ''} · checks every hour at :05`);
      al.rows.forEach(a => list.append(mk('div', { class: 'al ' + a.level },
        mk('div', { class: 'h' }, mk('b', { text: NAME(a.asset, a.type) }), mk('span', { class: 't', text: a.type }), mk('span', { class: 'when', text: a.at })),
        mk('div', { class: 'm', text: a.message }))));
      if (!al.rows.length) list.append(mk('div', { class: 'al' }, mk('div', { class: 'm', text: 'No alerts yet. The first check stores the current state; alerts start with the next change.' })));
    } catch (e) { banner(e.message); }
  }

  // ---------- history ----------
  async function loadHistory() {
    const hl = $('#hist-levels'), hp = $('#hist-plans'); hl.textContent = ''; hp.textContent = '';
    try {
      const [lv, pl] = await Promise.all([api('/api/levels/history'), api('/api/plan/history')]);
      lv.rows.forEach(h => {
        const d = h.data; const a = ASSETS.find(x => x.id === h.asset);
        hl.append(mk('div', { class: 'h' }, mk('b', { text: a ? a.label : h.asset }),
          mk('span', { text: `${d.range_low} / ${d.mid || 'no mid'} / ${d.range_high}${d.watch_levels ? ' · watch ' + d.watch_levels.split(';').join(', ') : ''}${d.long_trigger_4h ? ' · ' + (d.trigger_tf || '4H') + ' trigger ' + d.long_trigger_4h : ''}` }),
          mk('span', { class: 'when', text: `${fmtTime(h.saved_at)} · ${h.saved_by}` })));
      });
      pl.rows.forEach(h => hp.append(mk('div', { class: 'h' }, mk('b', { text: h.week.split(' (')[0] }), mk('span', { text: `${h.rows} rows` }), mk('span', { class: 'when', text: `${fmtTime(h.saved_at)} · ${h.saved_by}` }))));
      if (!lv.rows.length) hl.append(mk('div', { class: 'h' }, mk('span', { text: 'No changes yet.' })));
      if (!pl.rows.length) hp.append(mk('div', { class: 'h' }, mk('span', { text: 'No plans yet.' })));
    } catch (e) { banner(e.message); }
  }

  // ---------- live status in the header ----------
  async function headerStatus() {
    const el = $('#status'), t = $('#status-text');
    try {
      const st = await api('/api/status'); const last = st.runs[0];
      el.classList.remove('ok', 'bad');
      if (!st.fmp_key_set) { el.classList.add('bad'); t.textContent = 'FMP key missing'; return; }
      if (!last) { t.textContent = 'No check yet'; return; }
      const hm = new Date(last.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' });
      el.classList.add(last.ok ? 'ok' : 'bad'); t.textContent = (last.ok ? 'Checked ' : 'Check failed ') + hm;
    } catch { t.textContent = 'Offline'; }
  }
  headerStatus(); setInterval(headerStatus, 5 * 60 * 1000);

  // ---------- start ----------
  api('/api/me').then(m => { $('#who').textContent = `Signed in as ${m.email} · not investment advice`; }).catch(e => banner(e.message));
  loadLevels(); loadPlan(); loadMacro().then(loadTrendlines);
  let start = new URLSearchParams(location.search).get('tab') || 'daily';
  if (!new URLSearchParams(location.search).get('tab')) { try { start = localStorage.getItem('afk.tab') || 'daily'; } catch { /* ignore */ } }
  show(['levels', 'plan', 'daily', 'setups', 'prep', 'alerts', 'journal', 'history'].includes(start) ? start : 'daily');
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
})();
