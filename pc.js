/* 뿡이네 한눈에 · PC 대시보드 (넓은 화면 전용: 한눈에 · 소비 분석 · 자산·투자 · 정산·회비)
   휴대폰 화면은 app.js 그대로. 숫자는 같은 스크립트 응답(state.data)에서 계산해요. */
(function () {
  'use strict';
  var H = null;   // app.js 도우미: state, esc, man, comma, won, pct, josa, ymLabel, render, isAdmin
  var P = { year: '', kind: 'expense', aview: 'noRE', bm: '' };
  var INK = '#1F2328', SUB = '#4B5563', MUTE = '#6B7280', LINE = '#EEF0F3';
  var GCOL = ['#C99AAF', '#8FA383', '#C4A08A', '#8C96AD', '#B5B5B5'];
  var GROUP_COL = { '부동산': '#BDB3A2', '연금': '#8A84B8', '투자': '#5E929B', '현금/예적금': '#CFAE76', '단기자산': '#A3AEBC' };
  var SKIP = ['총자산', '부채', '순자산'];

  function esc(s) { return H.esc(s); }
  function man(n) { return H.man(n); }
  function comma(n) { return Math.round(n).toLocaleString('ko-KR'); }
  function sgn(n, f) { return (n > 0 ? '+' : n < 0 ? '−' : '') + (f || man)(Math.abs(n)); }
  function pct1(x) { return (x * 100).toFixed(Math.abs(x) < 0.1 ? 1 : 0) + '%'; }
  function upc(n) { return n > 0 ? 'up' : n < 0 ? 'down' : ''; }
  function card(inner, cls) { return '<section class="card pc-card' + (cls ? ' ' + cls : '') + '">' + inner + '</section>'; }
  function h2(t, right) { return '<div class="row"><h2>' + t + '</h2><span class="muted">' + (right || '') + '</span></div>'; }
  function kpi(label, big, sub, subCls) {
    return '<section class="card pc-kpi"><div class="label">' + esc(label) + '</div><div class="pc-big">' + big + '</div><div class="muted ' + (subCls || '') + '">' + sub + '</div></section>';
  }
  function chip(act, val, label, on, extra) {
    return '<button class="chip" data-act="' + act + '" data-v="' + esc(val) + '" aria-pressed="' + !!on + '"' + (extra || '') + '>' + esc(label) + '</button>';
  }
  function D() { return H.state.data; }
  function months() { return D().ledger.months || {}; }
  function mOf(ym) { return months()[ym] || null; }
  function ymOf(y, m) { return y + '-' + (m < 10 ? '0' : '') + m; }
  function years() {
    return Object.keys(months()).map(function (k) { return k.slice(0, 4); }).filter(function (y, i, a) { return a.indexOf(y) === i; }).sort().reverse();
  }
  function curYear() {
    var ys = years();
    if (!P.year || ys.indexOf(P.year) < 0) P.year = (D().ledger.latestMonth || '').slice(0, 4) || ys[0] || String(D().year);
    return P.year;
  }
  function lastMonthOf(y) {   // 그해 기록이 있는 마지막 달 (1~12)
    var lm = 0; for (var m = 1; m <= 12; m++) if (mOf(ymOf(y, m))) lm = m; return lm;
  }
  function header(title, sub, right) {
    var d = D(), g = d.generatedAt;
    var when = Number(g.slice(5, 7)) + '월 ' + Number(g.slice(8, 10)) + '일 ' + g.slice(11, 16) + ' 시트 기준';
    return '<header class="adm-head"><div><h1>' + esc(title) + '</h1><p class="adm-sub">' + esc(when) + (sub ? ' · ' + esc(sub) : '') + '</p></div>' +
      '<div class="pc-tools">' + (right || '') + '<button class="btn ghost sm" data-act="refresh">' + (H.state.loading ? '받는 중…' : '새로고침') + '</button><button class="btn ghost sm" data-act="settings">연결 설정</button></div></header>' +
      (H.state.error ? '<div class="banner" role="status">' + esc(H.state.error) + '</div>' : '');
  }
  function yearSelect() {
    var y = curYear();
    return '<select class="chip" data-act="pcyear" aria-label="연도">' + years().map(function (v) { return '<option value="' + v + '"' + (v === y ? ' selected' : '') + '>' + v + '년</option>'; }).join('') + '</select>';
  }

  /* ---------- 자산 구분 · 시리즈 ---------- */
  function groupKeys(from) {
    var A = D().assets, ser = from || (A.monthly && A.monthly.series) || {}, ks = Object.keys(ser), out = [];
    for (var i = 0; i < ks.length; i++) { if (ks[i] === '총자산') break; if (SKIP.indexOf(ks[i]) < 0) out.push(ks[i]); }
    return out.filter(function (k) { return (ser[k] || []).some(function (v) { return v; }); });
  }
  // 최근 12개월 월말 값. 첫 달과 1월에는 연도를 붙여요
  function trend12(A) {
    var t = A.trend, ds = (t && t.dates) || [];
    if (ds.length < 2) return null;
    var ym = function (d) { return d.slice(0, 4) + '년 ' + Number(d.slice(5, 7)) + '월'; };
    return {
      series: t.series, range: ym(ds[0]) + ' ~ ' + ym(ds[ds.length - 1]),
      labels: ds.map(function (d, i) { return i === 0 || d.slice(5, 7) === '01' ? ym(d).slice(2) : Number(d.slice(5, 7)) + '월'; })
    };
  }
  function gcol(k, i) { return GROUP_COL[k] || GCOL[i % GCOL.length]; }
  function lastIdx(arr) { var li = -1; (arr || []).forEach(function (v, i) { if (v != null) li = i; }); return li; }

  /* ---------- 차트 ---------- */
  function ticks(hi, want) {   // 눈금 간격이 1·2·2.5·5 로 끝나게
    var tries = want === 2 ? [2, 4, 3, 5] : [4, 5, 3, 2];
    for (var i = 0; i < tries.length; i++) {
      var st = hi / tries[i], p = Math.pow(10, Math.floor(Math.log10(st))), f = Math.round(st / p * 100) / 100;
      if ([1, 2, 2.5, 5].indexOf(f) >= 0) return tries[i];
    }
    return want;
  }
  function axis(W, padR, Y, lo, hi, n, fmt) {
    var s = '';
    n = ticks(hi - lo, n);
    for (var g = 0; g <= n; g++) {
      var v = lo + (hi - lo) * g / n;
      s += '<line x1="0" x2="' + (W - padR + 4) + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '" stroke="' + LINE + '"/>' +
        '<text x="' + W + '" y="' + (Y(v) + 4).toFixed(1) + '" text-anchor="end" font-size="11" fill="' + MUTE + '">' + esc(v ? (fmt || man)(v) : '0') + '</text>';
    }
    return s;
  }
  function niceMax(v) {
    if (v <= 0) return 1;
    var p = Math.pow(10, Math.floor(Math.log10(v))), f = v / p;
    var n = f <= 1 ? 1 : f <= 1.5 ? 1.5 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 3 ? 3 : f <= 4 ? 4 : f <= 5 ? 5 : f <= 6 ? 6 : f <= 8 ? 8 : 10;
    return n * p;
  }
  // 겹쳐 쌓은 영역 + 선. 짚으면 세로선과 값 (app.js 의 .lc 짚기 기능을 그대로 씀)
  function stackChart(labels, layers, lineVals, lineName) {
    var W = 860, Hh = 250, padR = 62, n = labels.length;
    var last = -1; for (var i = 0; i < n; i++) if (layers.some(function (L) { return L.vals[i] != null; })) last = i;
    if (last < 1) return '<p class="note">추이를 그릴 만큼 기록이 아직 없어요.</p>';
    var tops = [], hi = 0;
    for (var k = 0; k <= last; k++) { var t = 0; layers.forEach(function (L) { t += L.vals[k] || 0; }); tops.push(t); hi = Math.max(hi, t, lineVals ? lineVals[k] || 0 : 0); }
    hi = niceMax(hi * 1.05);
    var X = function (i) { return 6 + i * (W - padR - 12) / Math.max(n - 1, 1); };
    var Y = function (v) { return 8 + (Hh - 16) * (1 - v / hi); };
    var s = axis(W, padR, Y, 0, hi, 4);
    var base = []; for (var b = 0; b <= last; b++) base.push(0);
    layers.forEach(function (L) {
      var top = base.map(function (v, i) { return v + (L.vals[i] || 0); });
      var pts = top.map(function (v, i) { return X(i).toFixed(1) + ',' + Y(v).toFixed(1); }).join(' ') + ' ' +
        base.map(function (v, i) { return X(i).toFixed(1) + ',' + Y(v).toFixed(1); }).reverse().join(' ');
      s += '<polygon points="' + pts + '" fill="' + L.color + '" fill-opacity="0.38" stroke="' + L.color + '" stroke-width="1.4" stroke-linejoin="round"/>';
      base = top;
    });
    if (lineVals) {
      s += '<polyline fill="none" stroke="' + INK + '" stroke-width="2.2" stroke-linejoin="round" points="' + lineVals.slice(0, last + 1).map(function (v, i) { return X(i).toFixed(1) + ',' + Y(v || 0).toFixed(1); }).join(' ') + '"/>' +
        '<circle cx="' + X(last).toFixed(1) + '" cy="' + Y(lineVals[last] || 0).toFixed(1) + '" r="4" fill="' + INK + '"/>';
    }
    labels.forEach(function (l, i) { s += '<text x="' + (i === 0 ? 0 : X(i)).toFixed(1) + '" y="' + (Hh + 14) + '" text-anchor="' + (i === 0 ? 'start' : 'middle') + '" font-size="11" fill="' + SUB + '">' + esc(l) + '</text>'; });
    var tip = [];
    for (var j = 0; j <= last; j++) {
      var parts = layers.filter(function (L) { return L.vals[j]; }).slice().reverse().slice(0, 3).map(function (L) { return L.name + ' ' + man(L.vals[j]); }).join(' · ');
      tip.push({ x: +X(j).toFixed(1), y: +Y(lineVals ? lineVals[j] || 0 : tops[j]).toFixed(1), l: labels[j] + (parts ? ' · ' + parts : ''), v: (lineName ? lineName + ' ' : '') + man(lineVals ? lineVals[j] || 0 : tops[j]) + '원' });
    }
    return '<div class="chart lc" data-tip="' + esc(JSON.stringify(tip)) + '" data-w="' + W + '" data-h="' + (Hh + 22) + '">' +
      '<svg viewBox="0 -4 ' + W + ' ' + (Hh + 22) + '" role="img" aria-label="자산 구성 추이">' + s +
      '<line class="hl" x1="0" x2="0" y1="0" y2="' + Hh + '" stroke="#16A34A" stroke-dasharray="4 3" visibility="hidden"/>' +
      '<circle class="hd" r="5" fill="#FFFFFF" stroke="#16A34A" stroke-width="2" visibility="hidden"/></svg><div class="tip" hidden></div></div>';
  }
  function groupBars(labels, sets, opts) {   // sets: [{name,color,vals}]
    opts = opts || {};
    var W = 860, Hh = opts.h || 210, padR = 56, n = labels.length, hi = 0;
    sets.forEach(function (S) { S.vals.forEach(function (v) { hi = Math.max(hi, v || 0); }); });
    hi = niceMax(hi * 1.05);
    var bw = (W - padR - 8) / n, w = bw * 0.72 / sets.length;
    var Y = function (v) { return 8 + (Hh - 16) * (1 - v / hi); };
    var s = axis(W, padR, Y, 0, hi, 2);
    labels.forEach(function (l, i) {
      var x0 = 4 + i * bw + bw * 0.14, any = false;
      sets.forEach(function (S, j) {
        var v = S.vals[i]; if (v == null) return; any = true;
        s += '<rect x="' + (x0 + j * w).toFixed(1) + '" y="' + Y(Math.max(v, 0)).toFixed(1) + '" width="' + Math.max(w - 2, 1).toFixed(1) + '" height="' + (Y(0) - Y(Math.max(v, 0))).toFixed(1) + '" rx="2" fill="' + S.color + '"' + (opts.hl != null && opts.hl !== i ? ' opacity=".5"' : '') + '><title>' + esc(l + ' ' + S.name + ' ' + comma(v) + '원') + '</title></rect>';
      });
      if (!any) s += '<rect x="' + x0.toFixed(1) + '" y="' + (Y(0) - 2).toFixed(1) + '" width="' + (sets.length * w - 2).toFixed(1) + '" height="2" fill="#E5E7EB"/>';
      s += '<text x="' + (4 + i * bw + bw / 2).toFixed(1) + '" y="' + (Hh + 14) + '" text-anchor="middle" font-size="11" fill="' + SUB + '"' + (opts.hl === i ? ' font-weight="700"' : '') + '>' + esc(l) + '</text>';
    });
    var tip = [];
    labels.forEach(function (l, i) {
      var vs = sets.filter(function (S) { return S.vals[i] != null; });
      if (!vs.length) return;
      var top = Math.max.apply(null, vs.map(function (S) { return Math.max(S.vals[i], 0); }));
      tip.push({ x: +(4 + i * bw + bw / 2).toFixed(1), y: +Y(top).toFixed(1), l: l + ' · ' + vs.slice(1).map(function (S) { return S.name + ' ' + man(S.vals[i]); }).join(' · '), v: vs[0].name + ' ' + man(vs[0].vals[i]) });
    });
    return '<div class="chart lc" data-tip="' + esc(JSON.stringify(tip)) + '" data-w="' + W + '" data-h="' + (Hh + 22) + '"><svg viewBox="0 -4 ' + W + ' ' + (Hh + 22) + '" role="img" aria-label="' + esc(opts.aria || '') + '">' + s +
      '<line class="hl" x1="0" x2="0" y1="0" y2="' + Hh + '" stroke="#9CA3AF" stroke-dasharray="4 3" visibility="hidden"/><circle class="hd" r="0" visibility="hidden"/></svg><div class="tip" hidden></div></div>' +
      '<div class="legend">' + sets.map(function (S) { return '<span><i class="sw" style="background:' + S.color + '"></i>' + esc(S.name) + '</span>'; }).join('') + (opts.note ? '<span class="muted">' + esc(opts.note) + '</span>' : '') + '</div>';
  }
  function twoLines(labels, a, b, names, col) {
    col = col || '#EA7A2C';
    var W = 560, Hh = 190, padR = 50, n = labels.length, hi = 0;
    a.concat(b).forEach(function (v) { hi = Math.max(hi, v || 0); });
    hi = niceMax(hi * 1.1);
    var X = function (i) { return 6 + i * (W - padR - 12) / Math.max(n - 1, 1); };
    var Y = function (v) { return 8 + (Hh - 16) * (1 - v / hi); };
    var s = axis(W, padR, Y, 0, hi, 2);
    var pl = function (arr, st) {
      var pts = arr.map(function (v, i) { return v == null ? null : X(i).toFixed(1) + ',' + Y(v).toFixed(1); }).filter(Boolean);
      return pts.length > 1 ? '<polyline fill="none" ' + st + ' points="' + pts.join(' ') + '"/>' : '';
    };
    s += pl(b, 'stroke="#9CA3AF" stroke-width="2" stroke-dasharray="5 4"') + pl(a, 'stroke="' + col + '" stroke-width="2.4"');
    labels.forEach(function (l, i) { s += '<text x="' + X(i).toFixed(1) + '" y="' + (Hh + 14) + '" text-anchor="middle" font-size="11" fill="' + SUB + '">' + esc(l) + '</text>'; });
    var tip = labels.map(function (l, i) { var v = a[i] != null ? a[i] : 0; return { x: +X(i).toFixed(1), y: +Y(v).toFixed(1), l: l + (b[i] != null ? ' · ' + names[1] + ' ' + man(b[i]) : ''), v: names[0] + ' ' + (a[i] != null ? man(a[i]) : '-') }; });
    return '<div class="chart lc" data-tip="' + esc(JSON.stringify(tip)) + '" data-w="' + W + '" data-h="' + (Hh + 22) + '"><svg viewBox="0 -4 ' + W + ' ' + (Hh + 22) + '" role="img" aria-label="올해와 작년 비교">' + s +
      '<line class="hl" x1="0" x2="0" y1="0" y2="' + Hh + '" stroke="#16A34A" stroke-dasharray="4 3" visibility="hidden"/><circle class="hd" r="5" fill="#FFFFFF" stroke="#16A34A" stroke-width="2" visibility="hidden"/></svg><div class="tip" hidden></div></div>' +
      '<div class="legend"><span><i class="sw" style="background:' + col + '"></i>' + esc(names[0]) + '</span><span><i class="sw" style="background:#9CA3AF"></i>' + esc(names[1]) + ' 같은 달</span></div>';
  }

  /* ---------- 연간 집계 ---------- */
  function yearSum(y, upto, who) {
    var R = { income: 0, expense: 0, saving: 0, fromSavings: 0, n: 0, exp: {}, inc: {}, byM: [] };
    for (var m = 1; m <= 12; m++) {
      var x = mOf(ymOf(y, m));
      if (!x || m > upto) { R.byM.push(null); continue; }
      R.n++;
      var e = who && who !== '함께' ? ((x.expenseByWho || {})[who] || 0) : x.expense;
      var i = who && who !== '함께' ? ((x.incomeByWho || {})[who] || 0) : x.income;
      R.income += i; R.expense += e; R.saving += (x.saving || 0) + (x.invest || 0); R.fromSavings += x.fromSavings || 0;
      var ec = who && who !== '함께' ? ((x.expenseByWhoCat || {})[who] || {}) : (x.expenseByCat || {});
      var ic = who && who !== '함께' ? ((x.incomeByWhoCat || {})[who] || {}) : (x.incomeByCat || {});
      Object.keys(ec).forEach(function (c) { R.exp[c] = (R.exp[c] || 0) + ec[c]; });
      Object.keys(ic).forEach(function (c) { R.inc[c] = (R.inc[c] || 0) + ic[c]; });
      R.byM.push({ income: i, expense: e, saving: (x.saving || 0) + (x.invest || 0), exp: ec, inc: ic });
    }
    return R;
  }

  /* ---------- 화면: 한눈에 ---------- */
  function viewHome() {
    var d = D(), A = d.assets, kp = A.kpi || {}, mo = A.monthly || { labels: [], series: {} }, ser = mo.series;
    var y = curYear(), lm = lastMonthOf(y), Ys = yearSum(y, lm);
    var net = ser['순자산'] || [], li = lastIdx(net);
    var netNow = kp['순자산'] ? H.num(kp['순자산'].value) : (li >= 0 ? net[li] : 0);
    var netYear = li > 0 ? net[li] - net[0] : 0, netMom = li > 0 ? net[li] - net[li - 1] : 0;
    var total = kp['총자산'] ? H.num(kp['총자산'].value) : 0, debt = kp['부채'] ? H.num(kp['부채'].value) : 0;
    var re = ser['부동산'] ? (ser['부동산'][li] || 0) : 0;
    var save = Ys.saving - Ys.fromSavings;
    var iv = d.invest && d.invest.kpi || {};
    var kpis = '<div class="pc-kpis five">' +
      kpi('순자산', man(netNow) + '원', '올해 ' + sgn(netYear) + (net[0] ? ' (' + sgn(netYear / net[0], pct1) + ')' : '') + ' · 지난달보다 ' + sgn(netMom), upc(netYear)) +
      kpi('총자산', man(total), re ? '부동산 ' + man(re) + ' 빼면 ' + man(total - re) : '') +
      kpi('부채', '<span class="debt-c">' + man(debt) + '</span>', (kp['부채'] && kp['부채'].note) || '') +
      kpi(y + '년 저축률', Ys.income ? pct1(save / Ys.income) : '-', '수입 ' + man(Ys.income) + ' 중 저축·투자 ' + man(save)) +
      kpi('투자·연금 평가 손익', iv.gain != null ? sgn(iv.gain) : '-', iv.principal ? '원금 ' + man(iv.principal) + ' · 수익률 ' + (iv.rate >= 0 ? '+' : '') + pct1(H.num(iv.rate)) : '', upc(iv.gain)) + '</div>';

    // 자산 구성 추이: 작년 달까지 이어서 최근 12개월 (옛 스크립트면 조회 연도만)
    var gk = groupKeys(), T12 = trend12(A), cs = T12 ? T12.series : ser, cl = T12 ? T12.labels : mo.labels, ck = T12 ? groupKeys(cs) : gk, views = [['all', '전체'], ['noRE', '부동산 제외']];
    ['투자', '연금'].forEach(function (k) { if (ck.indexOf(k) >= 0) views.push([k, k + '만']); });
    if (!views.some(function (v) { return v[0] === P.aview; })) P.aview = 'noRE';
    var sel = P.aview === 'all' ? ck : P.aview === 'noRE' ? ck.filter(function (k) { return k !== '부동산'; }) : [P.aview];
    var layers = sel.slice().sort(function (a, b) { return (b === '부동산') - (a === '부동산'); }).map(function (k) { return { name: k, color: gcol(k, ck.indexOf(k)), vals: cs[k] || [] }; });
    var debtS = ser['부채'] || [], cDebt = cs['부채'] || [];
    var lineName = P.aview === 'all' ? '순자산' : P.aview === 'noRE' ? '부동산 뺀 순자산' : '';
    var lineVals = lineName ? cl.map(function (l, i) { var t = 0, has = false; sel.forEach(function (k) { var v = (cs[k] || [])[i]; if (v != null) { has = true; t += v; } }); return has ? t - (cDebt[i] || 0) : null; }) : null;
    var chart = '<div class="chips">' + views.map(function (v) { return chip('pcav', v[0], v[1], P.aview === v[0], ' class="chip sm"'); }).join('') + '</div>' +
      stackChart(cl, layers, lineVals, lineName) +
      (!T12 && li < 1 ? '<p class="note">' + (A.trendError ? '최근 12개월을 계산하지 못했어요 (' + esc(A.trendError) + ')' : '대시보드 스크립트를 새 버전으로 바꾸면 작년 달까지 이어서 나와요.') + '</p>' : '') +
      '<div class="legend">' + layers.slice().reverse().map(function (L) { return '<span><i class="sw" style="background:' + L.color + '"></i>' + esc(L.name) + '</span>'; }).join('') +
      (lineName ? '<span><i class="sw" style="background:' + INK + ';height:2px;vertical-align:3px;width:12px"></i>' + esc(lineName) + ' (부채 뺀 값)</span>' : '') + '</div>';

    // 자산 구성 표
    var T = 0; gk.forEach(function (k) { T += (ser[k] || [])[li] || 0; });
    var comp = '<div class="bar" style="height:14px;border-radius:7px">' + gk.map(function (k, i) { return '<span style="width:' + ((ser[k][li] || 0) / (T || 1) * 100).toFixed(2) + '%;background:' + gcol(k, i) + '"></span>'; }).join('') + '</div>' +
      '<table class="pc-tbl"><thead><tr><th>구분</th><th class="num">비중</th><th class="num">' + esc(mo.labels[li] || '지금') + '</th><th class="num">올해</th></tr></thead><tbody>' +
      gk.map(function (k, i) {
        var now = ser[k][li] || 0, df = now - (ser[k][0] || 0);
        return '<tr><td><i class="sw" style="background:' + gcol(k, i) + '"></i>' + esc(k) + '</td><td class="num muted">' + pct1(now / (T || 1)) + '</td><td class="num b">' + man(now) + '</td><td class="num ' + upc(df) + '">' + (df ? sgn(df) : '0') + '</td></tr>';
      }).join('') +
      '<tr class="debt"><td>부채</td><td></td><td class="num b">−' + man(debtS[li] || 0) + '</td><td class="num">' + (debtS[li] - debtS[0] ? sgn(-(debtS[li] - debtS[0])) : '0') + '</td></tr></tbody></table>';

    // 월별 수입·지출·저축
    var ml = [], si = [], se = [], ss = [];
    for (var m = 1; m <= 12; m++) { ml.push(m + '월'); var b = Ys.byM[m - 1]; si.push(b ? b.income : null); se.push(b ? b.expense : null); ss.push(b ? b.saving : null); }
    var bars = groupBars(ml, [{ name: '수입', color: '#22A05B', vals: si }, { name: '지출', color: '#EA7A2C', vals: se }, { name: '저축·투자', color: '#9CA3AF', vals: ss }], { hl: lm - 1, aria: '월별 수입 지출 저축', note: '그래프에 마우스를 올리면 그달 금액이 나와요' });

    // 올해 지출 카테고리
    var cats = Object.keys(Ys.exp).map(function (k) { return [k, Ys.exp[k]]; }).filter(function (x) { return x[1] > 0; }).sort(function (a, b) { return b[1] - a[1]; });
    var ct = cats.reduce(function (s, x) { return s + x[1]; }, 0);
    var catHtml = h2('올해 지출 카테고리', (lm ? '1~' + lm + '월 · ' : '') + '합계 ' + man(ct)) + cats.slice(0, 8).map(function (c) {
      return '<div class="catrow" style="grid-template-columns:86px 1fr 40px 64px"><span>' + esc(c[0]) + '</span><span class="track"><i style="width:' + (c[1] / cats[0][1] * 100).toFixed(1) + '%"></i></span><span class="pct">' + pct1(c[1] / ct) + '</span><span class="amt">' + man(c[1]) + '</span></div>';
    }).join('') + '<a class="muted" href="#flow" style="text-decoration:none">소비 분석에서 월별로 보기 ›</a>';
    var bB = lm ? H.bud.of(ymOf(y, lm)) : null;
    if (bB) catHtml = h2(lm + '월 예산', '<a class="muted" href="#flow" style="text-decoration:none">분류별로 보기 ›</a>') + H.bud.total(bB) + '<div class="divider" style="margin-top:4px"></div>' + catHtml;

    return header('한눈에', '', yearSelect()) + kpis +
      '<div class="pc-grid g21">' + card(h2('자산 구성 추이', esc(T12 ? T12.range : (mo.labels[0] || '') + ' ~ ' + (mo.labels[li] || '')) + ' · 그래프를 짚으면 그달 값') + chart) + card(h2('자산 구성', esc(mo.labels[li] || '') + ' 기준') + comp) + '</div>' +
      '<div class="pc-grid g21">' + card(h2('월별 수입 · 지출 · 저축', y + '년') + bars) + card(todoCard(), 'tight') + '</div>' +
      '<div class="pc-grid g111">' + card(catHtml) + card(investCard()) + card(duesCard(), 'tight') + '</div>';
  }

  // 그달 말 잔액이 마이너스인 단기자산 계좌 [이름, 금액]
  function lowWallet(m) {
    var ac = (D().assets || {}).accounts, hit = null;
    ((ac && ac.items) || []).forEach(function (a) { var v = (a.values || [])[m]; if (a.group === '단기자산' && v < -1000 && (!hit || v < hit[1])) hit = [a.name, v]; });
    return hit;
  }
  function todoCard() {
    var d = D(), now = new Date(), items = [], low;
    var curYm = now.getFullYear() + '-' + ('0' + (now.getMonth() + 1)).slice(-2);
    var last = d.ledger.lastDate || '';
    var admin = H.isAdmin();
    if (last) {
      var lym = last.slice(0, 7);
      // 25일 전에는 지난달까지 들어 있으면 된 것으로 봄
      var dm = now.getDate() >= 25 ? now : new Date(now.getFullYear(), now.getMonth(), 0), dueYm = dm.getFullYear() + '-' + ('0' + (dm.getMonth() + 1)).slice(-2);
      if (lym < dueYm) items.push(['warn', Number(dueYm.slice(5)) + '월 가계부를 아직 안 올렸어요', '마지막 내역: ' + Number(last.slice(5, 7)) + '월 ' + Number(last.slice(8)) + '일', admin ? ['#upload', '가계부 올리기'] : null]);
      else items.push(['ok', '가계부는 ' + Number(last.slice(5, 7)) + '월 ' + Number(last.slice(8)) + '일까지 들어 있어요', '', admin ? ['#upload', '더 올리기'] : null]);
    }
    // 지난달 말 평가액
    var pe = new Date(now.getFullYear(), now.getMonth(), 0), peS = pe.getFullYear() + '-' + ('0' + (pe.getMonth() + 1)).slice(-2) + '-' + ('0' + pe.getDate()).slice(-2);
    var acc = (d.invest && d.invest.accounts) || [];
    if (acc.length) {
      var miss = acc.filter(function (a) { return !a.asOf || a.asOf < peS.slice(0, 7) + '-01'; });
      if (miss.length) items.push(['warn', (pe.getMonth() + 1) + '월 말 평가액이 ' + acc.length + '개 중 ' + miss.length + '개 비어 있어요', miss.map(function (a) { return a.name; }).join(' · '), admin ? ['#vals', '적으러 가기'] : null]);
      else items.push(['ok', (pe.getMonth() + 1) + '월 말 평가액이 모두 들어 있어요', '', null]);
    }
    var st = d.settle;
    if (st && st.people && st.people.length) {
      var tot = st.people.filter(function (p) { return p.name === '합계'; })[0];
      var done = tot && tot.toSave > 0 ? tot.sent >= tot.toSave - 1 : true;
      // 그달 내역이 하나도 없으면 보낼 돈이 0원이어도 끝난 게 아님
      if (tot && !tot.income && !tot.expense && !tot.saving) items.push(['info', H.ymLabel(st.month) + ' 정산은 가계부를 올린 뒤에 해요', '', null]);
      // 추가저축만 넣고 둘 사이의 정산 이체를 빠뜨리면 한쪽 급여통장이 마이너스로 남음
      else if (done && (low = lowWallet(Number(String(st.month).slice(5))))) items.push(['warn', H.ymLabel(st.month) + ' 정산 이체가 빠진 것 같아요', low[0] + ' 잔액이 ' + sgn(low[1], comma) + '원이에요', admin ? ['#settle', '넣으러 가기'] : null]);
      else items.push([done ? 'ok' : 'warn', H.ymLabel(st.month) + ' 정산 ' + (done ? '끝' : '남았어요'), String(st.summary || '').replace(/추가저축\s*\([^)]*\)으?로/g, '추가저축계좌로'), admin && !done ? ['#settle', '정산하기'] : null]);
    }
    if (d.fixed && d.fixed.pending) items.push(['info', '고정 내역 ' + d.fixed.pending + '건이 들어갈 예정이에요', '가계부를 올릴 때 같이 들어가요', admin ? ['#fixed', '보기'] : null]);
    if (Number(d.year) < now.getFullYear()) items.push(['info', '아직 ' + d.year + '년을 보고 있어요', d.year + '년 12월 가계부와 정산을 끝낸 뒤, 설정에서 조회 연도를 ' + now.getFullYear() + '년으로 바꿔요', admin ? ['#admin', '바꾸러 가기'] : null]);
    return h2('할 일', Number(curYm.slice(5)) + '월 기준') + items.map(function (x) {
      return '<div class="todo"><span class="mark ' + x[0] + '">' + (x[0] === 'warn' ? '!' : x[0] === 'ok' ? '✓' : '·') + '</span><div><b>' + esc(x[1]) + '</b>' + (x[2] ? '<span>' + esc(x[2]) + '</span>' : '') + '</div>' +
        (x[3] ? '<a href="' + x[3][0] + '">' + esc(x[3][1]) + '</a>' : '') + '</div>';
    }).join('') + (admin ? '<p class="note" style="margin:0"><a href="#close">월 마감에서 차례로 하기 ›</a></p>' : '');
  }
  // 월말 평가액으로 본 계좌별 수익률. 종목과 날마다의 수익률은 폴리오에서 본다
  function investCard() {
    var iv = D().invest || {}, k = iv.kpi || {}, acc = iv.accounts || [];
    if (!acc.length) return h2('투자·연금', '') + '<p class="note">투자금 관리 탭에 계좌가 없어요.</p>';
    var newest = acc.reduce(function (s, a) { return a.asOf > s ? a.asOf : s; }, '');
    var rate = function (v) { return typeof v === 'number' ? (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%' : '-'; };
    return h2('투자·연금', newest ? Number(newest.slice(5, 7)) + '월 ' + Number(newest.slice(8)) + '일 평가 기준' : '') +
      '<table class="pc-tbl"><thead><tr><th>계좌</th><th class="num">평가액</th><th class="num">손익</th><th class="num">수익률</th></tr></thead><tbody>' +
      '<tr><td class="b">합계<div class="tiny">원금 ' + man(k.principal) + '</div></td><td class="num b">' + man(k.value) + '</td><td class="num ' + upc(k.gain) + '">' + sgn(k.gain) + '</td><td class="num b ' + upc(k.gain) + '">' + rate(k.rate) + '</td></tr>' +
      acc.map(function (a) {
        var old = a.asOf && a.asOf < newest;
        return '<tr><td>' + esc(a.name) + '<div class="tiny">' + esc(a.owner) + (old ? ' · ' + esc(a.asOf.slice(5).replace('-', '/')) + ' 평가' : '') + '</div></td><td class="num">' + man(a.value) + '</td><td class="num ' + upc(a.gain) + '">' + sgn(a.gain) + '</td><td class="num ' + upc(a.gain) + '">' + rate(a.rate) + '</td></tr>';
      }).join('') + '</tbody></table><a class="folio-link" href="' + H.FOLIO + '">폴리오에서 자세히 보기</a>';
  }
  function duesCard() {
    var d = D(), du = d.dues || { items: [] }, st = d.settle;
    var s = h2('회비 잔액', du.items.length ? esc(du.items[0].account) + ' ' + man(du.total) : '') +
      du.items.filter(function (x) { return x.monthly || x.balance; }).map(function (x) {
        return '<div class="due"><div class="row"><span>' + esc(H.dueName(x.name)) + '</span><b>' + comma(x.balance) + '</b></div><div class="row tiny"><span>' + (x.monthly ? '월 ' + comma(x.monthly) + ' 적립 · ' : '') + '올해 쓴 돈 ' + man(x.yearOut) + '</span><span>' + (x.lastUsed ? '마지막 사용 ' + esc(x.lastUsed.slice(5).replace('-', '/')) : '') + '</span></div></div>';
      }).join('');
    if (st && st.people && st.people.length) {
      s += '<h2 style="margin-top:8px">' + esc(H.ymLabel(st.month)) + ' 정산</h2><div class="pc-people">' + st.people.filter(function (p) { return p.name !== '합계'; }).map(function (p) {
        return '<div class="person"><span class="label">' + esc(p.name) + ' 잉여금</span><b class="' + (p.surplus < 0 ? 'down' : '') + '">' + (p.surplus > 0 ? '+' : p.surplus < 0 ? '−' : '') + comma(Math.abs(p.surplus)) + '</b></div>';
      }).join('') + '</div><a class="muted" href="#split" style="text-decoration:none">정산·회비 자세히 ›</a>';
    }
    return s;
  }

  // 분류별 월 예산: 그해 기록이 있는 달 중에서 골라 봄 (처음엔 마지막 달)
  function budgetCard(y, lm) {
    if (!lm) return '';
    var ms = []; for (var m = lm; m >= 1; m--) if (mOf(ymOf(y, m))) ms.push(ymOf(y, m));
    var ym = ms.indexOf(P.bm) >= 0 ? P.bm : ms[0], B = H.bud.of(ym);
    var edit = H.isAdmin() ? '<a class="btn ghost sm btnlink" href="#cats" data-adm="kbud">예산 고치기</a>' : '';
    var top = '<div class="row" style="align-items:center"><h2>' + Number(ym.slice(5)) + '월 예산 <span class="muted" style="font-weight:400">두 사람 합계</span></h2><div class="pc-tools"><select class="chip" data-act="pcbm" aria-label="예산을 볼 달">' +
      ms.map(function (k) { return '<option value="' + k + '"' + (k === ym ? ' selected' : '') + '>' + Number(k.slice(5)) + '월</option>'; }).join('') + '</select>' + edit + '</div></div>';
    if (!B) return card(top + '<p class="note">' + (D().budgets ? '아직 정한 예산이 없어요.' : '대시보드 스크립트를 새 버전으로 바꾸면 분류마다 남은 예산이 나와요.') + '</p>');
    return card(top + H.bud.total(B) + '<div class="budgrid">' + B.rows.map(H.bud.row).join('') + '</div>' + H.bud.other(B));
  }

  /* ---------- 화면: 소비 분석 ---------- */
  function viewSpend() {
    var y = curYear(), lm = lastMonthOf(y), py = String(Number(y) - 1);
    var who = H.state.who || '함께', inc = P.kind === 'income';
    var Ys = yearSum(y, lm, who), Ps = yearSum(py, lm, who), Pfull = yearSum(py, 12, who);
    var key = inc ? 'inc' : 'exp', nm = inc ? '수입' : '지출';
    var tot = inc ? Ys.income : Ys.expense, ptot = inc ? Ps.income : Ps.expense;
    var cats = Object.keys(Ys[key]).filter(function (c) { return Ys[key][c]; }).sort(function (a, b) { return Ys[key][b] - Ys[key][a]; });
    var whos = ['함께'].concat((D().users || []).map(function (u) { return u.name; }).filter(function (n) { return n && n !== '공동'; }));
    var tools = yearSelect() + whos.map(function (w) { return chip('who', w, w, who === w, ' data-who="' + esc(w) + '"'); }).join('') + '<span style="width:6px"></span>' +
      chip('pckind', 'expense', '지출', !inc) + chip('pckind', 'income', '수입', inc);
    var lmY = Ys.byM[lm - 1], lmP = lm > 1 ? Ys.byM[lm - 2] : null;
    var lmV = lmY ? (inc ? lmY.income : lmY.expense) : 0, lmPV = lmP ? (inc ? lmP.income : lmP.expense) : null;
    var yoy = Ps.n ? tot - ptot : null;
    // 작년보다 가장 많이 늘어난 곳
    var grow = cats.map(function (c) { return [c, Ys[key][c] - (Ps[key][c] || 0)]; }).sort(function (a, b) { return b[1] - a[1]; });
    var kpis = '<div class="pc-kpis">' +
      kpi(y + '년 ' + nm + (lm < 12 ? ' (1~' + lm + '월)' : ''), man(tot), '월평균 ' + man(Ys.n ? tot / Ys.n : 0) + (yoy != null && ptot ? ' · 작년 같은 기간보다 ' + (Math.abs(yoy / ptot) < 0.005 ? '비슷해요' : sgn(yoy / ptot, pct1)) : ''), yoy == null || !ptot || Math.abs(yoy / ptot) < 0.005 ? '' : upc(yoy)) +
      kpi('가장 큰 ' + (inc ? '수입' : '지출'), cats[0] ? esc(cats[0]) : '-', cats[0] ? man(Ys[key][cats[0]]) + ' · 전체의 ' + pct1(Ys[key][cats[0]] / (tot || 1)) : '') +
      kpi(lm + '월 ' + nm, man(lmV), lmPV != null ? (lmV === lmPV ? (lm - 1) + '월과 같아요' : (lm - 1) + '월보다 ' + sgn(lmV - lmPV)) : '', lmPV == null ? '' : upc(lmV - lmPV)) +
      kpi('작년보다 가장 늘어난 곳', grow[0] && grow[0][1] > 0 && Ps.n ? esc(grow[0][0]) : '-', grow[0] && grow[0][1] > 0 && Ps.n ? sgn(grow[0][1]) + ' (같은 기간 비교)' : Ps.n ? '작년보다 늘어난 곳이 없어요' : '작년 기록과 비교할 게 없어요', grow[0] && grow[0][1] > 0 && Ps.n ? 'up' : '') + '</div>';

    // 카테고리 × 월 표
    var mx = 0;
    cats.forEach(function (c) { Ys.byM.forEach(function (b) { if (b) mx = Math.max(mx, b[key][c] || 0); }); });
    var heat = function (v) {
      if (!v) return 'color:#D1D5DB';
      var a = Math.min(1, v / (mx || 1)), base = inc ? [22, 150, 80] : [234, 122, 44];
      var r = Math.round(255 - (255 - base[0]) * a * 0.9), g = Math.round(255 - (255 - base[1]) * a * 0.9), b = Math.round(255 - (255 - base[2]) * a * 0.9);
      return 'background:rgb(' + r + ',' + g + ',' + b + ');color:' + (a > 0.62 ? '#FFFFFF' : INK);
    };
    var mcols = []; for (var m = 1; m <= 12; m++) mcols.push(m);
    var t = '<div class="pc-scroll"><table class="pc-heat"><thead><tr><th class="l">카테고리</th>' + mcols.map(function (m) { return '<th>' + m + '월</th>'; }).join('') +
      '<th class="num">합계</th><th class="num">월평균</th><th class="num">작년 같은 기간</th></tr></thead><tbody>' +
      cats.map(function (c) {
        var dv = Ps.n ? Ys[key][c] - (Ps[key][c] || 0) : null;
                return '<tr><td class="l b">' + esc(c) + '</td>' + mcols.map(function (m) {
          var b = Ys.byM[m - 1], v = b ? b[key][c] || 0 : null;
          return '<td style="' + (v == null ? 'color:#E5E7EB' : heat(v)) + '" title="' + esc(m + '월 ' + c + ' ' + (v ? comma(v) + '원' : '없음')) + '">' + (v == null ? '' : v ? Math.round(v / 1e4).toLocaleString('ko-KR') : '·') + '</td>';
        }).join('') +
          '<td class="num b">' + man(Ys[key][c]) + '</td><td class="num muted">' + man(Ys[key][c] / (Ys.n || 1)) + '</td><td class="num ' + (dv == null || Math.abs(dv) < 5000 ? 'muted' : dv > 0 ? 'up' : 'down') + '">' + (dv == null ? '-' : Math.abs(dv) < 5000 ? '비슷' : sgn(dv)) + '</td></tr>';
      }).join('') +
      '<tr class="sum"><td class="l">합계</td>' + mcols.map(function (m) { var b = Ys.byM[m - 1]; return '<td>' + (b ? Math.round((inc ? b.income : b.expense) / 1e4).toLocaleString('ko-KR') : '') + '</td>'; }).join('') +
      '<td class="num">' + man(tot) + '</td><td class="num">' + man(tot / (Ys.n || 1)) + '</td><td class="num ' + (Ps.n ? upc(tot - ptot) : '') + '">' + (Ps.n ? sgn(tot - ptot) : '-') + '</td></tr></tbody></table></div>' +
      '<p class="note">칸 숫자는 만 원 단위예요. 색이 진할수록 많은 달이에요. 칸에 마우스를 올리면 정확한 금액이 나와요. 작년 같은 기간은 ' + py + '년 1~' + lm + '월과 비교해요.</p>';

    // 작년과 비교
    var lab = mcols.map(function (m) { return m + '월'; });
    var a = Ys.byM.map(function (b) { return b ? (inc ? b.income : b.expense) : null; });
    var b2 = Pfull.byM.map(function (b) { return b ? (inc ? b.income : b.expense) : null; });
    var cmp = Pfull.n ? twoLines(lab, a, b2, [y + '년', py + '년'], inc ? '#16A34A' : '#EA7A2C') : '<p class="note">' + py + '년 기록이 없어서 비교할 수 없어요.</p>';

    // 사람별 (그해 마지막 달)
    var users = whos.slice(1), ym = ymOf(y, lm), x = mOf(ym) || {};
    var wc = inc ? x.incomeByWhoCat || {} : x.expenseByWhoCat || {};
    var pcats = cats.slice(0, 8);
    var ppl = '<table class="pc-tbl"><thead><tr><th>카테고리</th>' + users.map(function (u) { return '<th class="num">' + esc(u) + '</th>'; }).join('') + '<th style="width:38%"></th></tr></thead><tbody>' +
      pcats.map(function (c) {
        var vs = users.map(function (u) { return (wc[u] || {})[c] || 0; }), s = vs.reduce(function (p, q) { return p + q; }, 0) || 1;
        return '<tr><td>' + esc(c) + '</td>' + vs.map(function (v) { return '<td class="num">' + (v ? man(v) : '·') + '</td>'; }).join('') +
          '<td><div class="bar" style="height:8px">' + vs.map(function (v, i) { return '<span style="width:' + (v / s * 100).toFixed(1) + '%;background:' + (i ? '#F2A0B8' : '#3B5BA9') + '"></span>'; }).join('') + '</div></td></tr>';
      }).join('') + '</tbody></table>' +
      '<div class="legend">' + users.map(function (u, i) { return '<span><i class="sw" style="background:' + (i ? '#F2A0B8' : '#3B5BA9') + '"></i>' + esc(u) + '</span>'; }).join('') + '<span class="muted">정산 대상 기준</span></div>';

    // 눈에 띄는 것
    var ins = [];
    if (Ps.n) {
      if (grow[0] && grow[0][1] > 10000) ins.push(['#D92D20', esc(grow[0][0]) + H.josa(grow[0][0]) + ' 작년 같은 기간보다 <b>' + sgn(grow[0][1]) + '</b> 늘었어요']);
      var drop = grow[grow.length - 1];
      if (drop && drop[1] < -10000) ins.push(['#1D4ED8', esc(drop[0]) + H.josa(drop[0]) + ' 작년 같은 기간보다 <b>' + sgn(drop[1]) + '</b> 줄었어요']);
    }
    var peak = -1, pv = 0; Ys.byM.forEach(function (b, i) { if (b && (inc ? b.income : b.expense) > pv) { pv = inc ? b.income : b.expense; peak = i; } });
    if (peak >= 0) {
      var pb = Ys.byM[peak], topc = Object.keys(pb[key]).sort(function (p, q) { return pb[key][q] - pb[key][p]; })[0];
      ins.push(['#6B7280', (peak + 1) + '월이 가장 많았어요 (<b>' + man(pv) + '</b>' + (topc ? ', ' + esc(topc) + ' ' + man(pb[key][topc]) : '') + ')']);
    }
    var steady = cats.filter(function (c) {
      var vs = Ys.byM.filter(Boolean).map(function (b) { return b[key][c] || 0; });
      return vs.length >= 3 && vs.every(function (v) { return v && v === vs[0]; });
    });
    if (steady.length) ins.push(['#9CA3AF', '매달 같은 금액: ' + steady.slice(0, 4).map(function (c) { return esc(c) + ' ' + man(Ys[key][c] / Ys.n); }).join(' · ')]);
    var insHtml = h2('눈에 띄는 것', '') + (ins.length ? ins.map(function (i) { return '<div class="insight"><span class="dot" style="background:' + i[0] + '"></span><span>' + i[1] + '</span></div>'; }).join('') : '<p class="note">아직 비교할 기록이 적어요.</p>');

    return header('소비 분석', who !== '함께' ? who + ' 기준' : '', tools) + kpis + (inc ? '' : budgetCard(y, lm)) +
      card(h2('카테고리별 월 ' + nm, y + '년' + (who !== '함께' ? ' · ' + esc(who) : '')) + (cats.length ? t : '<p class="note">이 조건의 기록이 없어요.</p>')) +
      '<div class="pc-grid g111w">' + card(h2('월 ' + nm + ', 작년과 비교', '') + cmp) + card(h2(lm + '월 사람별', '') + ppl) + card(insHtml) + '</div>';
  }

  /* ---------- 화면: 자산·투자 ---------- */
  function viewWealth() {
    var d = D(), A = d.assets, mo = A.monthly || { labels: [], series: {} }, ser = mo.series, kp = A.kpi || {};
    var gk = groupKeys(), net = ser['순자산'] || [], li = lastIdx(net), debtS = ser['부채'] || [];
    var g = function (k, i) { return (ser[k] || [])[i] || 0; };
    var netNow = li >= 0 ? net[li] : 0, netY = li > 0 ? net[li] - net[0] : 0;
    var re = g('부동산', li), re0 = g('부동산', 0);
    var invNow = g('투자', li) + g('연금', li), inv0 = g('투자', 0) + g('연금', 0);
    var cash = g('단기자산', li) + g('현금/예적금', li);
    var y = curYear(), lm = lastMonthOf(y), Ys = yearSum(y, lm);
    var avgExp = Ys.n ? Ys.expense / Ys.n : 0;
    var iv = d.invest && d.invest.kpi || {};
    var kpis = '<div class="pc-kpis">' +
      kpi('순자산', man(netNow), '올해 ' + sgn(netY) + (net[0] ? ' (' + sgn(netY / net[0], pct1) + ')' : ''), upc(netY)) +
      kpi('부동산 뺀 순자산', man(netNow - re), '올해 ' + sgn(netY - (re - re0)), upc(netY - (re - re0))) +
      kpi('투자·연금', man(invNow), '올해 ' + sgn(invNow - inv0) + (iv.gain != null ? ' · 평가 손익 ' + sgn(iv.gain) : ''), upc(invNow - inv0)) +
      kpi('현금성 (단기자산 + 예적금)', man(cash), avgExp ? '월평균 지출의 ' + Math.floor(cash / avgExp) + '개월치' : '') + '</div>';

    var ac = A.accounts;
    var table;
    if (!ac || !ac.items || !ac.items.length) {
      table = '<p class="note">' + (A.accountsError ? '계좌별 잔액을 계산하지 못했어요 (' + esc(A.accountsError) + ')' : '계좌별 월말 잔액은 대시보드 스크립트를 새 버전으로 바꾸면 나와요.') + '</p>';
    } else {
      var idx = []; ac.dates.forEach(function (dd, i) { if (dd) idx.push(i); });
      var order = gk.concat(ac.items.map(function (a) { return a.group; }).filter(function (x, i, arr) { return gk.indexOf(x) < 0 && arr.indexOf(x) === i; }));
      var fmt = function (v) { return v == null ? '' : Math.round(v / 1e4).toLocaleString('ko-KR'); };
      var lastI = idx[idx.length - 1], firstI = idx[0];
      table = '<div class="pc-scroll"><table class="pc-tbl pc-acct"><thead><tr><th class="l">계좌</th>' + idx.map(function (i) { return '<th class="num">' + esc(ac.labels[i]) + '</th>'; }).join('') + '<th class="num">올해 증감</th></tr></thead><tbody>' +
        order.map(function (grp, gi) {
          var items = ac.items.filter(function (a) { return a.group === grp; });
          if (!items.length) return '';
          var sum = idx.map(function (i) { return items.reduce(function (s, a) { return s + (a.values[i] || 0); }, 0); });
          var gd = sum[sum.length - 1] - sum[0];
          return '<tr class="grp"><td class="l"><i class="sw" style="background:' + gcol(grp, gi) + '"></i>' + esc(grp) + '</td>' + sum.map(function (v) { return '<td class="num">' + fmt(v) + '</td>'; }).join('') + '<td class="num ' + upc(gd) + '">' + (gd ? sgn(gd) : '0') + '</td></tr>' +
            items.map(function (a) {
              var dv = (a.values[lastI] || 0) - (a.values[firstI] || 0);
              return '<tr><td class="l sub">' + esc(a.name) + ' <span class="tiny">' + esc(a.owner) + '</span></td>' + idx.map(function (i) {
                var val = a.valuedOn && a.valuedOn[i] && a.valuedOn[i] === ac.dates[i];
                return '<td class="num' + (i === lastI ? ' b' : ' muted') + '"' + (val ? ' title="평가액"' : '') + '>' + fmt(a.values[i]) + '</td>';
              }).join('') + '<td class="num ' + upc(dv) + '">' + (dv ? sgn(dv) : '0') + '</td></tr>';
            }).join('');
        }).join('') +
        '<tr class="debt"><td class="l">부채</td>' + idx.map(function (i) { return '<td class="num">' + (debtS[i] ? '−' + fmt(debtS[i]) : '0') + '</td>'; }).join('') + '<td class="num">' + (debtS[lastI] - debtS[firstI] ? sgn(-(debtS[lastI] - debtS[firstI])) : '0') + '</td></tr>' +
        '<tr class="sum"><td class="l">순자산</td>' + idx.map(function (i) { return '<td class="num">' + fmt(net[i]) + '</td>'; }).join('') + '<td class="num ' + upc(netY) + '">' + sgn(netY) + '</td></tr>' +
        '</tbody></table></div><p class="note">만 원 단위예요. 투자·연금은 마지막 평가액에 그 뒤 입출금을 더한 값이고, 나머지는 시작 잔액에 가계부 입출금을 더한 값이에요 (자산 대시보드와 같은 계산).</p>';
    }

    // 연도별 순자산
    var yr = A.yearly || [], hi = niceMax(Math.max.apply(null, yr.map(function (x) { return x.total; }).concat([1])) * 1.1);
    var W = 420, Hh = 190, bw = Math.min(80, (W - 40) / Math.max(yr.length, 1) * 0.55);
    var ys = '<svg viewBox="0 0 ' + W + ' ' + (Hh + 30) + '" style="display:block;width:100%;height:auto" role="img" aria-label="연도별 순자산">' + yr.map(function (x, i) {
      var cx = 20 + (i + 0.5) * (W - 40) / yr.length, ht = Hh * x.total / hi, hn = Hh * Math.max(x.net, 0) / hi;
      return '<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + (Hh + 6 - ht).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + ht.toFixed(1) + '" rx="4" fill="#E5E7EB"/>' +
        '<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + (Hh + 6 - hn).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hn.toFixed(1) + '" rx="4" fill="' + (i === yr.length - 1 ? INK : '#9CA3AF') + '"/>' +
        '<text x="' + cx.toFixed(1) + '" y="' + (Hh + 6 - ht - 6).toFixed(1) + '" text-anchor="middle" font-size="12" font-weight="700" fill="' + INK + '">' + esc(man(x.net)) + '</text>' +
        '<text x="' + cx.toFixed(1) + '" y="' + (Hh + 24) + '" text-anchor="middle" font-size="12" fill="' + SUB + '">' + esc(x.year) + '</text>';
    }).join('') + '</svg>';
    var yd = yr.slice(1).map(function (x, i) { return x.year + ' ' + sgn(x.net - yr[i].net); }).join(' · ');
    var yearly = h2('연도별 순자산', yr.length ? esc(yr[0].year) + ' ~ ' + esc(yr[yr.length - 1].year) : '') + ys + '<p class="note">진한 막대 = 순자산, 연한 막대 = 총자산' + (yd ? ' · ' + esc(yd) : '') + '</p>';

    var sv = (d.savings || []);
    var save = h2('적금 목표', '') + (sv.length ? sv.map(function (x) {
      var p = x.target ? Math.min(1, x.balance / x.target) : 0;
      return '<div class="due"><div class="row"><span>' + esc(x.name) + ' <span class="tiny">' + esc(x.owner) + (x.rate != null ? ' · 금리 ' + (x.rate * 100).toFixed(2) + '%' : '') + '</span></span><b>' + man(x.balance) + '</b></div>' +
        (x.target ? '<div class="progress"><span style="width:' + (p * 100).toFixed(0) + '%;background:#3B5BA9"></span></div><div class="tiny">목표 ' + man(x.target) + '까지 ' + (p * 100).toFixed(0) + '%</div>' : '') + '</div>';
    }).join('') : '<p class="note">저축 관리 탭에 적금이 없어요.</p>');

    return header('자산·투자', '', yearSelectNone()) + kpis +
      card(h2('계좌별 월말 잔액', esc((mo.labels[0] || '') + ' ~ ' + (mo.labels[li] || '')) + ' · 만 원') + table) +
      '<div class="pc-grid g211">' + card(investCard()) + card(yearly) + card(save, 'tight') + '</div>';
  }
  function yearSelectNone() { return ''; }

  /* ---------- 화면: 정산·회비 ---------- */
  function viewSplit() {
    var d = D(), st = d.settle || {}, du = d.dues || {}, items = du.items || [];
    var people = (st.people || []).filter(function (p) { return p.name !== '합계'; });
    var tot = (st.people || []).filter(function (p) { return p.name === '합계'; })[0];
    var won = function (n) { return sgn(n, comma).replace('+', ''); };
    var copy = function (n, label) { return n > 0 ? H.copyAmt(n, comma(n), label) : won(n); };
    var mLabel = st.month ? H.ymLabel(st.month) : '';

    var kpis = '';
    if (tot) {
      var left = Math.max(0, Math.round(tot.toSave - tot.sent));
      var empty = !tot.income && !tot.expense && !tot.saving;   // 그달 내역이 아직 없음
      kpis = '<div class="pc-kpis">' +
        kpi('추가저축계좌로 보낼 돈', copy(tot.toSave, '추가저축 합계'), empty ? '가계부를 올린 뒤에 정산해요' : tot.toSave <= 0 ? '보낼 돈이 없어요' : left > 1 ? '이미 보냄 ' + comma(tot.sent) + ' · 남은 돈 ' + comma(left) : '모두 보냈어요', left > 1 ? 'warnc' : '') +
        people.map(function (p) { return kpi(p.name + ' 보낼 돈', copy(p.toSave, p.name + ' 보낼 돈'), '잉여금 ' + sgn(p.surplus, comma)); }).join('') +
        kpi('회비 잔액', comma(du.total || 0), items.length ? '회비 ' + items.length + '개 합계' : '') + '</div>';
    }

    var cols = people.concat(tot ? [tot] : []);
    var row = function (name, f, cls) {
      return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td>' + name + '</td>' + cols.map(function (p) { return '<td class="num' + (p === tot ? ' b' : '') + '">' + f(p) + '</td>'; }).join('') + '</tr>';
    };
    var some = function (k) { return cols.some(function (p) { return p[k]; }); };
    var tone = function (n) { return '<span class="' + upc(n) + '">' + sgn(n, comma) + '</span>'; };
    var sumHtml = st.summary ? H.settleText(st) : '';
    var settle = h2(mLabel ? esc(mLabel) + ' 정산' : '정산', '시트 정산 탭 기준') + (tot ?
      '<table class="pc-tbl pc-split"><thead><tr><th>항목</th>' + cols.map(function (p) { return '<th class="num">' + esc(p.name) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      row('수입', function (p) { return won(p.income); }) + row('지출', function (p) { return won(-p.expense); }) + row('저축·투자', function (p) { return won(-p.saving); }) +
      (some('debt') ? row('부채상환', function (p) { return won(-p.debt); }) : '') + row('회비', function (p) { return sgn(p.dues, comma); }) +
      row('잉여금', function (p) { return tone(p.surplus); }, 'sum') +
      (some('cover') ? row('채워 주기', function (p) { return p === tot ? '' : p.cover < 0 ? H.copyAmt(p.cover, sgn(p.cover, comma), p.name + ' 채워 줄 돈') : sgn(p.cover, comma); }) : '') +
      row('추가저축계좌로 보낼 돈', function (p) { return copy(p.toSave, p === tot ? '추가저축 합계' : p.name + ' 보낼 돈'); }, 'sum') + '</tbody></table>' +
      (sumHtml ? '<p class="note" style="margin:0">' + sumHtml + '</p>' : '') +
      '<p class="note" style="margin:0">금액을 누르면 숫자만 복사돼요.' + (H.isAdmin() ? ' <a href="#settle">정산하러 가기 ›</a>' : '') + '</p>' : '<p class="note">정산 결과가 없어요.</p>');

    var dues = h2('회비 잔액', '합계 ' + comma(du.total || 0)) + (items.length ?
      '<div class="pc-scroll"><table class="pc-tbl"><thead><tr><th>회비</th><th class="num">월 적립</th><th class="num">올해 모은 돈</th><th class="num">올해 쓴 돈</th><th class="num">마지막 사용</th><th class="num">잔액</th></tr></thead><tbody>' +
      items.map(function (x) {
        return '<tr><td>' + esc(H.dueName(x.name)) + '<div class="tiny">' + esc(x.account) + '</div>' + (x.target > 0 ? '<div class="progress" style="margin:5px 0 3px"><span style="width:' + (Math.max(0, Math.min(1, x.balance / x.target)) * 100).toFixed(0) + '%"></span></div><div class="tiny">목표 ' + comma(x.target) + '</div>' : '') + '</td>' +
          [x.monthly, x.yearIn, x.yearOut].map(function (v) { return '<td class="num">' + (v ? comma(v) : '-') + '</td>'; }).join('') +
          '<td class="num muted">' + (x.lastUsed ? esc(x.lastUsed.slice(5).replace('-', '/')) : '-') + '</td><td class="num"><b>' + won(x.balance) + '</b></td></tr>';
      }).join('') + '</tbody></table></div>' + (window.Admin ? Admin.duesBox() : '') : '<p class="note">회비가 없어요.</p>');

    var mt = st.monthly, monthly = '';
    if (mt && mt.labels.length) {
      var cur = Number((st.month || '').slice(5));
      var on = function (i) { return parseInt(mt.labels[i], 10) === cur ? ' b' : ''; };
      monthly = card(h2('월별 잉여금과 추가저축', esc(d.year) + '년') + '<div class="pc-scroll"><table class="pc-tbl pc-acct"><thead><tr><th class="l">항목</th>' +
        mt.labels.map(function (l, i) { return '<th class="num' + on(i) + '">' + esc(l) + '</th>'; }).join('') + '<th class="num">합계</th></tr></thead><tbody>' +
        Object.keys(mt.series).map(function (k) {
          var vs = mt.series[k], sum = vs.reduce(function (s, v) { return s + (v || 0); }, 0), sur = k.indexOf('잉여금') >= 0;
          return '<tr><td class="l">' + esc(k.replace(/\s*\(.*\)/, '')) + '</td>' + mt.labels.map(function (l, i) {
            var v = vs[i]; return '<td class="num' + on(i) + (sur && v < 0 ? ' down' : '') + '">' + (v == null ? '-' : won(v)) + '</td>';
          }).join('') + '<td class="num"><b>' + won(sum) + '</b></td></tr>';
        }).join('') + '</tbody></table></div>');
    }
    return header('정산·회비', '') + kpis + '<div class="pc-grid g11">' + card(settle) + card(dues) + '</div>' + monthly;
  }

  function view(route) {
    if (!D()) return '';
    if (route === 'flow') return viewSpend();
    if (route === 'wealth') return viewWealth();
    if (route === 'split') return viewSplit();
    return viewHome();
  }
  function handle(act, t) {
    if (act === 'pcav') { P.aview = t.getAttribute('data-v'); H.render(); return true; }
    if (act === 'pckind') { P.kind = t.getAttribute('data-v'); H.render(); return true; }
    return false;
  }
  function change(t) {
    if (t.getAttribute('data-act') === 'pcbm') { P.bm = t.value; H.render(); return true; }
    if (t.getAttribute('data-act') === 'pcyear') { P.year = t.value; H.render(); return true; }
    return false;
  }
  window.PC = { init: function (h) { H = h; }, view: view, handle: handle, change: change, routes: ['home', 'flow', 'wealth', 'split'] };
})();
