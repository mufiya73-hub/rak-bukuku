/* Rak bukuku, versi mandiri: pendaftaran service worker, penyimpanan tetap, dan AI lewat kunci API sendiri. */
(function () {
  'use strict';
  if (window.claude && window.claude.use) return; // di dalam claude.ai Claude dipakai langsung
  window.RB_OCR_BASE = new URL('ocr/', document.baseURI).href;
  var shown = 0;
  function note(msg) {
    if (/ResizeObserver|^Script error|cancelled|AbortError/i.test(msg)) return;
    try { var a = JSON.parse(localStorage.getItem('rakbuku:errs') || '[]'); a.push({t: Date.now(), m: msg}); localStorage.setItem('rakbuku:errs', JSON.stringify(a.slice(-10))); } catch (e) {}
    if (shown++ > 3 || !document.body) return;
    var d = document.createElement('div'); d.textContent = 'Galat kecil (tangkap layar ini): ' + msg;
    d.style.cssText = 'position:fixed;left:12px;right:12px;bottom:90px;z-index:99999;background:#3a1d28;color:#fff;padding:12px 14px;border-radius:14px;font:14px/1.4 system-ui;box-shadow:0 8px 30px rgba(0,0,0,.4)';
    document.body.appendChild(d); setTimeout(function () { d.remove(); }, 12000);
  }
  addEventListener('error', function (e) { note(String(e.message || 'error') + ' @' + String(e.filename || '').split('/').pop() + ':' + e.lineno); });
  addEventListener('unhandledrejection', function (e) { var r = e.reason; note('janji ditolak: ' + String(r && (r.message || r.code || r.name) || r)); });
  var K = 'rakbuku:apikey', M = 'rakbuku:model';
  var get = function (k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
  var set = function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} };
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    var had = !!navigator.serviceWorker.controller, pend = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () { if (!had) { had = true; return; } pend = true; });
    setInterval(function () { if (!pend) return; var rd = document.getElementById('reader'); if (!rd || rd.hidden) location.reload(); }, 3000);
    addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').then(function (reg) {
        document.addEventListener('visibilitychange', function () { if (!document.hidden) { try { reg.update(); } catch (e) {} } });
        setInterval(function () { try { reg.update(); } catch (e) {} }, 600000);
      }).catch(function () {});
    });
  }
  var key = get(K), model = get(M) || 'claude-sonnet-5-5';
  function err(code, extra) { var e = new Error(code); e.code = code; if (extra) for (var k in extra) e[k] = extra[k]; return e; }
  async function post(body, signal) {
    var r;
    try {
      r = await fetch('https://api.anthropic.com/v1/messages', {method: 'POST', signal: signal, headers: {'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true'}, body: JSON.stringify(body)});
    } catch (e) { if (e && e.name === 'AbortError') throw err('cancelled'); throw err('upstream_error'); }
    if (!r.ok) {
      var t = ''; try { t = await r.text(); } catch (e) {}
      throw err(r.status === 401 || r.status === 403 ? 'bad_key' : r.status === 429 ? 'rate_limited' : /credit balance/i.test(t) ? 'no_credit' : (r.status === 413 || /prompt is too long/i.test(t)) ? 'prompt_too_large' : 'upstream_error');
    }
    return r;
  }
  function msgs(input) { return typeof input === 'string' ? [{role: 'user', content: input}] : input.map(function (m) { return {role: m.role, content: String(m.content)}; }); }
  async function run(input, opts, stream) {
    var body = {model: model, max_tokens: 6000, messages: msgs(input)};
    if (opts.webSearch) body.tools = [{type: 'web_search_20250305', name: 'web_search', max_uses: 4}];
    if (!stream) {
      var r0;
      try { r0 = await post(body, opts.signal); }
      catch (e) { if (body.tools && e.code === 'upstream_error') { delete body.tools; r0 = await post(body, opts.signal); } else throw e; }
      var j = await r0.json();
      return {text: (j.content || []).filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join(''), truncated: j.stop_reason === 'max_tokens'};
    }
    body.stream = true;
    var r = await post(body, opts.signal), rd = r.body.getReader(), dec = new TextDecoder(), buf = '', text = '', stop = '';
    try {
      for (;;) {
        var chunk = await rd.read(); if (chunk.done) break;
        buf += dec.decode(chunk.value, {stream: true});
        var i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          var ev = buf.slice(0, i); buf = buf.slice(i + 2);
          var line = ev.split('\n').find(function (l) { return l.indexOf('data:') === 0; }); if (!line) continue;
          var d; try { d = JSON.parse(line.slice(5)); } catch (e) { continue; }
          if (d.type === 'content_block_delta' && d.delta && d.delta.type === 'text_delta') { text += d.delta.text; if (opts.onText) opts.onText({text: text, delta: d.delta.text}); }
          else if (d.type === 'message_delta' && d.delta && d.delta.stop_reason) stop = d.delta.stop_reason;
          else if (d.type === 'error') throw err(d.error && d.error.type === 'rate_limit_error' ? 'rate_limited' : 'upstream_error', {text: text});
        }
      }
    } catch (e) { if (e && e.name === 'AbortError') throw err('cancelled', {text: text}); throw e; }
    return {text: text, truncated: stop === 'max_tokens'};
  }
  var ai = function (input, opts) { return run(input, opts || {}, true); };
  ai.json = async function (input, opts) {
    var r = await run(input, opts || {}, false), t = String(r.text || '').replace(/```(?:json)?/gi, '');
    var a = t.search(/[\[{]/); if (a < 0) throw err('upstream_error');
    var close = t[a] === '{' ? '}' : ']', b = t.lastIndexOf(close); if (b < a) throw err('upstream_error');
    try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { throw err('upstream_error'); }
  };
  ai.limits = async function () { return {maxPromptBytes: 400000, webSearch: true}; };
  window.claude = {use: async function (n) { return n === 'sample' && key ? ai : null; }};

  /* ---- pengaturan AI ---- */
  function ui() {
    var st = document.createElement('style');
    st.textContent = '.ovl input[type=password],.ovl select{min-height:46px;font-size:16px;padding:0 14px;border-radius:14px;border:1px solid var(--line);background:light-dark(rgba(255,255,255,.7),rgba(255,255,255,.08));color:var(--ink);box-shadow:inset 0 2px 4px rgba(120,50,70,.08);font-weight:400;font-family:inherit}.ovl .muted{color:var(--mute);font-size:14px;margin:0}.ovl .bad{color:#b02a37;font-weight:700;font-size:14px;margin:0}';
    document.head.appendChild(st);
    var acts = document.querySelector('.acts'); if (!acts) return;
    var b = document.createElement('button'); b.className = 'btn'; b.id = 'aikey'; b.type = 'button'; b.textContent = key ? 'AI aktif' : 'Aktifkan AI';
    acts.insertBefore(b, acts.firstElementChild);
    var d = document.createElement('div'); d.id = 'kdlg'; d.className = 'ovl'; d.hidden = true; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-labelledby', 'kdt');
    d.innerHTML = '<form id="kdf"><h3 id="kdt">Pengaturan AI</h3>' +
      '<p class="muted">Terjemahan, ringkasan, tanya buku, kartu hafalan, dan sitasi otomatis memakai kunci API Anthropic milikmu sendiri. Biayanya terpisah dari langganan Claude dan dihitung per pemakaian di console.anthropic.com.</p>' +
      '<label>Kunci API<input id="kd_key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-ant-…"></label>' +
      '<label>Model<select id="kd_model"><option value="claude-sonnet-5-5">Claude Sonnet 5.5 (seimbang, disarankan)</option><option value="claude-haiku-5-5">Claude Haiku 5.5 (paling hemat)</option><option value="claude-opus-5-5">Claude Opus 5.5 (paling cermat, lebih mahal)</option></select></label>' +
      '<p class="muted">Kunci hanya disimpan di perangkat ini dan hanya dikirim ke api.anthropic.com. Jangan pakai kunci ini di perangkat milik orang lain.</p><p class="bad" id="kd_err" hidden></p>' +
      '<div class="acts"><button type="button" class="btn" id="kd_clear">Hapus kunci</button><button type="button" class="btn" id="kd_cancel">Batal</button><button type="submit" class="btn pri">Simpan</button></div></form>';
    document.body.appendChild(d);
    var $ = function (s) { return d.querySelector(s); };
    b.addEventListener('click', function () { $('#kd_key').value = ''; $('#kd_key').placeholder = key ? 'Kunci tersimpan. Isi untuk mengganti.' : 'sk-ant-…'; $('#kd_model').value = model; $('#kd_err').hidden = true; d.hidden = false; $('#kd_key').focus(); });
    $('#kd_cancel').addEventListener('click', function () { d.hidden = true; });
    d.addEventListener('click', function (e) { if (e.target === d) d.hidden = true; });
    $('#kd_clear').addEventListener('click', function () { try { localStorage.removeItem(K); } catch (e) {} location.reload(); });
    $('#kdf').addEventListener('submit', function (e) {
      e.preventDefault();
      var v = $('#kd_key').value.trim();
      if (!v && !key) { var er = $('#kd_err'); er.textContent = 'Tempel kunci API dulu.'; er.hidden = false; return; }
      if (v && !/^sk-ant-[A-Za-z0-9_\-]{20,}$/.test(v)) { var e2 = $('#kd_err'); e2.textContent = 'Format kunci tidak dikenali. Kunci Anthropic diawali sk-ant-.'; e2.hidden = false; return; }
      if (v) set(K, v);
      set(M, $('#kd_model').value);
      location.reload();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ui); else ui();
})();
