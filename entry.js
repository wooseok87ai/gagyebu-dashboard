/* 뿡이네 한눈에 · 사용내역 입력 (휴대폰과 PC)
   - 적은 내역은 먼저 이 기기의 보낼 목록(LS_OUT)에 담고 바로 시트로 보내요. 인터넷이 끊겨도 사라지지 않고, 다음에 다시 보내요.
   - 내역마다 번호(w-…)가 있어서 같은 것을 다시 보내도 시트에 두 번 들어가지 않아요 (관리_API.gs admEntrySave_).
   - 적는 중에 키보드가 닫히지 않게 화면을 통째로 다시 그리지 않고, 바뀐 칸만 바꿔요. */
(function () {
  'use strict';
  var LS_KEEP = 'dash.entry.keep.v1', LS_OUT = 'dash.entry.out.v1', LS_USE = 'dash.entry.use.v1';
  var TYPES = ['지출', '수입', '저축/투자', '이체', '부채상환'], FIELDS = ['d', 't', 'c', 's', 'n', 'a', 'p', 'o', 'i', 'l', 'm'];
  var host = null, base = load(LS_KEEP), out = load(LS_OUT) || [], use = load(LS_USE) || {};
  var f = null, editId = '', more = false, err = '', warn = '', msg = '', netErr = '', loading = false, sending = false, asked = '', showAll = false, allPay = false, dirty = false, timer = 0, tries = 0, pulled = 0;

  function load(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function esc(s) { return host.esc(s); }
  function comma(n) { return Math.round(Number(n) || 0).toLocaleString('ko-KR'); }
  function num(v) { var n = Number(String(v == null ? '' : v).replace(/[^0-9]/g, '')); return n || 0; }
  function ymd(x) { var z = function (n) { return (n < 10 ? '0' : '') + n; }; return x.getFullYear() + '-' + z(x.getMonth() + 1) + '-' + z(x.getDate()); }
  function day(n) { var d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); }
  function dayText(d) { return Number(d.slice(5, 7)) + '월 ' + Number(d.slice(8)) + '일 ' + '일월화수목금토'.charAt(new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8)).getDay()); }
  function newId() { var r = ''; while (r.length < 8) r += Math.random().toString(36).slice(2); return 'w-' + Date.now().toString(36) + r.slice(0, 8); }
  function opt() { return (base && base.options) || { cats: {}, pay: [], accounts: [], dues: [], debts: [], keep: {}, payAcct: {} }; }
  function $(id) { return document.getElementById(id); }

  /* ---------- 시트와 주고받기 ---------- */
  function post(body) {
    var c = host.conf();
    return fetch(c.url, { method: 'POST', body: JSON.stringify(Object.assign({ key: c.key }, body)), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow' })
      .then(function (r) { if (!r.ok) throw new Error('응답 ' + r.status); return r.text(); }, function () { throw new Error(navigator.onLine === false ? '인터넷에 연결되어 있지 않아요' : '시트에서 응답을 받지 못했어요'); })
      .then(function (t) {
        var d; try { d = JSON.parse(t); } catch (e) { d = { error: 'unauthorized' }; }
        // 이 키로 숫자는 받아지는데 입력만 거절되면 시트의 스크립트가 아직 옛 판인 것
        if (!d.ok) throw new Error(d.error === 'unauthorized' || d.error === '모르는 요청이에요' ? '시트의 관리_API 스크립트를 새 판으로 바꾸고 새 버전으로 배포하면 쓸 수 있어요' : d.error || '알 수 없는 응답');
        return d;
      });
  }
  function pull() {
    if (loading || !host.conf()) return;
    var c = host.conf(); loading = true; netErr = ''; paintNote();
    post({ action: 'entryOpen' }).then(function (d) {
      if (host.conf() !== c) return;
      var first = !base; base = d; pulled = Date.now(); save(LS_KEEP, d);
      if (first && f) { f = blank(); }
    }).catch(function (e) { if (host.conf() === c) netErr = e.message; })
      .then(function () { loading = false; if (on()) { if (!$('e-amt')) mount(); else paintAll(); } });
  }
  function push() {
    clearTimeout(timer);
    var c = host.conf(), todo = out.filter(function (x) { return !x.err; }).slice(0, 50);
    if (sending || !c || !todo.length) return;
    sending = true; paintList();
    var sent = todo.map(function (x) { return { id: x.id, v: x.v }; });
    post({ action: 'entrySave', items: todo.map(function (x) { return x.del ? { id: x.id, del: true } : Object.assign({ id: x.id, edit: !x.fresh }, pick(x)); }) }).then(function (d) {
      if (host.conf() !== c) return;
      tries = 0; netErr = ''; dirty = true;
      (d.items || []).forEach(function (r, i) {
        var q = out.filter(function (x) { return x.id === r.id; })[0], same = q && sent[i] && q.v === sent[i].v;
        if (!q) return;
        if (r.ok) {
          q.fresh = false;
          if (!same) return;   // 보내는 사이에 또 고쳤으면 다음 차례에 보냄
          out.splice(out.indexOf(q), 1); settle(q);
          if (r.noAcct) msg = '넣었어요. 다만 회비 통장이나 결제수단의 계좌를 몰라서 환급 줄은 못 넣었어요.';
        } else if (same) { q.err = r.error || '넣지 못했어요'; q.gone = !!r.gone; }
      });
      save(LS_OUT, out); if (base) save(LS_KEEP, base);
      if (host.saved) host.saved();
    }).catch(function (e) {
      if (host.conf() !== c) return;
      netErr = e.message; tries++;
      if (tries < 5) timer = setTimeout(push, [3000, 10000, 30000, 60000][tries - 1]);
    }).then(function () {
      sending = false; paintNote(); paintList();
      if (!netErr && out.some(function (x) { return !x.err; })) push();
    });
  }
  // 시트에 들어간 것을 받아 둔 목록에도 반영
  function settle(q) {
    if (!base) return;
    base.rows = (base.rows || []).filter(function (x) { return x.id !== q.id; });
    if (!q.del) base.rows.push(Object.assign({ id: q.id }, pick(q)));
  }
  function pick(x) { var o = {}; FIELDS.forEach(function (k) { o[k] = x[k] == null ? '' : x[k]; }); return o; }
  function queue(o) {
    var old = out.filter(function (x) { return x.id === o.id; })[0];
    o.v = old ? old.v + 1 : 1;
    if (old) { o.fresh = old.fresh; out[out.indexOf(old)] = o; } else out.push(o);
    tries = 0;
    var ok = save(LS_OUT, out); push(); return ok;
  }
  function rows() {
    var by = {};
    ((base && base.rows) || []).forEach(function (x) { by[x.id] = x; });
    out.forEach(function (x) { by[x.id] = x; });
    return Object.keys(by).map(function (k) { return by[k]; }).filter(function (x) { return !x.del || x.err; })
      .sort(function (a, b) { return a.d < b.d ? 1 : a.d > b.d ? -1 : a.id < b.id ? 1 : -1; });
  }

  /* ---------- 적는 칸 ---------- */
  function blank(d) { return { d: d || day(0), t: '지출', c: '', s: '', n: '', a: '', p: lastUsed('p'), o: '', i: '', l: '', m: '' }; }
  function lastUsed(k) { var v = (use[k] || [])[0] || '', o = opt(); return (k === 'p' ? o.pay : o.accounts || []).indexOf(v) >= 0 ? v : ''; }
  function remember(k, v) { if (!v) return; use[k] = [v].concat((use[k] || []).filter(function (x) { return x !== v; })).slice(0, 12); save(LS_USE, use); }
  function cats() { return (opt().cats || {})[f.t] || []; }
  function subs() { return (cats().filter(function (x) { return x.name === f.c; })[0] || { subs: [] }).subs; }
  function problem() {
    var t = f.t;
    if (!num(f.a)) return ['e-amt', '금액을 적어 주세요'];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.d)) return ['e-date', '날짜를 골라 주세요'];
    if ((t === '지출' || t === '수입') && !f.c) return ['', '분류를 골라 주세요'];
    if (!f.n.trim() && !f.s) return ['e-name', '내용을 적어 주세요'];
    if (t === '지출' && !f.p && !f.o) return ['', '결제수단을 골라 주세요'];
    if (t === '부채상환' && !f.l) return ['', '갚는 부채를 골라 주세요'];
    if ((t === '저축/투자' || t === '이체') && !f.o) return ['', '보내는 계좌를 골라 주세요'];
    if ((t === '저축/투자' || t === '이체' || t === '수입') && !f.i) return ['', '받는 계좌를 골라 주세요'];
    if (f.o && f.o === f.i) return ['', '보내는 계좌와 받는 계좌가 같아요'];
    return null;
  }
  // 두 번 들어갈 수 있는 것은 한 번 더 물어봄
  function doubt() {
    var n = f.n.trim() || f.s, a = num(f.a), b = base || {};
    if (!editId && (rows().some(function (x) { return x.d === f.d && x.t === f.t && Number(x.a) === a && String(x.n).trim() === n; }) ||
      (b.near || []).some(function (x) { return x[0] === f.d && x[1] === f.t && x[2] === a && x[3] === n; }))) return '같은 날짜, 금액, 내용이 이미 있어요. 그래도 넣으려면 한 번 더 눌러 주세요.';
    if (!editId && (b.fixed || []).some(function (x) { return x[0] === f.t && (x[2] || x[1]) === n; })) return '매달 저절로 들어가는 고정 내역에 있는 이름이에요. 따로 더 쓴 것이 맞으면 한 번 더 눌러 주세요.';
    return '';
  }
  function submit() {
    var p = problem(); msg = ''; warn = ''; err = p ? p[1] : '';
    if (p) { asked = ''; paintNote(); if (p[0] && $(p[0])) $(p[0]).focus(); return; }
    var sig = JSON.stringify(f), w = doubt();
    if (w && asked !== sig) { asked = sig; warn = w; paintNote(); return; }
    asked = '';
    var o = pick(f); o.a = num(f.a); o.n = f.n.trim() || f.s; o.m = f.m.trim();
    if (o.t !== '지출') o.p = ''; else o.i = '';
    if (o.t === '수입') o.o = '';
    if (o.t !== '지출' && o.t !== '수입') { o.c = ''; o.s = ''; }
    o.id = editId || newId(); o.fresh = !editId;
    remember('p', o.p); remember('o', o.t === '지출' ? '' : o.o); remember('i', o.i);
    var kept = queue(o), was = !!editId;
    msg = (was ? '고쳤어요: ' : '적었어요: ') + o.n + ' ' + comma(o.a) + '원';
    if (!kept) err = '이 기기의 저장 공간이 부족해요. 시트에 들어갈 때까지 앱을 닫지 마세요.';
    editId = ''; more = false; f = blank(o.d); allPay = false;
    fill(); paintAll();
    if (host.wide()) $('e-amt').focus(); else window.scrollTo(0, 0);
  }

  /* ---------- 그리기 ---------- */
  function on() { return !!$('entry'); }
  function chips(act, list, cur) { return list.map(function (v) { return '<button type="button" class="chip" data-en="' + act + '" data-v="' + esc(v) + '" aria-pressed="' + (v === cur) + '">' + esc(v) + '</button>'; }).join(''); }
  function sel(k, list, ph) {
    var l = (list || []).slice(), rank = function (v) { var x = (use[k] || []).indexOf(v); return x < 0 ? 99 : x; };
    if (k === 'o' || k === 'i') l = l.map(function (v, i) { return [v, rank(v), i]; }).sort(function (a, b) { return a[1] - b[1] || a[2] - b[2]; }).map(function (x) { return x[0]; });
    if (f[k] && l.indexOf(f[k]) < 0) l.unshift(f[k]);
    return '<select class="e-in" data-en="sel" data-k="' + k + '"><option value="">' + esc(ph) + '</option>' + l.map(function (v) { return '<option' + (v === f[k] ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('') + '</select>';
  }
  function put(id, html) { var el = $(id); if (el && el._h !== html) { el.innerHTML = html; el._h = html; } }
  function box(label, html) { return '<div class="e-box"><span class="e-lab">' + esc(label) + '</span>' + html + '</div>'; }
  function paintForm() {
    if (!$('e-amt')) return;
    var o = opt(), t = f.t, cl = cats(), sl = subs();
    put('e-title', editId ? '내역 고치기' : '');
    put('e-type', TYPES.map(function (x) { return '<button type="button" data-en="type" data-v="' + x + '" aria-pressed="' + (x === t) + '">' + x + '</button>'; }).join(''));
    put('e-days', chips('day', ['오늘', '어제'], f.d === day(0) ? '오늘' : f.d === day(-1) ? '어제' : ''));
    put('e-cat', cl.length ? box('분류', '<div class="chips">' + chips('cat', cl.map(function (x) { return x.name; }), f.c) + '</div>') + (sl.length ? box(f.c + ' 안에서', '<div class="chips e-sub">' + chips('sub', sl, f.s) + '</div>') : '') : '');
    var pay = '';
    if (t === '지출') {
      var recent = (use.p || []).filter(function (v) { return (o.pay || []).indexOf(v) >= 0; }).slice(0, 4), cut = recent.length && !allPay && (o.pay || []).length > recent.length + 1;
      if (f.p && recent.indexOf(f.p) < 0) recent.push(f.p);
      pay = box('결제수단', '<div class="chips">' + chips('pay', cut ? recent : o.pay || [], f.p) + (cut ? '<button type="button" class="chip addsub" data-en="allpay">다른 결제수단</button>' : '') + '</div>');
    } else if (t === '수입') pay = box('받은 계좌', sel('i', o.accounts, '고르기'));
    else if (t === '부채상환') pay = box('갚는 부채', sel('l', o.debts, '고르기')) + box('보내는 계좌', sel('o', o.accounts, '고르기'));
    else pay = box('보내는 계좌', sel('o', o.accounts, '고르기')) + box('받는 계좌', sel('i', o.accounts, '고르기'));
    put('e-pay', pay);
    var ex = '';
    if (t === '지출') ex += box('회비로 쓴 돈이면', sel('l', o.dues, '회비 아님')) + refundNote() + box('결제수단과 다른 계좌에서 나갔으면', sel('o', o.accounts, '결제수단 계좌 그대로'));
    else if (t !== '부채상환') ex += box('회비와 이어진 돈이면', sel('l', o.dues, '회비 아님'));
    put('e-more', ex);
    $('e-morebox').hidden = !more; put('e-morebtn', more ? '접기 ▴' : '회비·메모 더 적기 ▾');
    put('e-save', editId ? '고친 내용 저장' : '저장');
    $('e-cancel').hidden = !editId; $('e-del').hidden = !editId;
    paintSug();
  }
  function refundNote() {
    if (!f.l) return '';
    var from = (opt().keep || {})[f.l], to = f.o || (opt().payAcct || {})[f.p];
    return '<p class="note" style="margin:0">' + (from && to ? (from === to ? '회비 통장에서 바로 나간 돈이라 환급 줄은 넣지 않아요.' : esc(from) + '에서 ' + esc(to) + ' 계좌로 같은 금액을 돌려받는 이체도 함께 들어가요.') : '결제수단을 고르면 회비 통장에서 돌려받는 이체도 함께 들어가요.') + '</p>';
  }
  // 적는 글자와 맞는 예전 내역, 비어 있으면 요즘 자주 쓴 내역
  function paintSug() {
    if (!$('e-sug')) return;
    var q = f.n.trim().toLowerCase(), list = ((base && base.hist) || []).filter(function (h) { return h[0] === f.t; }), from = day(-120);
    list = q ? list.filter(function (h) { return h[1].toLowerCase().indexOf(q) >= 0 && h[1] !== f.n.trim(); }) : list.filter(function (h) { return h[7] >= from && h[6] > 1; }).sort(function (a, b) { return b[6] - a[6]; });
    put('e-sug', editId && !q ? '' : list.slice(0, 6).map(function (h) { return '<button type="button" class="chip sm" data-en="sug" data-v="' + esc(h[1]) + '">' + esc(h[1]) + (h[3] || h[2] ? '<small>' + esc(h[3] || h[2]) + '</small>' : '') + '</button>'; }).join(''));
  }
  function paintNote() {
    put('e-note', (err ? '<div class="banner" role="alert">' + esc(err) + '</div>' : '') + (warn ? '<div class="banner" role="alert">' + esc(warn) + '</div>' : ''));
    var wait = out.filter(function (x) { return !x.err; }).length;
    put('e-net', (msg ? '<div class="banner ok" role="status">' + esc(msg) + '</div>' : '') + (netErr ? '<div class="banner" role="status">' + esc(netErr) + '.' + (wait ? ' 적은 ' + wait + '건은 이 기기에 남아 있고 다시 보내요.' : '') + ' <button type="button" class="linkbtn" data-en="retry">다시 시도</button></div>' : ''));
  }
  function paintList() {
    if (!$('e-list')) return;
    var all = rows(), ym = day(0).slice(0, 7), mine = all.filter(function (x) { return x.d.slice(0, 7) === ym && x.t === '지출'; }), sum = mine.reduce(function (s, x) { return s + Number(x.a); }, 0);
    var show = showAll ? all : all.slice(0, 20), last = '';
    put('e-list', '<div class="row"><h2>여기서 적은 내역</h2><span class="muted">' + (mine.length ? Number(ym.slice(5)) + '월 지출 ' + comma(sum) + '원' : '') + '</span></div>' +
      (all.length ? show.map(function (x) {
        var q = out.indexOf(x) >= 0, h = x.d !== last ? '<div class="e-day">' + esc(dayText(x.d)) + '</div>' : ''; last = x.d;
        var sub = [x.s || x.c || x.t, x.p || (x.o && x.i ? x.o + ' → ' + x.i : x.i || x.o), x.l, x.m].filter(Boolean).join(' · ');
        return h + '<button type="button" class="e-row" data-en="edit" data-v="' + esc(x.id) + '"' + (x.id === editId ? ' aria-current="true"' : '') + '><span class="e-n"><b>' + esc(x.n) + '</b><small>' + esc(sub) + '</small>' +
          (x.err ? '<small class="e-bad">' + (x.del ? '지우지 못했어요' : '못 넣었어요') + ': ' + esc(x.err) + '</small>' : q ? '<small class="e-wait">' + (sending ? '시트에 넣는 중…' : '보내기 전이에요') + '</small>' : '') + '</span>' +
          '<span class="e-a ' + (x.t === '수입' ? 'inc' : x.t === '지출' ? 'exp' : '') + '">' + comma(x.a) + '</span></button>';
      }).join('') + (all.length > show.length ? '<button type="button" class="btn ghost sm" data-en="all" style="margin-top:10px">' + (all.length - show.length) + '건 더 보기</button>' : '')
        : '<p class="note">' + (base ? '아직 없어요. 지난달과 이번 달에 여기서 적은 내역이 모두 모여요.' : '불러오는 중이에요…') + '</p>'));
  }
  function paintAll() { paintForm(); paintNote(); paintList(); }
  function fill() {   // 글자 칸은 새로 적기·고치기를 시작할 때만 채움
    if (!$('e-amt')) return;
    $('e-amt').value = f.a ? comma(num(f.a)) : ''; $('e-date').value = f.d; $('e-name').value = f.n; $('e-memo').value = f.m;
  }
  function mount() {
    var app = $('app');
    if (!f) f = blank();
    app.innerHTML = '<div id="entry"><header class="top"><div><h1>사용내역 입력</h1><div class="sub">적으면 가계부 시트에 바로 들어가요</div></div></header><div id="e-net"></div>' +
      (!base ? (netErr ? '' : '<section class="card pigcard" role="status"><b>분류와 계좌를 불러오고 있어요</b><span>처음 한 번만 기다리면 돼요</span><span class="dots" aria-hidden="true"><i></i><i></i><i></i></span></section>') :
      '<div class="e-grid"><form class="card e-form" id="e-form" autocomplete="off" novalidate><h2 id="e-title"></h2><div class="seg e-type" id="e-type" role="group" aria-label="구분"></div>' +
      '<label class="e-amt"><input id="e-amt" inputmode="numeric" enterkeyhint="next" placeholder="0" aria-label="금액"><span>원</span></label>' +
      '<div class="e-box"><span class="e-lab">날짜</span><div class="e-date"><div class="chips" id="e-days"></div><input class="e-in" type="date" id="e-date" aria-label="날짜"></div></div>' +
      '<div class="e-box"><label class="e-lab" for="e-name">내용</label><input class="e-in" id="e-name" maxlength="100" enterkeyhint="done" placeholder="예: 이마트"><div class="chips e-sug" id="e-sug"></div></div>' +
      '<div id="e-cat" class="e-stack"></div><div id="e-pay" class="e-stack"></div>' +
      '<button type="button" class="linkbtn" id="e-morebtn" data-en="more"></button>' +
      '<div id="e-morebox" class="e-stack" hidden><div id="e-more" class="e-stack"></div><div class="e-box"><label class="e-lab" for="e-memo">메모</label><input class="e-in" id="e-memo" maxlength="100" placeholder="선택"></div></div>' +
      '<div id="e-note" aria-live="polite"></div><button type="submit" class="btn" id="e-save"></button>' +
      '<div class="e-two"><button type="button" class="btn ghost" id="e-cancel" data-en="cancel" hidden>그만두기</button><button type="button" class="btn ghost danger" id="e-del" data-en="del" hidden>지우기</button></div></form>' +
      '<section class="card e-list" id="e-list"></section></div>') + '</div>';
    fill(); paintAll();
  }

  /* ---------- 동작 ---------- */
  var delAsk = 0;
  function start(x) {
    editId = x.id; f = pick(x); f.a = String(x.a); err = x.err ? x.err : ''; warn = ''; msg = ''; asked = ''; more = !!(f.l || f.m || (f.t === '지출' && f.o)); allPay = false;
    fill(); paintAll(); window.scrollTo(0, 0);
  }
  function stop() { editId = ''; f = blank(); more = false; err = ''; warn = ''; msg = ''; asked = ''; fill(); paintAll(); }
  function click(e) {
    var t = e.target.closest('[data-en]'); if (!t || t.tagName === 'SELECT' || !on()) return;
    var a = t.getAttribute('data-en'), v = t.getAttribute('data-v');
    if (a !== 'del') delAsk = 0;
    if (a === 'type') {
      if (f.t === v) return;
      var old = f; f = Object.assign(blank(old.d), { t: v, n: old.n, a: old.a, m: old.m, p: v === '지출' ? old.p || lastUsed('p') : '' });
      if (v === '수입') f.i = lastUsed('i');
    }
    else if (a === 'day') { f.d = day(v === '오늘' ? 0 : -1); $('e-date').value = f.d; }
    else if (a === 'cat') { f.c = f.c === v ? '' : v; var sl = subs(); f.s = sl.length === 1 ? sl[0] : ''; }
    else if (a === 'sub') f.s = f.s === v ? '' : v;
    else if (a === 'pay') f.p = f.p === v ? '' : v;
    else if (a === 'allpay') allPay = true;
    else if (a === 'more') more = !more;
    else if (a === 'sug') {
      var h = ((base && base.hist) || []).filter(function (x) { return x[0] === f.t && x[1] === v; })[0]; if (!h) return;
      var o = opt(), c = ((o.cats || {})[f.t] || []).filter(function (x) { return x.name === h[2]; })[0];
      f.n = h[1]; $('e-name').value = f.n;
      if (c) { f.c = h[2]; f.s = c.subs.indexOf(h[3]) >= 0 ? h[3] : ''; }
      // 결제수단은 두 사람이 달라서, 이 기기에서 고른 적이 있는 것만 따라 고름
      if (f.t === '지출' && (use.p || []).indexOf(h[4]) >= 0 && (o.pay || []).indexOf(h[4]) >= 0) f.p = h[4];
      if (f.t === '수입' && !f.i && (o.accounts || []).indexOf(h[5]) >= 0) f.i = h[5];
    }
    else if (a === 'edit') {
      var x = rows().filter(function (y) { return y.id === v; })[0]; if (!x) return;
      if (x.gone || (x.del && x.err)) { out = out.filter(function (y) { return y !== x; }); save(LS_OUT, out); if (x.gone && base) base.rows = base.rows.filter(function (y) { return y.id !== v; }); paintList(); pull(); return; }
      if (!editId && (num(f.a) || f.n.trim()) && !window.confirm('적고 있던 내역을 버리고 이 내역을 고칠까요?')) return;
      start(x); return;
    }
    else if (a === 'cancel') { stop(); return; }
    else if (a === 'del') {
      if (!delAsk) { delAsk = 1; warn = '가계부에서도 지워져요. 지우려면 한 번 더 눌러 주세요.'; paintNote(); return; }
      var n = f.n; delAsk = 0; queue(Object.assign(pick(f), { id: editId, del: true, a: num(f.a) })); stop(); msg = '지웠어요: ' + n;
    }
    else if (a === 'all') showAll = true;
    else if (a === 'retry') { tries = 0; netErr = ''; paintNote(); if (out.some(function (y) { return !y.err; })) push(); pull(); return; }
    err = ''; if (a !== 'del') { warn = ''; msg = a === 'all' ? msg : ''; }
    paintAll();
  }
  function input(e) {
    if (!on() || !f) return;
    var t = e.target;
    if (t.id === 'e-amt') {
      var right = t.value.length - (t.selectionStart || 0), n = num(t.value); f.a = n ? String(n) : ''; t.value = n ? comma(n) : '';
      var at = Math.max(0, t.value.length - right); try { t.setSelectionRange(at, at); } catch (x) { /* 무시 */ }
    } else if (t.id === 'e-name') { f.n = t.value; paintSug(); }
    else if (t.id === 'e-memo') f.m = t.value;
    else return;
    if (err || warn || msg) { err = ''; warn = ''; msg = ''; paintNote(); }
  }
  function change(e) {
    var t = e.target; if (!on()) return;
    if (t.id === 'e-date') { f.d = t.value; paintForm(); }
    else if (t.getAttribute('data-en') === 'sel') { f[t.getAttribute('data-k')] = t.value; err = ''; paintForm(); paintNote(); }
  }

  window.Entry = {
    init: function (h) {
      host = h;
      var app = $('app');
      app.addEventListener('click', click); app.addEventListener('input', input); app.addEventListener('change', change);
      app.addEventListener('submit', function (e) { if (e.target.id === 'e-form') { e.preventDefault(); submit(); } });
      window.addEventListener('online', function () { tries = 0; push(); });
      document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { tries = 0; push(); if (on() && Date.now() - pulled > 60000) pull(); } });
      setTimeout(push, 1500);
    },
    // 이미 열려 있으면 그대로 둠: 키보드가 열리며 화면 크기가 바뀌어도 적던 칸이 닫히지 않게
    show: function () { if (on()) return; mount(); if (Date.now() - pulled > 60000) pull(); },
    // 내역이 바뀐 뒤 대시보드로 돌아가면 숫자를 새로 받음
    takeDirty: function () { var d = dirty; dirty = false; return d; },
    waiting: function () { return out.length; },
    forget: function () { clearTimeout(timer); base = null; out = []; use = {}; f = null; editId = ''; netErr = ''; pulled = 0; [LS_KEEP, LS_OUT, LS_USE].forEach(function (k) { localStorage.removeItem(k); }); }
  };
})();
