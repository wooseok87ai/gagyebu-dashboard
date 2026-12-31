/* 뿡이네 한눈에 · PC 관리 모드 (1단계: 가계부 올리기 · 올리기 기록 · 되돌리기)
   관리자 키가 이 PC에 저장되어 있고 화면이 넓을 때만 켜져요. 휴대폰은 지금처럼 보기만 해요. */
(function () {
  'use strict';
  var LS_ADM = 'dash.admin.v1';
  var MIN_W = 1000;
  var host = null;            // app.js 가 넘겨 주는 것: conf(), render(), refresh(), esc()
  var conf = load();
  var S = { step: 'pick', busy: '', err: '', pv: null, edits: {}, skip: {}, take: {}, skipFixed: {}, filter: 'all', done: null, hist: null, histErr: '', undoAsk: '', keyMsg: '' };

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
  function api(action, payload) {
    var c = host.conf();
    var body = JSON.stringify(Object.assign({ key: conf && conf.key, action: action }, payload || {}));
    // text/plain 이라 미리 묻는 요청(CORS preflight) 없이 바로 보내져요
    return fetch(c.url, { method: 'POST', body: body, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow' })
      .then(function (r) { if (!r.ok) throw new Error('응답 ' + r.status); return r.text(); })
      .then(function (t) {
        var d; try { d = JSON.parse(t); } catch (e) { throw new Error('스크립트에 관리 기능(관리_API.gs)이 아직 없거나 새 버전으로 배포되지 않았어요'); }
        if (!d.ok) throw new Error(d.error === 'unauthorized' ? '관리자 키가 맞지 않아요' : d.error || '알 수 없는 응답');
        return d;
      });
  }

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
      S.pv = d; S.edits = {}; S.skip = {}; S.take = {}; S.skipFixed = {}; S.filter = 'all'; S.step = 'preview';
    }).catch(function (e) { S.err = e.message; })
      .then(function () { S.busy = ''; host.render(); });
  }

  /* ---------- 미리보기 계산 ---------- */
  function ed(r, f) { var k = r + ':' + f; return S.edits[k]; }
  function val(o, f) { var e = ed(o.r, f); return e != null ? e : o[f]; }
  function fixedNow(o) {   // 확인 필요 줄을 화면에서 고쳤는지
    if (!o.flag) return true;
    if (o.flag === '분류 확인') return !!(ed(o.r, 'c') && val(o, 'c') !== '미분류');
    if (o.flag === '결제수단 확인') return !!ed(o.r, 'p');
    if (o.flag === '회비 고르기') return !!ed(o.r, 'l');
    return false;
  }
  function rowState(o) {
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
    return app.concat(p.refunds || [], p.fixed || []);
  }
  function counts(rows) {
    var c = { all: rows.length, ok: 0, flag: 0, auto: 0, skip: 0 };
    rows.forEach(function (o) { c[rowState(o).k]++; });
    return c;
  }

  /* ---------- 화면: 왼쪽 메뉴 ---------- */
  var MENU = [
    ['home', '대시보드'], ['upload', '가계부 올리기'], ['history', '올리기 기록'],
    [null, '가계부 내역', '2단계'], [null, '월말 평가액', '2단계'], [null, '정산', '2단계'], [null, '고정 내역', '2단계'], [null, '계좌·자산', '3단계'],
    ['admin', '설정']
  ];
  var DASH = [['home', '한눈에'], ['flow', '소비 분석'], ['wealth', '자산·투자'], ['split', '정산·회비']];
  function side(route) {
    var inDash = DASH.some(function (d) { return d[0] === route; });
    var adm = isAdmin();
    var items = MENU.filter(function (m) { return adm || m[0] === 'home'; }).map(function (m) {
      if (!m[0]) return '<div class="side-item off" aria-disabled="true"><span>' + esc(m[1]) + '</span><span class="badge">' + esc(m[2]) + '</span></div>';
      var cur = m[0] === 'home' ? inDash : m[0] === route;
      var sub = m[0] === 'home' && inDash ? '<div class="side-sub">' + DASH.map(function (d) {
        return '<a href="#' + d[0] + '"' + (d[0] === route ? ' aria-current="page"' : '') + '>' + esc(d[1]) + '</a>';
      }).join('') + '</div>' : '';
      return '<a class="side-item" href="#' + m[0] + '"' + (cur ? ' aria-current="page"' : '') + '><span>' + esc(m[1]) + '</span></a>' + sub;
    }).join('');
    return '<div class="brand"><img src="icons/icon-192.png?v=3" alt=""><div><b>뿡이네 한눈에</b><span>' + (adm ? '관리자 · 우석' : 'PC 보기') + '</span></div></div>' +
      '<nav class="side-nav" aria-label="메뉴">' + items + '</nav>' +
      '<p class="side-foot">' + (adm ? '휴대폰에서는 지금처럼 보기만 돼요. 올리기·설정 메뉴는 관리자 키가 있는 PC에서만 보여요.' : '넓은 화면용 대시보드예요. 휴대폰에서는 지금 화면 그대로 보여요.') + '</p>';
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
      '<p class="note">올리면 시트의 \'앱 가져오기\' 탭에 붙여 넣고 변환 결과를 읽어 와요. 그 탭에 붙여 둔 내용이 있었다면 이 파일로 바뀌어요. 입력 버튼을 누르기 전에는 가계부 기록이 바뀌지 않아요.</p>';
  }
  function sel(r, f, list, cur, ph) {
    return '<select class="cell-sel" data-adm="edit" data-r="' + r + '" data-f="' + f + '"><option value="">' + esc(ph) + '</option>' +
      list.map(function (x) { return '<option' + (x === cur ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select>';
  }
  function viewPreview() {
    var p = S.pv, op = p.options || {}, rows = allRows(), c = counts(rows);
    var ds = p.rows.map(function (o) { return o.d; }).filter(Boolean).sort();
    var range = ds.length ? Number(ds[0].slice(5, 7)) + '월 ' + Number(ds[0].slice(8)) + '일 ~ ' + Number(ds[ds.length - 1].slice(5, 7)) + '월 ' + Number(ds[ds.length - 1].slice(8)) + '일' : '';
    var total = c.ok + c.auto;
    var tile = function (k, label, n, sub) {
      return '<button class="tile' + (k === 'flag' && n ? ' warn' : '') + '" data-adm="filter" data-k="' + k + '" aria-pressed="' + (S.filter === k) + '"><span>' + esc(label) + '</span><b>' + comma(n) + '줄</b><small>' + esc(sub) + '</small></button>';
    };
    var autoSub = '회비 환급 ' + (p.refunds || []).length + ' · 고정 내역 ' + (p.fixed || []).length;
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
      var editable = (o.kind === 'app' || (o.kind === 'dup' && S.take[o.r])) && o.flag;
      var cCell = esc(val(o, 'c')), sCell = esc(val(o, 's')), payCell = esc(o.t === '수입' ? (o.i || '') : (o.p || o.o || '')), lCell = esc(val(o, 'l'));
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
        '<td' + strike + '>' + payCell + '</td><td>' + lCell + '</td><td class="why ' + cls + '">' + esc(st.why) + '</td></tr>';
    }).join('');
    var table = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th class="ck"></th><th>상태</th><th>날짜</th><th>구분</th><th>대분류</th><th>소분류</th><th>내용</th><th class="num">금액</th><th>결제수단·계좌</th><th>연결</th><th>메모</th></tr></thead><tbody>' +
      (body || '<tr><td colspan="11" class="empty">이 조건에 맞는 줄이 없어요</td></tr>') + '</tbody></table></div>';

    var canGo = c.flag === 0 && total > 0 && !S.busy;
    var msg = c.flag ? '확인 필요 ' + c.flag + '줄을 고치면 입력할 수 있어요' : total ? '준비됐어요. ' + comma(total) + '줄을 넣을게요' : '넣을 줄이 없어요';
    var foot = '<div class="adm-foot"><div><b>' + esc(msg) + '</b><span>입력하면 ' + comma(total) + '줄(넣을 줄 ' + c.ok + ' + 자동 추가 ' + c.auto + ')이 가계부 기록에 들어가요. 이 묶음은 나중에 통째로 되돌릴 수 있어요.' +
      (p.noAcct ? ' 회비 ' + p.noAcct + '건은 계좌를 몰라 환급 줄을 못 만들어요.' : '') + '</span></div>' +
      '<div class="foot-btns"><button class="btn ghost sm" data-adm="cancel"' + (S.busy ? ' disabled' : '') + '>취소</button>' +
      '<button class="btn sm" data-adm="insert"' + (canGo ? '' : ' disabled') + '>' + (S.busy ? '넣는 중…' : comma(total) + '줄 입력') + '</button></div></div>';

    return head('가계부 올리기', '가계부 앱에서 내보낸 CSV를 올리면, 시트에 넣기 전에 바뀔 줄을 먼저 보여 줘요.', 2) +
      '<section class="card filecard"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 13h6M9 17h6"/></svg>' +
      '<div><b>' + esc(p.file) + '</b><span>' + comma(p.total) + '줄 · ' + esc(range) + '</span></div><button class="btn ghost sm" data-adm="cancel">다른 파일 올리기</button></section>' +
      (S.err ? '<div class="banner" role="alert">' + esc(S.err) + '</div>' : '') +
      tiles + chips + table + foot;
  }

  /* ---------- 화면: 올리기 기록 ---------- */
  function viewHistory() {
    if (!S.hist && !S.histErr && !S.busy) loadHistory();
    var done = '';
    if (S.done) {
      var d = S.done, sm = d.sums || {};
      var canUndo = S.hist && S.hist.some(function (x) { return x.id === d.id && x.canUndo; });
      done = '<section class="card donecard"><span class="okmark" aria-hidden="true">✓</span><div><b>' + comma(d.count) + '줄을 가계부 기록에 넣었어요</b>' +
        '<span>' + comma(d.start) + ' ~ ' + comma(d.end) + '행 · 수입 ' + man(sm['수입']) + ' · 지출 ' + man(sm['지출']) + ' · 저축/투자 ' + man(sm['저축/투자']) + '</span>' +
        '<span>대시보드 숫자도 바로 바뀌어요. 혹시 안 바뀌었으면 새로고침을 눌러 주세요.</span></div>' +
        '<div class="foot-btns">' + (canUndo ? undoBtn(d.id, '이 묶음 되돌리기') : '') + '<button class="btn sm" data-adm="todash">대시보드에서 보기</button></div></section>';
    }
    var list;
    if (S.histErr) list = '<div class="banner" role="alert">' + esc(S.histErr) + '</div>';
    else if (!S.hist) list = '<div class="skeleton" style="height:160px"></div>';
    else if (!S.hist.length) list = '<p class="note">아직 이 앱으로 올린 내역이 없어요.</p>';
    else list = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>올린 때</th><th>파일</th><th class="num">넣은 줄</th><th class="num">건너뜀</th><th>행</th><th>상태</th><th></th></tr></thead><tbody>' +
      S.hist.map(function (x) {
        var stc = x.status === '입력됨' ? 'ok' : 'skip';
        var act = x.canUndo ? undoBtn(x.id, '되돌리기') : x.status === '입력됨' ? '<span class="muted">최근 묶음만 되돌릴 수 있어요</span>' : x.undoneAt ? '<span class="muted">' + esc(x.undoneAt.slice(5).replace('-', '/')) + ' 되돌림</span>' : '';
        return '<tr><td>' + esc(x.at.slice(5).replace('-', '/')) + '</td><td>' + esc(x.file) + '</td><td class="num">' + comma(x.app + x.auto) + '줄</td><td class="num">' + comma(x.skipped) + '줄</td>' +
          '<td>' + (x.start ? comma(x.start) + '~' + comma(x.end) : '') + '</td><td><span class="pill st-' + stc + '">' + esc(x.status) + '</span></td><td>' + act + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    return head('올리기 기록', "앱이 시트에 쓴 일은 모두 여기와 시트의 '앱 기록' 탭에 남아요.", 0) + done +
      (S.err ? '<div class="banner" role="alert">' + esc(S.err) + '</div>' : '') +
      '<section class="card"><div class="row"><h2>지난 올리기</h2><button class="btn ghost sm" data-adm="histreload">새로고침</button></div>' + list + '</section>' +
      '<p class="note">되돌리기는 그 묶음으로 들어간 줄만 지우고, 손으로 넣은 내역이나 다른 묶음은 건드리지 않아요. 순서가 꼬이지 않게 가장 최근 묶음부터 되돌릴 수 있어요.</p>';
  }
  function undoBtn(id, label) {
    var ask = S.undoAsk === id;
    return '<button class="btn ghost sm' + (ask ? ' danger' : '') + '" data-adm="undo" data-id="' + esc(id) + '"' + (S.busy ? ' disabled' : '') + '>' + (ask ? '한 번 더 누르면 지워요' : esc(label)) + '</button>';
  }
  function loadHistory() {
    S.histErr = '';
    api('history').then(function (d) { S.hist = d.items; }).catch(function (e) { S.histErr = '기록을 받지 못했어요 (' + e.message + ')'; S.hist = null; })
      .then(function () { host.render(); });
  }

  /* ---------- 화면: 설정 (관리자 키) ---------- */
  function viewAdmin() {
    return head('설정', '이 PC의 관리 모드 설정이에요.', 0) + keyCard();
  }
  function keyCard() {
    var has = !!(conf && conf.key);
    return '<section class="card adm-key"><h2>관리자 키 (PC 관리 모드)</h2>' +
      '<p class="note">시트 Apps Script 편집기에서 <b>setupAdminKey</b> 함수를 한 번 실행하면 실행 로그에 관리자 키가 나와요. 그 키를 여기에 넣으면 이 PC에서만 관리 메뉴가 열려요. 휴대폰에는 넣지 마세요.</p>' +
      '<label class="field">관리자 키<input id="adm-key" type="password" autocomplete="off" value="' + esc(has ? conf.key : '') + '"></label>' +
      (S.keyMsg ? '<div class="banner" role="status">' + esc(S.keyMsg) + '</div>' : '') +
      '<div class="foot-btns"><button class="btn sm" data-adm="keysave">저장하고 확인</button>' + (has ? '<button class="btn ghost sm" data-adm="keyforget">이 PC에서 관리자 키 지우기</button>' : '') + '</div>' +
      (!wide() ? '<p class="note">관리 메뉴는 화면 폭이 ' + MIN_W + 'px 이상일 때 열려요.</p>' : '') + '</section>';
  }

  function view(route) {
    if (route === 'upload') return viewUpload();
    if (route === 'history') return viewHistory();
    return viewAdmin();
  }

  /* ---------- 동작 ---------- */
  function click(t) {
    var a = t.getAttribute('data-adm');
    if (a === 'filter') { var k = t.getAttribute('data-k'); S.filter = S.filter === k && k !== 'all' ? 'all' : k; host.render(); }
    else if (a === 'cancel') {
      if (S.busy) return;
      var had = !!S.pv; S.pv = null; S.step = 'pick'; S.err = ''; host.render();
      if (had) api('cancel').catch(function () {});
    }
    else if (a === 'insert') doInsert();
    else if (a === 'todash') { S.done = null; location.hash = '#home'; host.refresh(true); }
    else if (a === 'histreload') { S.hist = null; host.render(); }
    else if (a === 'undo') {
      var id = t.getAttribute('data-id');
      if (S.undoAsk !== id) { S.undoAsk = id; host.render(); setTimeout(function () { if (S.undoAsk === id) { S.undoAsk = ''; host.render(); } }, 5000); return; }
      S.undoAsk = ''; S.busy = '되돌리는 중'; S.err = ''; host.render();
      api('undo', { id: id }).then(function () { if (S.done && S.done.id === id) S.done = null; S.hist = null; host.refresh(true); })
        .catch(function (e) { S.err = '되돌리지 못했어요 (' + e.message + ')'; })
        .then(function () { S.busy = ''; host.render(); });
    }
    else if (a === 'keysave') {
      var v = (document.getElementById('adm-key').value || '').trim();
      if (!v) { S.keyMsg = '관리자 키를 넣어 주세요'; host.render(); return; }
      var old = conf; conf = { key: v };
      S.keyMsg = '확인하는 중…'; host.render();
      api('ping').then(function () {
        localStorage.setItem(LS_ADM, JSON.stringify(conf)); S.keyMsg = ''; if (host.closeSetup) host.closeSetup();
        location.hash = wide() ? '#upload' : '#home'; host.render();
      }).catch(function (e) { conf = old; S.keyMsg = e.message; host.render(); });
    }
    else if (a === 'keyforget') { localStorage.removeItem(LS_ADM); conf = null; S.keyMsg = ''; location.hash = '#home'; host.render(); }
    else return false;
    return true;
  }
  function doInsert() {
    var p = S.pv; if (!p || S.busy) return;
    var edits = Object.keys(S.edits).filter(function (k) { return S.edits[k] !== '' || /:s$/.test(k); }).map(function (k) { var i = k.indexOf(':'); return { r: +k.slice(0, i), f: k.slice(i + 1), v: S.edits[k] }; });
    var pick = function (o) { return Object.keys(o).filter(function (k) { return o[k]; }).map(Number); };
    S.busy = '넣는 중'; S.err = ''; host.render();
    api('insert', { id: p.id, edits: edits, skip: pick(S.skip), take: pick(S.take), skipFixed: pick(S.skipFixed) })
      .then(function (d) {
        S.done = d; S.pv = null; S.step = 'pick'; S.hist = null;
        location.hash = '#history';
        host.refresh(true);
      })
      .catch(function (e) { S.err = '입력하지 못했어요: ' + e.message; })
      .then(function () { S.busy = ''; host.render(); });
  }
  function change(t) {
    var a = t.getAttribute('data-adm');
    if (a === 'file') { readFile(t.files && t.files[0]); t.value = ''; }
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
  function drop(e) {
    if (!on() || (location.hash || '').slice(1) !== 'upload' || S.step !== 'pick') return;
    e.preventDefault();
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) readFile(f);
  }
  document.addEventListener('dragover', function (e) { if (on() && (location.hash || '').slice(1) === 'upload') { e.preventDefault(); var d = document.getElementById('adm-drop'); if (d) d.classList.add('over'); } });
  document.addEventListener('dragleave', function (e) { var d = document.getElementById('adm-drop'); if (d && !e.relatedTarget) d.classList.remove('over'); });
  document.addEventListener('drop', drop);
  window.addEventListener('beforeunload', function (e) { if (S.busy) { e.preventDefault(); e.returnValue = ''; } });

  var resizeT = null;
  window.addEventListener('resize', function () { clearTimeout(resizeT); resizeT = setTimeout(function () { if (host) host.render(); }, 150); });

  window.Admin = {
    init: function (h) { host = h; },
    on: on, wide: wide, isAdmin: isAdmin, side: side, view: view, click: click, change: change, keyCard: keyCard,
    routes: ['upload', 'history', 'admin']
  };
})();
