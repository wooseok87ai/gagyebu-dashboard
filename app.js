/* 뿡이네 한눈에 — 부부 가계부 대시보드 (사용내역 입력은 entry.js · PC 관리 모드는 admin.js) */
(function () {
  'use strict';

  var LS_CONF = 'dash.conf.v1';
  var LS_DATA = 'dash.data.v1';
  var app = document.getElementById('app');
  var tabs = document.getElementById('tabs');

  var state = {
    conf: load(LS_CONF),
    data: load(LS_DATA),
    loading: false,
    error: '',
    month: '',        // 'yyyy-MM' 선택 월
    who: '함께',       // 함께 | 사람 이름
    wealthView: 'month',
    openOther: {}
  };

  // 투자 계좌의 종목과 날마다의 수익률은 같은 사이트의 폴리오가 맡는다
  var FOLIO = '../stock-note/';

  /* ---------- 저장 ---------- */
  function load(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 용량 초과 등은 무시 */ } }

  /* ---------- 숫자 표시 ---------- */
  function comma(n) { return Math.round(n).toLocaleString('ko-KR'); }
  function won(n) { return (n < 0 ? '−' : '') + comma(Math.abs(n)); }
  function signed(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + comma(Math.abs(n)); }
  // 5억 8,340만 / 1,284만 / 9,500원
  function man(n, unit) {
    var neg = n < 0; n = Math.abs(n);
    var eok = Math.floor(n / 1e8);
    var m = Math.round((n - eok * 1e8) / 1e4);
    if (m === 10000) { eok += 1; m = 0; }
    var s;
    if (eok > 0) s = eok + '억' + (m ? ' ' + comma(m) + '만' : '');
    else if (m > 0) s = comma(m) + '만';
    else s = comma(n) + '원';
    if (unit && (eok > 0 || m > 0)) s += '원';
    return (neg ? '−' : '') + s;
  }
  function manSigned(n) { return (n > 0 ? '+' : '') + man(n); }
  function pct(x, digits) { return (x * 100).toFixed(digits || 0) + '%'; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function josa(w) { var c = w.charCodeAt(w.length - 1); if (c < 0xAC00 || c > 0xD7A3) return '이(가)'; return (c - 0xAC00) % 28 ? '이' : '가'; }
  function ymLabel(ym) { var p = ym.split('-'); return p[0] + '년 ' + Number(p[1]) + '월'; }
  function prevYm(ym) { var y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1; if (m === 0) { y--; m = 12; } return y + '-' + (m < 10 ? '0' : '') + m; }

  var ICON_REFRESH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>';
  var ICON_COPY = '<svg class="cp" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4V4h11v1"/></svg>';
  var ICON_GEAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';

  /* ---------- 데이터 받기 ---------- */
  function refresh(fresh) {
    if (!state.conf || state.loading) return;
    state.loading = true; state.error = ''; redraw();
    var url = state.conf.url + (state.conf.url.indexOf('?') < 0 ? '?' : '&') + 'key=' + encodeURIComponent(state.conf.key) + (fresh ? '&fresh=1' : '');
    fetch(url, { redirect: 'follow' })
      .then(function (r) { if (!r.ok) throw new Error('응답 ' + r.status); return r.json(); })
      .then(function (d) {
        if (!d || !d.ok) throw new Error(d && d.error === 'unauthorized' ? '접속 키가 맞지 않아요' : (d && d.error) || '알 수 없는 응답');
        state.data = d; save(LS_DATA, d);
        if (!state.month || !d.ledger.months[state.month]) state.month = d.ledger.latestMonth;
      })
      .catch(function (e) { state.error = navigator.onLine === false ? '인터넷에 연결되어 있지 않아요. 마지막으로 받은 숫자를 보여 드려요.' : '새 숫자를 받지 못했어요 (' + e.message + ')'; })
      .then(function () { state.loading = false; redraw(); });
  }
  // 관리 화면은 이 숫자를 쓰지 않으니 다시 그리지 않음 (적던 글자가 사라지지 않게)
  function redraw() { if (route === 'add' && !setupOpen && document.getElementById('entry')) return; if (!setupOpen && window.Admin && Admin.on() && Admin.routes.indexOf(route) >= 0) return; render(); }

  /* ---------- 화면 공통 ---------- */
  function top(title) {
    var d = state.data;
    var when = d ? (Number(d.generatedAt.slice(5, 7)) + '월 ' + Number(d.generatedAt.slice(8, 10)) + '일 ' + d.generatedAt.slice(11, 16) + ' 시트 기준') : '';
    return '<div class="top"><div><h1>' + esc(title) + '</h1><div class="sub">' + esc(when) + '</div></div>' +
      '<div style="display:flex"><button class="iconbtn' + (state.loading ? ' spin' : '') + '" data-act="refresh" aria-label="새로고침">' + ICON_REFRESH + '</button>' +
      '<button class="iconbtn" data-act="settings" aria-label="설정">' + ICON_GEAR + '</button></div></div>' +
      (state.error ? '<div class="banner" role="status">' + esc(state.error) + '</div>' : '');
  }
  function monthData(ym) { return (state.data && state.data.ledger.months[ym]) || null; }
  function monthsOfYear(y) {
    var out = []; for (var m = 1; m <= 12; m++) out.push(y + '-' + (m < 10 ? '0' : '') + m); return out;
  }
  function availableMonths() {
    return Object.keys(state.data.ledger.months).sort().reverse();
  }
  function whoList() {
    return (state.data.users || []).map(function (u) { return u.name; }).filter(function (n) { return n && n !== '공동'; });
  }
  function pick(m, kind) { // kind: income|expense — 사람 필터 반영
    if (!m) return 0;
    if (state.who === '함께') return m[kind];
    return (m[kind + 'ByWho'] || {})[state.who] || 0;
  }
  function pickCats(m, kind) {
    if (!m) return {};
    if (state.who === '함께') return m[kind + 'ByCat'] || {};
    return (m[kind + 'ByWhoCat'] || {})[state.who] || {};
  }
  function sortedCats(obj, maxN) {
    var arr = Object.keys(obj).map(function (k) { return { name: k, v: obj[k] }; }).filter(function (x) { return x.v > 0; }).sort(function (a, b) { return b.v - a.v; });
    if (maxN && arr.length > maxN) {
      var restItems = arr.slice(maxN - 1);
      var rest = restItems.reduce(function (s, x) { return s + x.v; }, 0);
      arr = arr.slice(0, maxN - 1).concat([{ name: '그 밖', v: rest, rest: restItems }]);
    }
    return arr;
  }
  var ORANGES = ['#B4541A', '#EA7A2C', '#F2A066', '#F6C29B', '#FADCC4', '#D1D5DB'];
  var BLUES = ['#15803D', '#86CFA3', '#C6E9D3', '#E5E7EB'];   // 수입 = 초록 계열

  /* ---------- 차트 (SVG) ---------- */
  function lineChart(values, labels, opts) {
    opts = opts || {};
    var W = 330, H = opts.h || 140, padR = 34;
    var pts = values.map(function (v, i) { return { v: v, i: i }; }).filter(function (p) { return p.v != null; });
    if (pts.length < 2) return '<p class="note">추이를 그릴 만큼 기록이 아직 없어요.</p>';
    var lo = Math.min.apply(null, pts.map(function (p) { return p.v; }));
    var hi = Math.max.apply(null, pts.map(function (p) { return p.v; }));
    var span = hi - lo || Math.abs(hi) || 1;
    lo -= span * 0.1; hi += span * 0.1;
    var X = function (i) { return 6 + i * (W - padR - 12) / Math.max(values.length - 1, 1); };
    var Y = function (v) { return 8 + (H - 16) * (1 - (v - lo) / (hi - lo)); };
    var path = pts.map(function (p, k) { return (k ? 'L' : 'M') + X(p.i).toFixed(1) + ' ' + Y(p.v).toFixed(1); }).join(' ');
    var grid = '';
    for (var g = 0; g <= 3; g++) {
      var gv = lo + (hi - lo) * (g / 3);
      grid += '<line x1="0" x2="' + (W - padR + 4) + '" y1="' + Y(gv).toFixed(1) + '" y2="' + Y(gv).toFixed(1) + '" stroke="#EEF0F3"/>' +
        '<text x="' + W + '" y="' + (Y(gv) + 3).toFixed(1) + '" text-anchor="end" font-size="9" fill="#6B7280">' + esc(opts.axis ? opts.axis(gv) : man(gv)) + '</text>';
    }
    var lab = labels.map(function (l, i) {
      if (opts.axisLabels) { l = opts.axisLabels[i]; if (!l) return ''; }
      else if (labels.length > 8 && i % 2 && i !== labels.length - 1) return '';
      var anc = i === 0 ? 'start' : 'middle';
      return '<text x="' + (i === 0 ? 0 : X(i)).toFixed(1) + '" y="' + (H + 14) + '" text-anchor="' + anc + '" font-size="10" fill="#4B5563">' + esc(l) + '</text>';
    }).join('');
    var last = pts[pts.length - 1];
    // 마우스·터치로 짚으면 세로선과 값을 보여 주기 위한 점 정보
    var tip = pts.map(function (p) {
      var l = String(labels[p.i] == null ? '' : labels[p.i]);
      return { x: +X(p.i).toFixed(1), y: +Y(p.v).toFixed(1), l: /^\d{4}$/.test(l) ? l + '년' : l, v: man(p.v, true) };
    });
    return '<div class="chart lc" data-tip="' + esc(JSON.stringify(tip)) + '" data-w="' + W + '" data-h="' + (H + 22) + '">' +
      '<svg viewBox="0 -4 ' + W + ' ' + (H + 22) + '" role="img" aria-label="' + esc(opts.aria || '추이') + '">' + grid +
      '<path d="' + path + '" fill="none" stroke="#1F2328" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<circle cx="' + X(last.i).toFixed(1) + '" cy="' + Y(last.v).toFixed(1) + '" r="4" fill="#1F2328"/>' + lab +
      '<line class="hl" x1="0" x2="0" y1="0" y2="' + H + '" stroke="#16A34A" stroke-width="1.2" stroke-dasharray="3 3" visibility="hidden"/>' +
      '<circle class="hd" r="4.5" fill="#FFFFFF" stroke="#16A34A" stroke-width="2" visibility="hidden"/></svg>' +
      '<div class="tip" hidden></div></div>';
  }
  function barPair(months, a, b, sel, aria) {
    var W = 330, H = 150, padR = 34, step = (W - padR) / months.length, bw = Math.min(10, step / 2 - 2);
    var mx = Math.max.apply(null, a.concat(b).concat([1]));
    var nice = Math.pow(10, Math.floor(Math.log10(mx)));
    var top = Math.ceil(mx / nice) * nice;
    var Y = function (v) { return H - v / top * H; };
    var grid = '';
    [0.5, 1].forEach(function (f) {
      grid += '<line x1="0" x2="' + (W - padR + 2) + '" y1="' + Y(top * f).toFixed(1) + '" y2="' + Y(top * f).toFixed(1) + '" stroke="#EEF0F3"/>' +
        '<text x="' + W + '" y="' + (Y(top * f) + 3).toFixed(1) + '" text-anchor="end" font-size="9" fill="#6B7280">' + esc(man(top * f)) + '</text>';
    });
    var bars = months.map(function (ym, i) {
      var x = i * step + step / 2 - bw - 0.5, op = ym === sel ? 1 : 0.45;
      var ha = a[i] / top * H, hb = b[i] / top * H;
      return '<rect x="' + x.toFixed(1) + '" y="' + (H - ha).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + ha.toFixed(1) + '" rx="2" fill="#16A34A" fill-opacity="' + op + '"/>' +
        '<rect x="' + (x + bw + 1).toFixed(1) + '" y="' + (H - hb).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hb.toFixed(1) + '" rx="2" fill="#EA7A2C" fill-opacity="' + op + '"/>' +
        '<text x="' + (i * step + step / 2).toFixed(1) + '" y="' + (H + 14) + '" text-anchor="middle" font-size="10" fill="' + (ym === sel ? '#1F2328' : '#4B5563') + '" font-weight="' + (ym === sel ? 700 : 400) + '">' + Number(ym.slice(5)) + '</text>' +
        (monthData(ym) ? '<rect data-act="pickm" data-ym="' + ym + '" x="' + (i * step).toFixed(1) + '" y="-10" width="' + step.toFixed(1) + '" height="' + (H + 30) + '" fill="transparent" style="cursor:pointer"><title>' + Number(ym.slice(5)) + '월 보기</title></rect>' : '') +
        (ym === sel ? '<rect x="' + (i * step + 1).toFixed(1) + '" y="-8" width="' + (step - 2).toFixed(1) + '" height="' + (H + 26) + '" rx="4" fill="#1F2328" fill-opacity="0.05" pointer-events="none"/>' : '');
    }).join('');
    return '<div class="chart"><svg viewBox="0 -10 ' + W + ' ' + (H + 30) + '" role="img" aria-label="' + esc(aria) + '">' + grid + bars +
      '<line x1="0" x2="' + (W - padR + 2) + '" y1="' + H + '" y2="' + H + '" stroke="#D1D5DB"/></svg></div>';
  }

  // 월별 자산: 작년 달까지 이어서 최근 12개월 월말 (옛 스크립트면 조회 연도만)
  function wealthMonths(A) {
    var t = A.trend, ds = (t && t.dates) || [], n = ds.length;
    if (n < 2) return A.monthly ? { series: A.monthly.series, labels: A.monthly.labels, base: 0 } : { series: {}, labels: [], base: 0 };
    var mon = function (d) { return Number(d.slice(5, 7)) + '월'; }, yy = function (d) { return d.slice(2, 4) + '년 '; }, seen = '';
    return {
      series: t.series, recent: true,
      labels: ds.map(function (d) { return yy(d) + mon(d); }),
      // 축 글자는 마지막 달부터 한 달씩 걸러 적고, 해가 바뀌는 첫 글자에만 연도를 붙임
      axisLabels: ds.map(function (d, i) {
        if (n > 6 && (n - 1 - i) % 2) return '';
        var y = d.slice(0, 4), s = (y !== seen ? yy(d) : '') + mon(d); seen = y; return s;
      }),
      base: ds.indexOf((Number(state.data.year) - 1) + '-12-31')   // 전년말 자리 (없으면 -1)
    };
  }

  /* ---------- 홈 ---------- */
  function viewHome() {
    var d = state.data, A = d.assets, kpi = A.kpi || {};
    var net = kpi['순자산'] ? kpi['순자산'].value : 0;
    var WM = wealthMonths(A), series = WM.series;
    var nwSeries = series['순자산'] || [];
    var nwLabels = WM.labels;
    var lastIdx = -1; nwSeries.forEach(function (v, i) { if (v != null && v !== 0) lastIdx = i; });
    var momArr = series['순자산 전월 대비'] || [];
    var mom = lastIdx >= 0 && momArr[lastIdx] != null && momArr[lastIdx] !== 0 ? momArr[lastIdx] : null;
    if (mom == null && lastIdx > 0) mom = nwSeries[lastIdx] - nwSeries[lastIdx - 1];

    var ym = state.month || d.ledger.latestMonth;
    var m = monthData(ym) || { income: 0, expense: 0, saving: 0, invest: 0, debt: 0 };
    // 연 단위 합계 (선택 월이 속한 해, 1월~기록이 있는 마지막 달)
    var yrKey = ym.slice(0, 4), lastM = Number(ym.slice(5, 7));
    var Y = { income: 0, expense: 0, saving: 0, invest: 0, debt: 0, fromSavings: 0, duesAdj: 0, n: 0 }, PY = { expense: 0, income: 0, n: 0 }, YC = {};
    monthsOfYear(yrKey).forEach(function (k, i) {
      var x = monthData(k); if (x && i < lastM) { Y.income += x.income; Y.expense += x.expense; Y.saving += x.saving; Y.invest += x.invest; Y.debt += x.debt; Y.fromSavings += x.fromSavings || 0; Y.duesAdj += x.duesAdj || 0; Y.n++;
        Object.keys(x.expenseByCat || {}).forEach(function (c) { YC[c] = (YC[c] || 0) + x.expenseByCat[c]; }); }
    });
    monthsOfYear(String(Number(yrKey) - 1)).forEach(function (k, i) {
      var x = monthData(k); if (x && i < lastM) { PY.income += x.income; PY.expense += x.expense; PY.n++; }
    });
    var save = Y.saving + Y.invest - Y.fromSavings; // 꺼내 쓴 돈을 뺀 순저축
    var base = Math.max(Y.income, Y.expense + save + Y.debt, 1);
    var pe = Y.expense / base, ps = save / base;
    var yLabel = yrKey + '년' + (lastM < 12 ? ' (1~' + lastM + '월)' : '');
    var yoy = PY.n ? Y.expense - PY.expense : null;

    // 카테고리별 지출 비율 (연 단위)
    var yCats = sortedCats(YC, 9), yct = yCats.reduce(function (a, c) { return a + c.v; }, 0);
    var cmax = yCats.length ? yCats[0].v : 1;
    var catCard = yct ? '<section class="card"><div class="row"><h2>카테고리별 지출</h2><span class="muted">' + esc(yLabel) + '</span></div>' +
      yCats.map(function (c) {
        var row = function (x, sub) {
          return '<div class="catrow' + (sub ? ' sub' : '') + '" style="grid-template-columns:76px 1fr 40px 56px"><span>' + esc(x.name) + '</span>' +
            '<span class="track" aria-hidden="true"><i style="width:' + pct(x.v / cmax, 1) + '"></i></span><span class="pct">' + pct(x.v / yct) + '</span><span class="amt">' + man(x.v) + '</span></div>';
        };
        if (!c.rest) return row(c);
        return otherToggle('home', row({ name: c.name + ' ' + (state.openOther.home ? '▴' : '▾'), v: c.v })) +
          (state.openOther.home ? c.rest.map(function (x) { return row(x, true); }).join('') : '');
      }).join('') +
      '<div class="row muted divider"><span>월평균 지출 ' + man(Y.n ? yct / Y.n : 0) + '</span><a href="#flow" class="muted" style="text-decoration:none">월별로 보기 ›</a></div></section>' : '';

    // 눈에 띄는 것
    var ins = [], td = new Date(), running = ym === td.getFullYear() + '-' + ('0' + (td.getMonth() + 1)).slice(-2);   // 아직 안 끝난 달은 '적어요'와 저축률이 맞지 않아서 뺌
    var pm = monthData(prevYm(ym));
    if (pm) {
      var diffs = Object.keys(m.expenseByCat || {}).map(function (k) { return { k: k, d: (m.expenseByCat[k] || 0) - ((pm.expenseByCat || {})[k] || 0), v: m.expenseByCat[k] }; })
        .sort(function (a, b) { return b.d - a.d; });
      if (diffs[0] && diffs[0].d > 0) ins.push(['#D92D20', esc(diffs[0].k) + josa(diffs[0].k) + ' 지난달보다 <b>' + man(diffs[0].d) + '원</b> 많아요 (' + man(diffs[0].v) + ')']);
      var totalDiff = m.expense - pm.expense;
      if (totalDiff > 0 || !running) ins.push([totalDiff > 0 ? '#D92D20' : '#1D4ED8', '전체 지출은 지난달보다 <b>' + man(Math.abs(totalDiff)) + '원</b> ' + (totalDiff > 0 ? '많아요' : '적어요')]);
    }
    if (m.income > 0 && !running) {
      var yr = ym.slice(0, 4), yi = 0, ye = 0;
      monthsOfYear(yr).forEach(function (k) { var x = monthData(k); if (x) { yi += x.income; ye += x.expense; } });
      var sr = (m.income - m.expense) / m.income, ysr = yi ? (yi - ye) / yi : 0;
      ins.push(['#2563EB', '저축률 <b>' + pct(sr) + '</b>, 올해 평균 ' + pct(ysr) + (Math.abs(sr - ysr) < 0.01 ? '와 비슷해요' : (sr > ysr ? '보다 높아요' : '보다 낮아요'))]);
    }
    var st = d.settle;
    if (st && st.people && st.people.length) {
      var tot = st.people.filter(function (p) { return p.name === '합계'; })[0];
      if (tot) ins.push(['#6B7280', ymLabel(st.month) + ' 정산: 추가저축 <b>' + man(tot.toSave) + '</b>']);
    }

    return top('뿡이네 한눈에') +
      '<section class="card hero"><i class="tail" aria-hidden="true"></i><div class="row"><span class="label">순자산</span>' +
      (mom != null ? '<span class="muted ' + (mom >= 0 ? 'up' : 'down') + '" style="font-weight:500">' + (nwLabels[lastIdx] ? esc(nwLabels[lastIdx]) + ' ' : '') + '전월보다 ' + manSigned(mom) + '</span>' : '') + '</div>' +
      '<div class="big">' + man(net, true) + '</div>' +
      lineChart(nwSeries, nwLabels, { h: 70, aria: (WM.recent ? '최근 12개월' : '올해') + ' 월말 순자산 추이', axisLabels: WM.axisLabels, axis: function () { return ''; } }) +
      '<a href="#wealth" class="muted" style="text-decoration:none">총자산 ' + man(kpi['총자산'] ? kpi['총자산'].value : 0) + ' · 부채 ' + man(kpi['부채'] ? kpi['부채'].value : 0) + ' ›</a></section>' +

      '<section class="card"><div class="row"><h2>' + esc(yLabel) + ' 수입·지출</h2><a href="#flow" class="muted" style="text-decoration:none">자세히 ›</a></div>' +
      '<div class="grid2">' +
      stat('수입', man(Y.income), 'inc') + stat('지출', man(Y.expense), 'exp') + stat(Y.fromSavings ? '저축·투자 (순)' : '저축·투자', man(save), '') + stat('저축률', Y.income ? pct(save / Y.income) : '-', '') +
      '</div><div class="bar" aria-hidden="true"><span style="width:' + pct(pe, 1) + ';background:#EA7A2C"></span><span style="width:' + pct(ps, 1) + ';background:#6B7280"></span></div>' +
      '<div class="legend"><span><i class="sw" style="background:#EA7A2C"></i>지출 ' + pct(pe) + '</span><span><i class="sw" style="background:#6B7280"></i>저축·투자 ' + pct(ps) + '</span><span class="muted">수입 대비</span></div>' +
      (Y.fromSavings ? '<div class="note">저축·투자 ' + man(Y.saving + Y.invest) + '에서, 모아 둔 계좌에서 바로 꺼내 쓴 지출 ' + man(Y.fromSavings) + '을 뺐어요.</div>' : '') +
      '<div class="row muted divider" style="flex-wrap:wrap"><span>월평균 수입 ' + man(Y.n ? Y.income / Y.n : 0) + ' · 지출 ' + man(Y.n ? Y.expense / Y.n : 0) + '</span>' +
      (yoy != null ? '<span class="' + (yoy > 0 ? 'up' : yoy < 0 ? 'down' : '') + '">지출 작년 같은 기간보다 ' + manSigned(yoy) + '</span>' : '') + '</div></section>' +

      budHomeCard(ym) +
      (ins.length ? '<section class="card"><h2>' + Number(ym.slice(5)) + '월에 눈에 띄는 것</h2>' + ins.map(function (x) { return '<div class="insight"><span class="dot" style="background:' + x[0] + '"></span><span>' + x[1] + '</span></div>'; }).join('') + '</section>' : '') +
      catCard;
  }
  // 기다릴 때(뜬 눈)와 비었을 때(감은 눈) 보여 주는 돼지집
  function pigCard(title, text, sleep) {
    return '<section class="card pigcard' + (sleep ? ' sleep' : '') + '"' + (sleep ? '' : ' role="status"') + '><b>' + esc(title) + '</b><span>' + esc(text) + '</span>' + (sleep ? '' : '<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>') + '</section>';
  }
  // '그 밖' 줄: 누르면 안에 든 대분류를 펼치고 접음
  function otherToggle(key, html) {
    return '<button class="other-tog" data-act="other" data-k="' + key + '" aria-expanded="' + !!state.openOther[key] + '">' + html + '</button>';
  }

  /* ---------- 월 예산 (시트 설정 탭의 분류별 월 예산. 모든 달에 같은 예산) ---------- */
  // 부부 합산 지출로 계산. 예산이 없거나 옛 스크립트면 null
  function budgetOf(ym) {
    var list = (state.data.budgets || []).filter(function (b) { return b.budget > 0; });
    if (!list.length) return null;
    var m = monthData(ym) || {}, e = m.expenseByCat || {}, B = { rows: [], total: 0, used: m.expense || 0, other: m.expense || 0, asOf: '' };
    list.forEach(function (b) { var u = e[b.name] || 0; B.total += b.budget; B.other -= u; B.rows.push({ name: b.name, budget: b.budget, used: u, left: b.budget - u }); });
    B.left = B.total - B.used;
    B.rows.sort(function (a, b) { return b.used / b.budget - a.used / a.budget; });
    B.over = B.rows.filter(function (r) { return r.left < 0; });
    var last = state.data.ledger.lastDate || '';
    if (last.slice(0, 7) === ym) B.asOf = Number(last.slice(5, 7)) + '월 ' + Number(last.slice(8)) + '일까지 기록 기준';
    return B;
  }
  function budLeft(n) { return n < 0 ? '<b class="up">' + man(-n) + ' 넘음</b>' : '<b>' + man(n) + ' 남음</b>'; }
  function budBar(used, budget) { return '<span class="track bud' + (used > budget ? ' over' : '') + '" aria-hidden="true"><i style="width:' + pct(Math.max(0, Math.min(1, used / budget)), 1) + '"></i></span>'; }
  function budTotal(B) {
    return '<div class="big bud-big">' + budLeft(B.left) + '</div>' + budBar(B.used, B.total) +
      '<div class="row muted"><span>예산 ' + man(B.total) + ' 중 ' + man(B.used) + ' 씀 (' + pct(B.used / B.total) + ')</span><span>' + esc(B.asOf) + '</span></div>';
  }
  function budRow(r) {
    return '<div class="budrow"><div class="row"><span>' + esc(r.name) + '</span>' + budLeft(r.left) + '</div>' + budBar(r.used, r.budget) + '<div class="tiny">' + man(r.budget) + ' 중 ' + man(r.used) + '</div></div>';
  }
  function budOther(B) { return B.other > 0 ? '<div class="note">예산을 정하지 않은 분류에서 쓴 ' + man(B.other) + '도 쓴 돈에 들어 있어요.</div>' : ''; }
  // 휴대폰 홈: 한 달 전체와 넘은 분류만
  function budHomeCard(ym) {
    var B = budgetOf(ym); if (!B) return '';
    return '<section class="card"><div class="row"><h2>' + Number(ym.slice(5)) + '월 예산</h2><a href="#flow" class="muted" style="text-decoration:none">분류별로 보기 ›</a></div>' + budTotal(B) +
      (B.over.length ? '<div class="note">넘은 분류: ' + B.over.map(function (r) { return esc(r.name) + ' <b class="up">' + man(-r.left) + '</b>'; }).join(' · ') + '</div>' : '') + '</section>';
  }
  // 휴대폰 수입·소비: 많이 쓴 순서로 5개, 나머지는 펼쳐 보기
  function budFlowCard(ym) {
    var B = budgetOf(ym); if (!B) return '';
    var n = Math.max(5, B.over.length), rest = B.rows.slice(n), open = state.openOther.budget;
    return '<section class="card"><div class="row"><h2>' + Number(ym.slice(5)) + '월 예산</h2><span class="muted">두 사람 합계</span></div>' + budTotal(B) +
      '<div>' + B.rows.slice(0, n).map(budRow).join('') + (rest.length ? (open ? rest.map(budRow).join('') : '') + otherToggle('budget', '<div class="budmore">' + (open ? '접기 ▴' : '나머지 ' + rest.length + '개 보기 ▾') + '</div>') : '') + '</div>' + budOther(B) + '</section>';
  }
  function stat(label, v, cls, small) { return '<div class="stat"><div class="label">' + esc(label) + '</div><div class="v ' + (small ? 'sm ' : '') + cls + '">' + v + '</div></div>'; }

  /* ---------- 수입·소비 ---------- */
  function viewFlow() {
    var d = state.data;
    var ym = state.month || d.ledger.latestMonth;
    var yr = ym.slice(0, 4);
    var months = monthsOfYear(yr);
    var inc = months.map(function (k) { return pick(monthData(k), 'income'); });
    var exp = months.map(function (k) { return pick(monthData(k), 'expense'); });
    var yi = inc.reduce(function (a, b) { return a + b; }, 0), ye = exp.reduce(function (a, b) { return a + b; }, 0);
    var m = monthData(ym);
    var mi = pick(m, 'income'), me = pick(m, 'expense');
    var sr = mi ? (mi - me) / mi : null;

    var years = availableMonths().map(function (k) { return k.slice(0, 4); }).filter(function (y, i, a) { return a.indexOf(y) === i; });
    var opts = years.map(function (y) { return '<option value="' + y + '"' + (y === yr ? ' selected' : '') + '>' + y + '년</option>'; }).join('');
    var whos = ['함께'].concat(whoList());
    var chips = '<div class="chips"><label class="sr" style="position:absolute;left:-9999px" for="msel">연도 선택</label><select id="msel" class="chip" data-act="year">' + opts + '</select>' +
      whos.map(function (w) { return '<button class="chip" data-act="who" data-who="' + esc(w) + '" aria-pressed="' + (state.who === w) + '">' + esc(w) + '</button>'; }).join('') + '</div>';

    var incCats = sortedCats(pickCats(m, 'income'));
    var incBlock = incCats.map(function (c) { return '<div class="row" style="font-size:13px;min-height:24px;align-items:center"><span>' + esc(c.name) + '</span><span style="font-weight:500">' + won(c.v) + '</span></div>'; }).join('');
    var whoSplit = '';
    if (state.who === '함께' && m) {
      var ws = sortedCats(m.incomeByWho || {});
      var wt = ws.reduce(function (s, x) { return s + x.v; }, 0) || 1;
      whoSplit = '<div class="muted" style="margin-top:4px">사람별</div><div class="split">' + ws.map(function (x, i) {
        return '<span style="width:' + pct(x.v / wt, 1) + ';background:' + BLUES[i % BLUES.length] + ';color:' + (i === 0 ? '#FFFFFF' : '#1F2328') + '">' + esc(x.name) + ' ' + man(x.v) + '</span>';
      }).join('') + '</div>';
    }

    var expCats = sortedCats(pickCats(m, 'expense'), 7);
    var et = expCats.reduce(function (s, x) { return s + x.v; }, 0) || 1;
    var stack = expCats.map(function (c, i) { return '<span style="width:' + pct(c.v / et, 2) + ';background:' + ORANGES[Math.min(i, ORANGES.length - 1)] + '"></span>'; }).join('');
    var rows = expCats.map(function (c, i) {
      var col = ORANGES[Math.min(i, ORANGES.length - 1)];
      var row = function (x, sub) {
        return '<div class="catrow' + (sub ? ' sub' : '') + '"><span class="sq" style="background:' + (sub ? 'transparent' : col) + '"></span><span>' + esc(x.name) + '</span><span class="pct">' + pct(x.v / et) + '</span><span class="amt">' + won(x.v) + '</span></div>';
      };
      if (!c.rest) return row(c);
      return otherToggle('flow', row({ name: c.name + ' ' + (state.openOther.flow ? '▴' : '▾'), v: c.v })) +
        (state.openOther.flow ? c.rest.map(function (x) { return row(x, true); }).join('') : '');
    }).join('');
    var pm = monthData(prevYm(ym));

    return top('수입·소비') + chips +
      '<section class="card"><div class="row"><h2>월별 수입과 지출</h2><span class="muted">' + yr + '년' + (state.who !== '함께' ? ' · ' + esc(state.who) : '') + '</span></div>' +
      '<div class="legend" style="font-size:12px"><span><i class="sw" style="background:#16A34A"></i>수입</span><span><i class="sw" style="background:#EA7A2C"></i>지출</span></div>' +
      barPair(months, inc, exp, ym, yr + '년 월별 수입과 지출') +
      '<div class="note" style="margin-top:-4px">막대를 누르면 그 달 내역이 아래에 나와요. <b style="color:#1F2328">선택 월: ' + Number(ym.slice(5)) + '월</b></div>' +
      '<div class="grid3 divider">' + stat(yr + '년 수입', man(yi), '', true) + stat(yr + '년 지출', man(ye), '', true) + stat(Number(ym.slice(5)) + '월 저축률', sr == null ? '-' : pct(sr), '', true) + '</div></section>' +

      (!mi && !me ? pigCard(Number(ym.slice(5)) + '월 기록이 아직 없어요', '사용내역을 적으면 여기에 나와요', true) :
      '<section class="card"><div class="row"><h2>' + Number(ym.slice(5)) + '월 수입</h2><span class="inc" style="font-size:15px;font-weight:700">' + won(mi) + '</span></div>' +
      (incCats.length ? '<div class="muted">항목별</div>' + incBlock + whoSplit : '<p class="note">이 달 수입 기록이 없어요.</p>') + '</section>' +

      budFlowCard(ym) +
      '<section class="card" style="gap:8px"><div class="row"><h2>' + Number(ym.slice(5)) + '월 지출</h2><span class="exp" style="font-size:15px;font-weight:700">' + won(me) + '</span></div>' +
      (expCats.length ? '<div class="bar" style="height:12px;margin:4px 0" aria-hidden="true">' + stack + '</div>' + rows : '<p class="note">이 달 지출 기록이 없어요.</p>') +
      (pm ? '<div class="row muted divider"><span>지난달 ' + man(pick(pm, 'expense')) + '</span><span>' + (me - pick(pm, 'expense') >= 0 ? '+' : '−') + man(Math.abs(me - pick(pm, 'expense'))) + '</span></div>' : '') +
      '</section>');
  }

  /* ---------- 자산 ---------- */
  function viewWealth() {
    var d = state.data, A = d.assets, kpi = A.kpi || {};
    var net = kpi['순자산'] ? kpi['순자산'].value : 0;
    var chart, sub = '', netLabel = '순자산', chipsHtml = '';
    if (state.wealthView === 'year' && A.yearly && A.yearly.length) {
      var ys = yearlySeries(A), ylab = A.yearly.map(function (y) { return y.year.replace('년', ''); });
      var WY = ys ? wealthSel(ys) : { all: true, series: A.yearly.map(function (y) { return y.net; }), title: '순자산', chips: '' };
      var sy = WY.series;
      chart = lineChart(sy, ylab, { aria: '연도별 ' + WY.title + ' 추이' });
      var yi = sy.length - 1;
      if (!WY.all && yi >= 0 && sy[yi] != null) net = sy[yi];
      if (yi > 0 && sy[yi - 1] != null) sub = '전년 대비 ' + manSigned(sy[yi] - sy[yi - 1]) + (sy[yi - 1] ? ' (' + pct((sy[yi] - sy[yi - 1]) / Math.abs(sy[yi - 1]), 1) + ')' : '');
      netLabel = WY.title;
      var why = '';
      if (!WY.chips) {
        if (A.yearlyGroupsError) why = '연도별 자산별 계산 중 오류: ' + A.yearlyGroupsError;
        else if (!A.yearly.some(function (y) { return y.groups; })) why = '연도별 자산별 보기는 대시보드 스크립트를 새 버전으로 바꾸면 나와요.';
        else why = '연도별 자산별 합이 시트 총자산과 맞지 않아 전체만 보여요 (' + A.yearly.map(function (y) { var t = 0; for (var k in y.groups || {}) t += y.groups[k]; return y.year + ' 차이 ' + won(t - y.total); }).join(', ') + ')';
      }
      chipsHtml = WY.chips || (why ? '<div class="note">' + esc(why) + '</div>' : '');
    } else {
      var M = wealthMonths(A), W = wealthSel(M.series);
      var s = W.series, span = M.recent ? '최근 12개월' : d.year + '년';
      chart = lineChart(s, M.labels, { aria: span + ' 월말 ' + W.title + ' 추이', axisLabels: M.axisLabels });
      if (W.all) {
        if (kpi['순자산'] && kpi['순자산'].note) sub = kpi['순자산'].note;
      } else {
        var li = -1; s.forEach(function (v, i) { if (v != null) li = i; });
        if (li >= 0) {
          net = s[li];
          var b0 = M.base >= 0 ? s[M.base] : null;
          if (b0 != null && li > M.base) sub = '전년말 대비 ' + manSigned(s[li] - b0) + (b0 ? ' (' + pct((s[li] - b0) / Math.abs(b0), 1) + ')' : '');
        }
      }
      netLabel = W.title; chipsHtml = W.chips;
    }
    var groups = (A.groups || []).filter(function (g) { return ['총자산', '부채', '순자산'].indexOf(g.name) < 0 && g.now > 0; }).sort(function (a, b) { return b.now - a.now; });
    var total = kpi['총자산'] ? kpi['총자산'].value : groups.reduce(function (s, g) { return s + g.now; }, 0);
    var GROUP_COL = { '부동산': '#BDB3A2', '연금': '#8A84B8', '투자': '#5E929B', '현금/예적금': '#CFAE76', '단기자산': '#A3AEBC' }, greys = ['#C99AAF', '#8FA383', '#C4A08A', '#8C96AD', '#B5B5B5'];
    var gc = function (g, i) { return GROUP_COL[g.name] || greys[i % greys.length]; };
    var comp = '<div class="bar" style="height:12px;margin:4px 0" aria-hidden="true">' + groups.map(function (g, i) { return '<span style="width:' + pct(g.now / (total || 1), 2) + ';background:' + gc(g, i) + '"></span>'; }).join('') + '</div>' +
      groups.map(function (g, i) { return '<div class="catrow" style="grid-template-columns:12px 1fr 44px auto"><span class="sq" style="background:' + gc(g, i) + '"></span><span>' + esc(g.name) + '</span><span class="pct">' + pct(g.now / (total || 1)) + '</span><span class="amt">' + man(g.now) + '</span></div>'; }).join('');
    var debtTotal = kpi['부채'] ? kpi['부채'].value : (d.debts ? d.debts.total : 0);

    var sav = (d.savings || []).map(savingItem).join('');
    var inv = (d.invest.accounts || []).map(function (a) { return item(a.name, [a.owner, a.rate != null ? '수익률 ' + (a.rate >= 0 ? '+' : '') + pct(a.rate, 1) : '', a.asOf ? a.asOf.slice(5).replace('-', '/') + ' 평가' : ''].filter(Boolean).join(' · '), won(a.value)); }).join('');
    var ik = d.invest.kpi || {};
    var debts = (d.debts.items || []).map(function (x) { return item(x.name, [x.owner, x.kind].filter(Boolean).join(' · '), won(x.balance != null ? x.balance : x.principal)); }).join('');

    return top('자산') +
      '<section class="card" style="gap:8px"><div class="row" style="align-items:center"><span class="label">' + esc(netLabel) + '</span><div class="seg" role="group" aria-label="보기 단위">' +
      '<button data-act="wview" data-v="month" aria-pressed="' + (state.wealthView === 'month') + '">월별</button><button data-act="wview" data-v="year" aria-pressed="' + (state.wealthView === 'year') + '">연도별</button></div></div>' +
      chipsHtml + '<div class="big">' + man(net, true) + '</div>' + (sub ? '<div class="muted ' + (/[−-]/.test(sub.split('대비 ')[1] || '') ? 'down' : 'up') + '">' + esc(sub) + '</div>' : '') + chart + '</section>' +
      '<section class="card" style="gap:8px"><div class="row"><h2>자산 구성</h2><span class="muted">총자산 ' + man(total) + '</span></div>' + comp +
      '<div class="catrow divider" style="grid-template-columns:12px 1fr auto"><span class="sq" style="border:1.5px solid #1D4ED8"></span><span>부채</span><span class="amt debt-c">−' + man(debtTotal) + '</span></div></section>' +
      (ik.value ? '<section class="card" style="gap:8px"><div class="row" style="align-items:center"><h2>투자·연금</h2><a class="folio-link" href="' + FOLIO + '">폴리오에서 보기</a></div>' +
        '<div class="row"><b>' + won(ik.value) + '</b><span class="' + (ik.gain < 0 ? 'down' : 'up') + '">' + manSigned(ik.gain) + (typeof ik.rate === 'number' ? ' (' + pct(ik.rate, 1) + ')' : '') + '</span></div>' +
        (inv ? '<div class="divider"><div class="list">' + inv + '</div></div>' : '') + '</section>' : '') +
      (sav ? '<section class="card" style="gap:0"><h2 style="margin-bottom:4px">예·적금</h2><div class="savs">' + sav + '</div></section>' : '') +
      (debts ? '<section class="card" style="gap:0"><div class="row" style="margin-bottom:4px"><h2>부채</h2><span class="muted">' + man(debtTotal) + '</span></div><div class="list">' + debts + '</div></section>' : '');
  }
  // 자산 탭: 자산 구분별로 켜고 끄는 칩 (시트 '월별 자산 성장'의 구분 줄을 그대로 씀)
  var LS_WSEL = 'dash.wsel.v1';
  var WSKIP = ['총자산', '부채', '순자산', '순자산 전월 대비', '수입', '지출', '저축/투자 납입'];
  // 연도별 표 + 스크립트가 계산한 연도별 자산 구분 금액 → 월별과 같은 모양의 series
  function yearlySeries(A) {
    var Ys = A.yearly || [];
    if (!Ys.length || !Ys.every(function (y) { return y.groups; })) return null;
    // 구분별 합이 시트 총자산과 맞을 때만 씀 (만 원 넘게 어긋나면 전체만 보여 줌)
    if (!Ys.every(function (y) { var t = 0; for (var k in y.groups) t += y.groups[k]; return Math.abs(t - y.total) < 10000; })) return null;
    var order = Object.keys((A.monthly && A.monthly.series) || {}).filter(function (k) { return WSKIP.indexOf(k) < 0; });
    Ys.forEach(function (y) { Object.keys(y.groups).forEach(function (k) { if (order.indexOf(k) < 0) order.push(k); }); });
    var ser = {};
    order.forEach(function (k) { ser[k] = Ys.map(function (y) { return y.groups[k] || 0; }); });
    ser['부채'] = Ys.map(function (y) { return y.debt; });
    ser['순자산'] = Ys.map(function (y) { return y.net; });
    return ser;
  }
  function wealthSel(ser) {
    ser = ser || {};
    var cats = Object.keys(ser).filter(function (k) { return WSKIP.indexOf(k) < 0 && ser[k].some(function (v) { return v; }); });
    var hasDebt = !!(ser['부채'] && ser['부채'].some(function (v) { return v; }));
    var allKeys = cats.concat(hasDebt ? ['부채'] : []);
    if (!cats.length) return { all: true, series: ser['순자산'] || [], title: '순자산', chips: '' };
    var sel = state.wsel || load(LS_WSEL);
    // 시트에 새 자산 구분이 생기면(예: 연금 분리) 처음엔 켜진 상태로
    var known = load(LS_WSEL + '.known');
    if (sel && known) allKeys.forEach(function (k) { if (known.indexOf(k) < 0 && sel.indexOf(k) < 0) sel = sel.concat([k]); });
    else if (sel && !known) allKeys.forEach(function (k) { if (['단기자산', '현금/예적금', '투자', '부동산', '부채'].indexOf(k) < 0 && sel.indexOf(k) < 0) sel = sel.concat([k]); });
    save(LS_WSEL + '.known', allKeys);
    sel = (sel || allKeys).filter(function (k) { return allKeys.indexOf(k) >= 0; });
    if (!sel.some(function (k) { return k !== '부채'; })) sel = allKeys.slice();
    state.wsel = sel;
    var on = function (k) { return sel.indexOf(k) >= 0; };
    var all = allKeys.every(on);
    var n = (ser['순자산'] || ser['총자산'] || []).length;
    var series = [];
    for (var i = 0; i < n; i++) {
      var has = false, t = 0;
      cats.forEach(function (k) { if (on(k) && ser[k][i] != null) { has = true; t += ser[k][i]; } });
      if (on('부채') && ser['부채'] && ser['부채'][i] != null) t -= ser['부채'][i];
      series.push(has ? t : null);
    }
    var picked = cats.filter(on);
    var title = all ? '순자산' : picked.length === 1 && !on('부채') ? picked[0] :
      (cats.length - picked.length === 1 && cats.indexOf('부동산') >= 0 && !on('부동산') ? '부동산 뺀 ' + (on('부채') ? '순자산' : '자산') : '고른 자산' + (on('부채') ? ' − 부채' : ''));
    var presets = [['전체', allKeys]];
    if (cats.indexOf('부동산') >= 0) presets.push(['부동산 제외', allKeys.filter(function (k) { return k !== '부동산'; })]);
    if (cats.indexOf('투자') >= 0) presets.push(['투자만', ['투자']]);
    if (cats.indexOf('연금') >= 0) presets.push(['연금만', ['연금']]);
    var same = function (a) { return a.length === sel.length && a.every(on); };
    var chips = '<div class="chips" role="group" aria-label="자주 쓰는 보기">' + presets.map(function (p) {
      return '<button class="chip sm" data-act="wpreset" data-keys="' + esc(p[1].join('|')) + '" aria-pressed="' + same(p[1]) + '">' + esc(p[0]) + '</button>'; }).join('') + '</div>' +
      '<div class="chips" role="group" aria-label="자산 구분 켜고 끄기">' + allKeys.map(function (k) {
      return '<button class="chip sm tog" data-act="wtoggle" data-k="' + esc(k) + '" aria-pressed="' + on(k) + '">' + (on(k) ? '✓ ' : '') + esc(k) + '</button>'; }).join('') + '</div>';
    return { all: all, series: series, title: title, chips: chips };
  }
  function setWsel(a) { state.wsel = a; save(LS_WSEL, a); render(); }

  // 예·적금 한 줄 (폰·PC 같이 씀): 잔액, 목표까지 몇 %, 시작 ~ 만기, 월 납입액
  function savingItem(x) {
    var ymd = function (s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s.replace(/-/g, '.') : ''; };
    var p = x.target > 0 ? pct(Math.max(0, Math.min(1, x.balance / x.target))) : '';
    var from = ymd(x.from), to = ymd(x.to);
    var term = from && to ? from + ' ~ ' + to : from ? from + ' 시작' : to ? to + ' 만기' : '';
    var sub = [x.owner, x.kind, x.rate ? '금리 ' + pct(x.rate, 2) : ''].filter(Boolean).join(' · ');
    return '<div class="due"><div class="row"><span>' + esc(x.name) + ' <span class="tiny">' + esc(sub) + '</span></span><b>' + man(x.balance) + '</b></div>' +
      (p ? '<div class="progress"><span style="width:' + p + '"></span></div><div class="tiny">목표 ' + man(x.target) + '까지 ' + p + '</div>' : '') +
      (term || x.monthly > 0 ? '<div class="row tiny sav-term"><span>' + term + '</span>' + (x.monthly > 0 ? '<span>월 ' + won(x.monthly) + '원 납입</span>' : '') + '</div>' : '') + '</div>';
  }
  function item(name, sub, amt) {
    return '<div class="item"><div class="name"><div>' + esc(name) + '</div>' + (sub ? '<div class="s">' + esc(sub) + '</div>' : '') + '</div><span class="amt">' + amt + '</span></div>';
  }

  /* ---------- 정산·회비 ---------- */
  // 누르면 숫자만 복사되는 금액 (은행 앱 금액 칸에 붙여넣기용)
  function copyAmt(n, html, label, cls) {
    var v = Math.round(Math.abs(n));
    return '<button type="button" class="copyamt' + (cls ? ' ' + cls : '') + '" data-act="copy" data-v="' + v + '" aria-label="' + esc(label) + ' ' + comma(v) + '원 복사">' + html + ICON_COPY + '</button>';
  }
  // 설명 문장 속 '100,000원' 같은 금액도 눌러서 복사
  // 시트 문장의 '추가저축(계좌 이름)으로'는 헷갈려서 '추가저축계좌로'로 보여 줌
  function settleText(st) {
    return esc(String(st.summary || '').replace(/추가저축\s*\([^)]*\)으?로/g, '추가저축계좌로')).replace(/(^|[^\d,.\-−])(\d[\d,]*)원/g, function (m, pre, d) {
      var n = Number(d.replace(/,/g, ''));
      return n > 0 ? pre + copyAmt(n, d + '원', '금액', 'inline') : m;
    });
  }
  // 달별 정산금 { 'yyyy-MM': { surplus: { 이름: 금액 }, sent } }. 예전 스크립트는 조회 연도 표만 보내 줘요
  function settleHistory() {
    var st = state.data.settle || {}, out = {};
    if (st.history) return st.history;
    var ser = (st.monthly && st.monthly.series) || {}, sent = ser['실제 보낸 추가저축'] || [];
    Object.keys(ser).forEach(function (k) {
      var m = k.match(/^(.+) 잉여금$/); if (!m) return;
      ser[k].forEach(function (v, i) {
        if (v == null) return;
        var ym = state.data.year + '-' + ('0' + (i + 1)).slice(-2);
        (out[ym] = out[ym] || { surplus: {}, sent: sent[i] || 0 }).surplus[m[1]] = v;
      });
    });
    Object.keys(out).forEach(function (ym) { var h = out[ym]; if (!h.sent && !Object.keys(h.surplus).some(function (p) { return h.surplus[p]; })) delete out[ym]; });
    return out;
  }
  function pastSettleCard() {
    var st = state.data.settle || {}, hist = settleHistory(), yms = Object.keys(hist).sort().reverse();
    if (!yms.length) return '';
    var ym = state.pastYm;
    if (!hist[ym]) ym = yms.filter(function (k) { return k < st.month; })[0] || yms[0];
    var y = ym.slice(0, 4), h = hist[ym];
    var years = yms.map(function (k) { return k.slice(0, 4); }).filter(function (v, i, a) { return a.indexOf(v) === i; });
    var opt = function (v, label, on) { return '<option value="' + esc(v) + '"' + (on ? ' selected' : '') + '>' + esc(label) + '</option>'; };
    var names = Object.keys(h.surplus), neg = 0, pos = 0;
    names.forEach(function (p) { var v = h.surplus[p]; if (v < 0) neg -= v; else pos += v; });
    // 모자란 쪽은 다른 쪽 잉여금으로 채우고 남은 돈만 보내요 (시트 정산 탭과 같은 규칙)
    var total = pos - neg, cards = names.map(function (p) {
      var v = h.surplus[p], send = v > 0 ? Math.max(0, v - neg) : 0, fill = Math.min(neg, pos);
      return '<div class="person"><div style="font-size:13px;font-weight:700">' + esc(p) + '</div><div style="font-size:18px;font-weight:700;margin:2px 0">' + won(send) + '</div>' +
        (neg && fill ? line(v < 0 ? '채워 받은 돈' : '채워 준 돈', won(fill)) : '') + '</div>';
    }).join('');
    return '<section class="card" style="gap:12px"><div class="row"><h2>지난 정산금</h2><div style="display:flex;gap:6px">' +
      '<select class="chip" data-act="pastyear" aria-label="지난 정산 연도">' + years.map(function (v) { return opt(v, v + '년', v === y); }).join('') + '</select>' +
      '<select class="chip" data-act="pastmonth" aria-label="지난 정산 달">' + yms.filter(function (k) { return k.slice(0, 4) === y; }).map(function (k) { return opt(k, Number(k.slice(5)) + '월', k === ym); }).join('') + '</select></div></div>' +
      '<div class="grid2" style="gap:8px">' + cards + '</div>' +
      '<div class="dark"><span class="label" style="font-size:13px">추가저축 합계</span><span style="font-size:20px;font-weight:700">' + won(Math.max(0, total)) + '원</span></div>' +
      (total < 0 ? '<p class="note" style="margin:0">둘 합쳐 ' + won(-total) + '원 부족했어요.</p>' : '') +
      '<div class="row muted"><span>실제 보낸 추가저축</span><span style="font-weight:700;color:#1F2328">' + won(h.sent) + '원</span></div>' +
      (st.history ? '' : '<p class="note" style="margin:0">다른 연도는 시트의 대시보드 스크립트를 새로 바꾸면 보여요.</p>') + '</section>';
  }
  // 시트의 '이자' 회비는 통장을 만든 뒤 쌓인 이자라 화면에서만 '누적 이자'로 보여 줌 (시트 이름은 가계부 기록의 연결 칸과 이자 계산이 쓰므로 그대로)
  function dueName(n) { return n === '이자' ? '누적 이자' : n; }
  function viewSplit() {
    var d = state.data, st = d.settle || {}, du = d.dues || {};
    var people = (st.people || []).filter(function (p) { return p.name !== '합계'; });
    var tot = (st.people || []).filter(function (p) { return p.name === '합계'; })[0];
    var cards = people.map(function (p) {
      // 잉여금이 그대로 보낼 돈이면 큰 숫자를, 채워 주기 때문에 다르면 '보낼 돈' 줄을 눌러 복사
      var send = Math.round(p.toSave || 0), same = send > 0 && send === Math.round(p.surplus);
      return '<div class="person"><div style="font-size:13px;font-weight:700">' + esc(p.name) + '</div><div class="' + (p.surplus > 0 ? 'up' : p.surplus < 0 ? 'down' : '') + '" style="font-size:18px;font-weight:700;margin:2px 0 6px">' + (same ? copyAmt(send, signed(p.surplus), p.name + ' 보낼 돈') : signed(p.surplus)) + '</div>' +
        line('수입', won(p.income)) + line('지출', won(-p.expense)) + line('저축·투자', won(-p.saving)) + (p.debt ? line('부채상환', won(-p.debt)) : '') + line('회비', signed(p.dues)) +
        (p.cover ? line('채워 주기', p.cover < 0 ? copyAmt(p.cover, signed(p.cover), p.name + ' 채워 줄 돈') : signed(p.cover)) : '') +
        (send > 0 && !same ? line('보낼 돈', copyAmt(send, won(send), p.name + ' 보낼 돈')) : '') + '</div>';
    }).join('');
    var months = st.monthly ? st.monthly.series : {};
    var dues = (du.items || []).map(function (x) {
      var hasGoal = x.target > 0;
      return '<div style="display:flex;flex-direction:column;gap:6px;padding:10px 0;border-bottom:1px solid #F0F1F3">' +
        '<div class="row" style="font-size:14px"><span>' + esc(dueName(x.name)) + '</span><span style="font-weight:700">' + won(x.balance) + '</span></div>' +
        (hasGoal ? '<div class="progress"><span style="width:' + pct(Math.min(x.balance / x.target, 1), 1) + '"></span></div>' : '') +
        '<div class="row muted" style="font-size:11px"><span>' + (x.monthly ? '월 ' + won(x.monthly) + ' 적립' : '') + (x.yearOut ? ' · 올해 사용 ' + man(x.yearOut) : '') + '</span><span>' + (hasGoal ? '목표 ' + won(x.target) : (x.lastUsed ? '최근 사용 ' + esc(x.lastUsed.slice(5).replace('-', '/')) : '')) + '</span></div></div>';
    }).join('');
    var surplusRows = '';
    if (st.monthly) {
      var lbl = st.monthly.labels;
      var keys = Object.keys(months).filter(function (k) { return k.indexOf('잉여금') >= 0 || k.indexOf('추가저축') >= 0; });
      var key = keys.filter(function (k) { return k.indexOf('실제 보낸') === 0; })[0] || keys.filter(function (k) { return k.indexOf('보낼 추가저축') === 0; })[0];
      if (key) {
        var vals = months[key].map(function (v) { return v == null ? null : v; });
        var sum = vals.reduce(function (s, v) { return s + (v || 0); }, 0);
        surplusRows = '<div class="row muted divider"><span>올해 ' + esc(key.replace(/\s*\(.*\)/, '')) + '</span><span style="font-weight:700;color:#1F2328">' + man(sum) + '</span></div>';
      }
    }
    var sumHtml = settleText(st);
    return top('정산·회비') +
      '<section class="card" style="gap:12px"><div class="row"><h2>' + (st.month ? esc(ymLabel(st.month)) + ' 정산' : '정산') + '</h2><span class="muted">시트 정산 탭 기준</span></div>' +
      (cards ? '<div class="grid2" style="gap:8px">' + cards + '</div>' : '<p class="note">정산 결과가 없어요.</p>') +
      (tot ? '<div class="dark"><span class="label" style="font-size:13px">추가저축계좌로' + (st.target ? '<br><span style="font-size:11px">' + esc(st.target) + '</span>' : '') + '</span><span style="font-size:20px;font-weight:700">' + (tot.toSave > 0 ? copyAmt(tot.toSave, won(tot.toSave) + '원', '추가저축 합계') : won(tot.toSave) + '원') + '</span></div>' : '') +
      (st.summary ? '<p class="note" style="margin:0">' + sumHtml + '</p>' : '') + (/data-act="copy"/.test(cards + sumHtml) ? '<p class="note" style="margin:0">금액을 누르면 숫자만 복사돼요.</p>' : '') + surplusRows + '</section>' + pastSettleCard() +
      '<section class="card" style="gap:0;padding-bottom:4px"><div class="row"><h2>회비 잔액</h2><span class="muted">합계 ' + won(du.total || 0) + '</span></div>' + (dues || '<p class="note">회비가 없어요.</p>') + '</section>';
  }
  function line(a, b) { return '<div class="line"><span>' + esc(a) + '</span><span>' + b + '</span></div>'; }

  /* ---------- 처음 연결 ---------- */
  function viewSetup() {
    var c = state.conf || {};
    return '<div class="top"><h1>처음 연결하기</h1></div>' +
      '<section class="card"><p class="note" style="margin:0">구글 시트에 붙인 대시보드 스크립트 주소와 접속 키를 넣어 주세요. 이 휴대폰에만 저장돼요. 설치 안내에 있는 연결 링크로 열었다면 자동으로 채워져요.</p>' +
      '<label class="field">스크립트 주소 (https://script.google.com/…/exec)<input id="f-url" type="url" inputmode="url" autocomplete="off" value="' + esc(c.url || '') + '"></label>' +
      '<label class="field">접속 키<input id="f-key" type="password" autocomplete="off" value="' + esc(c.key || '') + '"></label>' +
      (setupError ? '<div class="banner" role="alert">' + esc(setupError) + '</div>' : '') +
      '<button class="btn" data-act="save">연결하기</button>' +
      (state.conf ? '<button class="btn ghost" data-act="cancel">돌아가기</button>' : '') +
      (state.data ? '<button class="btn ghost" data-act="forget">이 휴대폰에서 연결 지우기</button>' : '') + '</section>' +
      (state.conf && window.Admin && Admin.wide() ? Admin.keyCard() : '');
  }

  /* ---------- 그리기 ---------- */
  var route = 'home', setupOpen = false, setupError = '';
  var side = document.getElementById('side');
  // 다시 그리면 표가 새로 만들어져 표 안 스크롤이 맨 위로 가므로, 같은 목록이면 보던 자리로 돌려놓음
  var admKey = '';
  function drawAdmin() {
    var q = '.tbl-wrap', key = route + '#' + Admin.listKey(route);
    var pos = key === admKey ? Array.prototype.map.call(app.querySelectorAll(q), function (w) { return [w.scrollTop, w.scrollLeft]; }) : [];
    app.innerHTML = Admin.view(route);
    admKey = key;
    Array.prototype.forEach.call(app.querySelectorAll(q), function (w, i) {
      if (pos[i]) { w.scrollTop = pos[i][0]; w.scrollLeft = pos[i][1]; }
    });
  }
  function render() {
    var r = (location.hash || '#home').slice(1);
    var pc = !!(window.Admin && Admin.wide() && state.conf);       // 넓은 화면: 왼쪽 메뉴 + PC 대시보드
    var admRoute = !!(window.Admin && Admin.on()) && Admin.routes.indexOf(r) >= 0;
    route = admRoute || ['home', 'add', 'flow', 'wealth', 'split'].indexOf(r) >= 0 ? r : 'home';
    var pcRoute = pc && !admRoute && !setupOpen && window.PC && PC.routes.indexOf(route) >= 0 && !!state.data;
    document.body.classList.toggle('pc', pc);
    app.classList.toggle('wide', !!(admRoute || pcRoute || (pc && route === 'add' && !setupOpen)));
    if (side) { side.hidden = !pc; if (pc) side.innerHTML = Admin.side(route); }
    if (!state.conf || setupOpen) { tabs.hidden = true; app.innerHTML = viewSetup(); return; }
    if (admRoute) { tabs.hidden = true; drawAdmin(); return; }
    if (pcRoute) {
      var ae = document.activeElement, at = ae && ae.id === 'dues-total' ? ae.selectionStart : null;   // 통장 총액을 적는 중에 다시 그려도 그 칸에 머무름
      tabs.hidden = true; app.innerHTML = PC.view(route);
      var de = at != null && document.getElementById('dues-total');
      if (de) { de.focus({ preventScroll: true }); de.setSelectionRange(at, at); }
      return;
    }
    tabs.hidden = pc;
    Array.prototype.forEach.call(tabs.querySelectorAll('a'), function (a) {
      if (a.getAttribute('data-tab') === route) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    if (route === 'add') { Entry.show(); return; }
    if (!state.data) { app.innerHTML = top('뿡이네 한눈에') + (state.error && !state.loading ? pigCard('숫자를 받지 못했어요', '위의 새로고침을 눌러 다시 받아 주세요', true) : pigCard('숫자를 불러오고 있어요', '시트에서 새 숫자를 받는 중이에요')); return; }
    if (!state.month) state.month = state.data.ledger.latestMonth;
    var html = route === 'flow' ? viewFlow() : route === 'wealth' ? viewWealth() : route === 'split' ? viewSplit() : viewHome();
    app.innerHTML = html;
  }

  /* ---------- 금액 복사 ---------- */
  var toastEl = null, toastTimer = 0;
  function toast(msg) {
    if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'toast'; toastEl.setAttribute('role', 'status'); document.body.appendChild(toastEl); }
    toastEl.textContent = msg; toastEl.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { toastEl.classList.remove('on'); }, 1800);
  }
  function copyOld(v) { // 새 복사 기능이 없거나 막힌 브라우저용
    var i = document.createElement('input'), ok = false;
    i.value = v; i.readOnly = true; i.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
    document.body.appendChild(i); i.focus(); i.setSelectionRange(0, v.length);
    try { ok = document.execCommand('copy'); } catch (e) { /* 아래에서 안내 */ }
    i.remove(); return ok;
  }
  function copyText(v) {
    var done = function (ok) { toast(ok ? comma(Number(v)) + '원 복사했어요' : '복사하지 못했어요. 숫자를 길게 눌러 복사해 주세요'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(function () { done(true); }, function () { done(copyOld(v)); });
    else done(copyOld(v));
  }

  app.addEventListener('click', function (e) {
    var ta = e.target.closest('[data-adm]');
    if (ta && window.Admin && ta.tagName !== 'INPUT' && ta.tagName !== 'SELECT' && Admin.click(ta)) return;
    var t = e.target.closest('[data-act]');
    if (!t) return;
    var act = t.getAttribute('data-act');
    if (window.PC && PC.handle(act, t)) return;
    if (act === 'refresh') refresh(true);
    else if (act === 'copy') copyText(t.getAttribute('data-v'));
    else if (act === 'settings') { setupOpen = true; render(); }
    else if (act === 'cancel') { setupOpen = false; render(); }
    else if (act === 'other') { var ok = t.getAttribute('data-k'); state.openOther[ok] = !state.openOther[ok]; render(); }
    else if (act === 'wpreset') { setWsel(t.getAttribute('data-keys').split('|')); }
    else if (act === 'wtoggle') {
      var k = t.getAttribute('data-k'), cur = (state.wsel || []).slice(), ix = cur.indexOf(k);
      if (ix >= 0) cur.splice(ix, 1); else cur.push(k);
      if (!cur.some(function (x) { return x !== '부채'; })) return; // 자산을 하나는 남겨 둠
      setWsel(cur);
    }
    else if (act === 'pickm') { state.month = t.getAttribute('data-ym'); render(); }
    else if (act === 'who') { state.who = t.getAttribute('data-who'); render(); }
    else if (act === 'wview') { state.wealthView = t.getAttribute('data-v'); render(); }
    else if (act === 'forget') {
      if (Entry.waiting() && !window.confirm('아직 시트에 넣지 못한 내역 ' + Entry.waiting() + '건이 있어요. 지우면 사라져요. 그래도 지울까요?')) return;
      Entry.forget();
      localStorage.removeItem(LS_CONF); localStorage.removeItem(LS_DATA); if (window.Admin) Admin.forget();
      state.conf = null; state.data = null; setupOpen = false; render();
    } else if (act === 'save') {
      var url = document.getElementById('f-url').value.trim();
      var key = document.getElementById('f-key').value.trim();
      if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url) || !key) { setupError = '스크립트 주소(https://script.google.com/…/exec)와 접속 키를 확인해 주세요.'; render(); return; }
      setupError = '';
      if (state.conf && state.conf.url !== url) {
        if (Entry.waiting() && !window.confirm('아직 시트에 넣지 못한 내역 ' + Entry.waiting() + '건이 있어요. 다른 시트로 바꾸면 사라져요. 바꿀까요?')) return;
        Entry.forget();
      }
      if (window.Admin && (!state.conf || state.conf.url !== url)) Admin.forget();   // 다른 시트로 바꾸면 받아 둔 관리 내용은 버림
      state.conf = { url: url, key: key }; save(LS_CONF, state.conf); setupOpen = false; state.data = null; render(); refresh(true);
    }
  });
  // 꺾은선 그래프: 짚은 위치에 세로선 + 값 표시
  var tipChart = null;
  function tipShow(e) {
    var c = e.target.closest && e.target.closest('.lc');
    if (!c) { if (tipChart && e.type === 'pointerdown') tipHide(tipChart); return; }
    if (tipChart && tipChart !== c) tipHide(tipChart);
    tipChart = c;
    var pts = c._pts || (c._pts = JSON.parse(c.getAttribute('data-tip') || '[]'));
    if (!pts.length) return;
    var svg = c.querySelector('svg'), r = svg.getBoundingClientRect(), W = +c.getAttribute('data-w');
    var vx = (e.clientX - r.left) / r.width * W, best = pts[0];
    pts.forEach(function (p) { if (Math.abs(p.x - vx) < Math.abs(best.x - vx)) best = p; });
    var hl = svg.querySelector('.hl'), hd = svg.querySelector('.hd'), tp = c.querySelector('.tip');
    hl.setAttribute('x1', best.x); hl.setAttribute('x2', best.x); hl.setAttribute('visibility', 'visible');
    hd.setAttribute('cx', best.x); hd.setAttribute('cy', best.y); hd.setAttribute('visibility', 'visible');
    tp.innerHTML = '<span>' + esc(best.l) + '</span><b>' + esc(best.v) + '</b>';
    tp.hidden = false;
    var px = best.x / W * r.width, tw = tp.offsetWidth;
    tp.style.left = Math.max(0, Math.min(r.width - tw, px - tw / 2)) + 'px';
  }
  function tipHide(c) {
    c.querySelector('.hl').setAttribute('visibility', 'hidden');
    c.querySelector('.hd').setAttribute('visibility', 'hidden');
    c.querySelector('.tip').hidden = true;
    if (tipChart === c) tipChart = null;
  }
  app.addEventListener('pointermove', tipShow);
  document.addEventListener('pointerdown', tipShow);
  app.addEventListener('pointerout', function (e) {
    var c = e.target.closest && e.target.closest('.lc');
    if (c && e.pointerType === 'mouse' && !c.contains(e.relatedTarget)) tipHide(c);
  });

  app.addEventListener('change', function (e) {
    if (e.target.hasAttribute('data-adm') && window.Admin && Admin.change(e.target)) return;
    if (window.PC && PC.change(e.target)) return;
    if (e.target.getAttribute('data-act') === 'month') { state.month = e.target.value; render(); }
    if (e.target.getAttribute('data-act') === 'pastmonth') { state.pastYm = e.target.value; render(); }
    if (e.target.getAttribute('data-act') === 'pastyear') {
      var py = e.target.value, yms = Object.keys(settleHistory()).sort().reverse().filter(function (k) { return k.slice(0, 4) === py; });
      var want = py + app.querySelector('[data-act="pastmonth"]').value.slice(4);
      state.pastYm = yms.indexOf(want) >= 0 ? want : yms[0]; render();
    }
    if (e.target.getAttribute('data-act') === 'year') {
      var y = e.target.value, cur = state.month || state.data.ledger.latestMonth;
      var inY = availableMonths().filter(function (k) { return k.slice(0, 4) === y; });
      var same = y + cur.slice(4);
      state.month = inY.indexOf(same) >= 0 ? same : inY[0]; render();
    }
  });
  window.addEventListener('hashchange', function () { render(); window.scrollTo(0, 0); if (route !== 'add' && Entry.takeDirty()) refresh(false); });

  // 옆으로 밀어서 탭 이동: 손가락을 따라 지금 화면과 옆 화면이 이어져 움직임 (맨 끝에서는 반대쪽 끝으로)
  var TAB_ORDER = ['home', 'flow', 'wealth', 'split'], sw0 = null, peek = null, swBusy = false;
  function viewFor(r) {
    var keep = route; route = r;
    var h = r === 'flow' ? viewFlow() : r === 'wealth' ? viewWealth() : r === 'split' ? viewSplit() : viewHome();
    route = keep; return h;
  }
  function neighbor(dir) { var i = TAB_ORDER.indexOf(route), n = TAB_ORDER.length; return TAB_ORDER[(i + dir + n) % n]; }
  function setX(el, x, anim) {
    el.style.transition = anim ? 'transform .26s cubic-bezier(.2,.7,.3,1), opacity .26s ease-out' : 'none';
    el.style.transform = x ? 'translate3d(' + x + 'px,0,0)' : '';
    // 화면 가운데서 멀어질수록 반투명하게 (가장 흐릴 때 1/8만 보임)
    var p = Math.min(1, Math.abs(x) / (window.innerWidth || 1));
    el.style.opacity = p > 0.001 ? String(1 - 0.875 * p) : '';
  }
  function dropPeek() { if (peek) { peek.remove(); peek = null; } app.style.transition = ''; app.style.transform = ''; app.style.opacity = ''; }
  app.addEventListener('touchstart', function (e) {
    sw0 = null;
    if (swBusy || e.touches.length !== 1 || !state.conf || setupOpen || !state.data || route === 'add' || document.body.classList.contains('pc')) return;
    if (e.target.closest('.lc, select, input, textarea, .chips, .seg')) return; // 그래프 짚기·버튼 줄은 제외
    sw0 = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now(), mode: '', dir: 0, dx: 0 };
  }, { passive: true });
  app.addEventListener('touchmove', function (e) {
    if (!sw0) return;
    var dx = e.touches[0].clientX - sw0.x, dy = e.touches[0].clientY - sw0.y;
    if (!sw0.mode) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      sw0.mode = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'h' : 'v';
      if (sw0.mode === 'v') { sw0 = null; return; }
    }
    e.preventDefault(); // 옆으로 미는 동안은 세로 스크롤 막기
    var dir = dx < 0 ? 1 : -1, W = window.innerWidth;
    if (dir !== sw0.dir) {
      sw0.dir = dir;
      if (!peek) {
        peek = document.createElement('main'); peek.className = 'peek'; peek.setAttribute('aria-hidden', 'true');
        document.body.appendChild(peek);
      }
      peek.innerHTML = viewFor(neighbor(dir));
      peek.style.top = (-window.scrollY) + 'px';
    }
    sw0.dx = dx;
    setX(app, dx); setX(peek, dx + dir * W);
  }, { passive: false });
  function endSwipe() {
    if (!sw0) return;
    var s0 = sw0; sw0 = null;
    if (s0.mode !== 'h' || !peek) { dropPeek(); return; }
    var W = window.innerWidth, dt = Date.now() - s0.t, dx = s0.dx;
    var go = Math.abs(dx) > W * 0.28 || (Math.abs(dx) > 40 && Math.abs(dx) / dt > 0.45);
    swBusy = true;
    if (go) {
      setX(app, -s0.dir * W, true); setX(peek, 0.0001, true);
      setTimeout(function () {
        dropPeek(); swBusy = false;
        location.hash = '#' + neighbor(s0.dir);
      }, 270);
    } else {
      setX(app, 0, true); setX(peek, s0.dir * W, true);
      setTimeout(function () { dropPeek(); swBusy = false; }, 270);
    }
  }
  app.addEventListener('touchend', endSwipe, { passive: true });
  app.addEventListener('touchcancel', endSwipe, { passive: true });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && state.data && Date.now() - Date.parse(state.data.generatedAt + '+09:00') > 10 * 60 * 1000) refresh(false);
  });

  // 연결 링크: …/#connect=<base64 of url|key>
  (function readConnectLink() {
    var h = location.hash;
    if (h.indexOf('#connect=') !== 0) return;
    try {
      var raw = decodeURIComponent(escape(atob(h.slice(9))));
      var i = raw.lastIndexOf('|');
      state.conf = { url: raw.slice(0, i), key: raw.slice(i + 1) };
      save(LS_CONF, state.conf);
    } catch (e) { /* 잘못된 링크는 무시 */ }
    history.replaceState(null, '', location.pathname + '#home');
  })();

  // 휴대폰에서 앱을 켜면 입력 화면부터. 이미 설치한 앱은 시작 주소(#home)가 안 바뀌므로 여기서 옮김. 새로고침이면 보던 화면 그대로
  (function startOnEntry() {
    var nav = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || {};
    if (nav.type === 'reload' || (window.Admin && Admin.wide()) || ['', '#', '#home'].indexOf(location.hash) < 0) return;
    history.replaceState(null, '', location.pathname + '#add');
  })();

  if (window.PC) PC.init({ bud: { of: budgetOf, total: budTotal, row: budRow, other: budOther, left: budLeft }, FOLIO: FOLIO, dueName: dueName, savingItem: savingItem, state: state, esc: esc, man: man, josa: josa, ymLabel: ymLabel, render: render, copyAmt: copyAmt, settleText: settleText, num: function (v) { return typeof v === 'number' ? v : Number(String(v || 0).replace(/[^0-9.-]/g, '')) || 0; }, isAdmin: function () { return !!(window.Admin && Admin.isAdmin()); } });
  if (window.Admin) Admin.init({ conf: function () { return state.conf; }, data: function () { return state.data; }, render: render, refresh: refresh, esc: esc, closeSetup: function () { setupOpen = false; } });
  Entry.init({ conf: function () { return state.conf; }, esc: esc, wide: function () { return !!(window.Admin && Admin.wide()); }, saved: function () { if (window.Admin) Admin.touched(); } });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(function () {});
  render();
  if (state.conf) refresh(false);
})();
