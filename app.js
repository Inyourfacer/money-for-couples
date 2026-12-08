(() => {
/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = v => { const x = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, '')); return isFinite(x) ? x : 0; };
const fmt = n => (n < 0 ? '−' : '') + '$' + Math.round(Math.abs(n)).toLocaleString('en-US');
const pct = n => (isFinite(n) ? Math.round(n * 100) : 0) + '%';
const clone = o => JSON.parse(JSON.stringify(o));
function h(tag, attrs, html) {
  const e = document.createElement(tag);
  for (const k in (attrs || {})) {
    const v = attrs[k];
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  if (html != null) e.innerHTML = html;
  return e;
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2200); }
function monthLabel(m) { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + m); return d.toLocaleString('en-US', {month: 'short', year: 'numeric'}); }

/* ---------- state ---------- */
const KEY = 'mfc-guide-v1';
const blank = () => ({mode: 'practice', view: {}, quiz: {}, done: {}, game: {}, p: {a: {practice: {}, ours: {}}, b: {practice: {}, ours: {}}, s: {practice: {}, ours: {}}}, sync: {on: false, me: 'a'}});
let state = blank();
try { const raw = localStorage.getItem(KEY); if (raw) state = Object.assign(blank(), JSON.parse(raw)); } catch (e) {}
const hot = window.claude && window.claude.hot;
if (hot && hot.data && hot.data.p) state = Object.assign(blank(), hot.data);
if (hot && hot.snapshot) try { hot.snapshot(() => state); } catch (e) {}
function persist() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }

function bucket(part, mode) { const m = mode || state.mode; const o = state.p[part] || (state.p[part] = {}); return o[m] || (o[m] = {}); }
function get(key, part, field) {
  const v = (bucket(part)[key] || {})[field];
  if (v !== undefined) return v;
  if (state.mode === 'practice') { const pv = ((PRESET[key] || {})[part] || {})[field]; if (pv !== undefined) return clone(pv); }
  return undefined;
}
function put(key, part, field, val) {
  const b = bucket(part); (b[key] || (b[key] = {}))[field] = val;
  persist(); Sync.queue(part, key);
}
function name(part) {
  if (state.mode === 'practice') return COUPLE[part];
  const n = (bucket('s').names || {})[part];
  if (n && String(n).trim()) return String(n).trim();
  const me = Cloud.me; if (me) { const x = part === me.seat ? me.name : me.partner; if (x) return x; }
  return part === 'a' ? 'Partner A' : 'Partner B';
}
/* who is at this screen: 'a' or 'b' answering alone, or 'together' */
const who = () => state.who || (state.sync.on && Sync.kind ? state.sync.me : 'together');
const other = p => p === 'a' ? 'b' : 'a';
const canEdit = part => part === 's' || who() === 'together' || part === who();

/* ---------- Supabase (GitHub Pages copy; shares Bank of Dad's project) ---------- */
const Cloud = {cfg: window.MFC_CONFIG && window.MFC_CONFIG.url ? window.MFC_CONFIG : null, sb: null, me: null, err: '',
  async load() {
    if (window.supabase && window.supabase.createClient) return;
    await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js'; s.onload = res; s.onerror = () => rej(new Error('Couldn’t load the sign-in library. Check your connection.')); document.head.appendChild(s); });
  },
  async init() {
    try {
      await this.load();
      this.sb = window.supabase.createClient(this.cfg.url, this.cfg.key, {auth: {persistSession: true, storageKey: 'mfc-auth'}});
      const {data} = await this.sb.auth.getSession(); if (data && data.session) await this.who();
    } catch (e) { this.err = e.message || String(e); }
  },
  async who() { const {data, error} = await this.sb.rpc('mfc_me'); if (error) throw new Error(error.message); this.me = data; },
  async signIn(user, pass) {
    const v = user.trim().toLowerCase(); const email = v.includes('@') ? v : v + '@bankofdad.local'; // same logins as Bank of Dad
    const {error} = await this.sb.auth.signInWithPassword({email, password: pass});
    if (error) throw new Error(/invalid/i.test(error.message) ? 'That username or email and password don’t match.' : error.message);
    try { await this.who(); } catch (e) { await this.sb.auth.signOut(); throw e; }
  },
  async signOut() { try { await this.sb.auth.signOut(); } catch (e) {} this.me = null; },
  /* the same small interface the claude.ai database offers, so Sync works with either */
  adapter() {
    const sb = this.sb, fam = this.me.family_id;
    return {
      collection() { return {onSnapshot(cb, onErr) {
        const docs = new Map(); let ch = null, dead = false;
        const emit = () => cb({docs: [...docs].map(([id, data]) => ({id, exists: true, data: () => data}))});
        const fetchAll = async first => {
          const {data, error} = await sb.from('mfc_docs').select('key,data').eq('family_id', fam);
          if (dead) return;
          if (error) { if (first) onErr({code: error.message}); return; }
          data.forEach(r => docs.set(r.key, r.data)); emit();
        };
        fetchAll(true).then(() => {
          if (dead) return;
          ch = sb.channel('mfc-' + fam).on('postgres_changes', {event: '*', schema: 'public', table: 'mfc_docs', filter: 'family_id=eq.' + fam}, p => { const r = p.new; if (r && r.key) { docs.set(r.key, r.data); emit(); } })
            .subscribe(st => {
              if (st === 'SUBSCRIBED') { if (Sync.note) { Sync.note = ''; renderModebar(); } fetchAll(); }
              else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') { Sync.note = 'Live updates paused. Your answers still save.'; renderModebar(); }
            });
        });
        const vis = () => { if (document.visibilityState === 'visible') fetchAll(); };
        document.addEventListener('visibilitychange', vis);
        return () => { dead = true; document.removeEventListener('visibilitychange', vis); if (ch) sb.removeChannel(ch); };
      }}; },
      doc(path) { const key = path.split('/')[1]; return {async set(data) {
        const {error} = await sb.from('mfc_docs').upsert({family_id: fam, key, data, updated_at: new Date().toISOString()});
        if (error) throw {code: error.message};
      }}; }
    };
  }
};

/* ---------- two-device sync (claude.ai database or Supabase) ---------- */
const Sync = {db: null, kind: '', live: false, timers: {}, busy: {}, again: {}, unsub: null, note: '',
  async init() {
    try { this.db = window.claude && window.claude.use ? await window.claude.use('db') : null; } catch (e) { this.db = null; }
    if (this.db) { this.kind = 'claude'; if (state.sync.on) this.start(); }
    else if (Cloud.cfg) { await Cloud.init(); if (Cloud.me) this.useCloud(); }
    renderModebar(); render(true);
  },
  useCloud() {
    this.stop(); this.db = Cloud.adapter(); this.kind = 'cloud';
    const first = !state.sync.on || state.sync.me !== Cloud.me.seat;
    state.sync.on = true; state.sync.me = Cloud.me.seat; if (first) state.who = Cloud.me.seat; persist();
    this.start();
  },
  start() {
    if (!this.db || this.unsub) return;
    this.note = 'Connecting…'; let first = true;
    const timer = setTimeout(() => { this.note = 'Can’t reach the shared copy yet; saving on this device.'; renderModebar(); }, 10000);
    /* first contact keeps anything typed on this device that the shared copy doesn't have yet */
    const merge = (local, remote) => { const o = clone(remote || {}); for (const k in (local || {})) if (!(k in o)) o[k] = clone(local[k]); else if (o[k] && local[k] && typeof o[k] === 'object' && !Array.isArray(o[k])) o[k] = Object.assign({}, local[k], o[k]); return o; };
    try {
      this.unsub = this.db.collection('house').onSnapshot(snap => {
        clearTimeout(timer); this.live = true; this.note = '';
        let changed = false;
        snap.docs.forEach(d => {
          if (!d.exists) return; const data = d.data() || {};
          if (this.busy[d.id] || this.timers[d.id]) return;
          if (d.id === 'a' || d.id === 'b') {
            const cur = state.p[d.id] || {};
            state.p[d.id] = first ? {practice: merge(cur.practice, data.practice), ours: merge(cur.ours, data.ours)} : {practice: clone(data.practice || {}), ours: clone(data.ours || {})}; changed = true;
          } else if (d.id.startsWith('s-')) {
            const k = d.id.slice(2);
            ['practice', 'ours'].forEach(m => { if (data[m]) { bucket('s', m)[k] = first ? Object.assign({}, bucket('s', m)[k], clone(data[m])) : clone(data[m]); changed = true; } });
          }
        });
        persist(); renderModebar(); if (changed) softRefresh();
        if (first) { first = false; this.pushAll(); }
      }, err => { clearTimeout(timer); this.live = false; this.unsub = null; this.note = 'Sync stopped (' + (err && err.code || 'error') + '). Answers save on this device.'; renderModebar(); });
    } catch (e) { this.note = 'Sync isn’t available here.'; }
  },
  stop() { if (this.unsub) this.unsub(); this.unsub = null; this.live = false; },
  queue(part, key) {
    if (!state.sync.on || !this.db || !this.live) return;
    const id = part === 's' ? 's-' + key : part;
    if (!canEdit(part)) return;
    clearTimeout(this.timers[id]);
    this.timers[id] = setTimeout(() => { delete this.timers[id]; this.write(id, part, key); }, 900);
  },
  async write(id, part, key) {
    if (this.busy[id]) { this.again[id] = [part, key]; return; }
    this.busy[id] = true;
    const body = part === 's' ? {practice: clone(bucket('s', 'practice')[key] || {}), ours: clone(bucket('s', 'ours')[key] || {})} : {practice: clone(bucket(part, 'practice')), ours: clone(bucket(part, 'ours'))};
    try { await this.db.doc('house/' + id).set(body); } catch (e) { this.note = 'Couldn’t save to the shared copy (' + (e && e.code || 'error') + ').'; renderModebar(); }
    this.busy[id] = false;
    if (this.again[id]) { const [p, k] = this.again[id]; delete this.again[id]; this.write(id, p, k); }
  },
  pushAll() { [...new Set(['practice', 'ours'].flatMap(m => Object.keys(bucket('s', m))))].forEach(k => this.queue('s', k)); (who() === 'together' ? ['a', 'b'] : [state.sync.me]).forEach(p => this.queue(p, '')); }
};

let pendingRefresh = false;
function softRefresh() {
  const ae = document.activeElement;
  if (ae && $('#main').contains(ae) && /INPUT|TEXTAREA|SELECT/.test(ae.tagName)) { pendingRefresh = true; return; }
  render(true);
}
document.addEventListener('focusout', () => { if (pendingRefresh) setTimeout(() => { if (pendingRefresh) { pendingRefresh = false; softRefresh(); } }, 50); });

/* ---------- read-aloud ---------- */
const VKEY = 'mfc-voice';
const Voice = {t: null, playing: false, paused: false, idx: -1, parts: [], cb: null, rate: 1, browser: false, choice: null,
  /* English browser voices, Microsoft natural (Edge "Online") voices first */
  list() {
    if (!('speechSynthesis' in window)) return [];
    const rank = v => /natural|online/i.test(v.name) ? 0 : /microsoft/i.test(v.name) ? 1 : 2;
    return speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang))
      .sort((x, y) => rank(x) - rank(y) || x.name.localeCompare(y.name));
  },
  pick() { // the browser voice to use, or null for the Claude voice
    const vs = this.list(); if (!vs.length) return null;
    if (this.choice === 'claude' && this.t) return null;
    return vs.find(v => v.voiceURI === this.choice) || (this.t ? null : vs[0]);
  },
  fill() {
    const sel = $('#vsel'); if (!sel) return;
    const vs = this.list(); const cur = this.pick();
    sel.innerHTML = (this.t ? `<option value="claude"${cur ? '' : ' selected'}>Claude voice</option>` : '')
      + vs.map(v => `<option value="${esc(v.voiceURI)}"${cur && cur.voiceURI === v.voiceURI ? ' selected' : ''}>${esc(v.name.replace(/^Microsoft /, '').replace(/ - English/, ' ·').replace(/[()]/g, ''))}</option>`).join('')
      + (!this.t && !vs.length ? '<option>No voice in this browser</option>' : '');
    sel.disabled = !this.t && !vs.length;
  },
  async init() {
    try { this.choice = localStorage.getItem(VKEY); } catch (e) {}
    if ('speechSynthesis' in window) { speechSynthesis.getVoices(); speechSynthesis.addEventListener('voiceschanged', () => this.fill()); }
    try { this.t = window.claude && window.claude.use ? await window.claude.use('tts') : null; } catch (e) { this.t = null; }
    if (this.t) {
      this.t.onState(({state: s}) => { if (s === 'idle') { const was = this.playing; this.playing = false; this.paused = false; if (was && this.cb) this.cb('end'); } else if (s === 'paused') { this.paused = true; this.cb && this.cb('pause'); } else if (s === 'speaking') { this.paused = false; this.playing = true; this.cb && this.cb('part'); } });
      this.t.onLine(({id}) => { if (id != null) { this.idx = +id; this.cb && this.cb('part'); } });
    }
    this.fill();
  },
  set(v) { this.choice = v; try { localStorage.setItem(VKEY, v); } catch (e) {} },
  start(parts, i, cb) {
    this.stop(true); this.parts = parts; this.cb = cb; this.idx = i;
    if (this.t && !this.pick()) {
      this.playing = true; this.browser = false; cb('part');
      const r = Math.min(1.5, Math.max(0.7, this.rate));
      this.t.speak(parts.slice(i).map((text, k) => ({text, id: String(i + k), language: 'en'})), {rate: r}).catch(() => {});
      return true;
    }
    if (!('speechSynthesis' in window)) return false;
    this.browser = true; this.playing = true; this.say(); return true;
  },
  say() {
    if (!this.playing) return;
    if (this.idx >= this.parts.length) { this.playing = false; this.cb && this.cb('end'); return; }
    const u = new SpeechSynthesisUtterance(this.parts[this.idx]); u.rate = this.rate;
    const v = this.pick(); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-US';
    u.onend = () => { if (this.playing && !this.paused) { this.idx++; this.say(); } };
    speechSynthesis.speak(u); this.cb && this.cb('part');
  },
  pause() { if (this.t && !this.browser) this.t.pause(); else { speechSynthesis.pause(); this.paused = true; this.cb && this.cb('pause'); } },
  resume() { if (this.t && !this.browser) this.t.resume(); else { speechSynthesis.resume(); this.paused = false; this.cb && this.cb('part'); } },
  stop(silent) { const cb = this.cb; this.playing = false; this.paused = false; if (this.t) try { this.t.stop(); } catch (e) {} if ('speechSynthesis' in window) speechSynthesis.cancel(); if (!silent && cb) cb('stop'); }
};

/* ---------- downloads ---------- */
let Dl = null;
async function saveFile(filename, text, btn) {
  try { if (!Dl && window.claude && window.claude.use) Dl = await window.claude.use('downloads'); } catch (e) { Dl = null; }
  if (Dl) { try { await Dl.save({filename, data: text}); toast('Saved ' + filename); return; } catch (e) {} }
  copyText(text, btn);
}
function copyText(text, btn) {
  const done = () => { const o = btn && btn.textContent; if (btn) { btn.textContent = 'Copied'; setTimeout(() => btn.textContent = o, 1500); } toast('Copied to the clipboard'); };
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => toast('Select the text and copy it by hand'));
  else toast('Select the text and copy it by hand');
}

/* ---------- shared UI pieces ---------- */
function partnerTabs(box, key, panes) {
  /* panes: {a: fn(el), b: fn(el), c: fn(el)} */
  const w = who();
  if (w !== 'together') { // answering alone: only your own side, your partner's stays hidden
    box.appendChild(h('div', {class: 'solohd'}, `<span class="dot ${w}"></span> <b>Your answers, ${esc(name(w))}</b><span class="kicker">${esc(name(other(w)))}’s answers stay hidden until you sit down together.</span>`));
    const pane = h('div', {class: 'pane-' + w}); box.appendChild(pane); panes[w](pane); return;
  }
  const tabs = h('div', {class: 'ptabs', role: 'tablist'}), body = h('div');
  let cur = state.view[key] || (state.sync.on ? 'c' : 'a');
  const opts = [['a', name('a'), 'pa'], ['b', name('b'), 'pb'], ['c', 'Compare', 'pc']];
  function show(k) {
    cur = k; state.view[key] = k; persist();
    $$('button', tabs).forEach(b => b.classList.toggle('on', b.dataset.k === k));
    body.innerHTML = '';
    const pane = h('div', {class: k === 'c' ? '' : 'pane-' + k}); body.appendChild(pane); panes[k](pane);
  }
  opts.forEach(([k, label, cls]) => tabs.appendChild(h('button', {class: cls, 'data-k': k, role: 'tab', onclick: () => show(k)}, (k === 'c' ? '' : `<span class="dot ${k}"></span> `) + esc(label))));
  box.append(tabs, body); show(cur);
}
function field(key, part, f, after) {
  const id = `f_${key}_${part}_${f.id}`;
  const w = h('div', {style: 'margin-bottom:14px'});
  w.appendChild(h('label', {class: 'fl', for: id}, esc(f.label)));
  let el;
  const v = get(key, part, f.id);
  if (f.type === 'area') { el = h('textarea', {id, placeholder: f.ph || ''}); el.value = v ?? ''; }
  else if (f.type === 'num') { el = h('input', {id, type: 'number', inputmode: 'decimal', min: 0, step: f.step || 1}); el.value = v ?? ''; }
  else { el = h('input', {id, type: 'text', placeholder: f.ph || ''}); el.value = v ?? ''; }
  if (!canEdit(part)) el.disabled = true;
  el.addEventListener('input', () => { put(key, part, f.id, f.type === 'num' ? num(el.value) : el.value); after && after(); });
  if (f.type === 'num') { const m = h('div', {class: 'money'}, '<span>$</span>'); m.appendChild(el); w.appendChild(m); } else w.appendChild(el);
  return w;
}
function compareRows(key, items) {
  /* items: [[label, field]] */
  return items.map(([label, f]) => {
    const a = get(key, 'a', f), b = get(key, 'b', f);
    return `<h3>${esc(label)}</h3><div class="two"><div class="ansa"><b>${esc(name('a'))}</b><div class="pre">${a ? esc(a) : '<span class="empty">Not answered yet</span>'}</div></div><div class="ansb"><b>${esc(name('b'))}</b><div class="pre">${b ? esc(b) : '<span class="empty">Not answered yet</span>'}</div></div></div>`;
  }).join('');
}
function rowsEditor(box, key, fieldName, cols, onchange, addLabel, blankRow) {
  /* cols: [{label, type:'text'|'num'|'sel', opts:[[v,l]], w}] */
  const wrap = h('div', {class: 'tbl'}); box.appendChild(wrap);
  function draw() {
    const rows = get(key, 's', fieldName) || [];
    const t = h('table');
    t.innerHTML = `<thead><tr>${cols.map(c => `<th${c.type === 'num' ? ' class="n"' : ''}>${esc(c.label)}</th>`).join('')}<th><span style="position:absolute;left:-9999px">Remove</span></th></tr></thead>`;
    const tb = h('tbody');
    rows.forEach((r, i) => {
      const tr = h('tr');
      cols.forEach((c, j) => {
        const td = h('td', c.type === 'num' ? {class: 'n'} : {});
        let el;
        if (c.type === 'sel') { el = h('select', {'aria-label': c.label}); el.innerHTML = c.opts().map(o => `<option value="${esc(o[0])}"${String(r[j]) === String(o[0]) ? ' selected' : ''}>${esc(o[1])}</option>`).join(''); }
        else { el = h('input', {type: c.type === 'num' ? 'number' : 'text', 'aria-label': c.label, style: `width:${c.w || (c.type === 'num' ? '7.5em' : '100%')}`, step: 'any'}); el.value = r[j] ?? ''; }
        el.addEventListener(c.type === 'sel' ? 'change' : 'input', () => { const rs = get(key, 's', fieldName) || []; rs[i][j] = c.type === 'num' ? num(el.value) : el.value; put(key, 's', fieldName, rs); onchange && onchange(); });
        td.appendChild(el); tr.appendChild(td);
      });
      const rm = h('td', {}, ''); rm.appendChild(h('button', {class: 'sm', 'aria-label': 'Remove row', onclick: () => { const rs = get(key, 's', fieldName) || []; rs.splice(i, 1); put(key, 's', fieldName, rs); draw(); onchange && onchange(); }}, '✕'));
      tr.appendChild(rm); tb.appendChild(tr);
    });
    t.appendChild(tb); wrap.innerHTML = ''; wrap.appendChild(t);
  }
  draw();
  box.appendChild(h('button', {class: 'sm', style: 'margin-top:10px', onclick: () => { const rs = get(key, 's', fieldName) || []; rs.push(clone(blankRow)); put(key, 's', fieldName, rs); draw(); onchange && onchange(); }}, '+ ' + esc(addLabel)));
  return draw;
}
function dumbbell(va, vb, labels, max) {
  const rows = labels.map((l, i) => {
    const a = va[i], b = vb[i];
    const lo = Math.min(a, b), hi = Math.max(a, b);
    return `<div style="display:grid;grid-template-columns:minmax(0,9.5em) minmax(0,1fr) 5.2em;gap:10px;align-items:center;padding:5px 0">
      <div style="font-size:14px;font-weight:600">${esc(l)}</div>
      <div style="position:relative;height:22px"><div style="position:absolute;left:0;right:0;top:10px;height:2px;background:var(--line)"></div>
        <div style="position:absolute;left:${lo / max * 100}%;width:${(hi - lo) / max * 100}%;top:9px;height:4px;background:color-mix(in srgb,var(--plumink) 45%,transparent);border-radius:2px"></div>
        <div title="${esc(name('a'))}: ${a}" style="position:absolute;left:calc(${a / max * 100}% - 8px);top:3px;width:16px;height:16px;border-radius:50%;background:var(--a);border:2px solid var(--bg)"></div>
        <div title="${esc(name('b'))}: ${b}" style="position:absolute;left:calc(${b / max * 100}% - 8px);top:3px;width:16px;height:16px;border-radius:50%;background:var(--b);border:2px solid var(--bg);${a === b ? 'transform:translateY(-6px)' : ''}"></div></div>
      <div style="font-size:14px;white-space:nowrap;text-align:right"><span class="ta">${a}</span> · <span class="tb">${b}</span></div></div>`;
  }).join('');
  return `<div class="legend" style="margin-bottom:6px"><span><span class="dot a"></span> ${esc(name('a'))}</span><span><span class="dot b"></span> ${esc(name('b'))}</span><span>0 = don’t care · 10 = irrationally happy</span></div>${rows}`;
}
const dialVals = part => DIALS.map((d, i) => { const v = get('dials', part, 'd' + i); return v === undefined ? 5 : +v; });
function typeOf(part) {
  const sc = {Avoider: 0, Optimizer: 0, Worrier: 0, Dreamer: 0}; let n = 0;
  TYPEQ.forEach((q, i) => { const v = get('types', part, 'q' + i); if (v !== undefined) { sc[q[0]] += +v; n++; } });
  if (!n) return null;
  const best = Object.keys(sc).sort((x, y) => sc[y] - sc[x])[0];
  return {type: best, sc, n};
}
const PAIRS = {
  'Worrier+Dreamer': 'The classic tug of war: one sees danger everywhere, the other sees a windfall around the corner. The Worrier needs to hear the plan out loud; the Dreamer needs a plan built only on money that has already arrived.',
  'Avoider+Optimizer': 'The Optimizer becomes the “money person” and the Avoider lets them. It feels efficient until the Optimizer burns out. Give the Avoider one number to own and track.',
  'Optimizer+Dreamer': 'Spreadsheets meet big ideas. Let the Optimizer price the dream and the Dreamer name it: that’s a Rich Life plan.',
  'Worrier+Optimizer': 'You’ll save a lot and enjoy little. Schedule guilt-free spending on purpose and celebrate milestones.',
  'Avoider+Worrier': 'One won’t look, the other can’t stop looking. Short, scheduled check-ins with a fixed agenda (CARE, Session 9) help both.',
  'Avoider+Dreamer': 'Nobody is looking at the numbers. Automation (Session 8) and a monthly meeting are your safety net.'
};
function pairNote(t1, t2) {
  if (t1 === t2) return `Two ${t1}s: you understand each other, and share the same blind spot. ${TYPES[t1].fix}`;
  return PAIRS[t1 + '+' + t2] || PAIRS[t2 + '+' + t1] || '';
}

/* ---------- activities ---------- */
const ACT = {
convo(box, key) {
  const Q = [['How do I want to feel walking into our money talks?', 'feel'], ['What would it look like if we both felt good about money?', 'good'], ['One thing you could do to help me feel comfortable talking about money', 'help'], ['What money talk sounded like in my house growing up', 'home'], ['A money win from this year I’m proud of', 'win']];
  const mk = p => el => Q.forEach(([l, f]) => el.appendChild(field(key, p, {id: f, label: l, type: 'area'})));
  partnerTabs(box, key, {a: mk('a'), b: mk('b'), c: el => { el.innerHTML = compareRows(key, Q); }});
  const sh = h('div', {class: 'card', style: 'margin-top:18px'}, '<h3 style="margin-top:0">Book the real talk</h3>');
  const fg = h('div', {class: 'fg'}); fg.append(field(key, 's', {id: 'when', label: 'When (a booked time, not at the door)', ph: 'Sunday 10am'}), field(key, 's', {id: 'where', label: 'Where, and what snacks', ph: 'Our favorite cafe'}));
  sh.appendChild(fg); sh.appendChild(h('p', {class: 'kicker', style: 'margin:0'}, 'Phones in another room. Start with feeling questions; numbers come in Session 5.'));
  box.appendChild(sh);
},
types(box, key) {
  const res = h('div', {class: 'stats'}); box.appendChild(res);
  function upd() {
    res.innerHTML = ['a', 'b'].map(p => { const t = typeOf(p); return `<div class="stat" style="background:var(--${p}bg)"><div class="k">${esc(name(p))} leans</div><div class="v t${p}">${t ? t.type : '—'}</div><div class="kicker">${t ? `${t.n} of 8 answered` : 'Not rated yet'}</div></div>`; }).join('');
  }
  const mk = p => el => {
    TYPEQ.forEach((q, i) => {
      const id = `ty_${p}_${i}`; const v = get(key, p, 'q' + i);
      const w = h('div', {style: 'padding:8px 0;border-bottom:1px solid var(--line)'});
      w.innerHTML = `<label for="${id}" style="display:flex;justify-content:space-between;gap:10px"><span>${esc(q[1])}</span><b id="${id}_v" style="white-space:nowrap">${v ?? '–'} / 5</b></label>`;
      const r = h('input', {type: 'range', id, min: 1, max: 5, step: 1}); r.value = v ?? 3; if (!canEdit(p)) r.disabled = true;
      r.addEventListener('input', () => { put(key, p, 'q' + i, +r.value); $('#' + id + '_v').textContent = r.value + ' / 5'; upd(); });
      w.appendChild(r); el.appendChild(w);
    });
  };
  partnerTabs(box, key, {a: mk('a'), b: mk('b'), c: el => {
    const ta = typeOf('a'), tb = typeOf('b');
    el.innerHTML = `<div class="two">${[['a', ta], ['b', tb]].map(([p, t]) => `<div class="ans${p}"><b>${esc(name(p))}: ${t ? t.type : 'not rated yet'}</b>${t ? `<p style="margin:6px 0">${esc(TYPES[t.type].d)}</p><p style="margin:0"><b style="color:inherit">Try:</b> ${esc(TYPES[t.type].fix)}</p><p class="kicker" style="margin:8px 0 0">${Object.entries(t.sc).map(([k, v]) => k + ' ' + v).join(' · ')}</p>` : ''}</div>`).join('')}</div>`
      + (ta && tb ? `<div class="card" style="margin-top:14px"><b>${esc(ta.type)} + ${esc(tb.type)}</b><p style="margin:6px 0 0">${esc(pairNote(ta.type, tb.type))}</p></div>` : '');
  }});
  upd();
},
vision(box, key) {
  const P = [['I wish we could spend more money on…', 'p0'], ['My dream vacation is…', 'p1'], ['In five years I’d love us to…', 'p2'], ['Something that would make me irrationally happy is…', 'p3'], ['Something I’d happily never pay for again is…', 'p4']];
  const mk = p => el => {
    P.forEach(([l, f]) => el.appendChild(field(key, p, {id: f, label: l, type: 'area'})));
    el.appendChild(field(key, p, {id: 'day', label: 'My perfect day', type: 'area'}));
    el.appendChild(field(key, p, {id: 'guess', label: `My guess at ${name(p === 'a' ? 'b' : 'a')}’s perfect day (no peeking)`, type: 'area'}));
  };
  partnerTabs(box, key, {a: mk('a'), b: mk('b'), c: el => {
    el.innerHTML = compareRows(key, P) + '<h2 style="font-size:22px">Perfect days, and the guesses</h2>' + ['a', 'b'].map(p => {
      const o = p === 'a' ? 'b' : 'a';
      return `<div class="two" style="margin-bottom:12px"><div class="ans${p}"><b>${esc(name(p))}’s perfect day</b><div class="pre">${esc(get(key, p, 'day') || '') || '<span class="empty">Not answered yet</span>'}</div></div><div class="ans${o}"><b>${esc(name(o))}’s guess</b><div class="pre">${esc(get(key, o, 'guess') || '') || '<span class="empty">Not answered yet</span>'}</div></div></div>`;
    }).join('') + '<p class="kicker">Talk it through: what did each of you assume? What surprised you? Now design one perfect day together and put it on the calendar.</p>';
  }});
  box.appendChild(h('h3', {style: 'margin-top:26px'}, 'Our 10-year bucket list (shared)'));
  rowsEditor(box, key, 'bucket', [{label: 'Dream', type: 'text'}, {label: 'Year', type: 'text', w: '5em'}, {label: 'Status', type: 'sel', opts: () => [['Dreaming', 'Dreaming'], ['Saving', 'Saving'], ['Booked', 'Booked'], ['Done', 'Done']]}], null, 'Add a dream', ['', '', 'Dreaming']);
},
dials(box, key) {
  const pic = h('div', {class: 'card', style: 'background:var(--bg)'}); box.appendChild(pic);
  const sum = h('div', {class: 'stats'}); box.appendChild(sum);
  function upd() {
    const va = dialVals('a'), vb = dialVals('b');
    pic.innerHTML = dumbbell(va, vb, DIALS, 10);
    let gi = 0; DIALS.forEach((d, i) => { if (Math.abs(va[i] - vb[i]) > Math.abs(va[gi] - vb[gi])) gi = i; });
    const top = v => DIALS[v.indexOf(Math.max(...v))];
    let si = 0; DIALS.forEach((d, i) => { if (Math.min(va[i], vb[i]) > Math.min(va[si], vb[si])) si = i; });
    sum.innerHTML = `<div class="stat"><div class="k">${esc(name('a'))}’s top dial</div><div class="v ta" style="font-size:21px">${esc(top(va))}</div></div><div class="stat"><div class="k">${esc(name('b'))}’s top dial</div><div class="v tb" style="font-size:21px">${esc(top(vb))}</div></div><div class="stat"><div class="k">You both love</div><div class="v" style="font-size:21px">${esc(DIALS[si])}</div></div><div class="stat"><div class="k">Biggest gap</div><div class="v" style="font-size:21px">${esc(DIALS[gi])} (${Math.abs(va[gi] - vb[gi])})</div></div>`;
  }
  const mk = p => el => {
    const g = h('div', {class: 'fg'});
    DIALS.forEach((d, i) => {
      const id = `dl_${p}_${i}`; const v = get(key, p, 'd' + i) ?? 5;
      const w = h('div'); w.innerHTML = `<label class="fl" for="${id}" style="display:flex;justify-content:space-between"><span>${esc(d)}</span><b id="${id}_v">${v}</b></label>`;
      const r = h('input', {type: 'range', id, min: 0, max: 10, step: 1}); r.value = v; if (!canEdit(p)) r.disabled = true;
      r.addEventListener('input', () => { put(key, p, 'd' + i, +r.value); $('#' + id + '_v').textContent = r.value; upd(); });
      w.appendChild(r); g.appendChild(w);
    });
    el.appendChild(g);
    el.appendChild(field(key, p, {id: 'quad', label: 'If I could quadruple spending on my top dial, I would…', type: 'area'}));
    el.appendChild(h('div', {class: 'fl'}, 'My less dials: things I spend on but don’t care about'));
    const ch = h('div', {class: 'chips'}); const less = get(key, p, 'less') || [];
    DIALS.forEach(d => { const l = h('label', {class: 'chip' + (less.includes(d) ? ' on' : '')}); const c = h('input', {type: 'checkbox'}); c.checked = less.includes(d); if (!canEdit(p)) c.disabled = true;
      c.addEventListener('change', () => { let cur = get(key, p, 'less') || []; cur = c.checked ? [...new Set([...cur, d])] : cur.filter(x => x !== d); put(key, p, 'less', cur); l.classList.toggle('on', c.checked); });
      l.append(c, document.createTextNode(d)); ch.appendChild(l); });
    el.appendChild(ch);
  };
  partnerTabs(box, key, {a: mk('a'), b: mk('b'), c: el => {
    el.innerHTML = compareRows(key, [['Quadruple it', 'quad']]) + `<h3>Less dials</h3><div class="two"><div class="ansa"><b>${esc(name('a'))}</b><div>${esc((get(key, 'a', 'less') || []).join(', ')) || '<span class="empty">None picked</span>'}</div></div><div class="ansb"><b>${esc(name('b'))}</b><div>${esc((get(key, 'b', 'less') || []).join(', ')) || '<span class="empty">None picked</span>'}</div></div></div><p class="kicker">Where one person’s less dial is the other’s top dial, decide who owns that decision.</p>`;
  }});
  upd();
},
networth(box, key) {
  const ag = h('div', {class: 'card', style: 'margin-bottom:16px'});
  ag.innerHTML = '<b>No-blame agreement</b><p style="margin:4px 0 8px">Whatever we find tonight is our starting point, not a trial. We note surprises and move on.</p>';
  ['A', 'B'].forEach(X => { const p = X.toLowerCase(); const l = h('label', {style: 'display:flex;gap:8px;align-items:center;min-height:36px'}); const c = h('input', {type: 'checkbox'}); c.checked = !!get(key, 's', 'agree' + X); c.addEventListener('change', () => put(key, 's', 'agree' + X, c.checked)); l.append(c, document.createTextNode(name(p) + ' agrees')); ag.appendChild(l); });
  box.appendChild(ag);
  const pic = h('div'); box.appendChild(pic);
  const owners = () => [['a', name('a')], ['b', name('b')], ['s', 'Joint']];
  function upd() {
    const rows = get(key, 's', 'rows') || [];
    let A = 0, D = 0; const by = {a: 0, b: 0, s: 0};
    rows.forEach(r => { const v = num(r[3]); if (r[2] === 'debt') { D += v; by[r[1]] -= v; } else { A += v; by[r[1]] += v; } });
    const nw = A - D, tot = Math.max(A, D, 1);
    pic.innerHTML = `<div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);gap:20px;align-items:center" class="nwgrid">
      <div><div class="kicker">Our net worth, ${new Date().toLocaleDateString('en-US', {month: 'long', day: 'numeric', year: 'numeric'})}</div><div class="big" style="color:${nw < 0 ? 'var(--bad)' : 'var(--plumink)'}">${fmt(nw)}</div>
      <div class="kicker" style="margin-top:6px">${fmt(A)} owned − ${fmt(D)} owed</div></div>
      <div><div style="font-size:14px;font-weight:600;margin-bottom:4px">Owned</div><div class="bar" style="height:34px"><div style="width:${A / tot * 100}%;background:var(--plumink)">${A ? fmt(A) : ''}</div></div>
      <div style="font-size:14px;font-weight:600;margin:10px 0 4px">Owed</div><div class="bar" style="height:34px"><div style="width:${D / tot * 100}%;background:var(--bad)">${D ? fmt(D) : ''}</div></div>
      <div class="legend" style="margin-top:10px"><span><span class="dot a"></span> ${esc(name('a'))}: ${fmt(by.a)}</span><span><span class="dot b"></span> ${esc(name('b'))}: ${fmt(by.b)}</span><span>Joint: ${fmt(by.s)}</span></div></div></div>`;
    pic.style.marginBottom = '16px';
  }
  rowsEditor(box, key, 'rows', [{label: 'Account', type: 'text', w: '14em'}, {label: 'Whose', type: 'sel', opts: owners}, {label: 'Type', type: 'sel', opts: () => [['asset', 'Own'], ['debt', 'Owe']]}, {label: 'Balance', type: 'num'}, {label: 'Rate %', type: 'num', w: '5em'}, {label: 'Min / mo', type: 'num', w: '6em'}], upd, 'Add an account', ['', 's', 'asset', 0, 0, 0]);
  box.appendChild(h('p', {class: 'kicker'}, 'Rate and minimum payment only matter for debts; Session 10 uses them.'));
  upd();
},
talk(box, key) {
  box.appendChild(h('h3', {style: 'margin-top:0'}, 'Word checker'));
  const ta = h('textarea', {id: 'talk_chk', placeholder: 'Type something you might say about money…'}); ta.value = get(key, 's', 'chk') || 'You always buy takeout. Can’t you just stick to the budget?';
  const out = h('div', {class: 'card', style: 'margin-top:8px;background:var(--bg)'});
  function chk() {
    let s = esc(ta.value); let hits = [];
    TRIGGERS.forEach(w => { const re = new RegExp('\\b(' + w.replace(/ /g, '\\s+') + ')\\b', 'gi'); if (re.test(s)) { hits.push(w); s = s.replace(re, '<mark class="bad">$1</mark>'); } });
    out.innerHTML = `<div style="font-family:var(--serif);font-size:18px">${s || '<span class="empty">Nothing typed yet</span>'}</div><div class="flag ${hits.length ? 'w' : 'g'}">${hits.length ? 'Trigger words: ' + hits.map(esc).join(', ') + '. Try an “I” statement, a specific number, and a time to talk.' : 'No trigger words. Check the tone too: curious, specific, kind.'}</div>`;
  }
  ta.addEventListener('input', () => { put(key, 's', 'chk', ta.value); chk(); });
  box.append(h('label', {class: 'fl', for: 'talk_chk'}, 'Your sentence'), ta, out); chk();
  box.appendChild(h('h3', {style: 'margin-top:26px'}, 'Opens up, or shuts down?'));
  const list = h('div', {class: 'rows'}); const sc = h('p', {class: 'kicker'});
  TALKSORT.forEach((t, i) => {
    const r = h('div', {class: 'r'}); r.appendChild(h('div', {style: 'font-family:var(--serif);font-size:17px'}, esc(t[0])));
    const sel = h('select', {'aria-label': 'Opens or shuts down'}); const v = get(key, 's', 'sort' + i) || '';
    sel.innerHTML = `<option value="">Choose</option><option value="open"${v === 'open' ? ' selected' : ''}>Opens up</option><option value="close"${v === 'close' ? ' selected' : ''}>Shuts down</option>`;
    const fb = h('div', {class: 'flag', style: 'grid-column:1/-1;display:none'});
    const show = () => { const x = sel.value; if (!x) { fb.style.display = 'none'; return; } fb.style.display = 'block'; fb.className = 'flag ' + (x === t[1] ? 'g' : 'w'); fb.textContent = x === t[1] ? 'Right.' : (t[1] === 'open' ? 'This one opens up: specific, curious or kind.' : 'This one shuts people down: blame, absolutes or trigger words.'); score(); };
    sel.addEventListener('change', () => { put(key, 's', 'sort' + i, sel.value); show(); });
    r.append(sel, fb); list.appendChild(r); setTimeout(show);
  });
  function score() { let n = 0, c = 0; TALKSORT.forEach((t, i) => { const v = get(key, 's', 'sort' + i); if (v) { n++; if (v === t[1]) c++; } }); sc.textContent = n ? `${c} of ${n} right so far` : ''; }
  box.append(list, sc);
  box.appendChild(h('h3', {style: 'margin-top:26px'}, 'Our money ghosts (private tabs)'));
  const mk = p => el => { el.appendChild(field(key, p, {id: 'ghost', label: 'My money ghost', type: 'area'})); el.appendChild(field(key, p, {id: 'need', label: 'When it shows up, what I need from you', type: 'area'})); };
  partnerTabs(box, key, {a: mk('a'), b: mk('b'), c: el => { el.innerHTML = compareRows(key, [['Money ghost', 'ghost'], ['What I need when it shows up', 'need']]) + '<p class="kicker">Close by saying something you appreciate about how your partner handled this.</p>'; }});
},
csp(box, key) {
  const pic = h('div', {class: 'card', style: 'background:var(--bg);margin-bottom:16px'}); box.appendChild(pic);
  const fg = h('div', {class: 'fg'});
  fg.append(field(key, 's', {id: 'take', label: 'Combined take-home pay per month', type: 'num'}, upd), field(key, 's', {id: 'inv', label: 'Investments per month', type: 'num'}, upd), field(key, 's', {id: 'sav', label: 'Savings goals per month', type: 'num'}, upd), field(key, 's', {id: 'worry', label: 'Our worry-free number', type: 'num'}, upd));
  box.appendChild(fg);
  box.appendChild(h('h3', {}, 'Fixed costs per month'));
  function upd() {
    const take = num(get(key, 's', 'take')); const rows = get(key, 's', 'fixed') || [];
    const fixed = rows.reduce((t, r) => t + num(r[1]), 0), inv = num(get(key, 's', 'inv')), sav = num(get(key, 's', 'sav'));
    const free = take - fixed - inv - sav; const T = take || 1;
    const seg = [['Fixed', fixed, 'var(--plumink)', '50–60%', fixed / T <= .6 ? 'g' : fixed / T <= .65 ? 'p' : 'w'], ['Investments', inv, 'var(--ok)', '10%+', inv / T >= .1 ? 'g' : 'p'], ['Savings', sav, 'var(--warn)', '5–10%', sav / T >= .05 ? 'g' : 'p'], ['Guilt-free', Math.max(free, 0), 'var(--a)', '20–35%', free / T >= .2 ? 'g' : free < 0 ? 'w' : 'p']];
    pic.innerHTML = `<div style="display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:flex-end"><div><div class="kicker">Guilt-free spending each month</div><div class="big" style="color:${free < 0 ? 'var(--bad)' : 'var(--a)'}">${fmt(free)}</div></div><div class="kicker" style="text-align:right">of ${fmt(take)} take-home<br>worry-free under ${fmt(num(get(key, 's', 'worry')))}</div></div>
      <div class="bar" style="height:44px;margin:16px 0 8px">${seg.map(s => `<div style="width:${Math.max(0, s[1]) / Math.max(T, fixed + inv + sav) * 100}%;background:${s[2]}" title="${s[0]}">${s[1] / T >= .08 ? pct(s[1] / T) : ''}</div>`).join('')}</div>
      <div class="stats" style="margin-bottom:0">${seg.map(s => `<div class="stat"><div class="k"><span class="dot" style="background:${s[2]}"></span> ${s[0]} · target ${s[3]}</div><div class="v">${pct(s[1] / T)}</div><div class="kicker">${fmt(s[1])}</div><div class="flag ${s[4]}" style="padding:4px 8px;margin-top:6px">${s[4] === 'g' ? 'In range' : s[4] === 'p' ? 'Outside range' : 'Danger zone'}</div></div>`).join('')}</div>
      ${fixed / T > .65 ? '<div class="flag w">Fixed costs are above 65%. Small cuts won’t fix this; look at housing, cars, insurance or debt.</div>' : fixed / T > .6 ? '<div class="flag p">Fixed costs are a little high. One big win (insurance, phone plan, a refinance) would free up guilt-free money.</div>' : ''}
      ${free < 0 ? '<div class="flag w">You’re planning to spend more than you take home. Lower investing or savings for now, or cut a fixed cost.</div>' : ''}`;
  }
  rowsEditor(box, key, 'fixed', [{label: 'Cost', type: 'text'}, {label: 'Per month', type: 'num'}], upd, 'Add a fixed cost', ['', 0]);
  upd();
},
split(box, key) {
  const pic = h('div', {class: 'card', style: 'background:var(--bg);margin-bottom:16px'}); box.appendChild(pic);
  const fg = h('div', {class: 'fg'});
  fg.append(field(key, 's', {id: 'ia', label: `${name('a')}’s take-home per month`, type: 'num'}, upd), field(key, 's', {id: 'ib', label: `${name('b')}’s take-home per month`, type: 'num'}, upd), field(key, 's', {id: 'shared', label: 'Shared costs into joint checking', type: 'num'}, upd));
  box.appendChild(fg);
  const seg = h('div', {class: 'seg', role: 'group', 'aria-label': 'Split method', style: 'margin:4px 0 8px'});
  [['even', '50/50'], ['prop', 'By income'], ['pool', 'Pool everything']].forEach(([k, l]) => seg.appendChild(h('button', {'data-k': k, onclick: () => { put(key, 's', 'method', k); upd(); }}, l)));
  box.appendChild(seg);
  function upd() {
    const ia = num(get(key, 's', 'ia')), ib = num(get(key, 's', 'ib')), sh = num(get(key, 's', 'shared')), m = get(key, 's', 'method') || 'prop', tot = ia + ib || 1;
    $$('button', seg).forEach(b => b.classList.toggle('on', b.dataset.k === m));
    let pa, pb, note;
    if (m === 'even') { pa = sh / 2; pb = sh / 2; note = 'Each pays half. Simple, but the lower earner keeps a smaller share of their pay.'; }
    else if (m === 'prop') { pa = sh * ia / tot; pb = sh * ib / tot; note = `Each pays ${pct(sh / tot)} of their take-home, so each keeps the same share.`; }
    else { pa = ia; pb = ib; note = 'All income goes to joint; each gets an equal personal allowance from guilt-free spending.'; }
    const la = ia - pa, lb = ib - pb;
    const row = (p, inc, pay, left) => `<div style="margin:10px 0"><div style="display:flex;justify-content:space-between;font-size:14px;gap:8px;flex-wrap:wrap"><b class="t${p}">${esc(name(p))}</b><span>pays ${fmt(pay)} · keeps ${fmt(left)} (${pct(inc ? left / inc : 0)})</span></div><div class="bar"><div style="width:${pay / Math.max(ia, ib, 1) * 100}%;background:var(--${p})">${pay > 600 ? fmt(pay) : ''}</div><div style="width:${Math.max(left, 0) / Math.max(ia, ib, 1) * 100}%;background:color-mix(in srgb,var(--${p}) 30%,transparent)"></div></div></div>`;
    pic.innerHTML = `<div class="kicker">Into joint checking each month</div>${row('a', ia, pa, la)}${row('b', ib, pb, lb)}<p class="kicker" style="margin:6px 0 0">${esc(note)} Solid = into joint, light = kept.</p>`;
    tl();
  }
  box.appendChild(h('h3', {style: 'margin-top:24px'}, 'Named savings accounts'));
  const tlBox = h('div');
  function tl() {
    const accts = get(key, 's', 'accts') || []; const inv = num(get('csp', 's', 'inv'));
    const monthly = accts.reduce((t, r) => t + num(r[2]), 0);
    tlBox.innerHTML = `<div class="tbl" style="margin-top:12px"><table><thead><tr><th>Goal</th><th class="n">Target</th><th class="n">Per month</th><th class="n">Funded by</th></tr></thead><tbody>${accts.map(r => { const t = num(r[1]), mo = num(r[2]); return `<tr><td>${esc(r[0] || 'Unnamed')}</td><td class="n">${fmt(t)}</td><td class="n">${fmt(mo)}</td><td class="n">${mo > 0 ? monthLabel(Math.ceil(t / mo)) : '—'}</td></tr>`; }).join('')}</tbody></table></div>
    <h3>Your automation, every month</h3><div class="rows">
    <div class="r"><div><b>Payday</b> · pay lands in joint checking (or each person’s account, then the split above moves over)</div><span></span></div>
    <div class="r"><div><b>Payday + 1</b> · ${fmt(monthly)} to named savings, ${fmt(inv)} to investing (from Session 7)</div><span></span></div>
    <div class="r"><div><b>All month</b> · fixed costs ride one joint card; guilt-free spending from each person’s account</div><span></span></div>
    <div class="r"><div><b>Card due date</b> · the card autopays in full from joint checking</div><span></span></div></div>`;
  }
  rowsEditor(box, key, 'accts', [{label: 'Account name', type: 'text'}, {label: 'Target', type: 'num'}, {label: 'Per month', type: 'num'}], tl, 'Add a named account', ['', 0, 0]);
  box.appendChild(tlBox);
  box.appendChild(h('h3', {style: 'margin-top:26px'}, 'Where each spare dollar goes: Sumday’s order'));
  box.appendChild(h('div', {class: 'rows'}, WATERFALL.map((w, i) => `<div class="r"><div><b>${i + 1}. ${esc(w[0])}</b><div class="kicker">${esc(w[1])}</div></div><span></span></div>`).join('')));
  box.appendChild(h('p', {class: 'note'}, 'Ramit’s shorter ladder: 1) employer match, 2) pay off high-interest debt, 3) Roth IRA, 4) max the 401(k), then everything else. Same spine; Sumday adds emergency-fund steps and HSA.'));
  upd();
},
meeting(box, key) {
  const C = [['Compliment: something specific I appreciated this month', 'c'], ['Accountability: what I said I’d do last time', 'ac'], ['Review: a number I want us to look at', 'r'], ['Expect: one focus for next month', 'e']];
  const out = h('div', {class: 'letter'});
  function agenda() {
    const g = (p, f) => (get(key, p, f) || '').trim() || '—';
    return `MONTHLY MONEY MEETING (${(get(key, 's', 'day') || 'day TBD')}, ${(get(key, 's', 'time') || 'time TBD')}), about 30 minutes\nUpdates in our shared doc by 9pm the night before.\n\nC · Compliment\n  ${name('a')}: ${g('a', 'c')}\n  ${name('b')}: ${g('b', 'c')}\n\nA · Accountability\n  ${name('a')}: ${g('a', 'ac')}\n  ${name('b')}: ${g('b', 'ac')}\n\nR · Review the Conscious Spending Plan\n  ${name('a')}: ${g('a', 'r')}\n  ${name('b')}: ${g('b', 'r')}\n\nE · Expect: one focus for next month\n  ${name('a')}: ${g('a', 'e')}\n  ${name('b')}: ${g('b', 'e')}\n\nEnd with gratitude. Owners and follow-ups go in the doc.\n\nANNUAL RICH LIFE REVIEW: ${get(key, 's', 'place') || 'place TBD'}\n  1. Prepare beforehand  2. Appreciation  3. What went well, what we'd change\n  4. What would make next year magical  5. Where we are and what's coming`;
  }
  const up = () => { out.textContent = agenda(); };
  const mk = p => el => C.forEach(([l, f]) => el.appendChild(field(key, p, {id: f, label: l, type: 'area'}, up)));
  partnerTabs(box, key, {a: mk('a'), b: mk('b'), c: el => { el.innerHTML = compareRows(key, C); }});
  const fg = h('div', {class: 'fg', style: 'margin-top:16px'});
  fg.append(field(key, 's', {id: 'day', label: 'Meeting day', ph: 'First Sunday'}, up), field(key, 's', {id: 'time', label: 'Time', ph: '10:00'}, up), field(key, 's', {id: 'place', label: 'Annual review: where and when', ph: 'A cabin in January'}, up));
  box.append(fg, h('h3', {}, 'Your agenda'), out);
  const bar = h('div', {style: 'display:flex;gap:10px;margin-top:10px;flex-wrap:wrap'});
  bar.append(h('button', {class: 'pri', onclick: e => copyText(agenda(), e.currentTarget)}, 'Copy agenda'), h('button', {onclick: e => saveFile('money-meeting-agenda.txt', agenda(), e.currentTarget)}, 'Download'));
  box.appendChild(bar); up();
},
debt(box, key) {
  const pic = h('div', {class: 'card', style: 'background:var(--bg);margin-bottom:16px'}); box.appendChild(pic);
  const fg = h('div', {class: 'fg'}); fg.append(field(key, 's', {id: 'extra', label: 'Extra per month above minimums', type: 'num'}, upd)); box.appendChild(fg);
  const tbl = h('div'); box.appendChild(tbl);
  function sim(debts, extra, order) {
    const ds = debts.map(d => Object.assign({}, d)); const ord = ds.slice().sort(order === 'av' ? (x, y) => y.rate - x.rate : (x, y) => x.bal - y.bal);
    const budget = ds.reduce((t, d) => t + d.min, 0) + extra; let m = 0, int = 0; const done = {};
    while (ds.some(d => d.bal > .01) && m < 600) {
      m++; ds.forEach(d => { if (d.bal > 0) { const i = d.bal * d.rate / 1200; d.bal += i; int += i; } });
      let av = budget; ds.forEach(d => { if (d.bal > 0) { const p = Math.min(d.min, d.bal); d.bal -= p; av -= p; } });
      for (const d of ord) { if (av <= 0) break; if (d.bal > 0) { const p = Math.min(av, d.bal); d.bal -= p; av -= p; } }
      ds.forEach(d => { if (d.bal <= .01 && done[d.name] == null) done[d.name] = m; });
    }
    return {m, int, done, stuck: m >= 600};
  }
  function upd() {
    const debts = (get('networth', 's', 'rows') || []).filter(r => r[2] === 'debt' && num(r[3]) > 0).map(r => ({name: r[0] || 'Debt', bal: num(r[3]), rate: num(r[4]), min: num(r[5])}));
    const extra = num(get(key, 's', 'extra'));
    if (!debts.length) { pic.innerHTML = '<b>No debts listed.</b> <span class="kicker">Add them in Session 5’s snapshot (type “Owe”), with rate and minimum payment.</span>'; tbl.innerHTML = ''; return; }
    const av = sim(debts, extra, 'av'), sn = sim(debts, extra, 'sn'); const mx = Math.max(av.m, sn.m, 1);
    const line = (l, r, c) => `<div style="margin:10px 0"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:15px"><b>${l}</b><span>${r.stuck ? 'Payments don’t cover the interest' : `debt-free ${monthLabel(r.m)} · ${fmt(r.int)} interest`}</span></div><div class="bar"><div style="width:${r.m / mx * 100}%;background:${c}">${r.m} months</div></div></div>`;
    pic.innerHTML = `<div class="kicker">Debt-free date with the avalanche</div><div class="big" style="color:var(--plumink)">${av.stuck ? 'Never, at this pace' : monthLabel(av.m)}</div>${line('Avalanche: highest rate first', av, 'var(--plumink)')}${line('Snowball: smallest balance first', sn, 'var(--a)')}<p class="kicker" style="margin:4px 0 0">${!av.stuck && !sn.stuck ? `The avalanche saves ${fmt(sn.int - av.int)} in interest${sn.m > av.m ? ` and ${sn.m - av.m} months` : ''}. The snowball closes its first account ${(() => { const f = Math.min(...Object.values(sn.done)); const g = Math.min(...Object.values(av.done)); return f < g ? (g - f) + ' months sooner' : 'at the same time'; })()}.` : 'Raise the extra amount until the bars appear.'}</p>`;
    tbl.innerHTML = `<div class="tbl"><table><thead><tr><th>Debt</th><th class="n">Balance</th><th class="n">Rate</th><th class="n">Avalanche</th><th class="n">Snowball</th></tr></thead><tbody>${debts.map(d => `<tr><td>${esc(d.name)}${d.rate < 4 ? ' <span class="kicker">(under 4%: minimum only is fine)</span>' : ''}</td><td class="n">${fmt(d.bal)}</td><td class="n">${d.rate}%</td><td class="n">${av.done[d.name] ? monthLabel(av.done[d.name]) : '—'}</td><td class="n">${sn.done[d.name] ? monthLabel(sn.done[d.name]) : '—'}</td></tr>`).join('')}</tbody></table></div>`;
    wind();
  }
  box.appendChild(h('h3', {style: 'margin-top:26px'}, 'Windfall splitter: 70 / 20 / 10'));
  const wf = h('div', {class: 'fg'}); wf.append(field(key, 's', {id: 'wind', label: 'Windfall amount', type: 'num'}, () => wind())); box.appendChild(wf);
  const wo = h('div'); box.appendChild(wo);
  function wind() {
    const w = num(get(key, 's', 'wind')); const hi = (get('networth', 's', 'rows') || []).some(r => r[2] === 'debt' && num(r[4]) >= 7 && num(r[3]) > 0);
    wo.innerHTML = `<div class="bar" style="height:40px">${[[.7, hi ? 'High-interest debt' : 'Investing', 'var(--plumink)'], [.2, 'Guilt-free', 'var(--a)'], [.1, 'Named goal', 'var(--warn)']].map(x => `<div style="width:${x[0] * 100}%;background:${x[2]}">${w ? fmt(w * x[0]) : ''}</div>`).join('')}</div><div class="legend" style="margin-top:8px"><span>70% ${hi ? 'to high-interest debt first (you have some at 7%+)' : 'to investing'}</span><span>20% guilt-free</span><span>10% to a named goal</span></div>`;
  }
  upd();
},
kids(box, key) {
  const sc = h('p', {class: 'kicker'});
  KIDS.forEach((k, i) => {
    const q = h('div', {class: 'q'}); q.appendChild(h('div', {class: 'p'}, esc(k[0])));
    const fb = h('div', {class: 'flag', style: 'display:none'});
    k[1].forEach((o, j) => { const l = h('label', {class: 'opt'}); const r = h('input', {type: 'radio', name: 'kid' + i}); r.checked = get(key, 's', 'k' + i) === j;
      r.addEventListener('change', () => { put(key, 's', 'k' + i, j); show(); }); l.append(r, h('span', {}, esc(o))); q.appendChild(l); });
    function show() { const v = get(key, 's', 'k' + i); if (v === undefined) return; fb.style.display = 'block'; fb.className = 'flag ' + (v === k[2] ? 'g' : 'p'); fb.textContent = (v === k[2] ? 'Good swap. ' : 'Consider the other option. ') + k[3]; score(); }
    q.appendChild(fb); box.appendChild(q); show();
  });
  function score() { const n = KIDS.filter((k, i) => get(key, 's', 'k' + i) !== undefined).length, c = KIDS.filter((k, i) => get(key, 's', 'k' + i) === k[2]).length; sc.textContent = `${c} of ${KIDS.length} matched the suggested script (${n} answered).`; }
  box.appendChild(sc); score();
  box.appendChild(field(key, 's', {id: 'phrase', label: 'The phrase we’ll both use instead of “we can’t afford it”', ph: 'That’s not what we’re choosing right now, because…'}));
},
bigbuy(box, key) {
  const pic = h('div', {class: 'card', style: 'background:var(--bg);margin-bottom:16px'}); box.appendChild(pic);
  const seg = h('div', {class: 'seg', role: 'group', 'aria-label': 'Kind of purchase', style: 'margin-bottom:12px'});
  [['vacation', 'Vacation'], ['car', 'Car'], ['home', 'Home'], ['other', 'Other']].forEach(([k, l]) => seg.appendChild(h('button', {'data-k': k, onclick: () => { put(key, 's', 'kind', k); inputs(); upd(); }}, l)));
  box.appendChild(seg);
  const fg = h('div', {class: 'fg'}); box.appendChild(fg);
  function inputs() {
    const k = get(key, 's', 'kind') || 'vacation'; fg.innerHTML = '';
    $$('button', seg).forEach(b => b.classList.toggle('on', b.dataset.k === k));
    fg.append(field(key, 's', {id: 'name', label: 'What is it?'}, upd));
    if (k === 'home') fg.append(field(key, 's', {id: 'price', label: 'Home price', type: 'num'}, upd), field(key, 's', {id: 'down', label: 'Down payment %', type: 'num'}, upd), field(key, 's', {id: 'rate', label: 'Mortgage rate %', type: 'num', step: .01}, upd));
    else if (k === 'car') fg.append(field(key, 's', {id: 'cost', label: 'Price', type: 'num'}, upd), field(key, 's', {id: 'pay', label: 'Monthly payment (0 if cash)', type: 'num'}, upd), field(key, 's', {id: 'saved', label: 'Saved for it so far', type: 'num'}, upd));
    else fg.append(field(key, 's', {id: 'cost', label: 'Total cost', type: 'num'}, upd), field(key, 's', {id: 'saved', label: 'Saved for it so far', type: 'num'}, upd), field(key, 's', {id: 'month', label: 'Saving per month toward it', type: 'num'}, upd));
  }
  const checks = h('div', {class: 'card', style: 'margin-top:6px'}); box.appendChild(checks);
  const C = [['csp', 'Our Conscious Spending Plan numbers are on track'], ['debtdate', 'We know the month our debt will be paid off'], ['ef', 'This doesn’t touch our emergency fund']];
  checks.innerHTML = '<b>The four-part check</b>';
  C.forEach(([id, l]) => { const lab = h('label', {style: 'display:flex;gap:10px;align-items:center;min-height:40px'}); const c = h('input', {type: 'checkbox'}); c.checked = !!get(key, 's', id); c.addEventListener('change', () => { put(key, 's', id, c.checked); upd(); }); lab.append(c, document.createTextNode(l)); checks.appendChild(lab); });
  const auto = h('div', {style: 'min-height:40px;display:flex;align-items:center;gap:10px'}); checks.appendChild(auto);
  function upd() {
    const k = get(key, 's', 'kind') || 'vacation'; const take = num(get('csp', 's', 'take')); const fixedRows = get('csp', 's', 'fixed') || [];
    const fixed = fixedRows.reduce((t, r) => t + num(r[1]), 0); const nm = get(key, 's', 'name') || 'This purchase';
    let head = '', detail = '', saved4 = false;
    if (k === 'home') {
      const price = num(get(key, 's', 'price')), dn = num(get(key, 's', 'down')), rate = num(get(key, 's', 'rate'));
      const loan = price * (1 - dn / 100), r = rate / 1200, n = 360; const pi = r ? loan * r / (1 - Math.pow(1 + r, -n)) : loan / n;
      const ph = price * (.01 + .01 + .004) / 12; const tot = pi + ph;
      const rent = fixedRows.filter(x => /rent|mortgage/i.test(x[0] || '')).reduce((t, x) => t + num(x[1]), 0);
      const newFixed = fixed - rent + tot;
      head = `<div class="kicker">True monthly cost of ${esc(nm)}</div><div class="big">${fmt(tot)}</div>`;
      detail = `<div class="stats"><div class="stat"><div class="k">Principal and interest</div><div class="v">${fmt(pi)}</div></div><div class="stat"><div class="k">Phantom costs</div><div class="v">${fmt(ph)}</div><div class="kicker">maintenance 1%, tax ~1%, insurance ~0.4% a year</div></div><div class="stat"><div class="k">Down payment needed</div><div class="v">${fmt(price * dn / 100)}</div></div><div class="stat"><div class="k">Fixed costs after</div><div class="v" style="color:${take && newFixed / take > .6 ? 'var(--bad)' : 'var(--ok)'}">${take ? pct(newFixed / take) : '—'}</div><div class="kicker">${rent ? 'replacing ' + fmt(rent) + ' rent' : 'from Session 7'}</div></div></div>`;
      auto.innerHTML = '<label style="display:flex;gap:10px;align-items:center"><input type="checkbox" id="bb_saved"> We have the down payment plus closing costs saved</label>';
      const c = $('#bb_saved', auto); c.checked = !!get(key, 's', 'savedok'); c.onchange = () => { put(key, 's', 'savedok', c.checked); upd(); }; saved4 = c.checked;
    } else if (k === 'car') {
      const cost = num(get(key, 's', 'cost')), pay = num(get(key, 's', 'pay')), sv = num(get(key, 's', 'saved'));
      const after = take ? (fixed + pay) / take : 0; saved4 = sv >= cost && cost > 0;
      head = `<div class="kicker">${esc(nm)}: fixed costs with the payment</div><div class="big" style="color:${after > .6 ? 'var(--bad)' : 'var(--ok)'}">${take ? pct(after) : '—'}</div>`;
      detail = `<p class="kicker">Keep it 7+ years: ${cost ? fmt(cost / 7) + ' a year, ' + fmt(cost / 84) + ' a month of ownership' : ''}. ${pay ? 'A payment of ' + fmt(pay) + ' becomes a fixed cost.' : 'Paying cash: no new fixed cost.'}</p>`;
      auto.innerHTML = `<span class="flag ${saved4 ? 'g' : 'p'}" style="margin:0">${saved4 ? '✓' : '✗'} Saved in advance: ${fmt(sv)} of ${fmt(cost)}</span>`;
    } else {
      const cost = num(get(key, 's', 'cost')), sv = num(get(key, 's', 'saved')), mo = num(get(key, 's', 'month'));
      const need = k === 'vacation' ? cost * 1.5 : cost; saved4 = sv >= need && need > 0; const left = Math.max(need - sv, 0);
      head = `<div class="kicker">${k === 'vacation' ? 'Saved vs. trip cost plus 50%' : 'Saved vs. cost'}</div><div class="big">${fmt(sv)} <span style="font-size:.5em;color:var(--muted)">of ${fmt(need)}</span></div><div class="bar" style="margin-top:12px"><div style="width:${need ? Math.min(sv / need, 1) * 100 : 0}%;background:var(--plumink)">${need ? pct(Math.min(sv / need, 1)) : ''}</div></div>`;
      detail = `<p class="kicker">${saved4 ? 'Fully saved. Book it.' : left && mo ? `${fmt(left)} to go: about ${Math.ceil(left / mo)} months at ${fmt(mo)}, so ${monthLabel(Math.ceil(left / mo))}.` : 'Add a monthly amount to see when you can book.'}</p>`;
      auto.innerHTML = `<span class="flag ${saved4 ? 'g' : 'p'}" style="margin:0">${saved4 ? '✓' : '✗'} Saved in advance${k === 'vacation' ? ' (cost + 50%)' : ''}</span>`;
    }
    const yes = C.filter(([id]) => get(key, 's', id)).length + (saved4 ? 1 : 0);
    pic.innerHTML = `<div style="display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap"><div>${head}</div><div style="text-align:right"><div class="kicker">Four-part check</div><div class="big" style="color:${yes === 4 ? 'var(--ok)' : 'var(--warn)'}">${yes} / 4</div></div></div>${detail}<div class="flag ${yes === 4 ? 'g' : 'p'}">${yes === 4 ? 'Four yeses. Buy it and enjoy it fully.' : 'Not yet. Fix the missing checks first, then buy it guilt free.'}</div>`;
  }
  inputs(); upd();
}
};

/* ---------- quiz ---------- */
function quiz(box, qs, key, onDone) {
  const st = state.quiz[key] || (state.quiz[key] = {ans: {}});
  const sc = h('p', {class: 'kicker', style: 'font-weight:700'});
  function score() { const n = Object.keys(st.ans).length, c = qs.filter((q, i) => st.ans[i] === q.a).length; sc.textContent = n ? `Score: ${c} of ${qs.length}${n < qs.length ? ` (${qs.length - n} left)` : ''}` : ''; if (n === qs.length) { st.done = true; st.score = c; persist(); onDone && onDone(); } }
  qs.forEach((q, i) => {
    const el = h('div', {class: 'q'}); el.appendChild(h('div', {class: 'p'}, `${i + 1}. ${esc(q.q)}`));
    const fb = h('div', {class: 'flag', style: 'display:none'});
    q.o.forEach((o, j) => { const l = h('label', {class: 'opt'}); const r = h('input', {type: 'radio', name: key + '_' + i}); l.append(r, h('span', {}, esc(o)));
      r.addEventListener('change', () => { if (st.ans[i] !== undefined) return; st.ans[i] = j; persist(); paint(); score(); }); el.appendChild(l); });
    function paint() { const a = st.ans[i]; if (a === undefined) return; $$('.opt', el).forEach((l, j) => { l.classList.toggle('right', j === q.a); l.classList.toggle('wrong', j === a && a !== q.a); $('input', l).disabled = true; $('input', l).checked = j === a; }); fb.style.display = 'block'; fb.className = 'flag ' + (a === q.a ? 'g' : 'w'); fb.textContent = (a === q.a ? 'Correct. ' : 'Not quite. ') + q.e; }
    el.appendChild(fb); box.appendChild(el); paint();
  });
  box.appendChild(sc); box.appendChild(h('button', {class: 'sm', onclick: () => { state.quiz[key] = {ans: {}}; persist(); render(true); }}, 'Retake'));
  score();
}

/* ---------- chrome ---------- */
const Theme = {
  get() { try { return localStorage.getItem('mfc-theme') || 'auto'; } catch (e) { return 'auto'; } },
  set(t) { try { localStorage.setItem('mfc-theme', t); } catch (e) {} this.apply(t); },
  apply(t) { if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }
};
Theme.apply(Theme.get());
function renderNav(cur) {
  const n = $('#nav'); const done = SESSIONS.filter(s => state.done[s.n]).length;
  n.innerHTML = `<div class="brand">Money for Couples</div><div class="brandsub">A study guide for two</div><div class="prog" aria-label="${done} of 12 sessions complete"><div style="width:${done / 12 * 100}%"></div></div>
  <a class="navlink${cur === 'overview' ? ' cur' : ''}" href="#overview"><span class="num">★</span>Start here</a><div class="grp">Sessions</div>`
  + SESSIONS.map(s => `<a class="navlink${cur === 's' + s.n ? ' cur' : ''}" href="#s${s.n}"><span class="num${state.done[s.n] ? ' done' : ''}">${state.done[s.n] ? '✓' : s.n}</span>${esc(s.title)}</a>`).join('')
  + `<div class="grp">Finish together</div><a class="navlink${cur === 'game' ? ' cur' : ''}" href="#game"><span class="num">?</span>How well do you know each other?</a><a class="navlink${cur === 'plan' ? ' cur' : ''}" href="#plan"><span class="num">✎</span>Our joint Rich Life plan</a>`
  + `<div class="grp">Theme</div><div class="themesw" role="group" aria-label="Colour theme">${['auto', 'light', 'dark'].map(t => `<button data-t="${t}" aria-pressed="${Theme.get() === t}">${t === 'auto' ? 'Auto' : t === 'light' ? 'Light' : 'Dark'}</button>`).join('')}</div>`;
  $$('.themesw button', n).forEach(b => b.addEventListener('click', () => { Theme.set(b.dataset.t); renderNav(cur); }));
  $$('a', n).forEach(a => a.addEventListener('click', () => n.classList.remove('open')));
}
function renderModebar() {
  const mb = $('#modebar'); if (!mb) return;
  const w = who();
  const syncTxt = Sync.kind === 'cloud' && Cloud.me ? (Sync.note ? esc(Sync.note) : `Synced · signed in as <b class="t${Cloud.me.seat}">${esc(Cloud.me.name || name(Cloud.me.seat))}</b>`)
    : state.sync.on && Sync.kind ? (Sync.live ? `Synced · this device is <b class="t${state.sync.me}">${esc(name(state.sync.me))}</b>` : esc(Sync.note || 'Connecting…'))
    : Cloud.cfg ? (Cloud.err ? esc(Cloud.err) : 'Not signed in · saving on this device') : 'Saving on this device';
  mb.innerHTML = `<div class="seg" role="group" aria-label="Whose numbers"><button data-m="practice" class="${state.mode === 'practice' ? 'on' : ''}">Practice: Nina &amp; Theo</button><button data-m="ours" class="${state.mode === 'ours' ? 'on' : ''}">Our own answers</button></div>
  <div class="seg" role="group" aria-label="Who’s here"><button data-w="a" class="${w === 'a' ? 'on' : ''}"><span class="dot a"></span> ${esc(name('a'))} alone</button><button data-w="b" class="${w === 'b' ? 'on' : ''}"><span class="dot b"></span> ${esc(name('b'))} alone</button><button data-w="together" class="${w === 'together' ? 'on' : ''}">Together</button></div>
  <div class="who">${state.mode === 'ours' ? '<button class="sm" id="namesBtn">Names</button>' : ''}<span class="kicker">${syncTxt}</span><button class="sm" id="syncBtn">${Cloud.cfg && !Cloud.me ? 'Sign in' : 'Devices'}</button></div>
  <p class="kicker" style="margin:0;flex-basis:100%">${w === 'together' ? 'Together: both sides, Compare, and what you agree. Best on one shared screen.' : `Alone: listen, think and answer as ${esc(name(w))}. Your partner’s answers stay hidden until you meet.`}</p>`;
  $$('[data-m]', mb).forEach(b => b.onclick = () => { state.mode = b.dataset.m; persist(); render(true); });
  $$('[data-w]', mb).forEach(b => b.onclick = () => { state.who = b.dataset.w; persist(); render(true); if (state.who === 'together') Sync.pushAll(); });
  const nb = $('#namesBtn', mb); if (nb) nb.onclick = namesDialog;
  $('#syncBtn', mb).onclick = syncDialog;
  if (state.mode === 'practice') mb.insertAdjacentHTML('beforeend', `<p class="kicker" style="margin:0;flex-basis:100%">Practice mode uses a sample couple. ${esc(COUPLE.blurb)}</p>`);
}
function namesDialog() {
  const d = $('#dlg'); const n = bucket('s').names || {};
  d.innerHTML = `<h2>Your names</h2><p class="kicker">Shown on every exercise in “Our own answers.”</p><div class="fg"><div><label class="fl" for="nmA">Partner A (orange)</label><input type="text" id="nmA" value="${esc(n.a || '')}"></div><div><label class="fl" for="nmB">Partner B (blue)</label><input type="text" id="nmB" value="${esc(n.b || '')}"></div></div><div style="display:flex;gap:10px;margin-top:16px"><button class="pri" id="nmSave">Save</button><button id="nmX">Cancel</button></div>`;
  d.showModal();
  $('#nmSave', d).onclick = () => { bucket('s').names = {a: $('#nmA', d).value.trim(), b: $('#nmB', d).value.trim()}; persist(); Sync.queue('s', 'names'); d.close(); render(true); };
  $('#nmX', d).onclick = () => d.close();
}
function signInDialog() {
  const d = $('#dlg');
  if (Cloud.me) {
    d.innerHTML = `<h2>Signed in as ${esc(name(Cloud.me.seat))}</h2><p>Your answers sync with ${esc(name(other(Cloud.me.seat)))}’s through your private database. Use <b>${esc(name(Cloud.me.seat))} alone</b> on your own phone, then <b>Together</b> on one screen when you meet.</p><p class="kicker">You are ${Cloud.me.seat === 'a' ? 'orange' : 'blue'} on every exercise.</p><div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap"><button id="soX" class="pri">Done</button><button id="soOut">Sign out of this device</button></div>`;
    d.showModal(); $('#soX', d).onclick = () => d.close();
    $('#soOut', d).onclick = async () => { await Cloud.signOut(); Sync.stop(); Sync.kind = ''; Sync.db = null; state.sync.on = false; state.who = 'together'; persist(); d.close(); render(true); };
    return;
  }
  d.innerHTML = `<h2>Sign in</h2><p class="kicker">Use your Bank of Dad parent username, or the email your login was set up with. Your answers then sync between your phone, your partner’s, and the shared screen.</p>
  <form id="siF"><label class="fl" for="siU">Username or email</label><input id="siU" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" required>
  <label class="fl" for="siP" style="margin-top:10px">Password</label><input id="siP" type="password" autocomplete="current-password" required>
  <div class="flag p" id="siE" style="display:none;margin-top:12px"></div>
  <div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap"><button class="pri" type="submit" id="siGo">Sign in</button><button type="button" id="siX">Not now</button></div></form>`;
  d.showModal(); $('#siU', d).focus();
  $('#siX', d).onclick = () => d.close();
  $('#siF', d).onsubmit = async e => {
    e.preventDefault(); const go = $('#siGo', d); const er = $('#siE', d); go.disabled = true; go.textContent = 'Signing in…'; er.style.display = 'none';
    try {
      if (!Cloud.sb) await Cloud.init(); if (!Cloud.sb) throw new Error(Cloud.err || 'Sign-in isn’t available.');
      await Cloud.signIn($('#siU', d).value, $('#siP', d).value);
      d.close(); Sync.useCloud(); render(true); toast('Signed in. You’re ' + name(Cloud.me.seat) + '.');
    } catch (x) { er.textContent = x.message || String(x); er.style.display = 'block'; go.disabled = false; go.textContent = 'Sign in'; }
  };
}
function syncDialog() {
  if (Cloud.cfg) return signInDialog();
  const d = $('#dlg');
  const avail = !!Sync.db;
  d.innerHTML = `<h2>One screen or your own devices?</h2>
  <p><b>One shared screen</b>: everything saves in this browser. Take turns with <b>alone</b>, then switch to <b>Together</b>.</p>
  <p><b>Your own devices</b>: each of you opens this guide on your own phone and answers alone. Your answers sync, so when you meet, <b>Together</b> on any screen shows both. Shared exercises (net worth, spending plan, accounts) update everywhere.</p>
  ${avail ? `<p class="kicker">Your partner needs access first: share this page with them from its share menu on claude.ai, as a Contributor or Editor. Answers sync through this page’s private storage, which only people you share it with can read.</p>
  <div class="fl">On this device I am</div><div class="seg" id="meSeg"><button data-p="a" class="${state.sync.me === 'a' ? 'on' : ''}">${esc(name('a'))} (orange)</button><button data-p="b" class="${state.sync.me === 'b' ? 'on' : ''}">${esc(name('b'))} (blue)</button></div>` : '<div class="flag p">Two-device sync isn’t available in this view (it needs to be opened signed in on claude.ai). One shared screen works everywhere.</div>'}
  <div style="display:flex;gap:10px;margin-top:18px;flex-wrap:wrap">${avail ? `<button class="pri" id="sOn">${state.sync.on ? 'Keep two devices' : 'Use two devices'}</button>` : ''}<button id="sOff">${state.sync.on ? 'Back to one screen' : 'Stay on one screen'}</button></div>`;
  d.showModal();
  $$('#meSeg button', d).forEach(b => b.onclick = () => { state.sync.me = b.dataset.p; $$('#meSeg button', d).forEach(x => x.classList.toggle('on', x === b)); persist(); });
  const on = $('#sOn', d); if (on) on.onclick = () => { const was = state.sync.on; state.sync.on = true; if (!was) state.who = state.sync.me; persist(); d.close(); Sync.start(); if (!was) setTimeout(() => Sync.pushAll(), 1500); render(true); };
  $('#sOff', d).onclick = () => { state.sync.on = false; Sync.stop(); state.who = 'together'; persist(); d.close(); render(true); };
}

/* ---------- pages ---------- */
function pageOverview(m) {
  const doneN = SESSIONS.filter(s => state.done[s.n]).length;
  m.innerHTML = `<div id="modebar" class="modebar"></div>
  <div class="hero"><div><h1>Money for Couples, together</h1><p class="lede">Twelve sessions built on Ramit Sethi’s book. Each has a short lecture you can listen to, a hands-on exercise for both of you, 2026 updates, and a four-question quiz. You finish with a game about each other and a joint Rich Life plan to keep.</p>
  <div class="card" style="margin-top:16px"><b>How to use it</b><ol style="margin:8px 0 0;padding-left:20px"><li>Try each exercise in <b>Practice</b> with Nina and Theo, then switch to <b>Our own answers</b>.</li><li><b>Alone</b>, each on your own phone: listen to the lecture, answer, and write down why. Tap <b>I’m ready to talk</b>.</li><li><b>Together</b>, on one screen: compare answers, talk them through, and write down what you agreed.</li>${Cloud.cfg ? '<li>Sign in on each device so your answers follow you between them.</li>' : ''}</ol></div>
  <div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap"><a href="#s${(SESSIONS.find(s => !state.done[s.n]) || SESSIONS[0]).n}"><button class="pri">${doneN ? 'Continue' : 'Start Session 1'}</button></a><span class="kicker" style="align-self:center">${doneN} of 12 sessions complete</span></div></div>
  <div class="card" style="background:var(--bg)"><div class="kicker" style="margin-bottom:6px">${state.mode === 'practice' ? 'Nina and Theo’s' : 'Your'} money dials (Session 4)</div><div id="ovd"></div></div></div>
  <h2>Sessions</h2><div class="ovg" id="ovg"></div>
  <p class="note">Built from public summaries of <i>Money for Couples</i> (Ramit Sethi, Workman, 2024), his podcast and blog, plus 2026 IRS limits and Sumday’s “next best moves” order. It paraphrases the book’s ideas; it isn’t the book’s text, and it isn’t personal financial advice.</p>`;
  $('#ovd').innerHTML = who() === 'together' ? dumbbell(dialVals('a'), dialVals('b'), DIALS, 10) : `<p class="kicker" style="margin:8px 0 0">Both of your dials appear here when you switch to <b>Together</b>.</p>`;
  const g = $('#ovg');
  SESSIONS.forEach(s => { const q = state.quiz['s' + s.n]; g.appendChild(h('a', {href: '#s' + s.n}, `<div class="card"><div class="kicker">Session ${s.n}${state.done[s.n] ? ' · <b style="color:var(--ok)">done</b>' : ''}${q && q.done ? ` · quiz ${q.score}/4` : ''}</div><div class="ovt">${esc(s.title)}</div><div style="font-size:15px;color:var(--muted)">${esc(s.lede)}</div></div>`)); });
  [['#game', 'How well do you know each other?', 'A guessing game built from your own answers, plus a book round.'], ['#plan', 'Our joint Rich Life plan', 'Everything you’ve decided, in one plan to copy or download.']].forEach(x => g.appendChild(h('a', {href: x[0]}, `<div class="card"><div class="kicker">Finish together</div><div class="ovt">${x[1]}</div><div style="font-size:15px;color:var(--muted)">${x[2]}</div></div>`)));
  renderModebar();
}
function pageSession(m, s) {
  m.innerHTML = `<div id="modebar" class="modebar"></div><div class="kicker">Session ${s.n} of 12 · ${esc(s.chap)}</div><h1>${esc(s.title)}</h1><p class="lede">${esc(s.lede)}</p>
  <h2>Highlights</h2><div class="hls">${s.hl.map(x => `<div class="hl"><b>${esc(x[0])}</b><span>${esc(x[1])}</span></div>`).join('')}</div>
  <h2>Lecture</h2><div class="player" id="player"></div><div class="lec" id="lec"></div>
  <h2>Exercise: ${esc(s.act.title)}</h2><p>${esc(s.act.intro)}</p><div class="ex" id="ex"></div>
  <h2>Talk it through</h2><div id="talkbox"></div>
  <h2>Updates and nuance</h2><div class="tbl"><table class="nu"><thead><tr><th>The book says</th><th>Worth knowing in 2026</th></tr></thead><tbody>${s.nu.map(x => `<tr><td>${esc(x[0])}</td><td>${esc(x[1])}</td></tr>`).join('')}</tbody></table></div>
  <h2>Quiz</h2><div id="quiz"></div><div class="donebar" id="donebar"></div>`;
  renderModebar();
  const parts = s.lec.map(p => p[1]); const lec = $('#lec');
  s.lec.forEach((p, i) => { const el = h('p', {tabindex: 0, title: 'Listen from here'}, `<span class="pt">${i + 1}. ${esc(p[0])}</span>${esc(p[1])}`); el.onclick = () => play(i); el.onkeydown = e => { if (e.key === 'Enter') play(i); }; lec.appendChild(el); });
  const pl = $('#player');
  pl.innerHTML = `<button class="pri" id="pp">▶ Listen</button><button id="ps">Stop</button><label class="kicker" style="display:flex;gap:8px;align-items:center">Speed <input type="range" id="rate" min="0.7" max="1.5" step="0.1" style="width:110px"><b id="rateOut"></b></label><label class="kicker" style="display:flex;gap:8px;align-items:center">Voice <select id="vsel" style="max-width:230px"></select></label><span class="st" id="pst">${parts.length} parts</span>`;
  Voice.fill(); $('#vsel').onchange = e => { const was = Voice.playing ? Voice.idx : -1; Voice.set(e.target.value); if (was >= 0) play(was); };
  const rIn = $('#rate'); rIn.value = Voice.rate; $('#rateOut').textContent = Voice.rate.toFixed(1) + '×';
  rIn.oninput = () => { Voice.rate = +rIn.value; $('#rateOut').textContent = Voice.rate.toFixed(1) + '×'; if (Voice.t && Voice.playing && !Voice.browser) try { Voice.t.setRate(Voice.rate); } catch (e) {} };
  function upd(ev) {
    const ps = $$('#lec p'); ps.forEach((p, i) => p.classList.toggle('speaking', i === Voice.idx && Voice.playing));
    const pp = $('#pp'); if (!pp) return;
    if (ev === 'part') { pp.textContent = '❚❚ Pause'; $('#pst').textContent = `Part ${Voice.idx + 1} of ${parts.length}`; const c = ps[Voice.idx]; if (c) c.scrollIntoView({block: 'center', behavior: 'smooth'}); }
    else if (ev === 'pause') { pp.textContent = '▶ Resume'; $('#pst').textContent = `Paused at part ${Voice.idx + 1}`; }
    else { pp.textContent = '▶ Listen'; $('#pst').textContent = ev === 'end' ? 'Lecture complete' : `${parts.length} parts`; }
  }
  function play(i) { if (!Voice.start(parts, i, upd)) $('#pst').textContent = 'Read-aloud isn’t available here. Read the text below.'; }
  $('#pp').onclick = () => { if (Voice.playing && !Voice.paused) Voice.pause(); else if (Voice.paused) Voice.resume(); else play(0); };
  $('#ps').onclick = () => Voice.stop();
  ACT[s.act.type]($('#ex'), s.act.type === 'convo' ? 'convo' : s.act.type);
  talkThrough($('#talkbox'), s);
  quiz($('#quiz'), s.quiz, 's' + s.n, () => renderNav('s' + s.n));
  const db = $('#donebar');
  const mk = h('button', {class: state.done[s.n] ? '' : 'pri', onclick: () => { state.done[s.n] = !state.done[s.n]; persist(); renderNav('s' + s.n); mk.textContent = state.done[s.n] ? '✓ Done (undo)' : 'Mark session done'; mk.className = state.done[s.n] ? '' : 'pri'; }}, state.done[s.n] ? '✓ Done (undo)' : 'Mark session done');
  db.append(h('a', {href: s.n > 1 ? '#s' + (s.n - 1) : '#overview'}, '<button>← Back</button>'), mk, h('a', {href: s.n < 12 ? '#s' + (s.n + 1) : '#game'}, `<button>${s.n < 12 ? 'Next session →' : 'The couples game →'}</button>`));
}
/* each partner's reasons (alone), then the conversation and what you agreed (together) */
const TALKQ = ['Where did you land in the same place?', 'Where did you differ? Each of you tell the story behind your answer before the other responds.', 'What’s one thing you’ll do differently this month?'];
function talkThrough(box, s) {
  const k = 's' + s.n, w = who();
  const ready = p => !!get('why', p, 'r' + s.n);
  const status = p => `<span class="pill ${ready(p) ? 'g' : ''}"><span class="dot ${p}"></span> ${esc(name(p))}: ${ready(p) ? 'ready to talk' : 'still thinking'}</span>`;
  if (w !== 'together') {
    const card = h('div', {class: 'card pane-' + w});
    card.appendChild(h('p', {class: 'kicker', style: 'margin-top:0'}, `On your own first. Jot down why you answered the way you did, so you can explain it when you meet.`));
    card.appendChild(field('why', w, {id: k, label: 'Why I answered the way I did', type: 'area', ph: 'What story or experience is behind your answers?'}));
    card.appendChild(field('why', w, {id: 'q' + s.n, label: `What I want to ask ${name(other(w))}`, type: 'area', ph: 'One or two questions for when you sit down together'}));
    const st = h('div', {class: 'readyrow'});
    const paint = () => { st.innerHTML = status(w) + status(other(w)); const b = h('button', {class: ready(w) ? '' : 'pri', onclick: () => { put('why', w, 'r' + s.n, !ready(w)); paint(); }}, ready(w) ? 'Not ready yet' : 'I’m ready to talk'); st.prepend(b); };
    paint(); card.appendChild(st); box.appendChild(card); return;
  }
  const card = h('div', {class: 'card'});
  card.appendChild(h('div', {class: 'readyrow', style: 'margin:0 0 12px'}, status('a') + status('b')));
  card.insertAdjacentHTML('beforeend', ['a', 'b'].map(p => `<div class="ans${p}" style="margin-bottom:10px"><b>${esc(name(p))}’s reasons</b><div class="pre">${get('why', p, k) ? esc(get('why', p, k)) : '<span class="empty">Nothing written yet</span>'}</div>${get('why', p, 'q' + s.n) ? `<div class="kicker" style="margin-top:6px">Wants to ask: ${esc(get('why', p, 'q' + s.n))}</div>` : ''}</div>`).join(''));
  card.insertAdjacentHTML('beforeend', `<div class="fl" style="margin-top:14px">Talk about</div><ol style="margin:4px 0 14px;padding-left:20px">${TALKQ.map(q => `<li>${esc(q)}</li>`).join('')}</ol>`);
  card.appendChild(field('agree', 's', {id: k, label: 'What we agreed', type: 'area', ph: 'Decisions, next steps, and anything to revisit'}));
  box.appendChild(card);
}
function gameQuestions() {
  const qs = []; const pick = (arr, correct, n) => { const o = arr.filter(x => x !== correct); const out = [correct]; let i = (correct.length * 7) % Math.max(o.length, 1); while (out.length < n && o.length) { out.push(o.splice(i % o.length, 1)[0]); i += 3; } return out.sort(); };
  ['a', 'b'].forEach(t => {
    const g = t === 'a' ? 'b' : 'a';
    if (DIALS.some((d, i) => get('dials', t, 'd' + i) !== undefined)) {
      const v = dialVals(t); const top = DIALS[v.indexOf(Math.max(...v))]; const low = DIALS[v.indexOf(Math.min(...v))];
      qs.push({t, g, q: `What is ${name(t)}’s top money dial?`, o: pick(DIALS, top, 4), a: top});
      qs.push({t, g, q: `Which dial does ${name(t)} care about least?`, o: pick(DIALS, low, 4), a: low});
    }
    const ty = typeOf(t); if (ty) qs.push({t, g, q: `Which money type does ${name(t)} lean toward?`, o: Object.keys(TYPES), a: ty.type});
    const vac = get('vision', t, 'p1'), other = get('vision', g, 'p1');
    if (vac) qs.push({t, g, q: `Which is ${name(t)}’s dream vacation?`, o: [vac, other || 'A cruise around the Caribbean', 'A ski week in the Rockies', 'A road trip to see national parks'].filter((x, i, a) => a.indexOf(x) === i).sort(), a: vac});
    const gh = get('talk', t, 'ghost'); if (gh) qs.push({t, g, q: `${name(t)}’s money ghost is…`, o: [gh, get('talk', g, 'ghost') || 'Never having enough for retirement', 'Being judged for spending'].filter((x, i, a) => a.indexOf(x) === i).sort(), a: gh});
  });
  return qs;
}
function pageGame(m) {
  const key = state.mode; const st = state.game[key] || (state.game[key] = {ans: {}});
  m.innerHTML = `<div id="modebar" class="modebar"></div><div class="kicker">Finish together</div><h1>How well do you know each other’s money?</h1><p class="lede">Round 1 is built from your answers in Sessions 2, 3, 4 and 6. Each of you guesses about the other. Round 2 is a book round you answer as a team.</p><div id="score" class="stats"></div><h2>Round 1: about each other</h2><div id="r1"></div><h2>Round 2: the book</h2><div id="r2"></div><div class="donebar"><a href="#s12"><button>← Session 12</button></a><a href="#plan"><button class="pri">Our joint plan →</button></a></div>`;
  renderModebar();
  if (who() !== 'together') { $('#r1').innerHTML = `<div class="card">Round 1 uses both of your answers, so play it on one screen. <button class="pri" id="goT" style="margin-left:8px">Switch to Together</button></div>`; $('#goT').onclick = () => { state.who = 'together'; persist(); render(true); }; $('#score').remove(); quiz($('#r2'), BOOKQ, 'book', () => renderNav('game')); return; }
  const qs = gameQuestions(); const r1 = $('#r1');
  function score() { const sc = {a: [0, 0], b: [0, 0]}; qs.forEach((q, i) => { const a = st.ans[i]; if (a !== undefined) { sc[q.g][1]++; if (a === q.a) sc[q.g][0]++; } }); $('#score').innerHTML = ['a', 'b'].map(p => `<div class="stat" style="background:var(--${p}bg)"><div class="k">${esc(name(p))} guessed right</div><div class="v t${p}">${sc[p][0]} / ${qs.filter(q => q.g === p).length}</div></div>`).join(''); }
  if (!qs.length) r1.innerHTML = '<div class="card">Fill in Sessions 2, 3, 4 and 6 (both tabs) to unlock this round. In Practice mode, Nina and Theo’s answers are already there.</div>';
  qs.forEach((q, i) => {
    const el = h('div', {class: 'q'}); el.appendChild(h('div', {class: 'p'}, `<span class="t${q.g}">${esc(name(q.g))} guesses:</span> ${esc(q.q)}`));
    const fb = h('div', {class: 'flag', style: 'display:none'});
    q.o.forEach(o => { const l = h('label', {class: 'opt'}); const r = h('input', {type: 'radio', name: 'g' + i}); l.append(r, h('span', {}, esc(o))); r.onchange = () => { if (st.ans[i] !== undefined) return; st.ans[i] = o; persist(); paint(); score(); }; el.appendChild(l); });
    function paint() { const a = st.ans[i]; if (a === undefined) return; $$('.opt', el).forEach((l, j) => { const o = q.o[j]; l.classList.toggle('right', o === q.a); l.classList.toggle('wrong', o === a && a !== q.a); $('input', l).disabled = true; $('input', l).checked = o === a; }); fb.style.display = 'block'; fb.className = 'flag ' + (a === q.a ? 'g' : 'p'); fb.textContent = a === q.a ? 'You know your partner.' : `Not quite. Ask ${name(q.t)} to tell the story behind the real answer.`; }
    el.appendChild(fb); r1.appendChild(el); paint();
  });
  r1.appendChild(h('button', {class: 'sm', onclick: () => { state.game[key] = {ans: {}}; persist(); render(true); }}, 'Play again'));
  score(); quiz($('#r2'), BOOKQ, 'book', () => renderNav('game'));
}
function planText() {
  const g = (k, p, f) => get(k, p, f);
  const va = dialVals('a'), vb = dialVals('b'); const top3 = v => DIALS.map((d, i) => [d, v[i]]).sort((x, y) => y[1] - x[1]).slice(0, 3).map(x => x[0]).join(', ');
  const rows = g('networth', 's', 'rows') || []; let A = 0, D = 0; rows.forEach(r => r[2] === 'debt' ? D += num(r[3]) : A += num(r[3]));
  const take = num(g('csp', 's', 'take')), fixed = (g('csp', 's', 'fixed') || []).reduce((t, r) => t + num(r[1]), 0), inv = num(g('csp', 's', 'inv')), sav = num(g('csp', 's', 'sav'));
  const free = take - fixed - inv - sav, T = take || 1;
  const bucketL = (g('vision', 's', 'bucket') || []).map(b => `  • ${b[0]} (${b[1] || 'year TBD'}, ${b[2]})`).join('\n') || '  (none yet)';
  const accts = (g('split', 's', 'accts') || []).map(a => `  • ${a[0]}: ${fmt(num(a[2]))}/month toward ${fmt(num(a[1]))}`).join('\n') || '  (none yet)';
  const method = {even: '50/50', prop: 'in proportion to income', pool: 'pooled'}[g('split', 's', 'method') || 'prop'];
  const notes = f => (g('plan', 's', f) || '').trim();
  const sec = (t, body, f) => `${t}\n${body}${notes(f) ? '\n  Our notes: ' + notes(f) : ''}\n`;
  return `OUR RICH LIFE PLAN: ${name('a')} & ${name('b')}\nWritten ${new Date().toLocaleDateString('en-US', {month: 'long', day: 'numeric', year: 'numeric'})}\n\n`
  + sec('1. OUR RICH LIFE', `  ${name('a')} wants to spend more on: ${g('vision', 'a', 'p0') || '—'}\n  ${name('b')} wants to spend more on: ${g('vision', 'b', 'p0') || '—'}\n  In five years: ${g('vision', 'a', 'p2') || '—'} / ${g('vision', 'b', 'p2') || '—'}\n  Bucket list:\n${bucketL}`, 'vision')
  + '\n' + sec('2. MONEY DIALS', `  ${name('a')}: ${top3(va)}. Less: ${(g('dials', 'a', 'less') || []).join(', ') || '—'}\n  ${name('b')}: ${top3(vb)}. Less: ${(g('dials', 'b', 'less') || []).join(', ') || '—'}`, 'dials')
  + '\n' + sec('3. WHERE WE STAND', `  Net worth: ${fmt(A - D)} (${fmt(A)} owned, ${fmt(D)} owed)`, 'nw')
  + '\n' + sec('4. CONSCIOUS SPENDING PLAN (monthly)', `  Take-home ${fmt(take)}\n  Fixed ${fmt(fixed)} (${pct(fixed / T)}) · Investments ${fmt(inv)} (${pct(inv / T)}) · Savings ${fmt(sav)} (${pct(sav / T)}) · Guilt-free ${fmt(free)} (${pct(free / T)})\n  Worry-free number: ${fmt(num(g('csp', 's', 'worry')))}`, 'csp')
  + '\n' + sec('5. ACCOUNTS AND AUTOMATION', `  Shared costs split ${method}.\n  Named savings:\n${accts}\n  Savings and investing move the day after payday; fixed costs on one card paid in full.`, 'accts')
  + '\n' + sec('6. DEBT AND WINDFALLS', `  Extra toward debt: ${fmt(num(g('debt', 's', 'extra')))}/month, highest rate first unless we choose the snowball.\n  Windfalls: 70% investing (or high-interest debt), 20% guilt-free, 10% to a named goal.`, 'debt')
  + '\n' + sec('7. HOW WE TALK AND MEET', `  Monthly CARE meeting: ${g('meeting', 's', 'day') || 'day TBD'} at ${g('meeting', 's', 'time') || 'time TBD'}\n  Annual Rich Life review: ${g('meeting', 's', 'place') || 'TBD'}\n  Our phrase for kids: ${g('kids', 's', 'phrase') || '—'}`, 'talk')
  + '\n' + sec('8. OUR RULES', `  Big purchases pass the four-part check. Trips: cost + 50% saved before booking. Cars: keep 7+ years.`, 'rules')
  + (() => { const ag = SESSIONS.map(s => [s, (g('agree', 's', 's' + s.n) || '').trim()]).filter(x => x[1]); return ag.length ? '\n9. WHAT WE AGREED, SESSION BY SESSION\n' + ag.map(([s, t]) => `  ${s.n}. ${s.title}: ${t.replace(/\n+/g, ' / ')}`).join('\n') + '\n' : ''; })();
}
function pageMyPlan(m) {
  m.innerHTML = `<div id="modebar" class="modebar"></div><div class="kicker">Finish together</div><h1>Our joint Rich Life plan</h1><p class="lede">Pulled from every exercise you’ve done. Add your own notes to any section, then copy it into a shared doc or download it. Review it at your annual Rich Life review.</p>
  <div class="two" style="margin-top:18px;align-items:start"><div id="notes"></div><div><div class="letter" id="plan" style="font-family:var(--sans);font-size:14.5px"></div><div style="display:flex;gap:10px;margin-top:12px;flex-wrap:wrap"><button class="pri" id="cp">Copy our plan</button><button id="dl">Download</button></div></div></div>
  <div class="donebar"><a href="#game"><button>← The couples game</button></a><a href="#overview"><button>Start here</button></a></div>`;
  renderModebar();
  if (who() !== 'together') { $('.two', m).outerHTML = `<div class="card" style="margin-top:18px">The joint plan shows both of your answers, so it opens in <b>Together</b>. <button class="pri" id="goT" style="margin-left:8px">Switch to Together</button></div>`; $('#goT').onclick = () => { state.who = 'together'; persist(); render(true); }; return; }
  const out = $('#plan'); const up = () => { out.textContent = planText(); };
  const n = $('#notes');
  [['vision', 'Our Rich Life'], ['dials', 'Money dials'], ['nw', 'Where we stand'], ['csp', 'Spending plan'], ['accts', 'Accounts and automation'], ['debt', 'Debt and windfalls'], ['talk', 'How we talk and meet'], ['rules', 'Our own rules']].forEach(([f, l]) => n.appendChild(field('plan', 's', {id: f, label: 'Notes: ' + l, type: 'area'}, up)));
  $('#cp').onclick = e => copyText(planText(), e.currentTarget);
  $('#dl').onclick = e => saveFile('our-rich-life-plan.txt', planText(), e.currentTarget);
  up();
}

/* ---------- router ---------- */
function render(keepScroll) {
  Voice.stop(true);
  const r = (location.hash || '#overview').slice(1); const m = $('#main'); const y = window.scrollY;
  const sm = r.match(/^s(\d+)$/);
  if (sm && SESSIONS[+sm[1] - 1]) pageSession(m, SESSIONS[+sm[1] - 1]);
  else if (r === 'game') pageGame(m);
  else if (r === 'plan') pageMyPlan(m);
  else pageOverview(m);
  renderNav(sm ? r : (r === 'game' || r === 'plan' ? r : 'overview'));
  if (keepScroll === true) window.scrollTo(0, y); else { window.scrollTo(0, 0); m.focus({preventScroll: true}); }
}
window.addEventListener('hashchange', () => render());
$('#menuBtn').addEventListener('click', () => $('#nav').classList.toggle('open'));
render();
setTimeout(() => { Voice.init(); Sync.init(); }, 0);
})();
