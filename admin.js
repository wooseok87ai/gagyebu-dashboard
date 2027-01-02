/* 뿡이네 한눈에 · PC 관리 모드 (1단계: 가계부 올리기 · 올리기 기록 · 되돌리기 / 2단계: 월말 평가액 · 정산 · 고정 내역 / 3단계: 가계부 내역 · 계좌·자산 / 4단계: 분류·결제수단 / 월 마감: 네 단계를 한 화면에서)
   관리자 키가 이 PC에 저장되어 있고 화면이 넓을 때만 켜져요. 휴대폰은 지금처럼 보기만 해요. */
(function () {
  'use strict';
  var LS_ADM = 'dash.admin.v1';
  var MIN_W = 1000;
  var host = null;            // app.js 가 넘겨 주는 것: conf(), render(), refresh(), esc()
  var conf = load();
  var S = { step: 'pick', busy: '', err: '', pv: null, edits: {}, skip: {}, take: {}, skipFixed: {}, filter: 'all', done: null, undoAsk: '', keyMsg: '' };

  function load() { try { return JSON.parse(localStorage.getItem(LS_ADM) || 'null'); } catch (e) { return null; } }
  function esc(s) { return host.esc(s); }
  function comma(n) { return Math.round(Number(n) || 0).toLocaleString('ko-KR'); }
  function man(n) {
    n = Math.round(Number(n) || 0); var neg = n < 0; n = Math.abs(n);
    var eok = Math.floor(n / 1e8), m = Math.round((n - eok * 1e8) / 1e4);
    var s = eok ? eok + '억' + (m ? ' ' + comma(m) + '만' : '') : m ? comma(m) + '만' : comma(n) + '원';
    return (neg ? '−' : '') + s;
  }
  function wide() { return window.innerWidth >= MIN_W; }
  function isAdmin() { return !!(conf && conf.key); }
  function on() { return !!(isAdmin() && host && host.conf() && wide()); }

  /* ---------- 스크립트에 요청 ---------- */
  // 읽기만 하는 요청은 응답을 못 받으면(Failed to fetch) 잠깐 쉬고 두 번까지 다시 보냄. 시트에 쓰는 요청은 두 번 들어갈 수 있어 다시 보내지 않음
  var READS = ['ping', 'history', 'vals', 'ledgerList', 'accounts', 'manualOpen', 'year', 'cats', 'settle', 'fixedList', 'duesCheck', 'plans', 'deposits'];   // deposits는 시트에 쓰기도 하지만 같은 입금을 두 번 적지 않음
  function send(url, opt, again) {
    return fetch(url, opt).catch(function () {
      if (again > 0) return new Promise(function (ok) { setTimeout(ok, again > 1 ? 1000 : 3000); }).then(function () { return send(url, opt, again - 1); });
      throw Object.assign(new Error(navigator.onLine === false ? '인터넷에 연결되어 있지 않아요' : '시트 스크립트에서 응답을 받지 못했어요'), { lost: true });
    });
  }
  function api(action, payload) {
    var c = host.conf();
    var body = JSON.stringify(Object.assign({ key: conf && conf.key, action: action }, payload || {}));
    // text/plain 이라 미리 묻는 요청(CORS preflight) 없이 바로 보내져요
    return send(c.url, { method: 'POST', body: body, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow' }, READS.indexOf(action) >= 0 ? 2 : 0)
      .then(function (r) { if (!r.ok) throw new Error('응답 ' + r.status); return r.text(); })
      .then(function (t) {
        var d; try { d = JSON.parse(t); } catch (e) { throw new Error('스크립트에 관리 기능(관리_API.gs)이 아직 없거나 새 버전으로 배포되지 않았어요'); }
        if (!d.ok && d.error === 'unauthorized' && (load() || {}).key === JSON.parse(body).key) wipe('관리자 키가 맞지 않아요');   // 키를 바꿨으면 이 PC에 받아 둔 내용도 지움
        if (!d.ok) throw Object.assign(new Error(d.error === 'unauthorized' ? '관리자 키가 맞지 않아요' : d.error || '알 수 없는 응답'), { data: d });
        return d;
      });
  }

  /* ---------- 받아 둔 내용: 먼저 보여 주고, 시트의 새 내용은 뒤에서 받아 와요 ----------
     data = 받아 둔 내용, old = 시트와 다시 맞춰 봐야 함, loading = 받는 중, at = 마지막으로 맞춘 때.
     시트와 맞춰 본 뒤(ready)에만 저장·넣기 버튼이 켜져서, 옛 내용을 보고 고치거나 두 번 넣지 않아요. */
  var LS_KEEP = 'dash.admin.keep.v1.', AGE = 60 * 1000, epoch = 0, lastView = '', entered = false;
  var H = { data: null, busy: '', err: '' };   // 올리기 기록
  var Q = { data: null, busy: '', err: '', pick: {} };   // 폴리오에 들어온 추가저축 입금
  var SC;   // 화면 이름 → { box, action, args, take, what }
  function boxes() {
    return SC || (SC = {
      ledger: { box: L, action: 'ledgerList', take: takeLedger, what: '가계부 내역을' },
      vals: { box: V, action: 'vals', take: takeVals, what: '평가액을' },
      settle: { box: T, action: 'settle', take: takeSettle, what: '정산을' },
      fixed: { box: F, action: 'fixedList', args: function () { return F.picked ? { month: F.month } : {}; }, take: takeFixed, what: '고정 내역을' },
      accounts: { box: A, action: 'accounts', take: takeAccounts, what: '계좌를' },
      cats: { box: K, action: 'cats', take: takeCats, what: '분류를' },
      plans: { box: P, action: 'plans', take: takePlans, what: '회비·부채를' },
      deps: { box: Q, action: 'deposits', take: function (d) { Q.data = d; }, what: '추가저축 입금을' },
      history: { box: H, action: 'history', take: function (d) { H.data = d; }, what: '기록을' },
      admin: { box: Y, action: 'year', take: takeYear, what: '조회 연도를' }   // 설정 화면의 조회 연도
    });
  }
  function ready(o) { return !!(o.data && !o.old && !o.loading && !o.busy); }
  function off(o) { return ready(o) ? '' : ' disabled'; }
  function rawOf(d) { return JSON.stringify(d, function (k, v) { return this === d && ['done', 'count', 'skipped', 'saved'].indexOf(k) >= 0 ? undefined : v; }); }
  function keep(k) {   // 다음에 앱을 열 때 바로 보이게 이 PC에 남겨 둠
    var o = boxes()[k].box, c = host.conf();
    if (!isAdmin() || !c || (k === 'fixed' && F.picked)) return;
    try { localStorage.setItem(LS_KEEP + k, JSON.stringify({ u: c.url, at: o.at, raw: o.raw })); }
    catch (e) { localStorage.removeItem(LS_KEEP + k); }
  }
  function restore() {
    var c = host.conf();
    if (!isAdmin() || !c) return;
    Object.keys(boxes()).forEach(function (k) {
      var o = SC[k].box, x;
      try {
        x = JSON.parse(localStorage.getItem(LS_KEEP + k) || 'null');
        if (!x) return;
        if (x.u !== c.url) throw new Error('다른 시트');
        SC[k].take(JSON.parse(x.raw)); o.raw = x.raw; o.at = x.at; o.old = true; o.kept = true;
      } catch (e) { o.data = null; localStorage.removeItem(LS_KEEP + k); }
    });
  }
  function drop(o) { o.data = null; o.raw = ''; o.at = 0; o.old = false; o.moved = ''; o.ver = (o.ver || 0) + 1; }
  function wipe(why) {   // 관리자 키나 연결을 지우면 받아 둔 내용도 모두 지움. 오던 응답도 버림
    epoch++;
    Object.keys(boxes()).forEach(function (k) {
      var o = SC[k].box; drop(o); o.loading = false; o.held = null; o.loadErr = why || ''; o.picked = false;
      if (o.edit) o.edit = {}; if (o.del) o.del = {};
      localStorage.removeItem(LS_KEEP + k);
    });
    L.rows = []; A.form = null; K.form = null; P.form = null; T.done = null; F.done = null;
    Q.pick = {}; C.step = ''; C.fx = ''; C.ok = {}; localStorage.removeItem(LS_CLOSE);
  }
  // 화면에 새 내용을 담음 (받아 온 것, 또는 저장하고 돌려받은 것)
  function put(k, d) {
    var o = boxes()[k].box;
    o.req = (o.req || 0) + 1; o.ver = (o.ver || 0) + 1; o.loading = false; o.held = null; o.loadErr = '';
    SC[k].take(d); o.raw = rawOf(d); o.at = Date.now(); o.old = false; o.kept = false; keep(k);
    if (k === 'deps') depsIn(d);
  }
  function pull(k) {
    var s = boxes()[k], o = s.box, ep = epoch, ver = o.ver, req = o.req = (o.req || 0) + 1;
    var mine = function () { return ep === epoch && req === o.req; };
    o.loading = true; o.held = null; o.loadErr = '';
    api(s.action, s.args ? s.args() : {}).then(function (d) {
      if (!mine()) return;
      if (ver !== o.ver) { pull(k); return; }   // 받는 사이에 저장한 게 있으면 그 전 내용일 수 있어 다시 받음
      if (o.data && o.raw === rawOf(d)) { o.loading = false; o.old = false; o.kept = false; o.at = Date.now(); keep(k); sync(k); paint(); prefetch(); return; }
      o.held = d; settleIn(k, mine, ver);
    }).catch(function (e) {
      if (!mine()) { if (ep !== epoch && host) host.render(); return; }
      o.loading = false; o.loadErr = e.message === '모르는 요청이에요' ? '이 화면을 쓰려면 시트의 관리_API 스크립트를 새 판으로 바꾸고 새 버전으로 배포해 주세요.' : s.what + ' 받지 못했어요 (' + e.message + ')'; if (o.data) sync(k); else if (shown(k)) host.render(); paint(); prefetch();
    });
  }
  // 적는 중이거나 목록을 펼친 중이면 잠깐 기다렸다가 새 내용으로 바꿈
  function settleIn(k, mine, ver) {
    var o = SC[k].box, d = o.held;
    if (!mine() || !d) return;
    if (ver !== o.ver) { pull(k); return; }
    var asked = k === 'fixed' && o.data && F.month !== o.data.month;   // 직접 달을 바꾼 것이면 기다리지 않음
    if (shown(k) && o.data && !asked && !quiet()) { setTimeout(function () { settleIn(k, mine, ver); }, 300); return; }
    if (!shown(k)) { put(k, d); paint(); }
    else {
      var back = grab();
      put(k, d); host.render(); back();
    }
    prefetch();
  }
  function need(k) {
    var o = boxes()[k].box;
    if (entered) { entered = false; o.loadErr = ''; o.moved = ''; if (Date.now() - (o.at || 0) > AGE) o.old = true; }
    if ((!o.data || o.old) && !o.loading && !o.busy && !o.loadErr) pull(k);
  }
  // 저장한 뒤: 다른 화면에 받아 둔 내용은 보여 주되, 시트와 다시 맞춰 보기 전에는 저장을 막음
  var preT = null;
  function stale(list) {
    if (list.indexOf(P) < 0 && !P.busy) list = list.concat(P);   // 회비·부채 화면은 기록, 고정 내역, 계좌, 연결을 모두 함께 보여 줌
    if (list.indexOf(Q) < 0 && !Q.busy) list = list.concat(Q);   // 가계부가 바뀌면 물어볼 입금도 달라짐
    list.forEach(function (o) { o.old = true; o.ver = (o.ver || 0) + 1; o.loadErr = ''; });
    clearTimeout(preT); preT = setTimeout(prefetch, 1200);
  }
  // 메뉴를 누르기 전에 미리 받아 둠 (한 번에 세 개까지). 고정 내역에서 다른 달을 골라 둔 때는 시트를 잠깐 바꿔 읽어야 해서 미리 받지 않음
  function prefetch() {
    if (!on() || document.visibilityState === 'hidden') return;
    var ks = Object.keys(boxes()), n = ks.filter(function (k) { return SC[k].box.loading; }).length;
    ks.forEach(function (k) {
      var o = SC[k].box;
      if (n >= 3 || o.loading || o.busy || o.loadErr || (o.data && !o.old) || (k === 'fixed' && F.picked && !inClose())) return;   // 월 마감에서는 마감하는 달로 다시 받음
      n++; pull(k); sync(k);
    });
  }
  function shown(k) { return lastView === k && !!document.querySelector('#app [data-sync="mark"]'); }
  // 내용이 그대로면 표는 두고 확인 표시와 버튼만 바꿈 (적던 글자나 펼친 목록이 사라지지 않게)
  function sync(k) {
    if (!shown(k)) return;
    var t = document.createElement('div'); t.innerHTML = view(inClose() ? 'close' : k);
    var now = {}; Array.prototype.forEach.call(t.querySelectorAll('[data-sync]'), function (el) { now[el.getAttribute('data-sync')] = el; });
    Array.prototype.forEach.call(document.querySelectorAll('#app [data-sync]'), function (el) { var x = now[el.getAttribute('data-sync')]; if (x && x.outerHTML !== el.outerHTML) el.replaceWith(x); });
  }
  function clock(t) { var d = new Date(t), z = function (n) { return (n < 10 ? '0' : '') + n; }; return (new Date().toDateString() === d.toDateString() ? '' : (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ') + z(d.getHours()) + ':' + z(d.getMinutes()); }
  function mark(k) {
    var o = boxes()[k].box, btn = '<button class="linkbtn" data-adm="again" data-k="' + k + '">시트에서 다시 읽기</button>';
    var t = o.loadErr ? '<span class="tiny warn">' + esc(o.loadErr) + ' ' + clock(o.at) + '에 받은 내용이라 저장은 막아 뒀어요.</span> ' + btn
      : ready(o) ? '<span>' + clock(o.at) + '에 시트와 맞췄어요</span> ' + btn
      : o.busy ? '<span>시트에 쓰는 중이에요…</span>' : '<span>' + clock(o.at) + '에 받은 내용이에요. 시트의 새 내용을 확인하는 중이에요…</span>';
    return '<div data-sync="mark"><p class="note" style="margin:0" role="status">' + t + '</p>' + banner(o.moved) + '</div>';
  }
  function movedMsg(n) { return n ? '그사이 시트에서 바뀐 ' + n + '줄은 새 내용으로 바꿨어요. 그 줄에 고치던 것은 다시 적어 주세요.' : ''; }
  // 고치던 줄 중 시트의 원래 값이 달라진 줄만 버리고 나머지는 이어서 고칠 수 있게 둠
  function rebase(o, before, after) {
    var n = 0, keys = {};
    [o.edit, o.del].forEach(function (m) { Object.keys(m || {}).forEach(function (k) { keys[k] = true; }); });
    Object.keys(keys).forEach(function (k) {
      if (before[k] === undefined && after[k] === undefined) return;   // 새 줄
      if (before[k] === after[k]) return;
      if (o.edit) delete o.edit[k]; if (o.del) delete o.del[k]; n++;
    });
    o.moved = movedMsg(n);
  }
  function byKey(list, key, val) { var m = {}; (list || []).forEach(function (x) { m[key(x)] = JSON.stringify(val(x)); }); return m; }

  var lastIn = 0, lastPt = 0, composing = false;
  document.addEventListener('input', function () { lastIn = Date.now(); });
  document.addEventListener('compositionstart', function () { composing = true; });
  document.addEventListener('compositionend', function () { composing = false; });
  document.addEventListener('pointerdown', function () { lastPt = Date.now(); });
  document.addEventListener('focusin', function () { lastPt = Date.now(); });
  function quiet() {
    var a = document.activeElement, t = Date.now();
    return !(composing && a && a.tagName === 'INPUT') && t - lastIn > 1200 && t - lastPt > (a && a.tagName === 'SELECT' ? 6000 : 500);
  }
  // 다시 그리기 전에 적던 글자를 담아 두고, 그린 뒤 그 칸으로 돌아감
  function grab() {
    var a = document.activeElement, at = null, st = null, url = (document.getElementById('folio-url') || {}).value, key = (document.getElementById('adm-key') || {}).value;
    if (a && a.matches && a.matches('#app input, #app select')) {
      at = ['id', 'data-adm', 'data-k', 'data-f'].map(function (n) { return [n, a.getAttribute(n)]; });
      try { st = a.selectionStart; } catch (e) { /* 체크박스 등 */ }
      if (a.hasAttribute('data-adm') && a.tagName === 'INPUT' && a.type !== 'checkbox' && a.value !== a.defaultValue) change(a);
    }
    return function () {
      var u = document.getElementById('folio-url'); if (u && url) u.value = url;
      var kEl = document.getElementById('adm-key'); if (kEl && key != null) kEl.value = key;
      if (!at) return;
      var el = Array.prototype.filter.call(document.querySelectorAll('#app input, #app select'), function (x) { return at.every(function (p) { return x.getAttribute(p[0]) === p[1]; }); })[0];
      if (!el) return;
      el.focus({ preventScroll: true }); lastPt = 0;
      try { if (st != null) el.setSelectionRange(st, st); } catch (e) { /* 글자 칸이 아님 */ }
    };
  }
  document.addEventListener('visibilitychange', function () {   // 시트를 고치고 돌아왔을 때 보던 화면을 다시 맞춤
    if (document.visibilityState === 'visible' && on() && inClose()) cFresh();
    var o = document.visibilityState === 'visible' && on() && boxes()[lastView] && SC[lastView].box;
    if (!o || !shown(lastView) || o.busy || o.loading || Date.now() - (o.at || 0) < AGE) return;
    o.old = true; pull(lastView); sync(lastView);
  });
  window.addEventListener('storage', function (e) { if (e.key === LS_ADM && !e.newValue && conf) { conf = null; wipe(); host.render(); } });   // 다른 창에서 키를 지웠을 때

  /* ---------- CSV 읽기 ---------- */
  var COLS = ['날짜', '입금/출금', '입력자', '주체', '카테고리', '지불 방식', '메모', '금액'];
  function decode(buf) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (e) { try { return new TextDecoder('euc-kr').decode(buf); } catch (x) { return new TextDecoder('utf-8').decode(buf); } }
  }
  function parseCsv(text) {
    text = text.replace(/^\uFEFF/, '');
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); cell = ''; rows.push(row); row = [];
      } else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    rows = rows.filter(function (r) { return r.some(function (c) { return String(c).trim() !== ''; }); });
    if (!rows.length) return [];
    var head = rows[0].map(function (c) { return String(c).trim(); });
    var idx = COLS.map(function (c) { return head.indexOf(c); });
    var hasHead = idx.filter(function (i) { return i >= 0; }).length >= 4;
    if (hasHead) rows = rows.slice(1); else idx = [0, 1, 2, 3, 4, 5, 6, 7];
    return rows.map(function (r) { return idx.map(function (i) { return i >= 0 && r[i] != null ? String(r[i]).trim() : ''; }); });
  }
  function readFile(file) {
    if (!file) return;
    if (!/\.(csv|txt)$/i.test(file.name)) { S.err = 'CSV 파일을 골라 주세요 (' + file.name + ')'; host.render(); return; }
    S.err = ''; S.busy = '파일을 읽고 시트에서 변환하는 중이에요…'; host.render();
    file.arrayBuffer().then(function (buf) {
      var rows = parseCsv(decode(buf));
      if (!rows.length) throw new Error('파일에서 내역을 찾지 못했어요');
      return api('preview', { file: file.name, rows: rows });
    }).then(function (d) {
      S.pv = d; S.edits = {}; S.skip = {}; S.take = {}; S.skipFixed = {}; S.filter = 'all'; S.step = 'preview'; mReset(); cSkipFixed(); stale([F]);
    }).catch(function (e) { S.err = e.message; })
      .then(function () { S.busy = ''; host.render(); });
  }

  /* ---------- 미리보기 계산 ---------- */
  function ed(r, f) { var k = r + ':' + f; return S.edits[k]; }
  // 고친 값은 앱 내역 줄에만 씀: 고정 내역·못 읽은 줄은 행 번호가 다른 표 기준이라 같은 번호의 앱 줄과 섞이면 안 됨
  function val(o, f) { var e = o.kind === 'app' || o.kind === 'dup' ? ed(o.r, f) : null; return e != null ? e : o[f]; }
  function fixedNow(o) {   // 확인 필요 줄을 화면에서 고쳤는지
    if (!o.flag) return true;
    if (o.flag === '분류 확인') return !!(ed(o.r, 'c') && val(o, 'c') !== '미분류');
    if (o.flag === '결제수단 확인') return !!ed(o.r, 'p');
    if (o.flag === '회비 고르기') return !!ed(o.r, 'l');
    return false;
  }
  function rowState(o) {
    if (o.kind === 'manual') {
      var du = mDup(o);
      if (du && !o.force) return { k: 'skip', label: '건너뜀', why: du + ' 따로 쓴 내역이면 왼쪽 칸을 체크해 주세요' };
      return { k: 'ok', label: '직접 추가', why: du ? '이미 있는 내역이지만 넣기로 했어요' : mNoAcct(o) ? '계좌를 몰라 회비 환급 줄은 못 만들어요' : '' };
    }
    if (o.kind === 'mrefund') return { k: 'auto', label: '자동 추가', why: '회비 사용 → 자동 환급' };
    if (o.kind === 'bad') return { k: 'skip', label: '건너뜀', why: '날짜나 금액을 못 읽었어요' };
    if (o.kind === 'excl') return { k: 'skip', label: '건너뜀', why: '넣지 않는 카테고리예요 (회비 환급 등)' };
    if (o.kind === 'refund') return { k: 'auto', label: '자동 추가', why: '회비 사용 → 자동 환급' };
    if (o.kind === 'fixed') return S.skipFixed[o.r] ? { k: 'skip', label: '뺌', why: '고정 내역 (이번엔 빼기)' } : { k: 'auto', label: '고정 내역', why: '고정 내역에서 추가' };
    if (o.kind === 'dup') return S.take[o.r] ? (o.flag && !fixedNow(o) ? { k: 'flag', label: '확인 필요', why: flagWhy(o) } : { k: 'ok', label: '넣을 줄', why: '이미 있는 내역이지만 넣기로 했어요' }) : { k: 'skip', label: '건너뜀', why: '가계부 기록에 이미 있어요' };
    if (S.skip[o.r]) return { k: 'skip', label: '뺌', why: '이번엔 넣지 않기' };
    if (o.flag && !fixedNow(o)) return { k: 'flag', label: '확인 필요', why: flagWhy(o) };
    if (o.flag) return { k: 'ok', label: '고침', why: '고친 값으로 넣어요' };
    return { k: 'ok', label: '넣을 줄', why: o.same ? '파일 안에 같은 내역이 또 있어요' : '' };
  }
  function flagWhy(o) {
    if (o.flag === '분류 확인') return "앱 카테고리 '" + (o.s || '?') + "'가 연결 안 됐어요. 대분류를 골라 주세요";
    if (o.flag === '결제수단 확인') return "지불 방식이 연결 안 됐어요. 결제수단을 골라 주세요";
    if (o.flag === '회비 고르기') return '어느 회비에서 쓴 건지 골라 주세요';
    return o.flag;
  }
  function allRows() {
    var p = S.pv; if (!p) return [];
    var bad = (p.bad || []).map(function (b) {
      return { r: b.r, kind: 'bad', d: b.raw[0], t: b.raw[1], c: b.raw[4], s: '', n: b.raw[6] || b.raw[4], a: b.raw[7], p: b.raw[5], o: '', i: '', l: '', m: '' };
    });
    var app = p.rows.concat(bad).sort(function (x, y) { return (x.d || '') < (y.d || '') ? -1 : (x.d || '') > (y.d || '') ? 1 : x.r - y.r; });
    return M.rows.concat(app, mRefunds(), p.refunds || [], p.fixed || []);
  }
  function counts(rows) {
    var c = { all: rows.length, ok: 0, flag: 0, auto: 0, skip: 0 };
    rows.forEach(function (o) { c[rowState(o).k]++; });
    return c;
  }

  /* ---------- 화면: 왼쪽 메뉴 ---------- */
  var MENU = [
    ['home', '대시보드'], ['add', '사용내역 입력'], ['close', '월 마감'], ['history', '올리기 기록'],
    ['ledger', '가계부 내역'], ['vals', '월말 평가액'], ['settle', '정산'], ['fixed', '고정 내역'], ['accounts', '계좌·자산'], ['cats', '분류·예산·결제수단'], ['plans', '회비·부채·원금'],
    ['admin', '설정']
  ];
  var DASH = [['home', '한눈에'], ['flow', '소비 분석'], ['wealth', '자산·투자'], ['split', '정산·회비']];
  function side(route) {
    var inDash = DASH.some(function (d) { return d[0] === route; });
    var adm = isAdmin();
    var items = MENU.filter(function (m) { return adm || m[0] === 'home' || m[0] === 'add'; }).map(function (m) {
      if (!m[0]) return '<div class="side-item off" aria-disabled="true"><span>' + esc(m[1]) + '</span><span class="badge">' + esc(m[2]) + '</span></div>';
      var cur = m[0] === 'home' ? inDash : m[0] === route || (m[0] === 'close' && route === 'upload');   // 올리기 화면은 메뉴 없이 월 마감과 대시보드에서 열림
      var sub = m[0] === 'home' && inDash ? '<div class="side-sub">' + DASH.map(function (d) {
        return '<a href="#' + d[0] + '"' + (d[0] === route ? ' aria-current="page"' : '') + '>' + esc(d[1]) + '</a>';
      }).join('') + '</div>' : '';
      return '<a class="side-item" href="#' + m[0] + '"' + (cur ? ' aria-current="page"' : '') + '><span>' + esc(m[1]) + '</span></a>' + sub;
    }).join('');
    return '<div class="brand"><img src="icons/icon-192.png?v=3" alt=""><div><b>뿡이네 한눈에</b><span>' + (adm ? '관리자 · 우석' : 'PC 보기') + '</span></div></div>' +
      '<nav class="side-nav" aria-label="메뉴">' + items + '</nav>' +
      '<p class="side-foot">' + (adm ? '휴대폰에서는 보기와 사용내역 입력만 돼요. 올리기·설정 메뉴는 관리자 키가 있는 PC에서만 보여요.' : '넓은 화면용 대시보드예요. 휴대폰에서는 지금 화면 그대로 보여요.') + '</p>';
  }

  /* ---------- 화면: 가계부 올리기 ---------- */
  function steps(n) {
    var names = ['파일 올리기', '미리보기·확인', '시트에 입력'];
    return '<ol class="steps">' + names.map(function (t, i) {
      var st = i + 1 < n ? 'done' : i + 1 === n ? 'now' : '';
      return '<li class="' + st + '"><span class="num">' + (i + 1 < n ? '✓' : i + 1) + '</span>' + esc(t) + '</li>';
    }).join('') + '</ol>';
  }
  function head(title, sub, n) {
    if (inClose()) return title === '월 마감' ? '' : '<div><h2>' + esc(title) + '</h2><p class="adm-sub">' + esc(sub) + '</p></div>';   // 월 마감 안에 들어간 화면은 작은 제목만
    return '<header class="adm-head"><div><h1>' + esc(title) + '</h1><p class="adm-sub">' + esc(sub) + '</p></div>' + (n ? steps(n) : '') + '</header>';
  }
  function viewUpload() {
    if (S.step === 'preview' && S.pv) return viewPreview();
    return head('가계부 올리기', '가계부 앱에서 내보낸 CSV를 올리면, 시트에 넣기 전에 바뀔 줄을 먼저 보여 줘요.', 1) +
      (S.err ? '<div class="banner" role="alert">' + esc(S.err) + '</div>' : '') +
      '<label class="drop' + (S.busy ? ' busy' : '') + '" id="adm-drop">' +
      '<input type="file" accept=".csv,text/csv" data-adm="file" hidden' + (S.busy ? ' disabled' : '') + '>' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M4 20h16"/></svg>' +
      (S.busy ? '<b>' + esc(S.busy) + '</b>' : '<b>CSV 파일을 여기로 끌어 놓거나 눌러서 골라 주세요</b><span>가계부 앱 › 내보내기에서 받은 파일 (날짜, 입금/출금, 입력자, 주체, 카테고리, 지불 방식, 메모, 금액)</span>') +
      '</label>' +
      '<section class="card filecard"><div><b>파일 없이 몇 건만 넣을 때</b><span>빠진 내역을 직접 적어서 가계부 기록에 넣어요. 파일을 올린 뒤 미리보기에서도 추가할 수 있어요.</span></div><button class="btn ghost sm" data-adm="mstart"' + (S.busy ? ' disabled' : '') + '>직접 추가</button></section>' +
      '<p class="note">올리면 시트의 \'앱 가져오기\' 탭에 붙여 넣고 변환 결과를 읽어 와요. 그 탭에 붙여 둔 내용이 있었다면 이 파일로 바뀌어요. 입력 버튼을 누르기 전에는 가계부 기록이 바뀌지 않아요.</p>';
  }
  function sel(r, f, list, cur, ph) {
    return '<select class="cell-sel" data-adm="edit" data-r="' + r + '" data-f="' + f + '"><option value="">' + esc(ph) + '</option>' +
      list.map(function (x) { return '<option' + (x === cur ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select>';
  }
  // 사용내역 입력으로 적은 날짜와 파일의 날짜가 겹치면, 내용이 조금만 달라도 두 번 들어갈 수 있음
  function typedWarn(ds) {
    var n = ds.length ? (L.rows || []).filter(function (x) { return /^w-/.test(x.b) && x.m !== '자동 환급' && x.d >= ds[0] && x.d <= ds[ds.length - 1]; }).length : 0;
    return n ? '<div class="banner" role="status">이 파일과 같은 기간에 사용내역 입력으로 적은 내역이 ' + n + '건 있어요. 내용이나 금액이 조금이라도 다르면 두 번 들어가니, 겹치는 줄은 빼고 넣어 주세요.</div>' : '';
  }
  function viewPreview() {
    var p = S.pv, op = p.options || {}, rows = allRows(), c = counts(rows);
    var ds = p.rows.map(function (o) { return o.d; }).filter(Boolean).sort();
    var range = ds.length ? Number(ds[0].slice(5, 7)) + '월 ' + Number(ds[0].slice(8)) + '일 ~ ' + Number(ds[ds.length - 1].slice(5, 7)) + '월 ' + Number(ds[ds.length - 1].slice(8)) + '일' : '';
    var total = c.ok + c.auto;
    var tile = function (k, label, n, sub) {
      return '<button class="tile' + (k === 'flag' && n ? ' warn' : '') + '" data-adm="filter" data-k="' + k + '" aria-pressed="' + (S.filter === k) + '"><span>' + esc(label) + '</span><b>' + comma(n) + '줄</b><small>' + esc(sub) + '</small></button>';
    };
    var autoSub = '회비 환급 ' + ((p.refunds || []).length + mRefunds().length) + ' · 고정 내역 ' + (p.fixed || []).length;
    var tiles = '<div class="tiles">' +
      tile('ok', '넣을 줄', c.ok, '가계부 기록 ' + comma(p.ledgerNext) + '행부터') +
      tile('flag', '확인 필요', c.flag, c.flag ? '고쳐야 입력할 수 있어요' : '모두 확인했어요') +
      tile('auto', '자동 추가', c.auto, autoSub) +
      tile('skip', '건너뜀', c.skip, '이미 있는 내역 · 못 읽은 줄') + '</div>';
    var chipsList = [['all', '전체', c.all], ['flag', '확인 필요', c.flag], ['ok', '넣을 줄', c.ok], ['auto', '자동 추가', c.auto], ['skip', '건너뜀', c.skip]];
    var chips = '<div class="adm-bar"><div class="chips">' + chipsList.map(function (x) {
      return '<button class="chip" data-adm="filter" data-k="' + x[0] + '" aria-pressed="' + (S.filter === x[0]) + '">' + esc(x[1]) + ' ' + comma(x[2]) + '</button>';
    }).join('') + '</div><span class="note">고친 값은 시트 \'앱 가져오기\' 탭 변환 결과에 그대로 적혀요.</span></div>';

    var shown = rows.filter(function (o) { return S.filter === 'all' || rowState(o).k === S.filter; });
    var body = shown.map(function (o) {
      var st = rowState(o), cls = 'st-' + st.k;
      var box = '';
      if (o.kind === 'app') box = '<input type="checkbox" data-adm="skip" data-r="' + o.r + '"' + (S.skip[o.r] ? '' : ' checked') + ' aria-label="이 줄 넣기">';
      else if (o.kind === 'dup') box = '<input type="checkbox" data-adm="take" data-r="' + o.r + '"' + (S.take[o.r] ? ' checked' : '') + ' aria-label="그래도 넣기">';
      else if (o.kind === 'fixed') box = '<input type="checkbox" data-adm="skipFixed" data-r="' + o.r + '"' + (S.skipFixed[o.r] ? '' : ' checked') + ' aria-label="고정 내역 넣기">';
      else if (o.kind === 'manual' && mDup(o)) box = '<input type="checkbox" data-adm="mforce" data-k="' + o.k + '"' + (o.force ? ' checked' : '') + ' aria-label="그래도 넣기">';
      var editable = (o.kind === 'app' || (o.kind === 'dup' && S.take[o.r])) && o.flag;
      var cCell = esc(val(o, 'c')), sCell = esc(val(o, 's')), payCell = esc(o.kind === 'manual' || o.kind === 'mrefund' ? [o.p, o.o, o.i].filter(Boolean).join(' → ') : o.t === '수입' ? (o.i || '') : (o.p || o.o || '')), lCell = esc(val(o, 'l'));
      if (editable && o.flag === '분류 확인') {
        var list = ((op.cats || {})[o.t] || []);
        var curC = ed(o.r, 'c') || '';
        var subs = (list.filter(function (x) { return x.name === curC; })[0] || { subs: [] }).subs;
        cCell = sel(o.r, 'c', list.map(function (x) { return x.name; }), curC, '대분류 고르기');
        sCell = curC ? sel(o.r, 's', subs.length ? subs : [o.s], ed(o.r, 's') || '', '소분류') : '';
      }
      if (editable && o.flag === '결제수단 확인') payCell = sel(o.r, 'p', op.pay || [], ed(o.r, 'p') || '', '결제수단 고르기');
      if (editable && o.flag === '회비 고르기') lCell = sel(o.r, 'l', op.dues || [], ed(o.r, 'l') || '', '회비 고르기');
      var strike = st.k === 'skip' ? ' class="strike"' : '';
      var tc = o.t === '수입' ? 'inc' : o.t === '지출' ? 'exp' : '';
      return '<tr class="' + cls + '"><td class="ck">' + box + '</td><td><span class="pill ' + cls + '">' + esc(st.label) + '</span></td>' +
        '<td' + strike + '>' + esc(String(o.d || '').slice(5)) + '</td><td class="' + tc + '">' + esc(o.t) + '</td>' +
        '<td' + strike + '>' + cCell + '</td><td' + strike + '>' + sCell + '</td><td' + strike + '>' + esc(o.n) + '</td>' +
        '<td class="num"' + (st.k === 'skip' ? ' style="text-decoration:line-through;color:#9CA3AF"' : '') + '>' + (o.a === '' || o.a == null ? '' : comma(o.a)) + '</td>' +
        '<td' + strike + '>' + payCell + '</td><td>' + lCell + '</td><td class="why ' + cls + '">' + (o.kind === 'manual' ? '<span class="mbtns"><button class="btn ghost sm" data-adm="medit" data-k="' + o.k + '">고치기</button><button class="btn ghost sm" data-adm="mdel" data-k="' + o.k + '">빼기</button></span>' + esc([o.m, st.why].filter(Boolean).join(' · ')) : esc(st.why)) + '</td></tr>';
    }).join('');
    var table = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="ck"></th><th>상태</th><th>날짜</th><th>구분</th><th>분류</th><th>소분류</th><th>내용</th><th class="num">금액</th><th>결제수단·계좌</th><th>연결</th><th>메모</th></tr></thead><tbody>' +
      (body || '<tr><td colspan="11" class="empty">' + (p.manual ? '위 칸에 적고 \'목록에 추가\'를 누르면 여기에 모여요' : '이 조건에 맞는 줄이 없어요') + '</td></tr>') + '</tbody></table></div>';

    var draft = mDraft();
    var canGo = c.flag === 0 && total > 0 && !S.busy && !draft;
    var msg = draft ? '적고 있는 줄을 목록에 추가하거나 비워 주세요' : c.flag ? '확인 필요 ' + c.flag + '줄을 고치면 입력할 수 있어요' : total ? '준비됐어요. ' + comma(total) + '줄을 넣을게요' : '넣을 줄이 없어요';
    var foot = '<div class="adm-foot" id="ufoot"><div><b>' + esc(msg) + '</b><span>입력하면 ' + comma(total) + '줄(넣을 줄 ' + c.ok + ' + 자동 추가 ' + c.auto + ')이 가계부 기록에 들어가요. 이 묶음은 나중에 통째로 되돌릴 수 있어요.' +
      (p.noAcct ? ' 회비 ' + p.noAcct + '건은 계좌를 몰라 환급 줄을 못 만들어요.' : '') + '</span></div>' +
      '<div class="foot-btns"><button class="btn ghost sm" data-adm="cancel"' + (S.busy ? ' disabled' : '') + '>취소</button>' +
      '<button class="btn sm" data-adm="insert"' + (canGo ? '' : ' disabled') + '>' + (S.busy ? '넣는 중…' : comma(total) + '줄 입력') + '</button></div></div>';

    if (p.manual) return head('직접 추가', '파일 없이 빠진 내역을 적어서 가계부 기록에 넣어요.', 0) +
      (S.err ? '<div class="banner" role="alert">' + esc(S.err) + '</div>' : '') + mCard() + table + foot + '<div style="height:80px"></div>';
    return head('가계부 올리기', '가계부 앱에서 내보낸 CSV를 올리면, 시트에 넣기 전에 바뀔 줄을 먼저 보여 줘요.', 2) +
      '<section class="card filecard"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 13h6M9 17h6"/></svg>' +
      '<div><b>' + esc(p.file) + '</b><span>' + comma(p.total) + '줄 · ' + esc(range) + '</span></div><button class="btn ghost sm" data-adm="cancel">다른 파일 올리기</button></section>' +
      (S.err ? '<div class="banner" role="alert">' + esc(S.err) + '</div>' : '') +
      typedWarn(ds) + tiles + mCard() + chips + table + foot + '<div style="height:80px"></div>';
  }

  /* ---------- 직접 추가: 파일에서 빠진 몇 건 ---------- */
  // rows = 목록에 모은 줄, base = 시트에서 읽은 고를 값·이미 있는 내역·회비 계좌
  var M = { rows: [], open: false, form: null, base: null, have: {}, busy: false, err: '', formErr: '', seq: 0 };
  function mReset() { M.rows = []; M.open = false; M.form = null; M.base = null; M.have = {}; M.err = ''; M.formErr = ''; }
  function mKey(o) { return o.d + '|' + o.t + '|' + Number(o.a) + '|' + String(o.n).trim(); }
  function mDup(o) {
    var k = mKey(o), p = S.pv || {};
    if (M.have[k]) return '가계부 기록에 이미 있어요.';
    var same = function (x) { return mKey(x) === k && rowState(x).k !== 'skip'; };
    if ((p.rows || []).some(same)) return '올린 파일에 이미 있어요.';
    if ((p.fixed || []).some(same)) return '고정 내역에 이미 있어요.';
    return '';
  }
  // 회비로 쓴 지출의 환급 이체: 스크립트 admRefunds_ 와 같은 규칙 (여기서는 미리 보여 주기만 해요)
  function mRef(o) {
    var b = M.base; if (!b || o.t !== '지출' || !o.l || !(o.l in b.keep)) return null;
    return { from: b.keep[o.l], to: o.o || b.pay[o.p] || '' };
  }
  function mNoAcct(o) { var r = mRef(o); return !!(r && (!r.from || !r.to)); }
  function mRefunds() {
    var out = [];
    M.rows.forEach(function (o) {
      var r = mRef(o);
      if (!r || !r.from || !r.to || r.from === r.to || rowState(o).k === 'skip') return;
      out.push({ kind: 'mrefund', d: o.d, t: '이체', c: '', s: '', n: o.l + ' 환급 (' + o.n + ')', a: o.a, p: '', o: r.from, i: r.to, l: o.l, m: '' });
    });
    return out;
  }
  function mBlank(d, p) { return { k: '', d: d, t: '지출', c: '', s: '', n: '', a: '', p: p || '', o: '', i: '', l: '', m: '' }; }
  function mToday() { var n = new Date(), z = function (x) { return (x < 10 ? '0' : '') + x; }; return n.getFullYear() + '-' + z(n.getMonth() + 1) + '-' + z(n.getDate()); }
  function mDraft() { var f = M.open && M.form; return !!(f && (f.k || String(f.n).trim() || String(f.a).trim())); }
  function mProblem(o) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(o.d)) return '날짜를 골라 주세요';
    if (!numIn(o.a)) return '금액을 적어 주세요';
    if (!String(o.n).trim() && !o.s) return '내용을 적어 주세요';
    if ((o.t === '지출' || o.t === '수입') && !o.c) return '대분류를 골라 주세요';
    if (o.t === '지출' && !o.p && !o.o) return '결제수단이나 출금 계좌를 골라 주세요';
    if ((o.t === '저축/투자' || o.t === '이체') && !o.o) return '출금 계좌를 골라 주세요';
    if ((o.t === '수입' || o.t === '저축/투자' || o.t === '이체') && !o.i) return '입금 계좌를 골라 주세요';
    if (o.t === '부채상환' && !o.l) return '연결에서 갚는 부채를 골라 주세요';
    return '';
  }
  function mOpen() {
    M.open = true; M.err = ''; M.formErr = '';
    if (!M.form) {
      var ds = ((S.pv && S.pv.rows) || []).map(function (o) { return o.d; }).filter(Boolean).sort();
      M.form = mBlank(ds.length ? ds[ds.length - 1] : mToday());
    }
    if (M.base || M.busy) { host.render(); return; }
    var pv = S.pv; M.busy = true; host.render();
    api('manualOpen').then(function (d) {
      if (S.pv !== pv) return;
      M.base = d; M.have = {}; d.have.forEach(function (k) { M.have[k] = true; });
      if (pv.manual) pv.ledgerNext = d.ledgerNext;
    }).catch(function (e) {
      if (S.pv !== pv) return;
      M.err = e.message === '모르는 요청이에요' ? '직접 추가를 쓰려면 시트의 관리_API 스크립트를 새 판으로 바꾸고 새 버전으로 배포해 주세요. 파일 올리기는 지금 그대로 쓸 수 있어요.' : '시트에서 고를 값을 받지 못했어요 (' + e.message + ')';
    }).then(function () { M.busy = false; host.render(); });
  }
  function mSel(f, list, ph) {
    var cur = M.form[f] || '', opts = list.slice(); if (cur && opts.indexOf(cur) < 0) opts.unshift(cur);
    return '<select class="cell-sel plain" data-adm="min" data-f="' + f + '">' + (ph === null ? '' : '<option value="">' + esc(ph) + '</option>') +
      opts.map(function (v) { return '<option' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('') + '</select>';
  }
  function mIn(f, ph, type) {
    return '<input class="cell-in' + (f === 'a' ? ' num' : '') + '" type="' + (type || 'text') + '" data-adm="min" data-f="' + f + '" value="' + esc(M.form[f]) + '" placeholder="' + esc(ph) + '"' + (f === 'a' ? ' inputmode="numeric"' : '') + ' autocomplete="off">';
  }
  function mCard() {
    if (!M.open) return '<section class="card filecard"><div><b>파일에 빠진 내역이 있나요?</b><span>직접 적어서 이 파일과 한 묶음으로 넣을 수 있어요.</span></div><button class="btn ghost sm" data-adm="mopen"' + (S.busy ? ' disabled' : '') + '>직접 추가</button></section>';
    var top = '<div class="row"><h2>직접 추가</h2>' + (S.pv.manual ? '' : '<button class="btn ghost sm" data-adm="mclose">접기</button>') + '</div>';
    if (M.err) return '<section class="card acc-form">' + top + banner(M.err) + '<div class="foot-btns"><button class="btn ghost sm" data-adm="mopen">다시 불러오기</button></div></section>';
    if (!M.base) return '<section class="card acc-form">' + top + '<p class="note">시트에서 분류와 계좌를 불러오는 중이에요…</p></section>';
    var f = M.form, op = M.base.options, t = f.t, acc = op.accounts || [];
    var cats = (op.cats || {})[t] || [], cur = cats.filter(function (c) { return c.name === f.c; })[0] || { subs: [] };
    var lab = function (name, html) { return '<label>' + esc(name) + html + '</label>'; };
    return '<section class="card acc-form" id="mform">' + top + '<div class="form-grid">' +
      lab('날짜', mIn('d', '', 'date')) + lab('구분', mSel('t', op.types, null)) +
      (cats.length ? lab('대분류', mSel('c', cats.map(function (c) { return c.name; }), '고르기')) + lab('소분류', mSel('s', cur.subs, cur.subs.length ? '고르기' : '없음')) : '') +
      lab('내용', mIn('n', '예: 이마트')) + lab('금액', mIn('a', '예: 35,000')) +
      (t === '지출' ? lab('결제수단', mSel('p', op.pay || [], '고르기')) : '') +
      (t !== '수입' ? lab('출금 계좌', mSel('o', acc, t === '지출' ? '결제수단 계좌 그대로' : '고르기')) : '') +
      (t !== '지출' ? lab('입금 계좌', mSel('i', acc, t === '부채상환' ? '없음' : '고르기')) : '') +
      lab(t === '부채상환' ? '갚는 부채' : '연결 (회비·부채)', mSel('l', t === '부채상환' ? op.debts || [] : (op.dues || []).concat(op.debts || []), t === '부채상환' ? '고르기' : '없음')) +
      lab('메모', mIn('m', '선택')) + '</div>' + banner(M.formErr) +
      '<div class="foot-btns"><button class="btn sm" data-adm="madd">' + (f.k ? '고친 값 저장' : '목록에 추가') + '</button><button class="btn ghost sm" data-adm="mclear">' + (f.k ? '고치기 취소' : '비우기') + '</button></div></section>';
  }
  function mFocus(f) { var el = document.querySelector('#mform [data-f="' + f + '"]'); if (el) el.focus(); }
  function mAdd() {
    var f = M.form; M.formErr = mProblem(f);
    if (M.formErr) { host.render(); return; }
    var o = Object.assign({}, f, { kind: 'manual', a: numIn(f.a), n: String(f.n).trim() || f.s, force: false });
    if (f.k) M.rows = M.rows.map(function (x) { return x.k === f.k ? o : x; });
    else { o.k = 'm' + (++M.seq); M.rows.push(o); }
    M.form = mBlank(f.d, f.p); S.err = '';
    if (S.filter !== 'all') S.filter = 'all';
    host.render(); mFocus('n');
  }
  function clickM(a, t) {
    var k = t.getAttribute('data-k');
    if (['mstart', 'mopen', 'mclose', 'madd', 'mclear', 'medit', 'mdel'].indexOf(a) < 0) return false;
    if (S.busy) return true;
    if (a === 'mstart') { mReset(); S.err = ''; S.edits = {}; S.skip = {}; S.take = {}; S.skipFixed = {}; S.filter = 'all'; S.pv = { manual: true, id: 'manual', rows: [], bad: [], refunds: [], fixed: [], options: {}, ledgerNext: 0 }; S.step = 'preview'; mOpen(); }
    else if (a === 'mopen') mOpen();
    else if (a === 'mclose') { M.open = false; if (M.form && M.form.k) M.form = null; host.render(); }
    else if (a === 'madd') mAdd();
    else if (a === 'mclear') { M.form = mBlank(M.form.d); M.formErr = ''; host.render(); }
    else {
      var o = M.rows.filter(function (x) { return x.k === k; })[0]; if (!o) return true;
      if (a === 'mdel') { M.rows = M.rows.filter(function (x) { return x !== o; }); if (M.form && M.form.k === k) M.form = mBlank(o.d); host.render(); }
      else { M.form = Object.assign({}, o, { a: comma(o.a) }); M.open = true; M.formErr = ''; host.render(); mFocus('n'); }
    }
    return true;
  }
  function changeM(a, t) {
    if (a === 'mforce') { M.rows.forEach(function (o) { if (o.k === t.getAttribute('data-k')) o.force = t.checked; }); host.render(); return true; }
    if (a !== 'min') return false;
    var f = t.getAttribute('data-f'), x = M.form;
    x[f] = t.value;
    if (f === 'a') { var n = numIn(t.value); x.a = t.value = n != null ? comma(n) : ''; }
    if (f === 't') { clearHidden(x, t.value); x.l = ''; }
    if (f === 'c') { var cl = ((M.base.options.cats || {})[x.t] || []).filter(function (c) { return c.name === t.value; })[0]; x.s = cl && cl.subs.length === 1 ? cl.subs[0] : ''; }
    if (t.tagName === 'SELECT') { host.render(); mFocus(f); }
    else {   // 글자 칸은 다시 그리지 않고 입력 버튼만 잠가요 (다음 칸으로 넘어간 커서를 지키려고)
      var b = document.querySelector('#ufoot [data-adm="insert"]'), m = document.querySelector('#ufoot b');
      if (b && mDraft()) { b.disabled = true; m.textContent = '적고 있는 줄을 목록에 추가하거나 비워 주세요'; }
    }
    return true;
  }
  document.addEventListener('keydown', function (e) {   // 글자 칸에서 Enter = 목록에 추가 (한글 조합 중이면 무시)
    var t = e.target;
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || S.busy || !t.matches || !t.matches('#mform input')) return;
    e.preventDefault(); changeM('min', t); mAdd();
  });

  /* ---------- 화면: 올리기 기록 ---------- */
  function viewHistory() {
    need('history');
    var hist = H.data && H.data.items;
    var done = '';
    if (S.done) {
      var d = S.done, sm = d.sums || {};
      var canUndo = hist && hist.some(function (x) { return x.id === d.id && x.canUndo; });
      done = '<section class="card donecard"><span class="okmark" aria-hidden="true">✓</span><div><b>' + comma(d.count) + '줄을 가계부 기록에 넣었어요</b>' +
        '<span>' + comma(d.start) + ' ~ ' + comma(d.end) + '행 · 수입 ' + man(sm['수입']) + ' · 지출 ' + man(sm['지출']) + ' · 저축/투자 ' + man(sm['저축/투자']) + '</span>' +
        '<span>대시보드 숫자도 바로 바뀌어요. 혹시 안 바뀌었으면 새로고침을 눌러 주세요.</span></div>' +
        '<div class="foot-btns">' + (canUndo ? undoBtn(d.id, '이 묶음 되돌리기') : '') + '<button class="btn sm" data-adm="todash">대시보드에서 보기</button></div></section>';
    }
    var list;
    if (!hist) list = again(H.loadErr, 'history');
    else if (!hist.length) list = '<p class="note">아직 이 앱으로 올린 내역이 없어요.</p>';
    else list = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>올린 때</th><th>파일</th><th class="num">넣은 줄</th><th class="num">건너뜀</th><th>행</th><th>상태</th><th></th></tr></thead><tbody>' +
      hist.map(function (x) {
        var stc = x.status === '입력됨' ? 'ok' : 'skip';
        var act = x.canUndo ? undoBtn(x.id, '되돌리기') : x.status === '입력됨' ? '<span class="muted">최근 묶음만 되돌릴 수 있어요</span>' : x.undoneAt ? '<span class="muted">' + esc(x.undoneAt.slice(5).replace('-', '/')) + ' 되돌림</span>' : '';
        return '<tr><td>' + esc(x.at.slice(5).replace('-', '/')) + '</td><td>' + esc(x.file) + '</td><td class="num">' + comma(x.app + x.auto) + '줄</td><td class="num">' + comma(x.skipped) + '줄</td>' +
          '<td>' + (x.start ? comma(x.start) + '~' + comma(x.end) : '') + '</td><td><span class="pill st-' + stc + '">' + esc(x.status) + '</span></td><td>' + act + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    return head('올리기 기록', "앱이 시트에 쓴 일은 모두 여기와 시트의 '앱 기록' 탭에 남아요.", 0) + done +
      (S.err ? '<div class="banner" role="alert">' + esc(S.err) + '</div>' : '') +
      '<section class="card"><div class="row"><h2>지난 올리기</h2>' + (hist ? mark('history') : '') + '</div>' + list + '</section>' +
      '<p class="note">되돌리기는 그 묶음으로 들어간 줄만 지우고, 손으로 넣은 내역이나 다른 묶음은 건드리지 않아요. 순서가 꼬이지 않게 가장 최근 묶음부터 되돌릴 수 있어요.</p>';
  }
  function undoBtn(id, label) {
    var ask = S.undoAsk === id;
    return '<button class="btn ghost sm' + (ask ? ' danger' : '') + '" data-adm="undo" data-sync="undo-' + esc(label + id) + '" data-id="' + esc(id) + '"' + (S.busy || !ready(H) ? ' disabled' : '') + '>' + (ask ? '한 번 더 누르면 지워요' : esc(label)) + '</button>';
  }

  /* ---------- 화면: 설정 (관리자 키) ---------- */
  function viewAdmin() {
    return head('설정', '가계부에서 볼 연도와 이 PC의 관리자 키를 바꿔요.', 0) + yearCard() + keyCard();
  }
  // 조회 연도: 시트 설정 탭의 '조회 연도'를 앱에서 바꿈
  var Y = { data: null, pick: 0, busy: '', err: '', msg: '' };
  function takeYear(d) {   // 새 내용으로 바꿔도 골라 둔 연도는 지킴
    var picked = Y.data && Y.pick !== Y.data.year && d.years.indexOf(Y.pick) >= 0;
    Y.data = d; if (!picked) Y.pick = d.year;
  }
  function yearCard() {
    need('admin');
    var d = Y.data, top = '<section class="card adm-key"><h2>조회 연도</h2>';
    if (!d) return top + again(Y.loadErr, 'admin') + '</section>';
    var diff = Y.pick !== d.year, open = Y.pick > d.year ? d.open : [];
    var warn = open.length ? '<div class="banner" role="status"><b>' + d.year + '년에 아직 끝나지 않은 달이 있어요</b>' + open.map(function (o) {
      return '<div>' + esc(ymText(o.month)) + ': ' + (o.why === 'empty' ? '가계부가 비어 있어요. <a href="#upload">가계부 올리기</a>' : '추가저축 ' + comma(o.amount) + '원을 아직 안 넣었어요. <a href="#settle">정산하기</a>') + '</div>';
    }).join('') + '<div>정산은 조회 연도의 달만 할 수 있어서, 먼저 끝내고 바꾸는 게 좋아요.</div></div>' : '';
    return top + '<p class="note">자산, 저축, 부채, 정산을 어느 해 기준으로 볼지 정해요. 시트와 휴대폰에도 똑같이 바뀌고, 기록은 지워지지 않아요. 언제든 되돌릴 수 있어요.</p>' +
      '<div class="chips" role="group" aria-label="조회 연도">' + d.years.map(function (y) { return '<button class="chip" data-adm="ypick" data-k="' + y + '" aria-pressed="' + (y === Y.pick) + '"' + (Y.busy ? ' disabled' : '') + '>' + y + '년' + (y === d.year ? ' (지금)' : '') + '</button>'; }).join('') + '</div>' +
      warn + banner(Y.err) + banner(Y.msg, 'ok') + mark('admin') +
      '<div class="foot-btns"><button class="btn sm" data-adm="ysave" data-sync="ysave"' + (!diff || !ready(Y) ? ' disabled' : '') + '>' + (Y.busy === '저장' ? '바꾸는 중…' : !diff ? '바꿀 연도를 골라 주세요' : open.length ? '그래도 ' + Y.pick + '년으로 바꾸기' : Y.pick + '년으로 바꾸기') + '</button></div></section>';
  }
  function saveYear() {
    var d = Y.data; if (!ready(Y) || Y.pick === d.year) return;
    var to = Y.pick;
    Y.busy = '저장'; Y.err = ''; Y.msg = ''; host.render();
    // 화면에 안내를 보여 준 상태에서 눌렀을 때만 그대로 진행. 그사이 새로 생긴 달이 있으면 스크립트가 멈추고 알려 줘요
    api('yearSave', { year: to, force: to > d.year && d.open.length > 0 }).then(function (r) {
      put('admin', r); Y.pick = r.year; Y.msg = r.year + '년으로 바꿨어요. 정산할 달도 ' + r.year + '년에 맞췄어요.';
      drop(T); localStorage.removeItem(LS_KEEP + 'settle'); T.month = ''; T.picked = false; T.done = null; T.err = ''; stale([T, F, H]);
      host.refresh(true);
    }).catch(function (e) {
      Y.err = '바꾸지 못했어요: ' + e.message;
      if (e.data && e.data.open) d.open = e.data.open;
      stale([Y]);
    }).then(function () { Y.busy = ''; host.render(); });
  }
  // ---------- 회비 통장 이자: 통장 총액을 적으면 회비 합계를 뺀 나머지를 이자로 넣음 (PC 정산·회비 화면의 회비 카드) ----------
  var I = { total: '', res: null, busy: '', err: '', msg: '' };
  function duesBox() {
    if (!on()) return '';
    var r = I.res, out = '';
    if (r) {
      out = '<div class="line"><span>통장 총액</span><span>' + comma(r.total) + '</span></div><div class="line"><span>가계부의 회비 합계 (지금까지 이자 포함)</span><span>−' + comma(r.sum) + '</span></div>' +
        '<div class="line"><b>새 이자</b><b>' + (r.diff < 0 ? '−' : '') + comma(Math.abs(r.diff)) + '</b></div>';
      if (r.diff < 0) out += banner('통장이 회비 합계보다 ' + comma(-r.diff) + '원 적어요. 회비로 쓴 돈을 가계부에 아직 안 올렸거나, 적립을 통장에 아직 안 보냈는지 봐 주세요.');
      else if (!r.diff) out += banner('통장과 회비 합계가 딱 맞아요. 새로 적을 이자가 없어요.', 'ok');
      else {
        if (r.big) out += banner('이자로 보기에는 커요. 마지막 이자(' + r.since + ') 뒤로 어림하면 ' + comma(r.guess) + '원쯤이에요. 아직 안 올린 적립이나, 통장에서 아직 안 꺼낸 환급이 있는지 먼저 봐 주세요.');
        out += '<div class="foot-btns"><button class="btn sm" data-adm="isave"' + (I.busy ? ' disabled' : '') + '>' + (I.busy === '저장' ? '넣는 중…' : (r.big ? '그래도 ' : '') + comma(r.diff) + '원을 이자로 넣기') + '</button></div>';
      }
    }
    return '<div class="dues-int"><b>통장 이자 맞추기</b><p class="note" style="margin:0">통장에 지금 있는 총액을 적으면, 회비를 뺀 나머지를 이자로 넣어요. 그달 가계부를 다 올린 뒤에 해 주세요.</p>' +
      '<div class="row" style="gap:8px;align-items:flex-end;justify-content:flex-start"><label class="field">통장 총액<input id="dues-total" type="text" inputmode="numeric" autocomplete="off" placeholder="예: 3,370,000" value="' + esc(I.total) + '"' + (I.busy === '저장' ? ' disabled' : '') + '></label>' +
      '<button class="btn ghost sm" data-adm="icheck"' + (I.busy ? ' disabled' : '') + '>' + (I.busy === '계산' ? '계산하는 중…' : '이자 계산') + '</button></div>' + banner(I.err) + out +
      (I.msg ? '<div class="banner ok" role="status">' + esc(I.msg) + ' <a href="#history">올리기 기록</a>에서 되돌릴 수 있어요.</div>' : '') + '</div>';
  }
  function duesErr(e) { return e.message === '모르는 요청이에요' ? '이 기능을 쓰려면 시트의 관리_API 스크립트를 새 판으로 바꾸고 새 버전으로 배포해 주세요.' : e.message; }
  // 계산 요청이 끝내 안 되면 가벼운 확인 요청을 보내, 스크립트 전체가 안 되는지 이 계산만 안 되는지 나눠서 알려 줌
  function duesWhy(e) {
    if (!e.lost || navigator.onLine === false) return Promise.resolve(duesErr(e));
    return api('ping').then(function () { return '스크립트 연결은 되는데 이자 계산만 응답이 없어요. 잠시 뒤에 다시 눌러 주세요.'; },
      function (x) { return x.lost ? '관리 스크립트에서 응답이 없어요. Apps Script에 관리_API 파일이 그대로 있는지, 새 버전으로 배포했는지 봐 주세요.' : duesErr(x); });
  }
  function checkDues() {
    if (I.busy) return;
    var n = String(I.total).trim() === '' ? null : numIn(I.total), asked = I.total;
    I.res = null; I.msg = ''; I.err = n == null ? '통장에 있는 총액을 적어 주세요' : '';
    if (n == null) { host.render(); return; }
    I.busy = '계산'; host.render();
    api('duesCheck', { total: n }).then(function (d) { if (I.total === asked) I.res = d; }).catch(function (e) { return duesWhy(e).then(function (t) { if (I.total === asked) I.err = t; }); })
      .then(function () { I.busy = ''; host.render(); });
  }
  function saveDues() {
    var r = I.res; if (I.busy || !r || r.diff <= 0) return;
    I.busy = '저장'; I.err = ''; host.render();
    api('duesInterest', { total: r.total, diff: r.diff }).then(function (d) {
      I.res = null; I.total = ''; I.msg = '이자 ' + comma(d.diff) + '원을 넣었어요.'; stale([T, Y, F, L, H]); host.refresh(true);
    }).catch(function (e) { I.err = e.lost ? duesErr(e) + '. 이미 들어갔을 수 있으니 이자 계산을 다시 눌러 확인해 주세요.' : '넣지 못했어요: ' + duesErr(e); I.res = (e.data && e.data.check) || null; stale([L, H]); })   // 응답만 못 받았을 수 있어 다시 계산하게 함
      .then(function () { I.busy = ''; host.render(); });
  }
  document.addEventListener('input', function (e) {
    if (e.target.id !== 'dues-total') return;
    I.total = e.target.value;
    if (I.res || I.err || I.msg) { I.res = null; I.err = ''; I.msg = ''; host.render(); }
  });
  document.addEventListener('keydown', function (e) { if (e.target.id === 'dues-total' && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); checkDues(); } });

  function keyCard() {
    var has = !!(conf && conf.key);
    return '<section class="card adm-key"><h2>관리자 키 (PC 관리 모드)</h2>' +
      '<p class="note">시트 Apps Script 편집기에서 <b>setupAdminKey</b> 함수를 한 번 실행하면 실행 로그에 관리자 키가 나와요. 그 키를 여기에 넣으면 이 PC에서만 관리 메뉴가 열려요. 휴대폰에는 넣지 마세요. 메뉴가 바로 열리게 받아 둔 가계부 내용도 이 PC에 남고, 키를 지우면 함께 지워져요.</p>' +
      '<label class="field">관리자 키<input id="adm-key" type="password" autocomplete="off" value="' + esc(has ? conf.key : '') + '"></label>' +
      (S.keyMsg ? '<div class="banner" role="status">' + esc(S.keyMsg) + '</div>' : '') +
      '<div class="foot-btns"><button class="btn sm" data-adm="keysave">저장하고 확인</button>' + (has ? '<button class="btn ghost sm" data-adm="keyforget">이 PC에서 관리자 키 지우기</button>' : '') + '</div>' +
      (!wide() ? '<p class="note">관리 메뉴는 화면 폭이 ' + MIN_W + 'px 이상일 때 열려요.</p>' : '') + '</section>';
  }

  function view(route) {
    if (route === 'close') cStart();
    var k = route === 'close' ? C.step || 'close' : route;   // 월 마감은 지금 단계의 화면을 그대로 넣어 보여 줌
    if (k !== lastView) { lastView = k; entered = true; }
    var o = boxes()[k] && SC[k].box;
    try { return draw(route); }
    catch (e) {   // 예전 모양으로 남겨 둔 내용이라 못 그리면 버리고 새로 받음
      if (!o || !o.kept) throw e;
      drop(o); o.kept = false; localStorage.removeItem(LS_KEEP + k);
      return draw(route);
    }
  }
  function draw(route) {
    if (route === 'close') return viewClose();
    if (route === 'upload') return viewUpload();
    if (route === 'history') return viewHistory();
    if (route === 'vals') return viewVals();
    if (route === 'settle') return viewSettle();
    if (route === 'fixed') return viewFixed();
    if (route === 'ledger') return viewLedger();
    if (route === 'accounts') return viewAccounts();
    if (route === 'cats') return viewCats();
    if (route === 'plans') return viewPlans();
    return viewAdmin();
  }


  /* ======================= 2단계: 월말 평가액 · 정산 · 고정 내역 ======================= */
  var V = { month: '', data: null, busy: '', err: '', msg: '', edit: {} };
  var T = { month: '', data: null, busy: '', err: '', done: null };
  var F = { month: '', data: null, busy: '', err: '', msg: '', edit: {}, del: {}, seq: 0, done: null, delAsk: '' };
  var GC = { '부동산': '#BDB3A2', '연금': '#8A84B8', '투자': '#5E929B', '현금/예적금': '#CFAE76', '단기자산': '#A3AEBC' };
  function numIn(v) { if (v === '' || v == null) return null; var n = Number(String(v).replace(/[^0-9.-]/g, '')); return isNaN(n) ? null : n; }
  function ymText(ym) { var m = String(ym || '').match(/^(\d{4})-(\d{2})/); return m ? m[1] + '년 ' + Number(m[2]) + '월' : ym; }
  function md(d) { return d ? Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10)) : ''; }
  function monthSel(act, list, cur) {
    if (inClose() && act !== 'cmonth') return '<b>' + esc(ymText(cur)) + '</b>';   // 월 마감에서는 위에서 고른 달로만
    return '<select class="chip" data-adm="' + act + '" aria-label="달 고르기">' + (list || []).map(function (m) { return '<option value="' + esc(m) + '"' + (m === cur ? ' selected' : '') + '>' + esc(ymText(m)) + '</option>'; }).join('') + '</select>';
  }
  function banner(t, kind) { return t ? '<div class="banner' + (kind ? ' ' + kind : '') + '" role="' + (kind ? 'status' : 'alert') + '">' + esc(t) + '</div>' : ''; }
  // 처음 불러오기에 실패하면 화면을 새로 열지 않고 다시 불러올 수 있게
  // data-sync="mark"가 있어야 받아 온 내용이나 오류로 이 화면을 다시 그려요 (shown)
  function again(t, k) { return t ? '<div class="banner" role="alert" data-sync="mark">' + esc(t) + ' <button class="linkbtn" data-adm="again" data-k="' + k + '">다시 불러오기</button></div>' : '<div class="skeleton" data-sync="mark" style="height:240px"></div>'; }
  function sgnMan(n) { return (n > 0 ? '+' : '') + man(n); }

  // ---------- 월말 평가액 ----------
  function takeVals(d) {
    var recs = function (x) { return byKey(x && x.items, function (it) { return it.acct; }, function (it) { return it.recs; }); };
    rebase(V, recs(V.data), recs(d));
    V.data = d; if (!V.picked || d.months.indexOf(V.month) < 0) V.month = d.month;
  }
  function fo() { return (V.data && V.data.folio) || { linked: false, names: [], map: {}, byFolio: {} }; }
  // 짝을 정한 적이 없으면 이름이 같은 폴리오 계좌를 쓴다. 일부러 '직접 적기'를 고른 계좌는 HAND로 적어 둔다
  var HAND = '직접';
  function fMap(it) { var F0 = fo(), m = F0.map[it.acct]; return m === HAND ? '' : m || ((F0.names || []).indexOf(it.acct) >= 0 ? it.acct : ''); }
  function fVal(it) { var m = fMap(it); return m ? ((fo().byFolio || {})[m] || {})[V.month] || null : null; }
  function vEnd() { return (V.data.ends || {})[V.month] || ''; }
  // 고른 달의 저장된 값(cur)과 그 전 마지막 값(prev): 받아 둔 기록에서 바로 계산
  function vItems() {
    if (!V.data) return [];
    var start = V.month + '-01', end = vEnd();
    return V.data.items.map(function (it) {
      var cur = null, prev = null;
      (it.recs || []).forEach(function (r) { if (r.d >= start && r.d <= end) cur = r; else if (r.d < start) prev = r; });
      return { acct: it.acct, group: it.group, owner: it.owner, kind: it.kind, cur: cur, prev: prev };
    });
  }
  // 칸에 보일 값: 고친 값 > 저장된 값 > (저장된 게 없으면) 폴리오 값
  function vVal(it, f) {
    var e = V.edit[it.acct]; if (e && f in e) return e[f];
    if (it.cur) return f === 'v' ? it.cur.v : it.cur.memo;
    var fv = fVal(it);
    if (fv) return f === 'v' ? fv.v : (e && 'v' in e && numIn(e.v) !== fv.v ? '' : '폴리오 ' + md(fv.d));
    return '';
  }
  function vChanged() {
    return vItems().filter(function (it) {
      var v = numIn(vVal(it, 'v')), m = vVal(it, 'memo');
      var v0 = it.cur ? it.cur.v : null, m0 = it.cur ? it.cur.memo : '';
      return v !== v0 || (v != null && m !== m0);
    });
  }
  function vFoot() {
    var items = vItems(), ch = vChanged();
    var filled = items.filter(function (it) { return numIn(vVal(it, 'v')) != null; }).length;
    var fromF = ch.filter(function (it) { var x = fVal(it); return x && numIn(vVal(it, 'v')) === x.v; }).length;
    return '<div><b>' + esc(ymText(V.month)) + ' 말 평가액 ' + filled + ' / ' + items.length + '개</b><span>' + (ch.length ? '저장할 계좌 ' + ch.length + '개' + (fromF ? ' (폴리오 값 ' + fromF + '개 포함)' : '') + ', 저장하면 투자금 관리 탭 평가액 기록에 들어가요' : '칸에 금액을 적으면 저장 버튼이 켜져요') + '</span></div>' +
      '<div class="foot-btns"><button class="btn sm" data-adm="vsave"' + (!ch.length || !ready(V) ? ' disabled' : '') + '>' + (V.busy === '저장' ? '저장하는 중…' : '저장') + '</button></div>';
  }
  function folioCard() {
    var F0 = fo();
    if (F0.linked && !V.relink) {
      return '<div class="adm-bar folio-line"><span class="muted">폴리오(내 증권) 연결됨 · 계좌 ' + F0.names.length + '개' + (F0.lastDate ? ' · 마지막 기록 ' + esc(md(F0.lastDate)) : '') + '</span>' +
        '<button class="btn ghost sm" data-adm="frelink">시트 바꾸기</button></div>' + (F0.error ? banner(F0.error) : '');
    }
    return '<section class="card"><h2>폴리오에서 평가액 가져오기</h2>' +
      '<p class="note" style="margin:0">폴리오의 \'내 증권\' 구글 시트 주소를 넣으면, 그 시트의 자산기록 탭에서 계좌별 월말 순자산을 읽어 와요. 읽기만 하고 아무것도 바꾸지 않아요. 주소는 스크립트에만 저장돼요.</p>' +
      '<p class="note" style="margin:0">처음 한 번은 가계부 시트의 Apps Script 편집기에서 <b>checkFolio</b> 함수를 실행해 다른 시트를 읽는 권한을 허용해 주세요.</p>' +
      '<div class="row" style="gap:8px"><input id="folio-url" class="cell-in" style="flex:1;width:auto;height:38px" placeholder="https://docs.google.com/spreadsheets/d/…" autocomplete="off">' +
      '<button class="btn sm" data-adm="fset" data-sync="fset"' + (V.busy ? ' disabled' : '') + '>' + (V.busy === '연결' ? '확인하는 중…' : '연결') + '</button>' + (F0.linked ? '<button class="btn ghost sm" data-adm="frelink">취소</button>' : '') + '</div>' + banner(V.folioErr) + '</section>';
  }
  function vRow(it) {
    var F0 = fo(), map = fMap(it), fv = fVal(it);
    var v = vVal(it, 'v'), n = numIn(v), pv = it.prev ? it.prev.v : null;
    var diff = n != null && pv != null ? n - pv : null;
    var src = '';
    if (F0.linked) {
      src = '<select class="cell-sel plain" data-adm="vmap" data-k="' + esc(it.acct) + '" aria-label="' + esc(it.acct) + ' 가져올 곳"><option value="">직접 적기</option>' +
        F0.names.concat(map && F0.names.indexOf(map) < 0 ? [map] : []).map(function (x) { return '<option value="' + esc(x) + '"' + (x === map ? ' selected' : '') + '>폴리오 · ' + esc(x) + '</option>'; }).join('') + '</select>';
    }
    var hint = '';
    if (map && fv) {
      var same = n === fv.v;
      hint = '<div class="tiny">' + (same ? '폴리오 ' + esc(md(fv.d)) + ' 값' : '폴리오 ' + esc(md(fv.d)) + ': ' + comma(fv.v) + ' <button class="linkbtn" data-adm="vuse" data-k="' + esc(it.acct) + '">이 값 쓰기</button>') + '</div>';
    } else if (map) hint = '<div class="tiny warn">폴리오에 이 달 기록이 없어요</div>';
    var auto = map && fv && n === fv.v && !(it.cur && it.cur.v === n);
    return '<tr' + (auto ? ' class="st-auto"' : '') + '><td><span class="dot" style="background:' + (GC[it.group] || '#C9CDD3') + '"></span>' + esc(it.acct) + ' <span class="muted">' + esc(it.owner) + '</span></td>' +
      '<td>' + esc(it.group) + '</td>' + (F0.linked ? '<td>' + src + '</td>' : '') +
      '<td class="num">' + (it.prev ? comma(it.prev.v) + ' <span class="muted">' + esc(md(it.prev.d)) + '</span>' : '<span class="muted">없음</span>') + '</td>' +
      '<td class="num"><input class="cell-in num" inputmode="numeric" data-adm="vin" data-k="' + esc(it.acct) + '" data-f="v" value="' + esc(n != null ? comma(n) : '') + '" placeholder="' + esc(pv != null ? comma(pv) : '금액') + '" aria-label="' + esc(it.acct) + ' 평가액">' + hint + '</td>' +
      '<td class="num" id="vdiff-' + esc(it.acct.replace(/\s/g, '_')) + '">' + (diff == null ? '' : '<span class="' + (diff > 0 ? 'up' : diff < 0 ? 'down' : '') + '">' + esc(sgnMan(diff)) + '</span>') + '</td>' +
      '<td><input class="cell-in" data-adm="vin" data-k="' + esc(it.acct) + '" data-f="memo" value="' + esc(vVal(it, 'memo')) + '" placeholder="메모" aria-label="' + esc(it.acct) + ' 메모"></td></tr>';
  }
  function viewVals() {
    need('vals');
    var d = V.data;
    var top = head('월말 평가액', '투자·연금·부동산 계좌의 그달 말 평가액이에요. 폴리오에 있는 계좌는 자동으로 채우고, 나머지만 직접 적어요.', 0);
    if (!d) return top + again(V.loadErr, 'vals');
    var F0 = fo(), cols = F0.linked ? 7 : 6;
    var its = vItems();
    var autoRows = its.filter(function (it) { return F0.linked && fMap(it); }), manRows = its.filter(function (it) { return !(F0.linked && fMap(it)); });
    var sec = function (t, sub, list) { return list.length ? '<tr class="sec"><td colspan="' + cols + '"><b>' + esc(t) + '</b> <span class="muted">' + esc(sub) + '</span></td></tr>' + list.map(vRow).join('') : ''; };
    var body = F0.linked ? sec('폴리오에서 가져옴', autoRows.length + '개 · 저장 전에 확인하고 고칠 수 있어요', autoRows) + sec('직접 적기', manRows.length + '개 · 폴리오에 없는 계좌는 \'직접 적기\'로 두세요', manRows) : its.map(vRow).join('');
    return top + mark('vals') + folioCard() +
      '<div class="adm-bar"><div class="row" style="gap:10px;align-items:center">' + monthSel('vmonth', d.months, V.month) + '<span class="muted">' + esc(md(vEnd())) + ' 기준으로 저장돼요</span></div></div>' +
      banner(V.err) + banner(V.msg, 'ok') +
      '<div class="tbl-wrap"><table class="tbl vals"><thead><tr><th>계좌</th><th>구분</th>' + (F0.linked ? '<th>가져올 곳</th>' : '') + '<th class="num">지난 평가액</th><th class="num">' + esc(ymText(V.month)) + ' 말 평가액</th><th class="num">변화</th><th>메모</th></tr></thead><tbody>' + body + '</tbody></table></div>' +
      '<p class="note">폴리오 값은 그달 안의 마지막 기록이에요. 달이 아직 안 끝났으면 가장 최근 날 값이 들어가요. 이미 저장한 달은 저장한 값이 보이고, 폴리오 값과 다르면 \'이 값 쓰기\'로 바꿀 수 있어요. 금액을 지우고 저장하면 그달 기록이 지워져요.</p>' +
      '<div class="adm-foot" id="vfoot" data-sync="foot">' + vFoot() + '</div><div style="height:80px"></div>';
  }
  function saveVals() {
    var ch = vChanged();
    if (!ch.length || !ready(V)) return;
    var sent = ch.map(function (it) { return { acct: it.acct, v: numIn(vVal(it, 'v')), memo: vVal(it, 'memo') }; }), ym = V.month;
    V.busy = '저장'; V.err = ''; V.msg = ''; host.render();
    api('valsSave', { month: ym, items: sent })
      .then(function (r) { var c = r.count; V.msg = ymText(V.month) + ' 평가액을 저장했어요 (새로 ' + c.add + ' · 고침 ' + c.change + (c.del ? ' · 지움 ' + c.del : '') + ')'; V.busy = '';
        sent.forEach(function (x) {   // 저장한 값을 화면에 바로 담고, 시트와는 뒤에서 다시 맞춤
          var it = V.data && V.data.items.filter(function (y) { return y.acct === x.acct; })[0]; if (!it) return;
          var cur = it.recs.filter(function (q) { return q.d >= ym + '-01' && q.d <= r.end; }).pop();
          if (cur && x.v == null) it.recs.splice(it.recs.indexOf(cur), 1);
          else if (cur) { cur.v = x.v; cur.memo = x.memo; }
          else if (x.v != null) { it.recs.push({ d: r.end, v: x.v, memo: x.memo }); it.recs.sort(function (p, q) { return p.d < q.d ? -1 : p.d > q.d ? 1 : 0; }); }
          delete V.edit[x.acct];
        });
        if (V.data) V.raw = rawOf(V.data);
        stale([V, H]); host.render(); host.refresh(true); })
      .catch(function (e) { V.err = '저장하지 못했어요: ' + e.message; V.busy = ''; stale([V]); host.render(); });
  }
  function folioSet() {
    var u = (document.getElementById('folio-url') || {}).value || '';
    V.busy = '연결'; V.folioErr = ''; host.render();
    api('folioSet', { url: u.trim() }).then(function () { V.relink = false; V.busy = ''; stale([V]); host.render(); })
      .catch(function (e) { V.folioErr = e.message; V.busy = ''; host.render(); });
  }
  function folioMap(acct, name) {
    var m = {}; m[acct] = name || HAND;
    V.data.folio.map[acct] = m[acct];
    if (V.edit[acct]) delete V.edit[acct];
    V.ver = (V.ver || 0) + 1; host.render();
    api('folioMap', { map: m }).then(function () { V.ver++; if (V.data) { V.raw = rawOf(V.data); keep('vals'); } })
      .catch(function (e) { V.err = '짝을 저장하지 못했어요: ' + e.message; stale([V]); host.render(); });
  }

  // ---------- 추가저축 입금 ----------
  function depsIn(d) {
    if (d.vals && d.vals.n) stale([V]);
    if ((d.made && d.made.length) || (d.vals && d.vals.n)) { stale([T, Y, F, L, H]); host.refresh(true); }
    if (['', '#home', '#settle', '#close'].indexOf(location.hash || '') < 0) return;
    setTimeout(function () { var back = grab(); host.render(); back(); }, 0);
  }
  function deposits() { return (Q.data && Q.data.ask) || []; }
  function depCard() {
    var d = Q.data, list = deposits();
    if (!d || (!list.length && !Q.err && d.auto !== false)) return '';
    return banner(Q.err) + (d.auto === false ? '<p class="note">추가저축 입금을 매일 저절로 확인하려면 스크립트 편집기에서 writeDeposits를 한 번 실행해 주세요. 지금은 이 화면을 열 때만 확인해요.</p>' : '') + (list.length ? '<section class="card"><h2>어느 달 저축인가요?</h2><p class="note" style="margin:0">폴리오에 들어온 입금이 정산 금액과 달라서 아직 적지 않았어요.</p>' + list.map(function (x) {
      var v = Q.pick[x.id] || '';
      return '<div class="adm-bar" style="margin:0"><div><b>' + comma(x.a) + '원</b> <span class="muted">' + esc(md(x.d)) + ' 입금</span></div><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap"><select class="cell-sel" style="width:auto;max-width:460px" data-adm="dpick" data-k="' + esc(x.id) + '" aria-label="' + esc(md(x.d)) + ' 입금이 어느 달 저축인지"><option value="">골라 주세요</option>' +
        x.options.map(function (o) { return '<option value="' + esc(o.v) + '"' + (o.v === v ? ' selected' : '') + '>' + esc(o.t) + '</option>'; }).join('') + '</select><button class="btn sm" data-adm="dsave" data-k="' + esc(x.id) + '"' + (!v || !ready(Q) ? ' disabled' : '') + '>' + (Q.busy === x.id ? '저장하는 중…' : '저장') + '</button></div></div>';
    }).join('') + '</section>' : '');
  }
  function saveDep(id) {
    if (!ready(Q) || !Q.pick[id]) return;
    Q.busy = id; Q.err = ''; host.render();
    api('depositSave', { id: id, v: Q.pick[id] }).then(function (d) { delete Q.pick[id]; Q.busy = ''; put('deps', d); stale([T, Y, F, L, H]); host.refresh(true); })
      .catch(function (e) { Q.busy = ''; Q.err = '저장하지 못했어요: ' + e.message; stale([Q, T, Y, F, L, H]); })
      .then(function () { host.render(); });
  }

  // ---------- 정산 ----------
  function takeSettle(d) {
    T.data = d; if (!T.picked || !tMonth()) T.month = d.cur || (d.months.length ? d.months[d.months.length - 1].month : '');
  }
  function tMonth() { return T.data ? T.data.months.filter(function (m) { return m.month === T.month; })[0] || null : null; }
  function viewSettle() {
    need('settle'); need('deps');
    var d = T.data;
    var top = head('정산', '둘의 그달 잉여금을 보고, 채워 주기 이체와 추가저축을 가계부에 넣어요. 시트의 정산 체크박스와 같은 일을 해요.', 0);
    if (!d) return top + again(T.loadErr, 'settle');
    var m = tMonth() || { month: T.month, surplus: [0, 0], send: 0, sent: 0, rows: [], notes: ['이 달 정산 숫자가 없어요'], detail: null, msg: '' };
    var sgn = function (v) { return v ? '<span class="' + (v > 0 ? 'up' : 'down') + '">' + (v > 0 ? '+' : '') + comma(v) + '</span>' : '-'; };
    var ppl;
    if (m.detail) {
      var cols = [['inc', '수입'], ['exp', '지출'], ['save', '저축·투자'], ['debt', '부채상환'], ['dues', '회비'], ['surplus', '잉여금'], ['fill', '채워 주기'], ['after', '채운 뒤'], ['send', '보낼 추가저축'], ['sent', '이미 보냄']];
      ppl = '<div class="tbl-wrap" style="max-height:none"><table class="tbl"><thead><tr><th>사람</th>' + cols.map(function (c) { return '<th class="num">' + esc(c[1]) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        m.detail.map(function (p, i) {
          return '<tr' + (i === 2 ? ' class="sum"' : '') + '><td><b>' + esc(p.name) + '</b></td>' + cols.map(function (c) {
            var v = p[c[0]], sg = ['dues', 'surplus', 'fill', 'after'].indexOf(c[0]) >= 0;
            return '<td class="num">' + (sg ? sgn(v) : v ? comma(v) : '-') + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody></table></div>';
    } else {
      ppl = '<div class="tbl-wrap" style="max-height:none"><table class="tbl"><thead><tr><th>사람</th><th class="num">잉여금</th></tr></thead><tbody>' +
        d.names.map(function (n, i) { return '<tr><td><b>' + esc(n) + '</b></td><td class="num">' + sgn(m.surplus[i]) + '</td></tr>'; }).join('') +
        '<tr class="sum"><td>보낼 추가저축 (합계)</td><td class="num">' + (m.send ? comma(m.send) : '-') + '</td></tr><tr><td>이미 보낸 추가저축</td><td class="num">' + (m.sent ? comma(m.sent) : '-') + '</td></tr></tbody></table></div>' +
        '<p class="note" style="margin:0">수입·지출까지 나눠 보이는 건 시트 정산 탭의 정산 월(' + esc(ymText(d.cur)) + ')뿐이에요. 넣을 줄은 정산 탭 월별 잉여금 표의 이 달 숫자로 똑같이 계산해요.</p>';
    }
    var lines = m.rows.length ? '<div class="tbl-wrap" style="max-height:none"><table class="tbl"><thead><tr><th>날짜</th><th>구분</th><th>내용</th><th class="num">금액</th><th>출금 계좌</th><th>입금 계좌</th><th>메모</th></tr></thead><tbody>' +
      m.rows.map(function (o) { return '<tr><td>' + esc(md(o.d)) + '</td><td>' + esc(o.t) + '</td><td>' + esc(o.n) + '</td><td class="num">' + comma(o.a) + '</td><td>' + esc(o.o) + '</td><td>' + esc(o.i) + '</td><td>' + esc(o.m) + '</td></tr>'; }).join('') +
      '</tbody></table></div>' : '<p class="note">가계부에 더 넣을 정산 내역이 없어요.</p>';
    var done = T.done && T.done.month === T.month ? '<section class="card donecard"><span class="okmark" aria-hidden="true">✓</span><div><b>' + esc(ymText(T.month)) + ' 정산 ' + T.done.count + '줄을 가계부 기록에 넣었어요</b><span>' + comma(T.done.start) + ' ~ ' + comma(T.done.end) + '행 · 잘못 넣었으면 올리기 기록에서 되돌릴 수 있어요</span></div><div class="foot-btns"><a class="btn ghost sm" href="#history">올리기 기록</a></div></section>' : '';
    var mlist = d.months.map(function (x) { return x.month; }).reverse();
    return top +
      '<div class="adm-bar"><div class="row" style="gap:10px;align-items:center">' + monthSel('tmonth', mlist, T.month) + (d.target ? '<span class="muted">추가저축 계좌: ' + esc(d.target) + '</span>' : '') + '</div>' + mark('settle') + '</div>' +
      banner(T.err) + done + depCard() +
      '<section class="card"><h2>' + esc(ymText(T.month)) + ' 잉여금</h2>' + ppl + (m.msg ? '<p class="note" style="margin:0">' + esc(m.msg.replace(/추가저축\s*\([^)]*\)으?로/g, '추가저축계좌로')) + '</p>' : '') + '</section>' +
      '<section class="card"><h2>가계부에 넣을 줄</h2>' + lines + (m.notes.length ? '<p class="note" style="margin:0">' + esc(m.notes.join(' · ')) + '</p>' : '') + '</section>' +
      '<p class="note">그달 가계부를 다 올린 뒤에 넣어 주세요. 이미 넣은 정산 이체나 추가저축이 있으면 그 줄은 건너뛰어요. 조회 연도의 달만 보여요. 다른 해는 <a href="#admin">설정</a>에서 조회 연도를 바꾸면 나와요.</p>' +
      '<div class="adm-foot" data-sync="foot"><div><b>' + (m.rows.length ? m.rows.length + '줄을 ' + esc(ymText(T.month)) + ' 말 날짜로 넣어요' : '넣을 줄이 없어요') + '</b><span>정산 탭 숫자는 시트 수식 그대로예요</span></div>' +
      '<div class="foot-btns"><button class="btn sm" data-adm="tinsert"' + (!m.rows.length || !ready(T) ? ' disabled' : '') + '>' + (T.busy === '넣기' ? '넣는 중…' : '가계부에 정산 넣기') + '</button></div></div><div style="height:80px"></div>';
  }
  function insertSettle() {
    if (!ready(T)) return;
    T.busy = '넣기'; T.err = ''; host.render();
    api('settleInsert', { month: T.month }).then(function (d) { T.picked = true; put('settle', d); T.done = d.done; stale([Y, F, L, H]); host.refresh(true); })
      .catch(function (e) { T.err = '넣지 못했어요: ' + e.message; stale([T, Y, F, L, H]); })
      .then(function () { T.busy = ''; host.render(); });
  }

  // ---------- 고정 내역 ----------
  function takeFixed(d) {
    var rows = function (x) { return byKey(x && x.items, function (o) { return String(o.r); }, function (o) { return FX_F.map(function (f) { return o[f]; }); }); };
    rebase(F, rows(F.data), rows(d));
    F.data = d; F.month = d.month;
  }
  function loadFixed(month) { F.month = month; F.picked = true; F.edit = {}; F.del = {}; F.err = ''; F.old = true; pull('fixed'); host.render(); }
  var FX_F = ['use', 'day', 't', 'c', 's', 'n', 'a', 'p', 'o', 'i', 'l', 'm'];
  function fRows() {
    var d = F.data, base = d ? d.items.map(function (o) { return { key: String(o.r), o: o }; }) : [];
    Object.keys(F.edit).filter(function (k) { return k.charAt(0) === 'n'; }).forEach(function (k) { base.push({ key: k, o: { r: 0, use: true, day: 25, t: '지출', c: '', s: '', n: '', a: '', p: '', o: '', i: '', l: '', m: '', status: '' }, fresh: true }); });
    return base;
  }
  function fv(x, f) { var e = F.edit[x.key]; return e && f in e ? e[f] : x.o[f]; }
  function fChanged() {
    return fRows().filter(function (x) {
      if (F.del[x.key]) return !x.fresh;
      var e = F.edit[x.key]; if (!e) return false;
      if (x.fresh) return true;
      return Object.keys(e).some(function (f) { return f === 'a' || f === 'day' ? numIn(e[f]) !== numIn(x.o[f]) : e[f] !== x.o[f]; });
    });
  }
  function fProblem(x) {
    if (F.del[x.key]) return '';
    var a = numIn(fv(x, 'a')), day = numIn(fv(x, 'day')), t = fv(x, 't');
    if (!fv(x, 'n') && !fv(x, 's')) return '내용을 적어 주세요';
    if (!(a > 0)) return '금액을 적어 주세요';
    if (!(day >= 1 && day <= 31)) return '날짜(일)를 1~31로';
    if ((t === '지출' || t === '수입') && !fv(x, 'c')) return '대분류를 골라 주세요';
    if (t === '지출' && !fv(x, 'p') && !fv(x, 'o')) return '결제수단이나 출금 계좌를 골라 주세요';
    if ((t === '저축/투자' || t === '이체') && !fv(x, 'i')) return '입금 계좌를 골라 주세요';
    if (t === '부채상환' && !fv(x, 'l') && !fv(x, 'i')) return '연결에서 갚는 부채를 골라 주세요';
    return '';
  }
  function fSel(x, f, list, ph, dis) {
    var cur = fv(x, f) || '';
    var opts = list.slice(); if (cur && opts.indexOf(cur) < 0) opts.unshift(cur);
    return '<select class="cell-sel plain" data-adm="fin" data-k="' + esc(x.key) + '" data-f="' + f + '"' + (dis ? ' disabled' : '') + '><option value="">' + esc(ph) + '</option>' +
      opts.map(function (v) { return '<option' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('') + '</select>';
  }
  function fIn(x, f, ph, cls) {
    var v = fv(x, f); if (f === 'a' && numIn(v) != null) v = comma(numIn(v));
    return '<input class="cell-in' + (cls ? ' ' + cls : '') + '" data-adm="fin" data-k="' + esc(x.key) + '" data-f="' + f + '" value="' + esc(v == null ? '' : v) + '" placeholder="' + esc(ph) + '"' + (f === 'a' || f === 'day' ? ' inputmode="numeric"' : '') + '>';
  }
  function fFoot() {
    var ch = fChanged(), bad = ch.filter(function (x) { return fProblem(x); });
    return '<div><b>' + (ch.length ? '바뀐 줄 ' + ch.length + '개' : '바뀐 줄이 없어요') + '</b><span>' + (bad.length ? '확인할 줄 ' + bad.length + '개: ' + esc(fProblem(bad[0])) : "저장하면 시트 '고정 내역' 탭에 바로 반영돼요") + '</span></div>' +
      '<div class="foot-btns">' + (ch.length ? '<button class="btn ghost sm" data-adm="freset">바꾼 것 취소</button>' : '') + '<button class="btn sm" data-adm="fsave"' + (!ch.length || bad.length || !ready(F) ? ' disabled' : '') + '>' + (F.busy === '저장' ? '저장하는 중…' : '저장') + '</button></div>';
  }
  function viewFixed() {
    need('fixed');
    var d = F.data;
    var top = head('고정 내역', '매달 같은 날 나가는 관리비·통신비·용돈·적금 같은 줄이에요. 새 적금도 여기에 저축/투자 줄로 추가하면 매달 들어가요.', 0);
    if (!d) return top + again(F.loadErr, 'fixed');
    var o = d.options || {}, cats = o.cats || {}, acc = o.accounts || [], links = (o.dues || []).concat(o.debts || []);
    var body = fRows().map(function (x) {
      var del = !!F.del[x.key], t = fv(x, 't'), hasCat = t === '지출' || t === '수입';
      var list = cats[t] || [], cur = (list.filter(function (c) { return c.name === fv(x, 'c'); })[0] || { subs: [] });
      var prob = fProblem(x), st = x.fresh ? '새 줄' : x.o.status;
      var stc = st === '추가 예정' ? 'st-auto' : st === '새 줄' ? 'st-flag' : 'st-skip';
      var askDel = F.delAsk === x.key;
      return '<tr class="' + (del ? 'st-skip' : prob && F.edit[x.key] ? 'st-flag' : '') + '">' +
        '<td class="ck"><input type="checkbox" data-adm="fin" data-k="' + esc(x.key) + '" data-f="use"' + (fv(x, 'use') ? ' checked' : '') + (del ? ' disabled' : '') + ' aria-label="사용"></td>' +
        '<td>' + fIn(x, 'day', '일', 'w-day num') + '</td>' +
        '<td>' + fSel(x, 't', o.types || ['지출', '수입', '저축/투자', '이체', '부채상환'], '구분', del) + '</td>' +
        '<td><div class="stack">' + fSel(x, 'c', list.map(function (c) { return c.name; }), hasCat ? '대분류' : '분류 없음', del || !hasCat) + (hasCat ? fSel(x, 's', cur.subs, '소분류', del) : '') + '</div></td>' +
        '<td>' + fIn(x, 'n', '내용', 'w-name') + '</td>' +
        '<td class="num">' + fIn(x, 'a', '금액', 'w-amt num') + '</td>' +
        '<td>' + (t === '지출' ? fSel(x, 'p', o.pay || [], '결제수단', del) : '<span class="muted">-</span>') + '</td>' +
        '<td><div class="stack">' + (t !== '수입' ? fSel(x, 'o', acc, '출금 계좌', del) : '') + (t !== '지출' ? fSel(x, 'i', acc, '입금 계좌', del) : '') + '</div></td>' +
        '<td>' + fSel(x, 'l', links, '연결', del) + '</td>' +
        '<td>' + fIn(x, 'm', '메모', 'w-memo') + '</td>' +
        '<td>' + (del ? '<span class="pill st-flag">지울 줄</span>' : st ? '<span class="pill ' + stc + '"' + (x.o.date ? ' title="' + esc(md(x.o.date)) + '"' : '') + '>' + esc(st) + '</span>' : '') + '</td>' +
        '<td>' + (del ? '<button class="btn ghost sm" data-adm="fundel" data-k="' + esc(x.key) + '">살리기</button>' : '<button class="btn ghost sm' + (askDel ? ' danger' : '') + '" data-adm="fdel" data-k="' + esc(x.key) + '" aria-label="이 줄 지우기">' + (askDel ? '한 번 더' : '지우기') + '</button>') + '</td></tr>';
    }).join('');
    var done = F.done ? '<section class="card donecard"><span class="okmark" aria-hidden="true">✓</span><div><b>고정 내역 ' + F.done.count + '줄을 가계부 기록에 넣었어요</b><span>' + comma(F.done.start) + ' ~ ' + comma(F.done.end) + '행 · 잘못 넣었으면 올리기 기록에서 되돌릴 수 있어요</span></div><div class="foot-btns"><a class="btn ghost sm" href="#history">올리기 기록</a></div></section>' : '';
    var pend = d.pending, dirty = fChanged().length;
    return top +
      '<div class="adm-bar"><div class="row" style="gap:10px;align-items:center"><span class="muted">적용 월</span>' + monthSel('fmonth', d.months, F.month) +
      '<span class="muted">' + (F.loading && F.month !== d.month ? '그 달로 바꾸는 중…' : '추가 예정 ' + pend + '건') + '</span></div>' +
      '<div class="row" style="gap:8px"><button class="btn ghost sm" data-adm="fadd">+ 새 줄</button>' +
      (inClose() && pend && L.data && !cMine().length ? '' : '<button class="btn ghost sm" data-adm="finsert" data-sync="fin"' + (!pend || dirty || !ready(F) ? ' disabled' : '') + ' title="' + (dirty ? '먼저 저장해 주세요' : '') + '">' + (F.busy === '넣기' ? '넣는 중…' : '추가 예정 ' + pend + '건 지금 가계부에 넣기') + '</button>') + '</div></div>' +
      mark('fixed') + banner(F.err) + banner(F.msg, 'ok') + done +
      '<div class="tbl-wrap"><table class="tbl fx"><thead><tr><th class="ck">사용</th><th>일</th><th>구분</th><th>분류</th><th>내용</th><th class="num">금액</th><th>결제수단</th><th>계좌 (출금 · 입금)</th><th>연결</th><th>메모</th><th>상태</th><th></th></tr></thead><tbody>' +
      (body || '<tr><td class="empty" colspan="12">고정 내역이 없어요. + 새 줄로 추가해 주세요.</td></tr>') + '</tbody></table></div>' +
      '<p class="note">\'사용\'을 켠 줄은 가계부를 올릴 때 그달 날짜로 함께 들어가요. 가계부에 같은 금액·내용이 이미 있으면 \'이미 입력됨\'으로 바뀌고 건너뛰어요. 새 적금은 구분을 저축/투자로, 출금 계좌는 급여통장, 입금 계좌는 그 적금 계좌로 해 주세요. 적금 계좌가 목록에 없으면 먼저 시트 설정 탭 계좌 표에 추가해 주세요.</p>' +
      '<div class="adm-foot" id="ffoot" data-sync="foot">' + fFoot() + '</div><div style="height:80px"></div>';
  }
  function saveFixed() {
    if (!ready(F)) return;
    var ch = fChanged();
    var rows = ch.map(function (x) {
      if (F.del[x.key]) return { r: x.o.r, del: true };
      var o = { r: x.o.r };
      FX_F.forEach(function (f) { var v = fv(x, f); o[f] = f === 'a' || f === 'day' ? numIn(v) : v; });
      return o;
    });
    F.busy = '저장'; F.err = ''; F.msg = ''; F.done = null; host.render();
    api('fixedSave', { month: F.month, rows: rows }).then(function (d) {
      var c = d.count; F.edit = {}; F.del = {}; put('fixed', d); stale([A, H]);
      F.msg = '고정 내역을 저장했어요 (새로 ' + c.add + ' · 고침 ' + c.change + (c.del ? ' · 지움 ' + c.del : '') + ')';
    }).catch(function (e) { F.err = '저장하지 못했어요: ' + e.message; stale([F]); })
      .then(function () { F.busy = ''; host.render(); });
  }
  function insertFixed() {
    if (!ready(F)) return;
    F.busy = '넣기'; F.err = ''; F.msg = ''; host.render();
    api('fixedInsert', { month: F.month }).then(function (d) { F.edit = {}; F.del = {}; put('fixed', d); F.done = d.done; stale([T, Y, L, H]); host.refresh(true); })
      .catch(function (e) { F.err = '넣지 못했어요: ' + e.message; stale([F, T, Y, L, H]); })
      .then(function () { F.busy = ''; host.render(); });
  }
  function click2(a, t) {
    var k = t.getAttribute('data-k');
    if (a === 'vsave') saveVals();
    else if (a === 'fset') folioSet();
    else if (a === 'frelink') { V.relink = !V.relink; V.folioErr = ''; host.render(); }
    else if (a === 'vuse') { var it0 = vItems().filter(function (x) { return x.acct === k; })[0], fv0 = it0 && fVal(it0); if (fv0) { V.edit[k] = { v: fv0.v, memo: '폴리오 ' + md(fv0.d) }; host.render(); } }
    else if (a === 'tinsert') insertSettle();
    else if (a === 'fsave') saveFixed();
    else if (a === 'finsert') insertFixed();
    else if (a === 'freset') { F.edit = {}; F.del = {}; host.render(); }
    else if (a === 'fadd') { F.seq++; F.edit['n' + F.seq] = {}; F.msg = ''; host.render(); setTimeout(function () { var w = document.querySelector('.tbl.fx tbody tr:last-child input[data-f="n"]'); if (w) { w.focus(); w.scrollIntoView({ block: 'center' }); } }, 0); }
    else if (a === 'fdel') {
      if (k.charAt(0) === 'n') { delete F.edit[k]; host.render(); return true; }
      if (F.delAsk !== k) { F.delAsk = k; host.render(); setTimeout(function () { if (F.delAsk === k) { F.delAsk = ''; host.render(); } }, 4000); return true; }
      F.delAsk = ''; F.del[k] = true; host.render();
    }
    else if (a === 'fundel') { delete F.del[k]; host.render(); }
    else return false;
    return true;
  }
  function change2(a, t) {
    var k = t.getAttribute('data-k'), f = t.getAttribute('data-f');
    if (a === 'vmonth') { V.msg = ''; V.edit = {}; V.month = t.value; V.picked = true; host.render(); }
    else if (a === 'tmonth') { T.month = t.value; T.picked = true; host.render(); }
    else if (a === 'fmonth') { if (fChanged().length && !confirmLose()) { t.value = F.month; return true; } F.done = null; F.msg = ''; loadFixed(t.value); }
    else if (a === 'vmap') folioMap(k, t.value);
    else if (a === 'vin') {
      (V.edit[k] = V.edit[k] || {})[f] = t.value;
      if (f === 'v') { var n = numIn(t.value); t.value = n != null ? comma(n) : ''; }
      var it = vItems().filter(function (x) { return x.acct === k; })[0], cell = document.getElementById('vdiff-' + k.replace(/\s/g, '_'));
      if (it && cell) { var n2 = numIn(vVal(it, 'v')), pv = it.prev ? it.prev.v : null, df = n2 != null && pv != null ? n2 - pv : null; cell.innerHTML = df == null ? '' : '<span class="' + (df > 0 ? 'up' : df < 0 ? 'down' : '') + '">' + esc(sgnMan(df)) + '</span>'; }
      var ft = document.getElementById('vfoot'); if (ft) ft.innerHTML = vFoot();
    }
    else if (a === 'fin') {
      var e = (F.edit[k] = F.edit[k] || {});
      e[f] = f === 'use' ? t.checked : t.value;
      if (f === 't') clearHidden(e, t.value);
      if (f === 'c') {
        var x = fRows().filter(function (y) { return y.key === k; })[0];
        var cl = ((F.data.options.cats || {})[fv(x, 't')] || []).filter(function (c) { return c.name === t.value; })[0];
        e.s = cl && cl.subs.length === 1 ? cl.subs[0] : '';
      }
      if (t.tagName === 'SELECT' || f === 'use') host.render();
      else { if (f === 'a') { var na = numIn(t.value); t.value = na != null ? comma(na) : ''; } var ff = document.getElementById('ffoot'); if (ff) ff.innerHTML = fFoot(); }
    }
    else return false;
    return true;
  }
  // 구분을 바꾸면 새 구분에서 안 보이는 칸은 비움 (남아 있으면 계좌 잔액이 틀어져요)
  function clearHidden(e, type) { e.c = ''; e.s = ''; if (type !== '지출') e.p = ''; else e.i = ''; if (type === '수입') e.o = ''; }
  function confirmLose() { return window.confirm('저장하지 않은 고정 내역 변경이 있어요. 버리고 다른 달로 갈까요?'); }

  /* ======================= 3단계: 가계부 내역 · 계좌·자산 ======================= */
  var L = { data: null, busy: '', err: '', msg: '', month: '', t: '', q: '', edit: {}, del: {}, delAsk: '', limit: 200 };
  var A = { data: null, busy: '', err: '', msg: '', open: 0, form: null };
  var LC = ['r', 'd', 't', 'c', 's', 'n', 'a', 'p', 'o', 'i', 'l', 'm', 'b'];
  function lObj(row) { var o = {}; LC.forEach(function (k, i) { o[k] = row[i]; }); return o; }
  function takeLedger(d) {
    var rows = function (x) { return byKey(x && x.rows, function (r) { return String(r[0]); }, function (r) { return r; }); };
    if (Object.keys(L.edit).length || Object.keys(L.del).length) rebase(L, rows(L.data), rows(d)); else L.moved = '';
    L.data = d; L.rows = d.rows.map(lObj);
    var ms = lMonths(); if (!L.picked || ms.indexOf(L.month) < 0) L.month = ms[0] || '';
  }
  function lMonths() { var seen = {}; (L.rows || []).forEach(function (o) { if (o.d) seen[o.d.slice(0, 7)] = true; }); return Object.keys(seen).sort().reverse(); }
  function lv(o, f) { var e = L.edit[o.r]; return e && f in e ? e[f] : o[f]; }
  function lShown() {
    var q = L.q.trim().toLowerCase();
    return (L.rows || []).filter(function (o) {
      if (!q && L.month && o.d.slice(0, 7) !== L.month) return false;
      if (L.t && o.t !== L.t) return false;
      if (q && [o.d, o.c, o.s, o.n, o.p, o.o, o.i, o.l, o.m, String(o.a)].join(' ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).sort(function (x, y) { return x.d < y.d ? 1 : x.d > y.d ? -1 : y.r - x.r; });
  }
  function lChanged() {
    return (L.rows || []).filter(function (o) {
      if (L.del[o.r]) return true;
      var e = L.edit[o.r]; if (!e) return false;
      return Object.keys(e).some(function (f) { return f === 'a' ? numIn(e[f]) !== numIn(o[f]) : String(e[f]) !== String(o[f]); });
    });
  }
  function lProblem(o) {
    if (L.del[o.r]) return '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(lv(o, 'd'))) return '날짜를 2026-12-31 모양으로';
    if (!(numIn(lv(o, 'a')) > 0)) return '금액을 적어 주세요';
    var t = lv(o, 't');
    if ((t === '지출' || t === '수입') && !lv(o, 'c')) return '대분류를 골라 주세요';
    return '';
  }
  function lSel(o, f, list, ph, dis) {
    var cur = lv(o, f) || '', opts = list.slice(); if (cur && opts.indexOf(cur) < 0) opts.unshift(cur);
    return '<select class="cell-sel plain" data-adm="lin" data-k="' + o.r + '" data-f="' + f + '"' + (dis ? ' disabled' : '') + '><option value="">' + esc(ph) + '</option>' +
      opts.map(function (v) { return '<option' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('') + '</select>';
  }
  function lIn(o, f, ph, cls) {
    var v = lv(o, f); if (f === 'a' && numIn(v) != null) v = comma(numIn(v));
    return '<input class="cell-in' + (cls ? ' ' + cls : '') + '" data-adm="lin" data-k="' + o.r + '" data-f="' + f + '" value="' + esc(v == null ? '' : v) + '" placeholder="' + esc(ph) + '"' + (f === 'a' ? ' inputmode="numeric"' : '') + '>';
  }
  function lRow(o) {
    var opt = L.data.options, del = !!L.del[o.r], open = !!L.edit[o.r] || del;
    var tcls = o.t === '수입' ? 'inc' : o.t === '지출' ? 'exp' : '';
    if (!open) {
      var acct = [o.p, o.o, o.i].filter(Boolean).join(' → ');
      return '<tr><td>' + esc(md(o.d)) + '</td><td class="' + tcls + '">' + esc(o.t) + '</td><td>' + esc([o.c, o.s].filter(Boolean).join(' · ')) + '</td><td class="wrap">' + esc(o.n) + '</td><td class="num">' + comma(o.a) + '</td><td class="wrap muted">' + esc(acct) + '</td><td class="muted">' + esc([o.l, o.m].filter(Boolean).join(' · ')) + '</td>' +
        '<td class="muted">' + o.r + '</td><td><button class="btn ghost sm" data-adm="ledit" data-k="' + o.r + '">고치기</button></td></tr>';
    }
    var t = lv(o, 't'), cats = (opt.cats || {})[t] || [], cur = cats.filter(function (c) { return c.name === lv(o, 'c'); })[0] || { subs: [] }, hasCat = t === '지출' || t === '수입';
    var acc = opt.accounts || [], prob = lProblem(o), ask = L.delAsk === String(o.r);
    return '<tr class="' + (del ? 'st-skip' : prob ? 'st-flag' : 'editing') + '"><td>' + lIn(o, 'd', '날짜', 'w-date') + '</td><td>' + lSel(o, 't', opt.types || [], '구분', del) + '</td>' +
      '<td><div class="stack">' + lSel(o, 'c', cats.map(function (c) { return c.name; }), hasCat ? '대분류' : '분류 없음', del || !hasCat) + (hasCat ? lSel(o, 's', cur.subs, '소분류', del) : '') + '</div></td>' +
      '<td>' + lIn(o, 'n', '내용', 'w-name') + '</td><td class="num">' + lIn(o, 'a', '금액', 'w-amt num') + '</td>' +
      '<td><div class="stack">' + (t === '지출' ? lSel(o, 'p', opt.pay || [], '결제수단', del) : '') + (t !== '수입' ? lSel(o, 'o', acc, '출금 계좌', del) : '') + (t !== '지출' ? lSel(o, 'i', acc, '입금 계좌', del) : '') + '</div></td>' +
      '<td><div class="stack">' + lSel(o, 'l', (opt.dues || []).concat(opt.debts || []), '연결', del) + lIn(o, 'm', '메모', 'w-memo') + '</div></td>' +
      '<td class="muted">' + o.r + (prob ? '<div class="tiny warn">' + esc(prob) + '</div>' : '') + '</td>' +
      '<td><div class="stack">' + (del ? '<button class="btn ghost sm" data-adm="lundel" data-k="' + o.r + '">살리기</button>' : '<button class="btn ghost sm" data-adm="lcancel" data-k="' + o.r + '">그대로</button><button class="btn ghost sm' + (ask ? ' danger' : '') + '" data-adm="ldel" data-k="' + o.r + '">' + (ask ? '한 번 더' : '지우기') + '</button>') + '</div></td></tr>';
  }
  function lFoot() {
    var ch = lChanged(), bad = ch.filter(lProblem), dn = ch.filter(function (o) { return L.del[o.r]; }).length;
    return '<div><b>' + (ch.length ? '바뀐 줄 ' + ch.length + '개' + (dn ? ' (지울 줄 ' + dn + '개)' : '') : '고칠 줄의 \'고치기\'를 눌러 주세요') + '</b><span>' + (bad.length ? '확인할 줄: ' + esc(lProblem(bad[0])) : '저장하면 시트 가계부 기록에 바로 반영돼요. 그사이 시트에서 바뀐 줄은 건너뛰어요') + '</span></div>' +
      '<div class="foot-btns">' + (ch.length ? '<button class="btn ghost sm" data-adm="lreset">바꾼 것 취소</button>' : '') + '<button class="btn sm" data-adm="lsave"' + (!ch.length || bad.length || !ready(L) ? ' disabled' : '') + '>' + (L.busy === '저장' ? '저장하는 중…' : '저장') + '</button></div>';
  }
  function viewLedger() {
    need('ledger');
    var top = head('가계부 내역', '시트의 가계부 기록을 달별로 보고, 잘못 들어간 줄을 고치거나 지워요.', 0);
    if (!L.data) return top + again(L.loadErr, 'ledger');
    var all = lShown(), shown = all.slice(0, L.limit);
    var sum = { '수입': 0, '지출': 0, '저축/투자': 0 }; all.forEach(function (o) { if (o.t in sum) sum[o.t] += numIn(o.a) || 0; });
    var types = ['', '지출', '수입', '저축/투자', '이체', '부채상환'];
    var bar = '<div class="adm-bar"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap">' + monthSel('lmonth', lMonths(), L.month) +
      '<div class="chips">' + types.map(function (t) { return '<button class="chip" data-adm="ltype" data-k="' + esc(t) + '" aria-pressed="' + (L.t === t) + '">' + esc(t || '전체') + '</button>'; }).join('') + '</div>' +
      '<input class="cell-in" id="lq" data-adm="lq" style="width:220px;height:36px" placeholder="내용·분류·금액 찾기 (전체 기간)" value="' + esc(L.q) + '"></div>' + mark('ledger') + '</div>';
    var info = '<p class="note" style="margin:0">' + (L.q ? '"' + esc(L.q) + '" 찾은 줄 ' : esc(ymText(L.month)) + ' ') + comma(all.length) + '줄 · 수입 ' + man(sum['수입']) + ' · 지출 ' + man(sum['지출']) + ' · 저축/투자 ' + man(sum['저축/투자']) + '</p>';
    return top + bar + banner(L.err) + banner(L.msg, 'ok') + info +
      '<div class="tbl-wrap"><table class="tbl fx ledger"><thead><tr><th>날짜</th><th>구분</th><th>분류</th><th>내용</th><th class="num">금액</th><th>결제·계좌</th><th>연결·메모</th><th>행</th><th></th></tr></thead><tbody>' +
      (shown.map(lRow).join('') || '<tr><td class="empty" colspan="9">맞는 줄이 없어요</td></tr>') + '</tbody></table></div>' +
      (all.length > shown.length ? '<div class="row" style="justify-content:center"><button class="btn ghost sm" data-adm="lmore">' + comma(all.length - shown.length) + '줄 더 보기</button></div>' : '') +
      '<p class="note">지운 줄은 되돌릴 수 없어요. 고친 기록은 시트의 \'앱 기록\' 탭에 남아요. 올리기 묶음으로 들어온 줄을 고친 뒤 그 묶음을 되돌리면 고친 줄도 함께 지워져요.</p>' +
      '<div class="adm-foot" id="lfoot" data-sync="foot">' + lFoot() + '</div><div style="height:80px"></div>';
  }
  function saveLedger() {
    if (!ready(L)) return;
    var ch = lChanged();
    var rows = ch.map(function (o) {
      var x = { r: o.r, orig: { d: o.d, a: o.a, n: o.n } };
      if (L.del[o.r]) { x.del = true; return x; }
      ['d', 't', 'c', 's', 'n', 'a', 'p', 'o', 'i', 'l', 'm'].forEach(function (f) { x[f] = f === 'a' ? numIn(lv(o, f)) : lv(o, f); });
      return x;
    });
    L.busy = '저장'; L.err = ''; L.msg = ''; host.render();
    api('ledgerSave', { rows: rows }).then(function (d) {
      L.edit = {}; L.del = {}; put('ledger', d); stale([T, Y, F, H]);
      var c = d.count; L.msg = '저장했어요 (고침 ' + c.change + (c.del ? ' · 지움 ' + c.del : '') + ')' + (c.skip ? ' · 시트에서 그사이 바뀐 ' + c.skip + '줄(' + d.skipped.join(', ') + '행)은 건너뛰었어요' : '');
      host.refresh(true);
    }).catch(function (e) { L.err = '저장하지 못했어요: ' + e.message; stale([L]); })
      .then(function () { L.busy = ''; host.render(); });
  }

  // ---------- 계좌·자산 ----------
  function takeAccounts(d) {
    var f = A.form, at = function (x) { return JSON.stringify(((x && x.items) || []).filter(function (y) { return y.r === f.r; })[0]); };
    A.moved = '';
    if (f && f.r && A.data && at(A.data) !== at(d)) { A.form = null; A.moved = f.name + ' 계좌가 그사이 시트에서 바뀌었어요. 새 내용을 보고 다시 고쳐 주세요.'; }
    A.data = d;
  }
  function pctTxt(r) { return r == null ? '' : (Math.round(r * 10000) / 100) + '%'; }
  function aForm() {
    var d = A.data, f = A.form, isNew = !f.r;
    var sel = function (k, list, ph) { return '<select class="cell-sel plain" data-adm="ain" data-f="' + k + '"><option value="">' + esc(ph) + '</option>' + list.map(function (v) { return '<option' + (v === f[k] ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('') + '</select>'; };
    var inp = function (k, ph, w, extra) { return '<input class="cell-in" data-adm="ain" data-f="' + k + '" value="' + esc(f[k] == null ? '' : f[k]) + '" placeholder="' + esc(ph) + '" style="width:' + (w || 150) + 'px"' + (extra || '') + '>'; };
    var saving = f.group === '현금/예적금' || f.group === '연금' || f.group === '투자';
    var shortAcc = d.items.filter(function (x) { return x.group === '단기자산'; }).map(function (x) { return x.name; });
    var mine = isNew ? [] : (d.items.filter(function (x) { return x.r === f.r; })[0] || { fixed: [] }).fixed;
    var fixedBox = '';
    if (mine.length > 1) fixedBox = '<p class="note" style="margin:0">고정 내역에 이 계좌로 들어가는 저축/투자 줄이 ' + mine.length + '개 있어요. 매달 납입은 고정 내역 화면에서 직접 고쳐 주세요.</p>';
    else if (mine.length === 1) fixedBox = '<div class="fixbox"><label class="ckline"><input type="checkbox" data-adm="ain" data-f="fuse"' + (f.fuse ? ' checked' : '') + '> 매달 자동으로 넣기 (고정 내역에 있는 줄)</label>' +
      '<div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;justify-content:flex-start;font-size:13px">매달 ' + inp('fday', '일', 54, ' inputmode="numeric"') + '일, ' + sel('ffrom', shortAcc.indexOf(f.ffrom) < 0 && f.ffrom ? [f.ffrom].concat(shortAcc) : shortAcc, '나가는 계좌') + '에서 월 납입액(' + esc(f.monthly || '-') + '원)만큼</div>' +
      '<p class="tiny">저장하면 고정 내역 줄의 켜짐·날짜·계좌·금액도 여기 값으로 맞춰요.</p></div>';
    else if (saving) fixedBox = '<label class="ckline"><input type="checkbox" data-adm="ain" data-f="mkFixed"' + (f.mkFixed ? ' checked' : '') + '> 매달 자동으로 넣기 (고정 내역에 저축/투자 줄 추가)</label>' +
      (f.mkFixed ? '<div class="row" style="gap:8px;flex-wrap:wrap;align-items:center;justify-content:flex-start;font-size:13px">매달 ' + inp('fday', '일', 54, ' inputmode="numeric"') + '일, ' + sel('ffrom', shortAcc, '나가는 계좌') + '에서 월 납입액만큼</div>' : '');
    return '<section class="card acc-form"><h2>' + (isNew ? '새 계좌·자산' : esc(f.name) + ' 고치기') + '</h2>' +
      '<div class="form-grid">' +
      '<label>이름' + (isNew ? inp('name', '예: 하은 새적금', 200) : '<b>' + esc(f.name) + '</b>') + '</label>' +
      '<label>자산 구분' + sel('group', d.groups, '고르기') + '</label>' +
      '<label>종류' + sel('kind', d.kinds, '고르기') + '</label>' +
      '<label>소유자' + sel('owner', d.owners, '고르기') + '</label>' +
      '<label>금융기관' + inp('bank', '예: IBK', 140) + '</label>' +
      '<label>금리(연, %)' + inp('rate', '예: 3.5', 90, ' inputmode="decimal"') + '</label>' +
      '<label>가입일' + inp('from', '2026-12-31', 120) + '</label>' +
      '<label>만기일' + inp('to', '2029-12-31', 120) + '</label>' +
      '<label>월 납입액' + inp('monthly', '예: 300,000', 120, ' inputmode="numeric"') + '</label></div>' + fixedBox +
      '<p class="note" style="margin:0">' + (isNew ? '시작 잔액은 시작 연도 1월 1일 기준이라 새 계좌는 비워 둬요. 잔액은 가계부의 입금(저축/투자)으로 쌓여요. 이미 돈이 들어 있는 계좌면 가계부에 입금 줄을 한 번 넣어 주세요.' : '이름과 시작 잔액은 가계부 기록과 이어져 있어서 여기서 바꾸지 않아요. 바꿔야 하면 시트에서 직접 고쳐 주세요.') + '</p>' +
      banner(A.formErr) +
      '<div class="foot-btns" data-sync="aform"><button class="btn ghost sm" data-adm="aclose">닫기</button><button class="btn sm" data-adm="asave"' + off(A) + '>' + (A.busy === '저장' ? '저장하는 중…' : isNew ? '추가' : '저장') + '</button></div></section>';
  }
  function viewAccounts() {
    need('accounts');
    var top = head('계좌·자산', "시트 설정 탭의 계좌 표예요. 새 예적금이나 투자 계좌를 여기서 추가하면 가계부·고정 내역 목록에 바로 나와요.", 0);
    if (!A.data) return top + again(A.loadErr, 'accounts');
    var d = A.data, order = d.groups;
    var rows = order.map(function (g) {
      var list = d.items.filter(function (x) { return x.group === g; });
      if (!list.length) return '';
      return '<tr class="sec"><td colspan="9"><span class="dot" style="background:' + (GC[g] || '#C9CDD3') + '"></span><b>' + esc(g) + '</b> <span class="muted">' + list.length + '개</span></td></tr>' + list.map(function (x) {
        var fx = x.fixed.length ? x.fixed.map(function (f) { return (f.use ? '' : '(꺼짐) ') + '매달 ' + f.day + '일 ' + comma(f.a); }).join(', ') : '';
        return '<tr><td><b>' + esc(x.name) + '</b></td><td>' + esc(x.kind) + '</td><td>' + esc(x.owner) + '</td><td>' + esc(x.bank) + '</td><td class="num">' + esc(pctTxt(x.rate)) + '</td>' +
          '<td>' + esc(x.from) + (x.to ? ' ~ ' + esc(x.to) : '') + '</td><td class="num">' + (x.monthly ? comma(x.monthly) : '') + '</td><td class="muted">' + esc(fx) + '</td>' +
          '<td><button class="btn ghost sm" data-adm="aedit" data-k="' + x.r + '">고치기</button></td></tr>';
      }).join('');
    }).join('');
    var others = d.items.filter(function (x) { return order.indexOf(x.group) < 0; });
    return top +
      '<div class="adm-bar"><span class="muted">계좌 ' + d.items.length + ' / ' + d.max + '줄</span><button class="btn sm" data-adm="anew">+ 새 계좌·자산</button></div>' +
      mark('accounts') + banner(A.err) + banner(A.msg, 'ok') + (A.form ? aForm() : '') +
      '<div class="tbl-wrap" style="max-height:none"><table class="tbl"><thead><tr><th>이름</th><th>종류</th><th>소유자</th><th>금융기관</th><th class="num">금리</th><th>가입 ~ 만기</th><th class="num">월 납입액</th><th>고정 내역</th><th></th></tr></thead><tbody>' + rows +
      (others.length ? '<tr class="sec"><td colspan="9"><b>구분 없음</b></td></tr>' + others.map(function (x) { return '<tr><td>' + esc(x.name) + '</td><td colspan="7"></td><td><button class="btn ghost sm" data-adm="aedit" data-k="' + x.r + '">고치기</button></td></tr>'; }).join('') : '') +
      '</tbody></table></div>' +
      '<p class="note">투자·연금 계좌를 추가하면 투자금 관리 표에도 넣고, 월말 평가액 화면에 나와요. 계좌를 지우는 건 가계부 기록이 이어져 있어서 시트에서 직접 해 주세요.</p>';
  }
  function saveAccount() {
    var f = A.form; if (!ready(A)) return;
    if (!f.r && !String(f.name || '').trim()) { A.formErr = '이름을 적어 주세요'; host.render(); return; }
    if (!f.group) { A.formErr = '자산 구분을 골라 주세요'; host.render(); return; }
    if ((f.mkFixed && !f.hasOne || f.hasOne && f.fuse) && !(numIn(f.monthly) > 0)) { A.formErr = '매달 넣으려면 월 납입액을 적어 주세요'; host.render(); return; }
    if ((f.mkFixed || f.hasOne) && !f.ffrom) { A.formErr = '매달 돈이 나갈 계좌를 골라 주세요'; host.render(); return; }
    if ((f.from && !/^\d{4}-\d{2}-\d{2}$/.test(f.from)) || (f.to && !/^\d{4}-\d{2}-\d{2}$/.test(f.to))) { A.formErr = '가입일·만기일은 2026-12-31 모양으로 적어 주세요'; host.render(); return; }
    var body = { r: f.r || 0, orig: f.orig, name: f.name, kind: f.kind, group: f.group, owner: f.owner, bank: f.bank, rate: numIn(f.rate) == null ? null : numIn(f.rate) / 100, from: f.from, to: f.to, monthly: numIn(f.monthly) };
    if (f.mkFixed && !f.hasOne) body.fixed = { day: numIn(f.fday), from: f.ffrom };
    if (f.hasOne) {
      var dd = numIn(f.fday);
      if (!(dd >= 1 && dd <= 31)) { A.formErr = '매달 날짜(일)를 1~31로 적어 주세요'; host.render(); return; }
      body.fixedEdit = { use: !!f.fuse, day: dd, from: f.ffrom };
    }
    A.busy = '저장'; A.formErr = ''; host.render();
    api('accountSave', body).then(function (d) {
      A.form = null; put('accounts', d); A.msg = (f.r ? d.saved.name + '을(를) 고쳤어요' : d.saved.name + '을(를) 설정 탭 ' + d.saved.r + '행에 추가했어요') + (d.saved.notes.length ? ' · ' + d.saved.notes.join(' · ') : '');
      stale([F, V, L, T, Y, H]); host.refresh(true);
    }).catch(function (e) { A.formErr = e.message; stale([A]); })
      .then(function () { A.busy = ''; host.render(); });
  }
  function click3(a, t) {
    var k = t.getAttribute('data-k');
    if (a === 'ltype') { L.t = k; L.limit = 200; host.render(); }
    else if (a === 'lmore') { L.limit += 300; host.render(); }
    else if (a === 'ledit') { L.edit[k] = L.edit[k] || {}; L.msg = ''; host.render(); }
    else if (a === 'lcancel') { delete L.edit[k]; host.render(); }
    else if (a === 'ldel') {
      if (L.delAsk !== k) { L.delAsk = k; host.render(); setTimeout(function () { if (L.delAsk === k) { L.delAsk = ''; host.render(); } }, 4000); return true; }
      L.delAsk = ''; L.del[k] = true; host.render();
    }
    else if (a === 'lundel') { delete L.del[k]; host.render(); }
    else if (a === 'lreset') { L.edit = {}; L.del = {}; host.render(); }
    else if (a === 'lsave') saveLedger();
    else if (a === 'anew') { A.form = { r: 0, group: '현금/예적금', kind: '적금', owner: '', mkFixed: true, fday: '25' }; A.msg = ''; A.formErr = ''; host.render(); }
    else if (a === 'aedit') {
      var x = A.data.items.filter(function (y) { return String(y.r) === k; })[0]; if (!x) return true;
      A.form = { r: x.r, orig: x.name, name: x.name, group: x.group, kind: x.kind, owner: x.owner, bank: x.bank, rate: x.rate == null ? '' : String(Math.round(x.rate * 10000) / 100), from: x.from, to: x.to, monthly: x.monthly == null ? '' : comma(x.monthly), mkFixed: false, fday: x.from ? String(Number(x.from.slice(8, 10))) : '25' };
      if (x.fixed.length === 1) { A.form.fuse = !!x.fixed[0].use; A.form.fday = String(x.fixed[0].day || ''); A.form.ffrom = x.fixed[0].o; A.form.fdayTouched = true; A.form.hasOne = true; }
      A.msg = ''; A.formErr = ''; host.render(); window.scrollTo(0, 0);
    }
    else if (a === 'aclose') { A.form = null; host.render(); }
    else if (a === 'asave') saveAccount();
    else return false;
    return true;
  }
  function change3(a, t) {
    var k = t.getAttribute('data-k'), f = t.getAttribute('data-f');
    if (a === 'lmonth') { L.month = t.value; L.picked = true; L.q = ''; L.limit = 200; host.render(); }
    else if (a === 'lq') { L.q = t.value; L.limit = 200; host.render(); }
    else if (a === 'lin') {
      var e = (L.edit[k] = L.edit[k] || {});
      e[f] = t.value;
      if (f === 't') clearHidden(e, t.value);
      if (f === 'c') {
        var o = (L.rows || []).filter(function (y) { return String(y.r) === k; })[0];
        var cl = ((L.data.options.cats || {})[lv(o, 't')] || []).filter(function (c) { return c.name === t.value; })[0];
        e.s = cl && cl.subs.length === 1 ? cl.subs[0] : '';
      }
      if (t.tagName === 'SELECT') host.render();
      else { if (f === 'a') { var n = numIn(t.value); t.value = n != null ? comma(n) : ''; } var ft = document.getElementById('lfoot'); if (ft) ft.innerHTML = lFoot(); }
    }
    else if (a === 'ain') {
      A.form[f] = t.type === 'checkbox' ? t.checked : t.value;
      if (f === 'monthly') { var m = numIn(t.value); t.value = A.form.monthly = m != null ? comma(m) : ''; }
      if (f === 'fday') A.form.fdayTouched = true;
      if (f === 'from' && /^\d{4}-\d{2}-\d{2}$/.test(t.value) && !A.form.fdayTouched) { A.form.fday = String(Number(t.value.slice(8, 10))); var fd = document.querySelector('input[data-adm="ain"][data-f="fday"]'); if (fd) fd.value = A.form.fday; }
      if (t.tagName === 'SELECT' || t.type === 'checkbox') host.render();
    }
    else return false;
    return true;
  }

  /* ======================= 4단계: 분류 · 결제수단 · 앱 카테고리 연결 ======================= */
  // form.what = addCat 대분류 추가, addSub 소분류 추가, cat·sub 이름 고치기, pay 결제수단, map 카테고리 연결, pmap 지불 방식 연결
  var K = { data: null, busy: '', err: '', msg: '', tab: 'cat', t: '지출', form: null, formErr: '', ask: '', delAsk: false, edit: {} };   // edit = 고치는 중인 월 예산 { 칸: 적은 글자 }
  function kFind(d, f) {   // 고치는 줄이 시트에 지금 어떻게 있는지
    if (!d || !f) return null;
    var by = function (list) { return list.filter(function (x) { return x.r === f.r; })[0]; };
    if (f.what === 'pay') return by(d.pays); if (f.what === 'map') return by(d.maps); if (f.what === 'pmap') return by(d.pmaps);
    return d.cats[f.t].list.filter(function (x) { return x.col === f.col; })[0];
  }
  function takeCats(d) {
    var f = K.form;
    var buds = function (x) { return byKey(x && x.cats['지출'].list, function (c) { return c.col; }, function (c) { return [c.name, c.budget]; }); };
    if (K.data && Object.keys(K.edit).length) rebase(K, buds(K.data), buds(d)); else K.moved = '';
    if (K.data && f && (f.r || f.col) && JSON.stringify(kFind(K.data, f)) !== JSON.stringify(kFind(d, f))) { K.form = null; K.moved = '고치던 줄이 그사이 시트에서 바뀌어 닫았어요. 새 내용을 보고 다시 고쳐 주세요.'; }
    K.data = d;
  }
  function kUse(u) { return [u.l ? '기록 ' + comma(u.l) + '줄' : '', u.f ? '고정 ' + u.f : '', u.m ? '연결 ' + u.m : ''].filter(Boolean).join(' · '); }
  function kFree(u) { return !(u.l || u.f || u.m); }
  // 연결을 바꾸면 올리던 파일을 닫아야 해서, 함께 사라질 것이 있으면 먼저 끝내게 함
  function kHeld() {
    if (S.busy) return '가계부 올리기가 끝난 뒤에 연결을 바꿀 수 있어요.';
    return S.pv && !S.pv.manual && (M.rows.length || mDraft()) ? '가계부 올리기에 직접 추가하던 줄이 아직 시트에 들어가지 않았어요. 먼저 입력하거나 취소한 뒤 연결을 바꿔 주세요.' : '';
  }
  function kForm() {
    var d = K.data, f = K.form, it = f.r || f.col ? kFind(d, f) : null, title = '', body = '', note = '', del = false, save = true;
    var lab = function (n, h) { return '<label>' + esc(n) + h + '</label>'; };
    var inp = function (k, ph, w, x) { return '<input class="cell-in" data-adm="kin" data-f="' + k + '" value="' + esc(f[k] == null ? '' : f[k]) + '" placeholder="' + esc(ph) + '" style="width:' + (w || 180) + 'px"' + (x || '') + '>'; };
    var sel = function (k, list, ph) {
      var o = f[k] && list.indexOf(f[k]) < 0 ? [f[k]].concat(list) : list;
      return '<select class="cell-sel plain" data-adm="kin" data-f="' + k + '"><option value="">' + esc(ph) + '</option>' + o.map(function (v) { return '<option' + (v === f[k] ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('') + '</select>';
    };
    var names = function (list) { return list.map(function (x) { return x.name; }); };
    if (f.what === 'addCat') {
      title = '새 ' + f.t + ' 대분류';
      body = lab('대분류 이름', inp('name', '예: 반려동물')) + lab('소분류 (쉼표로 나눠서)', inp('subs', '예: 사료, 병원, 용품', 205)) + (f.t === '지출' ? lab('월 예산 (없으면 비워 두세요)', inp('budget', '예: 100,000', 130, ' inputmode="numeric"')) : '');
      note = f.t === '지출' ? '연간 보고서의 분류 줄과 예산 합계에도 함께 들어가요.' : '연간 보고서의 수입 분류 줄에도 함께 들어가요.';
    } else if (f.what === 'addSub') {
      title = f.cat + '에 소분류 추가'; body = lab('소분류 이름', inp('name', '예: 간식'));
    } else if (f.what === 'cat' || f.what === 'sub') {
      var x = f.what === 'cat' ? it : it.subs.filter(function (y) { return y.name === f.sub; })[0];
      var lock = f.what === 'cat' ? it.subs.some(function (y) { return y.lock; }) : x.lock;
      title = (f.what === 'sub' ? f.cat + ' › ' : '') + x.name;
      if (lock || !kFree(x.use)) {
        save = false;
        note = lock ? '대출 이자를 따로 계산하는 데 쓰는 분류라 바꾸거나 지울 수 없어요.' : '이미 쓰고 있어요 (' + kUse(x.use) + '). 지난 기록과 어긋나지 않게 이름을 바꾸거나 지울 수 없어요.';
      } else {
        body = lab('이름', inp('name', '')); del = !(f.what === 'sub' && it.subs.length === 1);
        note = '아직 쓴 적이 없어서 이름을 바꾸거나 지울 수 있어요.' + (f.what === 'cat' ? ' 지우면 소분류' + (f.t === '지출' ? '와 월 예산' : '') + '도 함께 지워져요.' : '');
      }
    } else if (f.what === 'pay') {
      title = it ? it.name + ' 고치기' : '새 결제수단';
      body = lab('이름', it && !kFree(it.use) ? '<b>' + esc(it.name) + '</b>' : inp('name', '예: 우석-새카드')) + lab('종류', sel('kind', d.kinds, '고르기')) + lab('사용자', sel('owner', d.owners, '고르기')) +
        lab('빠져나가는 통장', sel('acct', d.accounts, '고르기')) + lab('카드사/은행', inp('bank', '예: 신한카드', 140));
      note = it ? (kFree(it.use) ? '아직 쓴 적이 없어서 이름을 바꾸거나 지울 수 있어요.' : '이미 쓰고 있어서 (' + kUse(it.use) + ') 이름은 바꿀 수 없어요.') : '가계부 앱에서도 이 카드로 적는다면, 추가한 뒤 앱 연결에서 지불 방식도 이어 주세요.';
      del = !!it && kFree(it.use);
    } else if (f.what === 'map') {
      var list = d.cats[f.t].list, cat = list.filter(function (y) { return y.name === f.c; })[0];
      title = it ? '앱 카테고리 연결 고치기' : '새 앱 카테고리 연결';
      body = lab('구분', '<select class="cell-sel plain" data-adm="kin" data-f="t">' + ['지출', '수입'].map(function (v) { return '<option' + (v === f.t ? ' selected' : '') + '>' + v + '</option>'; }).join('') + '</select>') +
        lab('앱 카테고리 (앱에 적힌 그대로)', inp('app', '예: 반려동물')) + lab('대분류', sel('c', names(list).concat(d.excl), '고르기')) + (f.c === d.excl ? '' : lab('소분류', sel('s', cat ? names(cat.subs) : [], '고르기')));
      note = f.c === d.excl ? '(제외)로 두면 이 카테고리는 가계부 기록에 넣지 않아요.' : '다음에 올리는 파일부터 이 분류로 바뀌어요. 이미 넣은 기록은 그대로예요.'; del = !!it;
    } else {
      title = it ? '앱 지불 방식 연결 고치기' : '새 앱 지불 방식 연결';
      body = lab('앱 지불 방식 (앱에 적힌 그대로)', inp('app', '예: 우뿡-새카드')) + lab('결제수단', sel('pay', names(d.pays), '고르기')) + lab('입금 계좌 (수입일 때만, 비워도 돼요)', sel('acct', d.accounts, '입력자의 기본 계좌'));
      note = '다음에 올리는 파일부터 이 결제수단으로 바뀌어요. 이미 넣은 기록은 그대로예요.'; del = !!it;
    }
    var held = f.what === 'map' || f.what === 'pmap' ? kHeld() : '';
    var warn = held ? banner(held) : (f.what === 'map' || f.what === 'pmap') && S.pv && !S.pv.manual ? banner('가계부 올리기에 아직 넣지 않은 파일이 있어요. 연결을 바꾸면 그 파일은 다시 올려야 해요.') : '';
    return '<section class="card acc-form" id="kform"><h2>' + esc(title) + '</h2>' + (body ? '<div class="form-grid">' + body + '</div>' : '') +
      (note ? '<p class="note" style="margin:0">' + esc(note) + '</p>' : '') + warn + banner(K.formErr) +
      '<div class="foot-btns" data-sync="kform"><button class="btn ghost sm" data-adm="kclose">닫기</button>' +
      (del ? '<button class="btn ghost sm' + (K.delAsk ? ' danger' : '') + '" data-adm="kdel"' + (held ? ' disabled' : off(K)) + '>' + (K.delAsk ? '한 번 더 누르면 지워요' : '지우기') + '</button>' : '') +
      (save ? '<button class="btn sm" data-adm="ksave"' + (held ? ' disabled' : off(K)) + '>' + (K.busy ? '저장하는 중…' : K.ask ? '그래도 바꾸기' : it && f.what !== 'addSub' ? '저장' : '추가') + '</button>' : '') + '</div></section>';
  }
  function viewCats() {
    need('cats');
    var top = head('분류·예산·결제수단', '새 분류나 카드를 추가하고, 분류마다 월 예산을 정하고, 가계부 앱의 카테고리가 어느 분류로 들어갈지 정해요.', 0);
    if (!K.data) return top + again(K.loadErr, 'cats');
    var d = K.data, tabs = [['cat', '분류'], ['bud', '예산'], ['pay', '결제수단'], ['map', '앱 연결']], add, body, chip = function (act, k, label, on) { return '<button class="chip" data-adm="' + act + '" data-k="' + k + '" aria-pressed="' + on + '">' + esc(label) + '</button>'; };
    var btn = function (what, label, full) { return '<button class="btn sm" data-adm="kopen" data-w="' + what + '"' + (full ? ' disabled' : '') + '>' + label + '</button>'; };
    var edit = function (what, r) { return '<button class="btn ghost sm" data-adm="kopen" data-w="' + what + '" data-k="' + r + '">고치기</button>'; };
    var table = function (cls, heads, rows) { return '<div class="tbl-wrap" style="max-height:none"><table class="tbl ' + cls + '"><thead><tr>' + heads.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '<th></th></tr></thead><tbody>' + rows + '</tbody></table></div>'; };
    if (K.tab === 'cat') {
      var g = d.cats[K.t], full = g.list.length >= g.max;
      add = '<div class="chips">' + chip('ktype', '지출', '지출 ' + d.cats['지출'].list.length, K.t === '지출') + chip('ktype', '수입', '수입 ' + d.cats['수입'].list.length, K.t === '수입') + '</div>' + btn('addCat', '+ 새 대분류', full);
      body = (full ? '<p class="note">' + K.t + ' 대분류 ' + g.max + '칸이 다 찼어요.</p>' : '') + '<div class="catgrid">' + g.list.map(function (c) {
        return '<section class="card catcard"><div class="row"><button class="catname" data-adm="kopen" data-w="cat" data-k="' + c.col + '">' + esc(c.name) + '</button><span class="tiny">' + (c.budget ? '월 예산 ' + comma(c.budget) + '원' : '') + '</span></div>' +
          '<div class="chips">' + c.subs.map(function (x) { return '<button class="chip sm" data-adm="kopen" data-w="sub" data-k="' + c.col + '" data-s="' + esc(x.name) + '">' + esc(x.name) + '</button>'; }).join('') +
          (c.subs.length < g.subMax ? '<button class="chip sm addsub" data-adm="kopen" data-w="addSub" data-k="' + c.col + '">+ 소분류</button>' : '') + '</div></section>';
      }).join('') + '</div><p class="note">이름을 누르면 어디에 쓰였는지 보여요. 아직 안 쓴 분류만 이름을 바꾸거나 지울 수 있어요.</p>';
    } else if (K.tab === 'bud') {
      var av = bAvg();
      add = '<span class="muted">모든 달에 같은 예산을 써요. 바꾸면 지난달과 비교할 때도 새 예산으로 계산해요</span>';
      body = '<div class="tbl-wrap" style="max-height:none;max-width:720px"><table class="tbl"><thead><tr><th>분류</th><th class="num">' + (av.n ? '지난 ' + av.n + '개월 월평균' : '월평균') + '</th><th class="num">월 예산</th></tr></thead><tbody>' +
        d.cats['지출'].list.map(function (c) {
          return '<tr><td><b>' + esc(c.name) + '</b></td><td class="num muted">' + (av.n ? comma(av.by[c.name] || 0) : '-') + '</td><td class="num"><input class="cell-in num" data-adm="bin" data-k="' + c.col + '" inputmode="numeric" placeholder="예산 없음" aria-label="' + esc(c.name) + ' 월 예산" value="' + esc(bText(c)) + '"' + (K.busy ? ' disabled' : '') + '></td></tr>';
        }).join('') + '<tr class="sum"><td>합계</td><td class="num">' + (av.n ? comma(av.total) : '-') + '</td><td class="num" id="bsum" style="padding-right:17px">' + bSum() + '</td></tr></tbody></table></div>' +
        banner(K.formErr) + '<div class="foot-btns" data-sync="bfoot"><button class="btn ghost sm" data-adm="breset"' + off(K) + '>바꾼 것 취소</button><button class="btn sm" data-adm="bsave"' + off(K) + '>' + (K.busy ? '저장하는 중…' : '예산 저장') + '</button></div>';
    } else if (K.tab === 'pay') {
      add = '<span class="muted">결제수단 ' + d.pays.length + ' / ' + d.payMax + '개</span>' + btn('pay', '+ 새 결제수단', d.pays.length >= d.payMax);
      body = table('', ['이름', '종류', '사용자', '빠져나가는 통장', '카드사/은행', '쓰인 곳'], d.pays.map(function (x) {
        return '<tr><td><b>' + esc(x.name) + '</b></td><td>' + esc(x.kind) + '</td><td>' + esc(x.owner) + '</td><td>' + esc(x.acct) + '</td><td>' + esc(x.bank) + '</td><td class="muted">' + esc(kUse(x.use) || '아직 없음') + '</td><td>' + edit('pay', x.r) + '</td></tr>';
      }).join(''));
    } else {
      add = '<span class="muted">가계부 앱에서 내보낸 파일을 바꾸는 규칙이에요</span><span class="chips">' + btn('map', '+ 카테고리 연결', !d.mapFree) + btn('pmap', '+ 지불 방식 연결') + '</span>';
      body = '<section class="card"><h2>앱 카테고리 → 분류</h2>' + table('', ['구분', '앱 카테고리', '가계부 분류'], ['지출', '수입'].map(function (t) {
        return d.maps.filter(function (x) { return x.t === t; }).map(function (x) {
          return '<tr><td class="' + (t === '수입' ? 'inc' : 'exp') + '">' + t + '</td><td><b>' + esc(x.app) + '</b></td><td>' + (x.c === d.excl ? '<span class="muted">넣지 않음 · ' + esc(x.s) + '</span>' : esc(x.c + ' › ' + x.s)) + '</td><td>' + edit('map', x.r) + '</td></tr>';
        }).join('');
      }).join('')) + '</section><section class="card"><h2>앱 지불 방식 → 결제수단</h2>' + table('', ['앱 지불 방식', '결제수단', '입금 계좌 (수입일 때)'], d.pmaps.map(function (x) {
        return '<tr><td><b>' + esc(x.app) + '</b></td><td>' + esc(x.pay) + '</td><td>' + (x.acct ? esc(x.acct) : '<span class="muted">입력자의 기본 계좌</span>') + '</td><td>' + edit('pmap', x.r) + '</td></tr>';
      }).join('')) + '</section>';
    }
    return top + '<div class="chips" role="group" aria-label="보기">' + tabs.map(function (x) { return chip('ktab', x[0], x[1], K.tab === x[0]); }).join('') + '</div>' +
      mark('cats') + banner(K.msg, 'ok') + (K.form ? kForm() : '') + '<div class="adm-bar">' + add + '</div>' + body;
  }
  // ---------- 월 예산 ----------
  function bText(c) { return K.edit[c.col] != null ? K.edit[c.col] : c.budget ? comma(c.budget) : ''; }
  function bSum() { return comma(K.data.cats['지출'].list.reduce(function (s, c) { return s + (numIn(bText(c)) || 0); }, 0)); }
  // 예산을 정할 때 참고하는 분류별 월평균: 이번 달은 빼고 기록이 있는 최근 12개월
  function bAvg() {
    var d = host.data && host.data(), ms = (d && d.ledger && d.ledger.months) || {}, now = new Date(), ym = now.getFullYear() + '-' + ('0' + (now.getMonth() + 1)).slice(-2);
    var ks = Object.keys(ms).filter(function (k) { return k < ym; }).sort().slice(-12), R = { n: ks.length, by: {}, total: 0 };
    ks.forEach(function (k) { var e = ms[k].expenseByCat || {}; R.total += (ms[k].expense || 0) / ks.length; Object.keys(e).forEach(function (c) { R.by[c] = (R.by[c] || 0) + e[c] / ks.length; }); });
    return R;
  }
  function bSave() {
    if (!ready(K)) return;
    var items = K.data.cats['지출'].list.filter(function (c) { return K.edit[c.col] != null && (numIn(K.edit[c.col]) || 0) !== (c.budget || 0); })
      .map(function (c) { return { col: c.col, cat: c.name, was: c.budget, budget: numIn(K.edit[c.col]) }; });
    K.msg = ''; K.formErr = '';
    if (!items.length) { K.edit = {}; K.msg = '바뀐 예산이 없어요.'; host.render(); return; }
    K.busy = '저장'; host.render();
    api('budgetSave', { items: items }).then(function (d) {
      K.edit = {}; put('cats', d); K.msg = d.saved.msg; stale([H]); host.refresh(true);
    }).catch(function (e) {
      K.formErr = e.message === '모르는 요청이에요' ? '예산을 저장하려면 시트의 관리_API 스크립트를 새 판으로 바꾸고 새 버전으로 배포해 주세요.' : e.message; stale([K]);
    }).then(function () { K.busy = ''; host.render(); });
  }
  function kOpen(f) {
    K.form = f; K.formErr = ''; K.msg = ''; K.ask = ''; K.delAsk = false; K.moved = ''; host.render(); window.scrollTo(0, 0);
    var el = document.querySelector('#kform input'); if (el) el.focus({ preventScroll: true });
  }
  function kSave(del) {
    var f = K.form; if (!f || !ready(K)) return;
    var act = { pay: 'paySave', map: 'mapSave', pmap: 'payMapSave' }[f.what] || 'catSave', b = Object.assign({}, f), map = f.what === 'map' || f.what === 'pmap';
    if (map && kHeld()) { host.render(); return; }
    delete b.what;
    if (act === 'catSave') {
      b.op = del ? 'del' : f.what === 'addCat' || f.what === 'addSub' ? f.what : 'rename';
      if (f.what === 'addCat') { b.subs = String(f.subs || '').split(/[,，、\n]/).map(function (x) { return x.trim(); }).filter(Boolean); b.budget = numIn(f.budget); }
    } else if (del) b.del = true;
    if (K.ask) b.force = true;
    K.busy = '저장'; K.formErr = ''; K.msg = ''; K.delAsk = false; host.render();
    api(act, b).then(function (d) {
      K.form = null; K.ask = ''; put('cats', d); K.msg = d.saved.msg;
      if (map && S.pv && !S.pv.manual) { S.pv = null; S.step = 'pick'; S.err = '앱 연결을 바꿔서 올리던 파일을 닫았어요. 파일을 다시 올려 주세요.'; }
      [S.pv, M.base].forEach(function (x) { if (x && x.options) x.options = Object.assign({}, x.options, d.options); });   // 열어 둔 화면의 고르기 목록에도 바로
      stale([L, F, H]); host.refresh(true);
    }).catch(function (e) {
      K.formErr = e.message; K.ask = (e.data && e.data.ask) || '';
      if (!K.ask) stale([K]);
    }).then(function () { K.busy = ''; host.render(); });
  }
  function click4(a, t) {
    var k = t.getAttribute('data-k'), w = t.getAttribute('data-w'), d = K.data;
    if (a === 'ktab' || a === 'ktype') { K[a === 'ktab' ? 'tab' : 't'] = k; K.form = null; K.msg = ''; K.formErr = ''; K.ask = ''; host.render(); }
    else if (a === 'bsave') bSave();
    else if (a === 'breset') { K.edit = {}; K.formErr = ''; K.msg = ''; host.render(); }
    else if (a === 'kbud') { K.tab = 'bud'; K.form = null; K.msg = ''; K.formErr = ''; }   // '예산 고치기' 링크: 이동은 링크가 함
    else if (a === 'kclose') { K.form = null; K.formErr = ''; K.ask = ''; host.render(); }
    else if (a === 'ksave') kSave(false);
    else if (a === 'kdel') {
      if (K.delAsk) { kSave(true); return true; }
      var mine = K.form; K.delAsk = true; host.render(); setTimeout(function () { if (K.delAsk && K.form === mine) { K.delAsk = false; host.render(); } }, 4000);
    }
    else if (a === 'kopen') {
      if (!d || K.busy) return true;
      var by = function (list, key) { return list.filter(function (x) { return String(x[key]) === k; })[0]; }, x;
      if (w === 'addCat') kOpen({ what: w, t: K.t, name: '', subs: '', budget: '' });
      else if (w === 'addSub' || w === 'cat' || w === 'sub') {
        x = by(d.cats[K.t].list, 'col'); if (!x) return true;
        var s = t.getAttribute('data-s') || '';
        kOpen({ what: w, t: K.t, col: x.col, cat: x.name, sub: w === 'sub' ? s : '', name: w === 'cat' ? x.name : s });
      }
      else if (w === 'pay') { x = k && by(d.pays, 'r'); kOpen(x ? { what: w, r: x.r, orig: x.name, name: x.name, kind: x.kind, owner: x.owner, acct: x.acct, bank: x.bank } : { what: w, r: 0, name: '', kind: '신용카드', owner: '', acct: '', bank: '' }); }
      else if (w === 'map') { x = k && by(d.maps, 'r'); kOpen(x ? { what: w, r: x.r, orig: x.app, origT: x.t, t: x.t, app: x.app, c: x.c, s: x.s } : { what: w, r: 0, t: '지출', app: '', c: '', s: '' }); }
      else { x = k && by(d.pmaps, 'r'); kOpen(x ? { what: w, r: x.r, orig: x.app, app: x.app, pay: x.pay, acct: x.acct } : { what: w, r: 0, app: '', pay: '', acct: '' }); }
    }
    else return false;
    return true;
  }
  function change4(a, t) {
    if (a === 'bin') {   // 다시 그리지 않음: 적고 바로 저장을 눌러도 버튼이 그대로 있게
      var bn = numIn(t.value); t.value = K.edit[t.getAttribute('data-k')] = bn ? comma(Math.abs(bn)) : '';
      var bs = document.getElementById('bsum'); if (bs) bs.textContent = bSum();
      return true;
    }
    if (a !== 'kin') return false;
    var f = K.form, k = t.getAttribute('data-f'); if (!f) return true;
    f[k] = t.value;
    if (k === 'budget') { var n = numIn(t.value); t.value = f.budget = n != null ? comma(n) : ''; }
    if (k === 'acct' && K.ask) { K.ask = ''; K.formErr = ''; }
    if (f.what === 'map' && k === 't') { f.c = ''; f.s = ''; }
    if (f.what === 'map' && k === 'c') { var c = K.data.cats[f.t].list.filter(function (x) { return x.name === t.value; })[0]; f.s = c && c.subs.length === 1 ? c.subs[0].name : ''; }
    if (t.tagName === 'SELECT') host.render();
    return true;
  }

  /* ======================= 회비 · 부채 · 투자 시작 원금 ======================= */
  // form.w = due 회비, debt 부채, inv 시작 원금
  var P = { data: null, busy: '', err: '', msg: '', tab: 'due', form: null, formErr: '', ask: false, delAsk: false };
  var PL = { due: ['dues', 'dueSave'], debt: ['debts', 'debtSave'], inv: ['inv', 'principalSave'] };
  function pFind(d, f) { return ((d && d[PL[f.w][0]]) || []).filter(function (x) { return x.r === f.r && (x.r || x.name === f.orig); })[0] || null; }
  function takePlans(d) {
    var f = P.form;
    P.moved = '';
    if (P.data && f && f.orig) {
      var a = pFind(P.data, f), b = pFind(d, f);
      if (!b || !a || a.sig !== b.sig || a.name !== b.name) { P.form = null; P.moved = '고치던 줄이 그사이 시트에서 바뀌어 닫았어요. 새 내용을 보고 다시 고쳐 주세요.'; }
    }
    P.data = d;
  }
  function pName(x) { return x.lock ? '누적 ' + x.name : x.name; }   // 대시보드와 같은 이름으로 보여 줌. 시트에는 '이자' 그대로
  function pFixed(x) { return x.fixed.map(function (f) { return (f.use ? '' : '(꺼짐) ') + '매달 ' + (f.day || '?') + '일 ' + comma(f.a); }).join(', '); }
  function pGain(start, x) {   // 시작 원금을 바꾸면 지금 원금과 수익률이 어떻게 되는지
    var p = (start == null ? x.first : start) + (x.net || 0), g = (x.value || 0) - p;
    return { p: p, g: g, txt: '원금 ' + comma(p) + '원, 손익 ' + (g > 0 ? '+' : g < 0 ? '−' : '') + comma(Math.abs(g)) + '원' + (p > 0 ? ', 수익률 ' + (g > 0 ? '+' : g < 0 ? '−' : '') + (Math.round(Math.abs(g) / p * 1000) / 10).toFixed(1) + '%' : '') };
  }
  function pPreview() {
    var f = P.form, x = pFind(P.data, f);
    if (!x || !x.r) return '이 계좌는 아직 투자금 관리 표에 없어요. 저장하면 표에 넣고 원금과 수익률을 계산해요.';
    var now = pGain(x.start, x), next = pGain(numIn(f.start), x);
    return '지금: ' + now.txt + (now.p === next.p ? '' : ' → 저장하면: ' + next.txt);
  }
  function pForm() {
    var d = P.data, f = P.form, it = f.orig ? pFind(d, f) : null, title, body, note, del = false;
    var lab = function (n, h) { return '<label>' + esc(n) + h + '</label>'; };
    var inp = function (k, ph, w, x) { return '<input class="cell-in" data-adm="pin" data-f="' + k + '" value="' + esc(f[k] == null ? '' : f[k]) + '" placeholder="' + esc(ph) + '" style="width:' + (w || 180) + 'px"' + (x || '') + '>'; };
    var won = function (k, ph) { return inp(k, ph, 150, ' inputmode="numeric"'); };
    var sel = function (k, list) { var o = f[k] && list.indexOf(f[k]) < 0 ? [f[k]].concat(list) : list; return '<select class="cell-sel plain" data-adm="pin" data-f="' + k + '"><option value="">고르기</option>' + o.map(function (v) { return '<option' + (v === f[k] ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('') + '</select>'; };
    var fix = function (t) { return '<b>' + esc(t) + '</b>'; };
    if (f.w === 'inv') {
      title = it.name + ' 시작 원금';
      body = lab(d.startYear + '년 전까지 넣은 돈', won('start', '비우면 ' + comma(it.first)));
      note = d.startYear + '년부터 넣고 뺀 돈은 가계부 기록에서 자동으로 더해요. 그 전에 넣은 돈만 적어 주세요. 비우면 계좌의 시작 잔액(' + comma(it.first) + '원)을 원금으로 봐요. 지난달들의 수익률도 함께 바뀌어요.';
    } else if (f.w === 'due') {
      title = it ? pName(it) + ' 고치기' : '새 회비';
      body = lab('이름', it && (it.lock || !kFree(it.use)) ? fix(pName(it)) : inp('name', '예: 시댁회비')) + lab('모아 두는 통장', it && (it.lock || it.use.l) ? fix(it.acct) : sel('acct', d.accounts)) +
        lab('월 적립액', won('monthly', '예: 100,000')) + lab('목표 금액 (없으면 비워 두세요)', won('target', '예: 3,000,000')) + lab(d.startYear + '년 1월 1일에 있던 돈', won('start', '없으면 비워 두세요'));
      note = it && it.lock ? '통장 이자 맞추기가 쓰는 회비라 이름과 통장은 바꾸거나 지울 수 없어요.'
        : it && !kFree(it.use) ? '이미 쓰고 있어서 (' + kUse(it.use) + ') 이름을 바꾸거나 지울 수 없어요.' + (it.use.l ? ' 통장도 지난 기록과 이어져 있어 그대로 둬요.' : '')
        : it ? '아직 쓴 적이 없어서 이름을 바꾸거나 지울 수 있어요.' : '추가하면 가계부와 고정 내역의 연결 목록에 바로 나와요. 가계부 앱 카테고리와 똑같은 이름으로 지으면, 그 카테고리로 올린 내역이 이 회비에 연결돼요. 월 적립액은 참고로 보는 금액이라, 매달 자동으로 넣으려면 고정 내역에 이체 줄을 만들고 연결에서 이 회비를 골라 주세요.';
      del = !!it && !it.lock && kFree(it.use);
    } else {
      title = it ? it.name + ' 고치기' : '새 부채';
      body = lab('이름', it && !kFree(it.use) ? fix(it.name) : inp('name', '예: 전세대출')) + lab('종류', sel('kind', d.kinds)) + lab('사용자', sel('owner', d.owners)) + lab('빌린 곳', inp('bank', '예: 국민은행', 150)) +
        lab('빌린 원금 (할부는 총액)', won('principal', '예: 50,000,000')) + lab('금리(연, %)', inp('rate', '예: 3.5', 90, ' inputmode="decimal"')) + lab('갚는 방식', sel('method', d.methods)) +
        lab('빌린 날', inp('from', '2026-12-31', 120)) + lab('만기일', inp('to', '2029-12-31', 120)) + lab('월 납입액', won('monthly', '예: 500,000')) +
        lab('지금 남은 금액 (갚던 중이면)', won('base', '처음부터 적으면 비움')) + lab('남은 금액의 기준일', inp('baseDate', '2026-12-31', 120));
      note = '빌린 날부터 순자산에서 빠져요. 이미 갚던 대출이면 지금 남은 금액과 그 날짜를 적어 주세요. 그 뒤로 갚은 돈만 빼요. 갚은 돈은 가계부나 고정 내역에서 부채상환으로 적고 연결에서 이 부채를 고르면 돼요.' +
        (it && !kFree(it.use) ? ' 이미 쓰고 있어서 (' + kUse(it.use) + ') 이름을 바꾸거나 지울 수 없어요.' : '');
      del = !!it && kFree(it.use);
    }
    return '<section class="card acc-form" id="pform"><h2>' + esc(title) + '</h2><div class="form-grid">' + body + '</div>' + (f.w === 'inv' ? '<p id="ppre" style="margin:0;font-size:13px">' + esc(pPreview()) + '</p>' : '') +
      '<p class="note" style="margin:0">' + esc(note) + '</p>' + banner(P.formErr) +
      '<div class="foot-btns" data-sync="pform"><button class="btn ghost sm" data-adm="pclose">닫기</button>' +
      (del && P.ask !== 'save' ? '<button class="btn ghost sm' + (P.delAsk || P.ask ? ' danger' : '') + '" data-adm="pdel"' + off(P) + '>' + (P.ask ? '그래도 지우기' : P.delAsk ? '한 번 더 누르면 지워요' : '지우기') + '</button>' : '') +
      (P.ask !== 'del' ? '<button class="btn sm" data-adm="psave"' + off(P) + '>' + (P.busy ? '저장하는 중…' : P.ask ? '그래도 저장' : it ? '저장' : '추가') + '</button>' : '') + '</div></section>';
  }
  function viewPlans() {
    need('plans');
    var top = head('회비·부채·원금', '회비 항목과 부채를 등록하고, 투자 계좌에 처음 넣은 돈을 적어요.', 0);
    if (!P.data) return top + again(P.loadErr, 'plans');
    var d = P.data, w = P.tab, chip = function (k, t, n) { return '<button class="chip" data-adm="ptab" data-k="' + k + '" aria-pressed="' + (w === k) + '">' + t + ' ' + n + '</button>'; };
    var amt = function (n) { return '<td class="num">' + (n == null ? '' : comma(n)) + '</td>'; };
    var table = function (heads, rows, none) { return '<div class="tbl-wrap" style="max-height:none"><table class="tbl"><thead><tr>' + heads.map(function (h) { return '<th' + (h[0] === '#' ? ' class="num">' + esc(h.slice(1)) : '>' + esc(h)) + '</th>'; }).join('') + '<th></th></tr></thead><tbody>' + (rows || '<tr><td class="empty" colspan="' + (heads.length + 1) + '">' + none + '</td></tr>') + '</tbody></table></div>'; };
    var edit = function (x) { return '<td><button class="btn ghost sm" data-adm="popen" data-k="' + x.r + '" data-s="' + esc(x.name) + '">고치기</button></td></tr>'; };
    var bar = function (n, label) { return '<div class="adm-bar"><span class="muted">' + n + ' / ' + d.max + '개</span><button class="btn sm" data-adm="popen"' + (n >= d.max ? ' disabled' : '') + '>' + label + '</button></div>'; };
    var body;
    if (w === 'due') body = bar(d.dues.length, '+ 새 회비') + table(['이름', '모아 두는 통장', '#월 적립액', '#목표 금액', '#지금 잔액', '고정 내역', '쓰인 곳'], d.dues.map(function (x) {
      return '<tr><td><b>' + esc(pName(x)) + '</b></td><td>' + esc(x.acct) + '</td>' + amt(x.monthly) + amt(x.target) + amt(x.balance) + '<td class="muted">' + esc(pFixed(x)) + '</td><td class="muted">' + esc(kUse(x.use) || '아직 없음') + '</td>' + edit(x);
    }).join(''), '회비가 없어요');
    else if (w === 'debt') body = bar(d.debts.length, '+ 새 부채') + table(['이름', '종류', '사용자', '#원금', '#남은 금액', '#금리', '빌린 날 ~ 만기', '#월 납입액', '고정 내역'], d.debts.map(function (x) {
      return '<tr><td><b>' + esc(x.name) + '</b></td><td>' + esc(x.kind) + '</td><td>' + esc(x.owner) + '</td>' + amt(x.principal) + amt(x.balance) + '<td class="num">' + esc(pctTxt(x.rate)) + '</td><td>' + esc(x.from) + (x.to ? ' ~ ' + esc(x.to) : '') + '</td>' + amt(x.monthly) + '<td class="muted">' + esc(pFixed(x)) + '</td>' + edit(x);
    }).join(''), '부채가 없어요');
    else body = '<p class="note" style="margin:0">' + d.startYear + '년 전까지 넣은 돈이에요. 계좌는 <a href="#accounts">계좌·자산</a>에서 추가해요.</p>' + table(['계좌', '구분', '#시작 원금', '#그 뒤 넣은 돈', '#지금 원금', '#평가액', '#손익'], d.inv.map(function (x) {
      var g = x.r ? pGain(x.start, x).g : null;
      return '<tr><td><b>' + esc(x.name) + '</b></td><td>' + esc(x.group) + '</td>' + (x.r ? (x.start == null ? '<td class="num muted">' + comma(x.first) + ' (시작 잔액)</td>' : amt(x.start)) + amt(x.net) + amt(x.principal) + amt(x.value) +
        '<td class="num"' + (g ? ' style="color:' + (g > 0 ? '#D92D20' : '#1D4ED8') + '"' : '') + '>' + (g > 0 ? '+' : g < 0 ? '−' : '') + comma(Math.abs(g)) + '</td>' : '<td class="muted" colspan="5">아직 투자금 관리 표에 없어요</td>') + edit(x);
    }).join(''), '투자·연금 계좌가 없어요');
    return top + '<div class="chips" role="group" aria-label="보기">' + chip('due', '회비', d.dues.length) + chip('debt', '부채', d.debts.length) + chip('inv', '투자 원금', d.inv.length) + '</div>' +
      mark('plans') + banner(P.msg, 'ok') + (P.form ? pForm() : '') + body;
  }
  function pClear() { P.formErr = ''; P.ask = false; P.delAsk = false; }
  function pSave(del) {
    var f = P.form; if (!f || !ready(P)) return;
    var b = Object.assign({}, f), act = PL[f.w][1];
    delete b.w; delete b.orig;
    if (!f.orig) b.r = 0;
    ['monthly', 'target', 'start', 'principal', 'base'].forEach(function (k) { if (k in b) b[k] = numIn(b[k]); });
    if ('rate' in b) b.rate = numIn(b.rate) == null ? null : Math.round(numIn(b.rate) * 1e4) / 1e6;   // 3.5 → 0.035
    if (del) b.del = true;
    if (P.ask) b.force = true;
    P.busy = '저장'; pClear(); P.msg = ''; host.render();
    api(act, b).then(function (d) {
      P.form = null; put('plans', d); P.msg = d.saved.msg;
      var names = function (l) { return l.map(function (x) { return x.name; }); };   // 열어 둔 화면의 연결 목록에도 바로
      [S.pv, M.base].forEach(function (x) { if (x && x.options) x.options = Object.assign({}, x.options, { dues: names(d.dues), debts: names(d.debts) }); });
      if (M.base) { M.base.keep = {}; d.dues.forEach(function (x) { M.base.keep[x.name] = x.acct; }); }
      stale([L, F, T, Y, K, A, H]); host.refresh(true);
    }).catch(function (e) {
      P.formErr = e.lost ? duesErr(e) + '. 이미 저장됐을 수 있으니 아래 표를 확인해 주세요.' : duesErr(e);
      P.ask = e.data && e.data.ask ? (del ? 'del' : 'save') : false;
      if (!P.ask) stale([P]);
    }).then(function () { P.busy = ''; host.render(); });
  }
  function click5(a, t) {
    var k = t.getAttribute('data-k'), d = P.data;
    if (a === 'ptab') { P.tab = k; P.form = null; P.msg = ''; pClear(); host.render(); }
    else if (a === 'pclose') { P.form = null; pClear(); host.render(); }
    else if (a === 'psave') pSave(false);
    else if (a === 'pdel') {
      if (P.delAsk || P.ask) { pSave(true); return true; }
      var mine = P.form; P.delAsk = true; host.render(); setTimeout(function () { if (P.delAsk && P.form === mine) { P.delAsk = false; host.render(); } }, 4000);
    }
    else if (a === 'popen') {
      if (!d || P.busy) return true;
      var w = P.tab, x = k == null ? null : pFind(d, { w: w, r: Number(k), orig: t.getAttribute('data-s') }), c = function (n) { return n == null ? '' : comma(n); };
      if (k != null && !x) return true;
      var f = { w: w, r: x ? x.r : 0, orig: x ? x.name : '', sig: x ? x.sig : '', name: x ? x.name : '' };
      if (w === 'inv') f.start = c(x.start);
      else if (w === 'due') Object.assign(f, x ? { acct: x.acct, monthly: c(x.monthly), target: c(x.target), start: c(x.start) } : { acct: (d.dues[0] || {}).acct || '', monthly: '', target: '', start: '' });
      else Object.assign(f, x ? { kind: x.kind, owner: x.owner, bank: x.bank, principal: c(x.principal), rate: x.rate == null ? '' : String(Math.round(x.rate * 1e6) / 1e4), method: x.method, from: x.from, to: x.to, monthly: c(x.monthly), base: c(x.base), baseDate: x.baseDate }
        : { kind: '', owner: '', bank: '', principal: '', rate: '', method: '', from: '', to: '', monthly: '', base: '', baseDate: '' });
      P.form = f; P.msg = ''; P.moved = ''; pClear(); host.render(); window.scrollTo(0, 0);
      var el = document.querySelector('#pform input'); if (el) el.focus({ preventScroll: true });
    }
    else return false;
    return true;
  }
  function change5(a, t) {
    if (a !== 'pin') return false;
    var f = P.form, k = t.getAttribute('data-f'); if (!f) return true;
    f[k] = t.value;
    if (['monthly', 'target', 'start', 'principal', 'base'].indexOf(k) >= 0) { var n = numIn(t.value); t.value = f[k] = n != null ? comma(n) : ''; }
    if (k === 'start' && f.w === 'inv') document.getElementById('ppre').textContent = pPreview();
    if (P.ask || t.tagName === 'SELECT') { pClear(); host.render(); }   // 바꾼 뒤에는 다시 확인받음
    return true;
  }

  /* ======================= 월 마감: 고정 내역 → 올리기 → 평가액 → 정산을 한 화면에서 =======================
     새로 만든 표는 없고 각 메뉴의 화면을 그대로 넣어요. 끝났는지는 시트에서 받은 내용으로만 판단해서,
     다른 메뉴나 시트에서 한 일도 그대로 반영돼요. 이 PC에는 '이대로 끝내기'를 누른 단계만 남겨요. */
  var LS_CLOSE = 'dash.admin.close.v1';
  var C = { month: '', step: '', fx: '', ok: {} };
  try { C.ok = JSON.parse(localStorage.getItem(LS_CLOSE) || '{}') || {}; } catch (e) { /* 처음부터 */ }
  // 고정 내역이 먼저인 까닭: 금액은 파일과 함께 들어가므로, 바뀐 금액을 올린 뒤에 고치면 같은 내역이 두 번 들어갈 수 있음
  var CS = [['fixed', '고정 내역'], ['upload', '사용내역 확인'], ['vals', '월말 평가액'], ['settle', '정산']];
  function inClose() { return (location.hash || '').slice(1) === 'close'; }
  function cName(k) { return CS.filter(function (x) { return x[0] === k; })[0][1]; }
  function cMonths() {   // 이번 달부터 넉 달 (고정 내역 화면에서 고를 수 있는 지난달과 같음)
    var d = new Date(), out = [];
    for (var i = 0; i < 4; i++) { var x = new Date(d.getFullYear(), d.getMonth() - i, 1); out.push(x.getFullYear() + '-' + ('0' + (x.getMonth() + 1)).slice(-2)); }
    return out;
  }
  function cEnd() { var p = C.month.split('-'); return C.month + '-' + ('0' + new Date(+p[0], +p[1], 0).getDate()).slice(-2); }
  function cRunning() { return mToday() < cEnd(); }   // 아직 안 끝난 달
  function cM() { return Number(C.month.slice(5)) + '월'; }
  function cFresh() {   // 네 단계가 보는 내용을 한꺼번에 시트와 다시 맞춤
    [L, F, V, T, Y].forEach(function (o) { if (!o.loading && !o.busy && Date.now() - (o.at || 0) > AGE) { o.old = true; o.loadErr = ''; } });
    setTimeout(prefetch, 0);
  }
  function cEnter() {   // 메뉴를 옮길 때: 들어오면 남은 단계부터, 나가면 정산 메뉴가 없는 달에 머물지 않게
    C.step = ''; C.fx = '';
    if (inClose()) { S.done = null; if (on()) cFresh(); }
    else if (T.data && !tMonth()) { T.picked = false; T.month = T.data.cur; }
  }
  // 다른 달에서 고치던 것이 있으면 말없이 버리지 않고 먼저 물어봄
  function cHeld(k) {
    if (k === 'vals') return V.month !== C.month && Object.keys(V.edit).length > 0;
    return k === 'fixed' && F.month !== C.month && !!F.data && fChanged().length > 0;
  }
  function cStart() {   // 각 화면을 마감하는 달로 맞추고, 처음이면 아직 안 끝난 단계를 고름
    if (cMonths().indexOf(C.month) < 0) C.month = cMonths()[new Date().getDate() >= 25 ? 0 : 1];
    var m = C.month;
    if (V.month !== m && !V.busy && !cHeld('vals')) { V.month = m; V.picked = true; V.edit = {}; V.msg = ''; V.err = ''; }
    if (!T.busy) { if (T.month !== m) T.err = ''; T.month = m; T.picked = true; }
    if (F.month !== m && C.fx !== m && !F.busy && !cHeld('fixed')) {
      C.fx = m; F.month = m; F.picked = true; F.edit = {}; F.del = {}; F.done = null; F.msg = ''; F.err = ''; F.old = true; pull('fixed');
    }
    for (var i = 0; !C.step && i < CS.length; i++) {
      var s = cStat(CS[i][0]).s;
      if (s === 'wait') return;
      if (s !== 'done' || i === CS.length - 1) C.step = CS[i][0];
    }
  }
  function cSkipFixed() {   // 마감하는 달이 아닌 고정 내역은 파일과 함께 들어가지 않게 빼 둠 (체크하면 넣을 수 있음)
    if (!inClose() || !S.pv) return;
    (S.pv.fixed || []).forEach(function (o) { S.skipFixed[o.r] = String(o.d).slice(0, 7) !== C.month; });
  }
  function cSave() { try { localStorage.setItem(LS_CLOSE, JSON.stringify(C.ok)); } catch (e) { /* 저장 못 하면 이번만 */ } }

  /* 단계 상태: wait 받는 중 · err 못 받음 · todo 할 일 · part 확인하고 넘길 수 있음 · done 끝. chk = 시트와 다시 맞추는 중 */
  function cStat(k) {
    var o = k === 'upload' ? L : SC[k].box, r = cRaw(k, o);
    if (r.s === 'part' && !r.hold && (C.ok[C.month] || {})[k] === r.t) { r.s = 'done'; r.ok = true; }   // 그 뒤로 내용이 바뀌면 다시 확인
    if (r.s !== 'wait' && r.s !== 'err') { if (o.loadErr) r.err = o.loadErr; else r.chk = !ready(o); }
    return r;
  }
  function cSig(x) { return [x.t, x.s, x.n, numIn(x.a)].join('|'); }
  function cMine() {   // 그달에 올린 줄. 고정 내역, 정산, 통장 이자처럼 앱이 넣는 줄만 있는 달은 아직 안 올린 달
    var fx = {}; ((F.data && F.data.items) || []).forEach(function (x) { fx[cSig(x)] = true; });
    return (L.rows || []).filter(function (x) { return x.d.slice(0, 7) === C.month && x.m !== '정산' && x.n !== '회비 통장 이자' && !fx[cSig(x)]; });
  }
  function cRaw(k, o) {
    var m = C.month, end = cEnd(), none = o.loadErr ? { s: 'err', t: '불러오지 못했어요' } : { s: 'wait', t: '확인하는 중…' };
    if (!o.data) return none;
    if (cHeld(k)) return { s: 'todo', t: '다른 달을 고치던 중이에요' };
    if (k === 'upload') {
      if (S.pv && (!S.pv.manual || M.rows.length)) return { s: 'todo', t: '아직 안 넣은 내역이 있어요' };
      if (!F.data && !F.loadErr) return { s: 'wait', t: '확인하는 중…' };
      var mine = cMine();
      if (!mine.length) return { s: 'todo', t: '아직 적은 내역이 없어요' };
      var last = mine.reduce(function (a, x) { return x.d > a ? x.d : a; }, ''), t = md(last) + '까지 ' + comma(mine.length) + '줄';
      if (cRunning()) return { s: 'part', hold: true, t: t, why: '아직 ' + cM() + '이 안 끝났어요. 쓴 내역은 사용내역 입력에서 그때그때 적으면 돼요.', link2: ['#add', '사용내역 입력'] };
      if (Number(last.slice(8)) < Number(end.slice(8)) - 3) return { s: 'part', t: t, why: cM() + ' 내역이 ' + md(last) + '까지만 있어요. 그 뒤에 쓴 게 더 있으면 적어 주세요.', link2: ['#add', '사용내역 입력'] };
      return { s: 'done', t: t };
    }
    if (k === 'fixed') {
      if (o.data.month !== m) return none;
      var n = fChanged().length;
      if (n) return { s: 'todo', t: '저장 안 한 줄 ' + n + '개' };
      if (!L.data && !L.loadErr) return { s: 'wait', t: '확인하는 중…' };
      var up = cMine(), pend = o.data.pending, its0 = o.data.items, nm = function (x) { return x.n || x.s; };
      // 관리비처럼 가계부 앱에 적어 올린 것은 금액이 비어 있어도 됨
      var blank = its0.filter(function (x) { return x.use && !(numIn(x.a) > 0) && !up.some(function (y) { return x.s && y.t === x.t && y.s === x.s; }); });
      var bl = blank.map(nm).join(', ');
      if (!up.length && pend) return { s: 'part', ok: '확인했어요', t: '넣을 내역 ' + pend + '건 · 금액 확인', why: '지난달과 금액이 달라진 줄이 있으면 지금 고쳐서 저장해 주세요. ' + pend + '건은 가계부 파일을 올리면 함께 들어가고, 파일을 안 올리면 아래 \'지금 가계부에 넣기\'로 넣어요.' + (bl ? ' 금액이 빈 줄(' + bl + ')은 사용내역으로 따로 적었으면 그대로 두고, 아니면 금액이 나온 뒤에 적어도 돼요.' : '') };
      if (pend) {
        var fs = {}; its0.forEach(function (x) { fs[cSig(x)] = true; });
        var twice = its0.filter(function (x) { return x.status === '추가 예정' && up.some(function (y) { return y.t === x.t && y.s === x.s && y.n === x.n && (y.p || '') === (x.p || '') && !fs[cSig(y)]; }); });
        return { s: 'todo', t: '넣을 내역 ' + pend + '건', why: twice.length ? twice.map(nm).join(', ') + ': 같은 내용이 다른 금액으로 이미 가계부에 있어요. 그대로 넣으면 두 번 들어가니, 가계부 내역에서 그 줄의 금액을 먼저 고쳐 주세요.' : '아직 가계부에 안 들어간 고정 내역이에요. 아래 \'지금 가계부에 넣기\'로 넣어 주세요.', link: twice.length ? ['#ledger', '가계부 내역 열기'] : null };
      }
      if (blank.length) return { s: 'part', t: '금액이 빈 줄 ' + blank.length + '개', why: '금액이 비어서 안 들어간 줄이 있어요: ' + bl + '. 금액을 적고 저장하면 넣을 수 있어요.' };
      return { s: 'done', t: '모두 들어갔어요' };
    }
    if (k === 'vals') {
      var has = function (it) { return (it.recs || []).some(function (x) { return x.d >= m + '-01' && x.d <= end; }); };
      // 부동산은 공시지가처럼 값이 바뀐 때만 적으므로, 전에 적은 값이 있으면 빠진 것으로 보지 않음
      var its = o.data.items.filter(function (it) { return it.group !== '부동산' || has(it) || !(it.recs || []).some(function (x) { return x.d < m + '-01'; }); }), miss = its.filter(function (it) { return !has(it); });
      var ch = V.month === m ? vChanged().length : 0, cnt = (its.length - miss.length) + ' / ' + its.length + '개 저장';
      if (ch) return { s: 'todo', t: cnt + ' · 저장할 계좌 ' + ch + '개' };
      if (miss.length) return { s: 'part', t: cnt, why: '비어 있는 계좌: ' + miss.map(function (it) { return it.acct; }).join(', ') + '. 이번 달에 적을 게 없으면 이대로 끝내도 돼요.' };
      return { s: 'done', t: cnt };
    }
    var x = o.data.months.filter(function (y) { return y.month === m; })[0], yr = Y.data && Y.data.year;
    // 조회 연도를 새해로 바꾼 뒤의 지난해 12월: 정산 이체가 들어가 있으면 끝난 달
    if (!x && yr && String(yr) !== m.slice(0, 4) && (L.rows || []).some(function (y) { return y.d.slice(0, 7) === m && y.t === '이체' && y.m === '정산'; })) return { s: 'done', t: '정산이 들어가 있어요' };
    if (!x) return yr && String(yr) !== m.slice(0, 4)
      ? { s: 'todo', t: '조회 연도가 ' + yr + '년이에요', why: '정산은 조회 연도의 달만 할 수 있어요. 지금은 ' + yr + '년이에요.', link: ['#admin', '조회 연도 바꾸기'] }
      : { s: 'todo', t: '정산할 숫자가 없어요' };
    if (x.rows.length) return { s: 'todo', t: '넣을 줄 ' + x.rows.length + '개' };
    var bad = x.notes.filter(function (y) { return /찾지 못해|비어 있어요/.test(y); });
    if (bad.length) return { s: 'todo', t: '확인이 필요해요', why: bad.join(' · ') };
    return { s: 'done', t: '더 넣을 줄이 없어요' };
  }

  function cSteps() {
    return '<ol class="csteps" data-sync="csteps">' + CS.map(function (x, i) {
      var st = cStat(x[0]), cls = st.s === 'done' ? 'done' : st.s === 'part' ? 'part' : '';
      return '<li class="' + cls + '"><button data-adm="cstep" data-k="' + x[0] + '"' + (C.step === x[0] ? ' aria-current="step"' : '') + '><span class="num" aria-hidden="true">' + (st.s === 'done' ? '✓' : i + 1) + '</span>' +
        '<span class="tx"><b>' + esc(x[1]) + '</b><small>' + esc(st.err ? '새 내용을 받지 못했어요' : st.chk ? '시트에서 확인하는 중…' : st.t) + (st.s === 'done' ? '<span class="sr"> (끝남)</span>' : '') + '</small></span></button></li>';
    }).join('') + '</ol>';
  }
  function cNote() {
    var k = C.step, st = cStat(k), out = '';
    if (k === 'upload' && (st.s === 'err' || st.err)) out += '<div class="banner" role="alert">' + esc(st.err || L.loadErr) + ' <button class="linkbtn" data-adm="again" data-k="ledger">다시 불러오기</button></div>';
    if (k === 'upload' && S.pv) {
      var cut = (S.pv.fixed || []).filter(function (o) { return S.skipFixed[o.r] && String(o.d).slice(0, 7) !== C.month; }).length;
      if (cut) out += '<div class="banner" role="status">' + cM() + '이 아닌 고정 내역 ' + cut + '건은 빼 뒀어요. ' + cM() + ' 고정 내역은 첫 단계에서 넣어요.</div>';
    }
    if (k === 'settle' && st.s !== 'done') {
      var left = ['fixed', 'upload'].filter(function (x) { return ['todo', 'part', 'err'].indexOf(cStat(x).s) >= 0; });
      if (left.length) out += '<div class="banner" role="status">' + left.map(cName).join(', ') + ' 단계가 아직 남았어요. 먼저 끝내야 정산 금액이 맞아요.</div>';
    }
    if (st.s === 'done' && !st.chk && !st.err) {
      var left2 = CS.filter(function (x) { var y = cStat(x[0]); return y.s !== 'done' || y.chk || y.err; });
      if (!left2.length) {
        var dec = C.month.slice(5) === '12' && Y.data && String(Y.data.year) === C.month.slice(0, 4);
        out += '<section class="card donecard"><span class="okmark" aria-hidden="true">✓</span><div><b>' + esc(ymText(C.month)) + ' 마감이 끝났어요</b><span>' + (dec ? '한 해가 끝났으니 조회 연도를 ' + (Y.data.year + 1) + '년으로 바꾸면 돼요.' : '네 단계가 모두 시트에 들어갔어요.') + '</span></div><div class="foot-btns">' +
          (dec ? '<a class="btn sm" href="#admin">조회 연도 바꾸기</a>' : '<button class="btn sm" data-adm="todash">대시보드에서 보기</button>') + '</div></section>';
      } else {
        var nx = left2[0];   // 앞 단계가 남았으면 그것부터
        out += '<div class="cnext"><span><b>' + esc(cName(k)) + ' 단계는 끝났어요</b>' + (st.ok ? ' <button class="linkbtn" data-adm="cundo" data-k="' + k + '">끝낸 것 취소</button>' : '') + '</span>' + (nx ? '<button class="btn sm" data-adm="cstep" data-k="' + nx[0] + '">다음: ' + esc(nx[1]) + '</button>' : '') + '</div>';
      }
    } else if (st.why && !st.chk) {
      out += '<div class="cnext part"><span>' + esc(st.why) + '</span>' + (st.link2 ? '<a class="btn ghost sm" href="' + st.link2[0] + '">' + esc(st.link2[1]) + '</a>' : '') + (st.link ? '<a class="btn ghost sm" href="' + st.link[0] + '">' + esc(st.link[1]) + '</a>' : st.s === 'part' && !st.hold ? '<button class="btn ghost sm" data-adm="cok" data-k="' + k + '">' + (typeof st.ok === 'string' ? st.ok : '이대로 끝내기') + '</button>' : '') + '</div>';
    }
    return '<div class="cnote" data-sync="cnote">' + out + '</div>';
  }
  function cBody() {
    var k = C.step;
    if (!k) return again('', 'ledger');
    if (cHeld(k)) return '<section class="card filecard"><div><b>' + esc(ymText(k === 'vals' ? V.month : F.month)) + ' ' + esc(cName(k)) + '에 저장하지 않은 내용이 있어요</b><span>그 메뉴에서 저장하고 오거나, 버리고 ' + cM() + '을 열어요.</span></div><a class="btn ghost sm" href="#' + k + '">저장하러 가기</a><button class="btn ghost sm" data-adm="cdrop" data-k="' + k + '">버리고 ' + cM() + ' 열기</button></section>';
    if (k === 'fixed' && F.data && F.data.month !== C.month) return head('고정 내역', '', 0) + again(F.loadErr, 'fixed');
    if (k !== 'upload') return draw(k);
    var d = S.done;
    return (d ? '<div class="banner ok" role="status">' + comma(d.count) + '줄을 가계부 기록에 넣었어요. 잘못 넣었으면 <a href="#history">올리기 기록</a>에서 되돌릴 수 있어요.</div>' : '') + viewUpload();
  }
  function viewClose() {
    return '<header class="adm-head"><div><h1>월 마감</h1><p class="adm-sub">한 달 가계부를 네 단계로 끝내요. 남은 단계부터 열리고, 눌러서 오갈 수 있어요.</p></div>' + monthSel('cmonth', cMonths(), C.month) + '</header>' +
      cSteps() + (C.step ? cNote() : '') + cBody();
  }
  // 지금 단계가 아닌 내용이 도착했을 때 위쪽 단계 표시와 안내만 바꿈 (적던 칸은 그대로)
  function paint() {
    if (!inClose() || !on() || !document.querySelector('#app .csteps')) return;
    if (!C.step) { host.render(); return; }
    cStart();
    var t = document.createElement('div'); t.innerHTML = cSteps() + cNote();
    ['csteps', 'cnote'].forEach(function (k) { var a = document.querySelector('#app [data-sync="' + k + '"]'), b = t.querySelector('[data-sync="' + k + '"]'); if (a && b && a.outerHTML !== b.outerHTML) a.replaceWith(b); });
  }
  function clickC(a, t) {
    var k = t.getAttribute('data-k');
    if (a === 'cstep') { if (C.step !== k) { C.step = k; if (k !== 'upload' && !S.busy) S.done = null; } host.render(); window.scrollTo(0, 0); }
    else if (a === 'cok' || a === 'cundo') { var o = C.ok[C.month] = C.ok[C.month] || {}; if (a === 'cok') o[k] = cStat(k).t; else delete o[k]; cSave(); host.render(); }
    else if (a === 'cdrop') { if (k === 'vals') V.edit = {}; else { F.edit = {}; F.del = {}; C.fx = ''; } host.render(); }
    else return false;
    return true;
  }
  function changeC(a, t) {
    if (a !== 'cmonth') return false;
    var dirty = Object.keys(V.edit).length || (F.data && fChanged().length);
    if (V.busy || F.busy || T.busy || S.busy || (dirty && !window.confirm('저장하지 않은 변경이 있어요. 버리고 다른 달로 갈까요?'))) { t.value = C.month; return true; }
    if (dirty) { V.edit = {}; F.edit = {}; F.del = {}; }
    C.month = t.value; C.step = ''; C.fx = ''; S.done = null; cSkipFixed(); host.render();
    return true;
  }

  /* ---------- 동작 ---------- */
  function click(t) {
    var a = t.getAttribute('data-adm');
    if (clickM(a, t) || click2(a, t) || click3(a, t) || click4(a, t) || click5(a, t) || clickC(a, t)) return true;
    if (a === 'filter') { var k = t.getAttribute('data-k'); S.filter = S.filter === k && k !== 'all' ? 'all' : k; host.render(); }
    else if (a === 'cancel') {
      if (S.busy) return;
      if (M.rows.length && !window.confirm('직접 추가한 ' + M.rows.length + '줄이 아직 시트에 들어가지 않았어요. 버릴까요?')) return true;
      var had = !!S.pv && !S.pv.manual; mReset(); S.pv = null; S.step = 'pick'; S.err = ''; host.render();
      if (had) api('cancel').catch(function () {}).then(function () { stale([F]); });
    }
    else if (a === 'insert') doInsert();
    else if (a === 'todash') { S.done = null; location.hash = '#home'; host.refresh(true); }
    else if (a === 'again') { var ak = t.getAttribute('data-k'); if (boxes()[ak] && !SC[ak].box.busy) { SC[ak].box.old = true; pull(ak); if (ak === 'settle' && !Q.busy) { Q.old = true; pull('deps'); } } host.render(); }
    else if (a === 'ypick') { Y.pick = Number(t.getAttribute('data-k')); Y.msg = ''; Y.err = ''; host.render(); }
    else if (a === 'ysave') saveYear();
    else if (a === 'dsave') saveDep(t.getAttribute('data-k'));
    else if (a === 'icheck') checkDues();
    else if (a === 'isave') saveDues();
    else if (a === 'undo') {
      var id = t.getAttribute('data-id');
      if (S.undoAsk !== id) { S.undoAsk = id; host.render(); setTimeout(function () { if (S.undoAsk === id) { S.undoAsk = ''; host.render(); } }, 5000); return; }
      S.undoAsk = ''; S.busy = '되돌리는 중'; S.err = ''; host.render();
      api('undo', { id: id }).then(function () { if (S.done && S.done.id === id) S.done = null; stale([T, Y, F, L, H]); host.refresh(true); })
        .catch(function (e) { S.err = '되돌리지 못했어요 (' + e.message + ')'; stale([T, Y, F, L, H]); })
        .then(function () { S.busy = ''; host.render(); });
    }
    else if (a === 'keysave') {
      var v = (document.getElementById('adm-key').value || '').trim();
      if (!v) { S.keyMsg = '관리자 키를 넣어 주세요'; host.render(); return; }
      var old = conf; conf = { key: v };
      S.keyMsg = '확인하는 중…'; host.render();
      api('ping').then(function () {
        if (!old || old.key !== v) wipe();
        localStorage.setItem(LS_ADM, JSON.stringify(conf)); S.keyMsg = ''; setTimeout(prefetch, 0); if (host.closeSetup) host.closeSetup();
        location.hash = wide() ? '#upload' : '#home'; host.render();
      }).catch(function (e) { conf = old; S.keyMsg = e.message; host.render(); });
    }
    else if (a === 'keyforget') { localStorage.removeItem(LS_ADM); conf = null; wipe(); S.keyMsg = ''; location.hash = '#home'; host.render(); }
    else return false;
    return true;
  }
  function doInsert() {
    var p = S.pv; if (!p || S.busy) return;
    var edits = Object.keys(S.edits).filter(function (k) { return S.edits[k] !== '' || /:s$/.test(k); }).map(function (k) { var i = k.indexOf(':'); return { r: +k.slice(0, i), f: k.slice(i + 1), v: S.edits[k] }; });
    var pick = function (o) { return Object.keys(o).filter(function (k) { return o[k]; }).map(Number); };
    S.busy = '넣는 중'; S.err = ''; host.render();
    var mine = M.rows.filter(function (o) { return rowState(o).k !== 'skip'; });
    var manual = mine.map(function (o) { var x = { force: !!o.force }; ['d', 't', 'c', 's', 'n', 'a', 'p', 'o', 'i', 'l', 'm'].forEach(function (f) { x[f] = o[f]; }); return x; });
    (p.manual ? api('manualInsert', { manual: manual }) : api('insert', { id: p.id, edits: edits, skip: pick(S.skip), take: pick(S.take), skipFixed: pick(S.skipFixed), manual: manual }))
      .then(function (d) {
        mReset(); S.done = d; S.pv = null; S.step = 'pick'; stale([T, Y, F, L, H]);
        if (inClose()) window.scrollTo(0, 0); else location.hash = '#history';
        host.refresh(true);
      })
      .catch(function (e) {
        S.err = '입력하지 못했어요: ' + e.message; stale([T, Y, F, L, H]);
        ((e.data && e.data.dups) || []).forEach(function (i) { if (mine[i]) M.have[mKey(mine[i])] = true; });   // 그사이 시트에 생긴 같은 내역
      })
      .then(function () { S.busy = ''; host.render(); });
  }
  function change(t) {
    var a = t.getAttribute('data-adm');
    if (changeM(a, t) || change2(a, t) || change3(a, t) || change4(a, t) || change5(a, t) || changeC(a, t)) { paint(); return true; }
    if (a === 'dpick') { Q.pick[t.getAttribute('data-k')] = t.value; host.render(); }
    else if (a === 'file') { readFile(t.files && t.files[0]); t.value = ''; }
    else if (a === 'edit') {
      var r = t.getAttribute('data-r'), f = t.getAttribute('data-f');
      S.edits[r + ':' + f] = t.value;
      if (f === 'c') S.edits[r + ':s'] = '';
      if (f === 'c') {   // 소분류가 하나뿐이면 바로 고름
        var o = S.pv.rows.filter(function (x) { return String(x.r) === r; })[0];
        var list = ((S.pv.options.cats || {})[o && o.t] || []).filter(function (x) { return x.name === t.value; })[0];
        if (list && list.subs.length === 1) S.edits[r + ':s'] = list.subs[0];
      }
      host.render();
    }
    else if (a === 'skip' || a === 'take' || a === 'skipFixed') {
      var rr = t.getAttribute('data-r'), m = S[a];
      if (a === 'take') m[rr] = t.checked; else m[rr] = !t.checked;
      host.render();
    }
    else return false;
    return true;
  }
  function atUpload() { return (location.hash || '').slice(1) === 'upload' || (inClose() && C.step === 'upload'); }
  function dropFile(e) {
    if (!on() || !atUpload() || S.step !== 'pick') return;
    e.preventDefault();
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) readFile(f);
  }
  document.addEventListener('dragover', function (e) { if (on() && atUpload()) { e.preventDefault(); var d = document.getElementById('adm-drop'); if (d) d.classList.add('over'); } });
  document.addEventListener('dragleave', function (e) { var d = document.getElementById('adm-drop'); if (d && !e.relatedTarget) d.classList.remove('over'); });
  document.addEventListener('drop', dropFile);
  window.addEventListener('beforeunload', function (e) { if (S.busy || M.rows.length) { e.preventDefault(); e.returnValue = ''; } });

  // 설정 화면을 나가면 고르다 만 연도와 안내는 지워요 (받아 둔 내용은 남겨서 다음에 바로 보여 줌)
  window.addEventListener('hashchange', function () { lastView = ''; cEnter(); if (!I.busy) I = { total: '', res: null, busy: '', err: '', msg: '' }; if ((location.hash || '').slice(1) !== 'admin' && !Y.busy) { Y.pick = Y.data ? Y.data.year : 0; Y.err = ''; Y.msg = ''; } });

  var resizeT = null;
  window.addEventListener('resize', function () { clearTimeout(resizeT); resizeT = setTimeout(function () { if (host) host.render(); }, 150); });

  // 지금 보고 있는 목록이 무엇인지: 이 값이 그대로면 다시 그려도 스크롤 위치를 지켜요 (필터·달을 바꾸면 맨 위부터)
  function listKey(route) {
    if (route === 'close') return [C.month, C.step, C.step && listKey(C.step)].join('|');
    if (route === 'upload') return [S.step, S.pv && S.pv.id, S.filter].join('|');
    if (route === 'ledger') return [L.month, L.t, L.q].join('|');
    return String(route === 'vals' ? V.month : route === 'settle' ? T.month : route === 'fixed' ? F.month : route === 'cats' ? K.tab + K.t : route === 'plans' ? P.tab : '');
  }

  window.Admin = {
    init: function (h) { host = h; restore(); setTimeout(prefetch, 500); },
    forget: function () { wipe(); },
    touched: function () { if (on()) stale([T, Y, F, L]); },   // 사용내역 입력으로 가계부가 바뀐 뒤
    on: on, wide: wide, isAdmin: isAdmin, side: side, view: view, click: click, change: change, listKey: listKey, keyCard: keyCard, duesBox: duesBox, deposits: deposits,
    routes: ['close', 'upload', 'history', 'ledger', 'vals', 'settle', 'fixed', 'accounts', 'cats', 'plans', 'admin']
  };
})();
