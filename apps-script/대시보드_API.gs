/**
 * 부부 가계부 대시보드 API (읽기 전용)
 * - 시트를 읽어서 대시보드 앱에 JSON으로 돌려줍니다. 시트에 아무것도 쓰지 않아요.
 * - 접속 키: 프로젝트 설정 > 스크립트 속성 DASH_KEY 에 긴 임의 문자열을 넣어 두세요.
 *   (setupDashKey 함수를 한 번 실행하면 자동으로 만들어 로그에 보여 줍니다.)
 * - 배포: 배포 > 새 배포 > 웹 앱, 실행 사용자 "나", 액세스 "모든 사용자".
 */

var DASH_SHEETS = {
  settings: '설정',
  dashboard: '자산 대시보드',
  ledger: '가계부 기록',
  settle: '정산',
  dues: '회비 관리',
  invest: '투자금 관리',
  debt: '부채 관리',
  saving: '저축 관리'
};

function doGet(e) {
  var key = (e && e.parameter && e.parameter.key) || '';
  var expected = PropertiesService.getScriptProperties().getProperty('DASH_KEY');
  if (!expected || key !== expected) {
    return dashJson_({ ok: false, error: 'unauthorized' });
  }
  try {
    var cache = CacheService.getScriptCache();
    var hit = cache.get('dash_v8');
    if (hit && !(e.parameter && e.parameter.fresh)) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON);
    var out = JSON.stringify(dashBuild_());
    if (out.length < 90000) cache.put('dash_v8', out, 300); // 5분 캐시
    return ContentService.createTextOutput(out).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return dashJson_({ ok: false, error: String(err && err.message || err) });
  }
}

/** 접속 키를 한 번 만들어 스크립트 속성에 저장하고 로그에 보여 줍니다. */
function setupDashKey() {
  var props = PropertiesService.getScriptProperties();
  var k = props.getProperty('DASH_KEY');
  if (!k) {
    k = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    props.setProperty('DASH_KEY', k);
  }
  Logger.log('접속 키: ' + k);
}

/** 편집기에서 실행해 결과를 확인하는 용도 */
function testDashboard() {
  Logger.log(JSON.stringify(dashBuild_()).slice(0, 4000));
}

function dashJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function dashBuild_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tz = ss.getSpreadsheetTimeZone() || 'Asia/Seoul';
  var settings = dashSettings_(ss);
  var invest = dashInvest_(ss), inInvest = {};
  invest.accounts.forEach(function (a) { inInvest[a.name] = true; });
  var settle = dashSettle_(ss);
  var ledger = dashLedger_(ss, tz, settings.accountGroup, settle);
  return {
    ok: true,
    generatedAt: Utilities.formatDate(new Date(), tz, "yyyy-MM-dd'T'HH:mm:ss"),
    year: settings.year,
    baseDate: settings.baseDate,
    users: settings.users,
    ledger: ledger,
    assets: dashYearlyGroups_(ss, tz, dashAssets_(ss)),
    invest: invest,
    // 투자·연금 목록에 이미 있는 계좌는 예·적금에서 빼요
    savings: dashSavings_(ss).filter(function (x) { return !inInvest[x.name]; }),
    debts: dashDebts_(ss),
    dues: dashDues_(ss),
    settle: settle,
    fixed: dashFixed_(ss),
    budgets: dashBudgets_(ss)
  };
}

/* ---------- 공통 도우미 ---------- */

function dashSheet_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) throw new Error('탭을 찾을 수 없어요: ' + name);
  return sh;
}

function dashNum_(v) {
  if (typeof v === 'number') return v;
  if (v === '' || v === null || v === undefined || v === '-') return 0;
  var n = Number(String(v).replace(/[,원%\s]/g, ''));
  return isNaN(n) ? 0 : n;
}

function dashStr_(v, tz) {
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, tz || 'Asia/Seoul', 'yyyy-MM-dd');
  return v === null || v === undefined ? '' : String(v).trim();
}

/** B열에서 label이 처음 나오는 행 번호(0부터, values 기준). 없으면 -1 */
function dashFindRow_(values, label, col) {
  col = col === undefined ? 1 : col;
  for (var r = 0; r < values.length; r++) {
    if (String(values[r][col]).trim() === label) return r;
  }
  return -1;
}

function dashFindRowStarts_(values, prefix, col) {
  col = col === undefined ? 1 : col;
  for (var r = 0; r < values.length; r++) {
    if (String(values[r][col]).trim().indexOf(prefix) === 0) return r;
  }
  return -1;
}

/** header 행 아래로 B열이 빌 때까지(또는 stopLabel) 표를 읽어 객체 배열로 */
function dashReadTable_(values, headerRow, colMap, stopLabel) {
  var rows = [];
  for (var r = headerRow + 1; r < values.length; r++) {
    var name = String(values[r][1]).trim();
    if (!name) break;
    if (stopLabel && name === stopLabel) break;
    var o = {};
    for (var k in colMap) o[k] = values[r][colMap[k]];
    rows.push(o);
  }
  return rows;
}

/* ---------- 설정 ---------- */

function dashSettings_(ss) {
  var sh = dashSheet_(ss, DASH_SHEETS.settings);
  var v = sh.getRange(1, 1, 12, 8).getValues();
  var tz = ss.getSpreadsheetTimeZone();
  var year = dashNum_(v[dashFindRow_(v, '조회 연도')][2]);
  var baseRow = dashFindRowStarts_(v, '기준일');
  var users = [];
  var uh = -1;
  for (var r = 0; r < v.length; r++) if (String(v[r][4]).trim() === '이름') { uh = r; break; }
  if (uh >= 0) for (var r2 = uh + 1; r2 < v.length; r2++) {
    var n = String(v[r2][4]).trim();
    if (!n) break;
    users.push({ name: n, alias: String(v[r2][5]).trim(), memo: String(v[r2][6]).trim() });
  }
  // 계좌 · 자산 정보: 계좌명 → 자산 구분
  var accountGroup = {};
  var all = sh.getRange(1, 1, Math.min(sh.getLastRow(), 300), 4).getValues();
  var ah = dashFindRow_(all, '계좌/자산명');
  if (ah >= 0) for (var r3 = ah + 1; r3 < all.length; r3++) {
    var an = String(all[r3][1]).trim();
    if (!an) break;
    accountGroup[an] = String(all[r3][3]).trim();
  }
  return { year: year, baseDate: baseRow >= 0 ? dashStr_(v[baseRow][2], tz) : '', users: users, accountGroup: accountGroup };
}

/* ---------- 가계부 기록: 월별 집계 ---------- */

// settle를 넘기면 모든 연도의 달별 정산금을 settle.history에 채워요.
// 시트 '월별 잉여금' 표와 같은 계산: 잉여금 = 정산 금액 합계 − 추가저축으로 보낸 줄, sent = 실제 보낸 추가저축
function dashLedger_(ss, tz, accountGroup, settle) {
  accountGroup = accountGroup || {};
  var sh = dashSheet_(ss, DASH_SHEETS.ledger);
  var head = sh.getRange(1, 1, 6, 22).getValues();
  var hr = dashFindRow_(head, '날짜');
  if (hr < 0) throw new Error('가계부 기록 머리글(날짜)을 찾지 못했어요');
  var H = head[hr].map(function (x) { return String(x).replace(/\n/g, '').trim(); });
  function col(name) { var i = H.indexOf(name); if (i < 0) throw new Error('가계부 기록 열 없음: ' + name); return i; }
  var C = {
    date: col('날짜'), type: col('구분'), cat: col('대분류'), sub: col('소분류'), desc: col('내용'),
    amt: col('금액'), pay: col('결제수단'), link: col('연결(부채·회비)'), who: col('정산 대상'), out: col('실제 출금 계좌'), dues: col('회비 증감')
  };
  var S = { amt: H.indexOf('정산 금액'), item: H.indexOf('정산 항목'), inn: H.indexOf('입금 계좌') };
  var people = ((settle && settle.people) || []).map(function (p) { return p.name; }).filter(function (x) { return x !== '합계'; });
  var hist = people.length && S.amt >= 0 && S.item >= 0 && S.inn >= 0 ? (settle.history = {}) : null;
  var thisYm = Utilities.formatDate(new Date(), tz, 'yyyy-MM');
  var last = sh.getLastRow();
  var n = last - (hr + 1);
  if (n <= 0) return { months: {}, latestMonth: '' };
  var data = sh.getRange(hr + 2, 1, n, H.length).getValues();

  var months = {};   // 'yyyy-MM' -> 집계
  var latest = '', lastDate = '';
  var recent = [];   // 최근 내역 (2차 화면용, 최근 40건)
  for (var i = 0; i < data.length; i++) {
    var row = data[i];
    var d = row[C.date];
    if (!d) continue;
    var ds = dashStr_(d, tz);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ds)) continue;
    var ym = ds.slice(0, 7);
    var type = String(row[C.type]).trim();
    if (hist && ym <= thisYm && dashNum_(row[S.amt])) {
      var h = hist[ym];
      if (!h) { h = hist[ym] = { surplus: {}, sent: 0 }; people.forEach(function (p) { h.surplus[p] = 0; }); }
      if (settle.target && String(row[S.item]).trim() === '저축/투자' && String(row[S.inn]).trim() === settle.target) h.sent -= dashNum_(row[S.amt]);
      else { var sw = String(row[C.who]).trim(); if (sw in h.surplus) h.surplus[sw] += dashNum_(row[S.amt]); }
    }
    var amt = dashNum_(row[C.amt]);
    if (!amt) continue;
    var m = months[ym] || (months[ym] = { income: 0, expense: 0, saving: 0, invest: 0, debt: 0, fromSavings: 0, fromSavingsItems: [], duesAdj: 0, incomeByCat: {}, expenseByCat: {}, incomeByWho: {}, expenseByWho: {}, expenseByWhoCat: {}, incomeByWhoCat: {}, count: 0 });
    var who = String(row[C.who]).trim() || '공동';
    var cat = String(row[C.cat]).trim() || '기타';
    m.count++;
    if (!(type === '이체' && String(row[C.link]).trim() === '이자')) m.duesAdj -= dashNum_(row[C.dues]); // 연간 보고서 '회비 통장' 줄과 같은 계산 (−회비 증감, 통장 이자는 뺌)
    if (type === '수입') {
      m.income += amt;
      m.incomeByCat[cat] = (m.incomeByCat[cat] || 0) + amt;
      m.incomeByWho[who] = (m.incomeByWho[who] || 0) + amt;
      var iw = m.incomeByWhoCat[who] || (m.incomeByWhoCat[who] = {});
      iw[cat] = (iw[cat] || 0) + amt;
    } else if (type === '지출') {
      m.expense += amt;
      m.expenseByCat[cat] = (m.expenseByCat[cat] || 0) + amt;
      m.expenseByWho[who] = (m.expenseByWho[who] || 0) + amt;
      // 저축·투자 계좌(단기자산이 아닌 계좌)에서 바로 나간 지출 = 모아 둔 돈에서 꺼내 쓴 돈
      var outAcc = String(row[C.out]).trim();
      var g = accountGroup[outAcc];
      if (outAcc && g && g !== '단기자산') {
        m.fromSavings += amt;
        m.fromSavingsItems.push({ date: ds, desc: String(row[C.desc]).trim(), account: outAcc, amount: amt });
      }
      var ew = m.expenseByWhoCat[who] || (m.expenseByWhoCat[who] = {});
      ew[cat] = (ew[cat] || 0) + amt;
    } else if (type === '저축/투자' || type === '저축') {
      m.saving += amt;
    } else if (type === '투자') {
      m.invest += amt;
    } else if (type === '부채상환') {
      m.debt += amt;
    }
    if (ym > latest && (type === '수입' || type === '지출')) latest = ym;
    if (ds > lastDate) lastDate = ds;
    if (type === '수입' || type === '지출') {
      recent.push({ date: ds, type: type, cat: cat, sub: String(row[C.sub]).trim(), desc: String(row[C.desc]).trim(), amount: amt, who: who });
    }
  }
  recent.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  return { months: months, latestMonth: latest, lastDate: lastDate, recent: recent.slice(0, 40) };
}

/* ---------- 자산 대시보드 ---------- */

function dashAssets_(ss) {
  var sh = dashSheet_(ss, DASH_SHEETS.dashboard);
  var last = Math.min(sh.getLastRow(), 200);
  var v = sh.getRange(1, 1, last, 20).getValues();
  var tz = ss.getSpreadsheetTimeZone();
  var out = { kpi: {}, groups: [], monthly: null, yearly: [] };

  // KPI: '순자산' 머리글 행 바로 아래가 값
  var kr = dashFindRow_(v, '순자산');
  if (kr >= 0) {
    for (var c = 1; c < v[kr].length; c++) {
      var label = String(v[kr][c]).trim();
      if (label) out.kpi[label] = { value: v[kr + 1][c], note: dashStr_(v[kr + 2] ? v[kr + 2][c] : '', tz) };
    }
  }
  // 자산 비율 현황
  var gr = dashFindRow_(v, '자산 비율 현황');
  if (gr >= 0) {
    var rows = dashReadTable_(v, gr + 1, { name: 1, now: 2, ratio: 3, prev: 4, diff: 5, rate: 6 });
    out.groups = rows.map(function (r) { return { name: String(r.name).trim(), now: dashNum_(r.now), prev: dashNum_(r.prev), diff: dashNum_(r.diff) }; });
  }
  // 월별 자산 성장
  var mr = dashFindRow_(v, '월별 자산 성장');
  if (mr >= 0) {
    var dateRow = v[mr + 1], labelRow = v[mr + 2];
    var cols = [];
    for (var c2 = 2; c2 < labelRow.length; c2++) if (String(labelRow[c2]).trim()) cols.push(c2);
    var series = {};
    for (var r = mr + 3; r < v.length; r++) {
      var nm = String(v[r][1]).trim();
      if (!nm) break;
      series[nm] = cols.map(function (cc) { var x = v[r][cc]; return x === '' ? null : dashNum_(x); });
    }
    out.monthly = {
      labels: cols.map(function (cc) { return String(labelRow[cc]).trim(); }),
      dates: cols.map(function (cc) { return dashStr_(dateRow[cc], tz); }),
      series: series
    };
  }
  // 연도별 자산 증가
  var yr = dashFindRow_(v, '연도별 자산 증가');
  if (yr >= 0) {
    out.yearly = dashReadTable_(v, yr + 1, { year: 1, date: 2, total: 3, debt: 4, net: 5 }).map(function (r) {
      return { year: String(r.year).trim(), date: dashStr_(r.date, tz), total: dashNum_(r.total), debt: dashNum_(r.debt), net: dashNum_(r.net) };
    });
  }
  return out;
}

/* ---------- 연도별 자산 구분별 금액 ----------
   자산 대시보드 '연도별 자산 증가' 표의 총자산과 같은 계산을 계좌마다 한 뒤 자산 구분(설정 D열)별로 합친다.
   계좌 잔액 = 기준일 이전 마지막 평가액(없으면 시작 잔액) + 그 뒤 입금 − 그 뒤 출금 */
function dashYearlyGroups_(ss, tz, assets) {
  try {
    if (!assets || !assets.yearly || !assets.yearly.length) return assets;
    var st = dashSheet_(ss, DASH_SHEETS.settings);
    var sv = st.getRange(1, 1, Math.min(st.getLastRow(), 300), 8).getValues();
    var sy = dashNum_(sv[dashFindRow_(sv, '시작 연도')][2]);
    var ah = dashFindRow_(sv, '계좌/자산명');
    if (!sy || ah < 0) return assets;
    var accts = [];
    for (var r = ah + 1; r < sv.length; r++) {
      var an = String(sv[r][1]).trim();
      if (!an) break;
      accts.push({ name: an, kind: String(sv[r][2]).trim(), group: String(sv[r][3]).trim() || '기타', owner: String(sv[r][4]).trim(), start: dashNum_(sv[r][6]) });
    }
    var d0 = (sy - 1) + '-12-31';
    // 평가액 기록 (투자금 관리 '평가액 기록' 아래 '기준일 · 계좌/자산 · 평가액')
    var iv = dashSheet_(ss, DASH_SHEETS.invest);
    var vals = {};
    var vr = iv.getRange(1, 20, Math.min(iv.getLastRow(), 2100), 3).getValues();
    var vh = -1;
    for (var i = 0; i < vr.length; i++) if (String(vr[i][0]).trim() === '기준일') { vh = i; break; }
    if (vh >= 0) for (var j = vh + 1; j < vr.length; j++) {
      var vd = dashStr_(vr[j][0], tz), va = String(vr[j][1]).trim();
      if (!vd || !va) continue;
      (vals[va] = vals[va] || []).push({ d: vd, v: dashNum_(vr[j][2]) });
    }
    // 가계부 기록: 날짜 · 금액 · 입금 · 실제 출금 계좌
    var lg = dashSheet_(ss, DASH_SHEETS.ledger);
    var head = lg.getRange(1, 1, 6, 22).getValues();
    var hr = dashFindRow_(head, '날짜');
    var H = head[hr].map(function (x) { return String(x).replace(/\n/g, '').trim(); });
    var cD = H.indexOf('날짜'), cG = H.indexOf('금액'), cJ = H.indexOf('입금 계좌'), cP = H.indexOf('실제 출금 계좌');
    var cT = H.indexOf('구분'), cE = H.indexOf('소분류'), cK = H.indexOf('연결(부채·회비)');
    if (cD < 0 || cG < 0 || cJ < 0 || cP < 0) throw new Error('가계부 기록 열(날짜·금액·입금 계좌·실제 출금 계좌)을 찾지 못했어요');
    var n = lg.getLastRow() - hr - 1;
    var rows = n > 0 ? lg.getRange(hr + 2, 1, n, 22).getValues() : [];
    var flows = rows.map(function (x) { return { d: dashStr_(x[cD], tz), g: dashNum_(x[cG]), inn: String(x[cJ]).trim(), out: String(x[cP]).trim(), type: String(x[cT]).trim(), sub: String(x[cE]).trim(), link: String(x[cK]).trim() }; })
      .filter(function (x) { return x.d && x.g; });
    function balanceAt(a, d) {
      var from = d0, bal = a.start, best = '';
      (vals[a.name] || []).forEach(function (q) { if (q.d <= d && q.d > best) best = q.d; });
      if (best) { from = best; bal = 0; vals[a.name].forEach(function (q) { if (q.d === best) bal += q.v; }); }
      flows.forEach(function (f) {
        if (f.d > from && f.d <= d) { if (f.inn === a.name) bal += f.g; if (f.out === a.name) bal -= f.g; }
      });
      return { bal: bal, valued: best };
    }
    assets.yearly.forEach(function (y) {
      var groups = {};
      accts.forEach(function (a) { groups[a.group] = (groups[a.group] || 0) + balanceAt(a, y.date).bal; });
      y.groups = groups;
    });
    // PC 화면용: 계좌마다 월말 잔액 (자산 대시보드 '월별 자산 성장'의 날짜와 같은 날)
    try {
      var mo = assets.monthly, tot = mo && mo.series && mo.series['총자산'];
      if (mo && mo.dates && mo.dates.length) {
        var dates = mo.dates.map(function (dd, k) { return tot && tot[k] == null ? '' : dd; });
        assets.accounts = {
          labels: mo.labels, dates: dates,
          items: accts.map(function (a) {
            var vs = [], vd = [];
            dates.forEach(function (dd) {
              if (!dd) { vs.push(null); vd.push(''); return; }
              var b = balanceAt(a, dd); vs.push(Math.round(b.bal)); vd.push(b.valued);
            });
            return { name: a.name, kind: a.kind, group: a.group, owner: a.owner, values: vs, valuedOn: vd };
          })
        };
      }
    } catch (e2) { assets.accountsError = String(e2 && e2.message || e2); }
    // 자산 구성 추이용: 조회 연도의 마지막 월말까지 최근 12개월 (작년 달 포함)
    try {
      if (cT < 0 || cE < 0 || cK < 0) throw new Error('가계부 기록 열(구분·소분류·연결)을 찾지 못했어요');
      assets.trend = dashTrend_(assets.monthly, accts, balanceAt, dashDebtAt_(ss, tz, flows, String(sv[dashFindRow_(sv, '대출 이자 소분류')][2]).trim()), sy);
    } catch (e3) { assets.trendError = String(e3 && e3.message || e3); }
  } catch (err) { assets.yearlyGroupsError = String(err && err.message || err); }
  return assets;
}

/* ---------- 최근 12개월 자산 구성 ----------
   '월별 자산 성장'에 있는 달은 시트 값을 그대로 쓰고, 그 앞 달(작년)만 같은 방법으로 계산한다. 시작 연도보다 앞은 넣지 않는다. */
function dashTrend_(mo, accts, balanceAt, debtAt, startYear) {
  var tot = mo && mo.series && mo.series['총자산'], li = -1;
  if (!tot) return null;
  tot.forEach(function (v, i) { if (v != null) li = i; });
  if (li < 0) return null;
  var y = Number(mo.dates[li].slice(0, 4)), m = Number(mo.dates[li].slice(5, 7)), dates = [];
  for (var k = 11; k >= 0; k--) {
    var e = new Date(Date.UTC(y, m - k, 0)).toISOString().slice(0, 10); // m-k월의 마지막 날
    if (Number(e.slice(0, 4)) >= startYear) dates.push(e);
  }
  var names = [];
  for (var nm in mo.series) { if (nm === '총자산') break; names.push(nm); }
  accts.forEach(function (a) { if (names.indexOf(a.group) < 0) names.push(a.group); });
  var series = {};
  names.concat(['총자산', '부채', '순자산']).forEach(function (n) { series[n] = []; });
  dates.forEach(function (d) {
    var at = mo.dates.indexOf(d), sum = 0, g = {};
    if (at < 0 || tot[at] == null) accts.forEach(function (a) { g[a.group] = (g[a.group] || 0) + balanceAt(a, d).bal; });
    else names.forEach(function (n) { g[n] = (mo.series[n] || [])[at] || 0; });
    names.forEach(function (n) { var v = Math.round(g[n] || 0); series[n].push(v); sum += v; });
    var debt = at >= 0 && tot[at] != null ? (mo.series['부채'] || [])[at] || 0 : Math.round(debtAt(d));
    series['총자산'].push(sum); series['부채'].push(debt); series['순자산'].push(sum - debt);
  });
  return { dates: dates, series: series };
}

/** 어느 날의 부채 합계. 부채 관리 '부채별 월말 잔액'과 같은 계산 (이자 지출은 빼고 원금 상환만 줄인다) */
function dashDebtAt_(ss, tz, flows, interestSub) {
  var sh = dashSheet_(ss, DASH_SHEETS.debt);
  var v = sh.getRange(1, 1, Math.min(sh.getLastRow(), 60), 20).getValues();
  var hr = dashFindRow_(v, '부채명');
  if (hr < 0) throw new Error('부채 관리 표(부채명)를 찾지 못했어요');
  // B 부채명, F 대출 원금, I 시작일, L 잔액 기준일, M 기준일 잔액
  var list = dashReadTable_(v, hr, { name: 1, principal: 5, start: 8, baseDate: 11, base: 12 }).map(function (r) {
    var s = dashStr_(r.start, tz);
    return { name: String(r.name).trim(), start: s, from: dashStr_(r.baseDate, tz) || s, base: r.base === '' ? dashNum_(r.principal) : dashNum_(r.base) };
  });
  return function (d) {
    return list.reduce(function (t, x) {
      if (d < x.start) return t;
      var paid = 0;
      flows.forEach(function (f) {
        if (f.link === x.name && f.d > x.from && f.d <= d && (f.type === '부채상환' || (f.type === '지출' && f.sub !== interestSub))) paid += f.g;
      });
      return t + Math.max(0, x.base - paid);
    }, 0);
  };
}

/* ---------- 투자금 관리 ---------- */

function dashInvest_(ss) {
  var sh = dashSheet_(ss, DASH_SHEETS.invest);
  var v = sh.getRange(1, 1, Math.min(sh.getLastRow(), 60), 12).getValues();
  var tz = ss.getSpreadsheetTimeZone();
  var out = { kpi: {}, accounts: [] };
  var kr = dashFindRow_(v, '투자 원금');
  if (kr >= 0) {
    out.kpi = { principal: dashNum_(v[kr + 1][1]), value: dashNum_(v[kr + 1][3]), gain: dashNum_(v[kr + 1][5]), rate: v[kr + 1][7], yearGain: dashNum_(v[kr + 1][9]), yearRate: v[kr + 1][11] };
  }
  // 2행 안내 문장도 '투자 계좌'로 시작해서, 옆 칸이 '자산 구분'인 표 머리글만 찾아요
  var hr = -1;
  for (var h = 0; h < v.length; h++) if (String(v[h][1]).trim().indexOf('투자 계좌') === 0 && String(v[h][2]).trim() === '자산 구분') { hr = h; break; }
  if (hr >= 0) {
    out.accounts = dashReadTable_(v, hr, { name: 1, group: 2, owner: 3, principal: 6, value: 7, gain: 8, rate: 9, asOf: 10 }, '합계').map(function (r) {
      return { name: String(r.name).trim(), owner: String(r.owner).trim(), principal: dashNum_(r.principal), value: dashNum_(r.value), gain: dashNum_(r.gain), rate: typeof r.rate === 'number' ? r.rate : null, asOf: dashStr_(r.asOf, tz) };
    });
  }
  return out;
}

/* ---------- 저축 관리 (예·적금) ---------- */

function dashSavings_(ss) {
  var sh = dashSheet_(ss, DASH_SHEETS.saving);
  var v = sh.getRange(1, 1, Math.min(sh.getLastRow(), 60), 16).getValues();
  var tz = ss.getSpreadsheetTimeZone();
  var hr = dashFindRow_(v, '계좌명');
  if (hr < 0) return [];
  return dashReadTable_(v, hr, { name: 1, kind: 2, owner: 3, rate: 5, from: 6, to: 7, monthly: 9, balance: 10, target: 12 }).map(function (r) {
    return { name: String(r.name).trim(), kind: String(r.kind).trim(), owner: String(r.owner).trim(), balance: dashNum_(r.balance), target: dashNum_(r.target), rate: typeof r.rate === 'number' ? r.rate : null,
      from: dashStr_(r.from, tz), to: dashStr_(r.to, tz), monthly: dashNum_(r.monthly) };
  });
}

/* ---------- 부채 관리 ---------- */

function dashDebts_(ss) {
  var sh = dashSheet_(ss, DASH_SHEETS.debt);
  var v = sh.getRange(1, 1, Math.min(sh.getLastRow(), 60), 20).getValues();
  var out = { total: 0, items: [] };
  var kr = dashFindRow_(v, '총 부채 잔액');
  if (kr >= 0) out.total = dashNum_(v[kr + 1][1]);
  var hr = dashFindRow_(v, '부채명');
  if (hr >= 0) {
    var H = v[hr].map(function (x) { return String(x).replace(/\n/g, ' ').trim(); });
    var balCol = -1;
    for (var c = 0; c < H.length; c++) if (H[c].indexOf('현재 잔액') === 0 || H[c] === '잔액') { balCol = c; break; }
    out.items = dashReadTable_(v, hr, { name: 1, kind: 2, owner: 3, principal: 5, rate: 6 }).map(function (r, i) {
      var row = v[hr + 1 + i];
      return { name: String(r.name).trim(), kind: String(r.kind).trim(), owner: String(r.owner).trim(), principal: dashNum_(r.principal), balance: balCol >= 0 ? dashNum_(row[balCol]) : null };
    });
  }
  return out;
}

/* ---------- 회비 관리 ---------- */

function dashDues_(ss) {
  var sh = dashSheet_(ss, DASH_SHEETS.dues);
  var v = sh.getRange(1, 1, Math.min(sh.getLastRow(), 60), 16).getValues();
  var tz = ss.getSpreadsheetTimeZone();
  var out = { total: 0, items: [] };
  var kr = dashFindRow_(v, '회비 잔액 합계');
  if (kr >= 0) out.total = dashNum_(v[kr + 1][1]);
  var hr = dashFindRow_(v, '회비명');
  if (hr >= 0) {
    out.items = dashReadTable_(v, hr, { name: 1, account: 2, monthly: 3, target: 4, balance: 8, yearIn: 10, yearOut: 11, lastUsed: 12 }, '합계').map(function (r) {
      return { name: String(r.name).trim(), account: String(r.account).trim(), monthly: dashNum_(r.monthly), target: dashNum_(r.target), balance: dashNum_(r.balance), yearIn: dashNum_(r.yearIn), yearOut: dashNum_(r.yearOut), lastUsed: dashStr_(r.lastUsed, tz) };
    });
  }
  return out;
}

/* ---------- 정산 ---------- */

function dashSettle_(ss) {
  var sh = dashSheet_(ss, DASH_SHEETS.settle);
  var v = sh.getRange(1, 1, Math.min(sh.getLastRow(), 40), 16).getValues();
  var tz = ss.getSpreadsheetTimeZone();
  var out = { month: '', people: [], summary: '', monthly: null, target: '' };
  var mr = dashFindRow_(v, '정산 월');
  if (mr >= 0) {
    out.month = dashStr_(v[mr][4] || v[mr][2], tz).slice(0, 7);
    out.target = String(v[mr][8]).trim();
  }
  var hr = dashFindRow_(v, '사람');
  if (hr >= 0) {
    for (var r = hr + 1; r < v.length; r++) {
      var nm = String(v[r][1]).trim();
      if (!nm) break;
      out.people.push({ name: nm, income: dashNum_(v[r][2]), expense: dashNum_(v[r][3]), saving: dashNum_(v[r][4]), debt: dashNum_(v[r][5]), dues: dashNum_(v[r][6]), surplus: dashNum_(v[r][7]), cover: dashNum_(v[r][8]), after: dashNum_(v[r][9]), toSave: dashNum_(v[r][10]), sent: dashNum_(v[r][11]) });
      if (nm === '합계') { out.summary = String(v[r + 1][1]).trim(); break; }
    }
  }
  var yr = dashFindRowStarts_(v, '월별 잉여금');
  if (yr >= 0) {
    var labels = v[yr + 1].slice(2, 14).map(function (x) { return String(x).trim(); });
    var series = {};
    for (var r2 = yr + 3; r2 < v.length; r2++) {
      var n2 = String(v[r2][1]).trim();
      if (!n2 || n2 === '정산 월 내역') break;
      series[n2] = v[r2].slice(2, 14).map(function (x) { return x === '' || x === '-' ? null : dashNum_(x); });
    }
    out.monthly = { labels: labels, series: series };
  }
  return out;
}


/* ---------- 분류별 월 예산: 설정 탭 지출 분류 표의 '월 예산' 줄 (바로 윗줄이 대분류 이름) ---------- */

function dashBudgets_(ss) {
  try {
    var sh = dashSheet_(ss, DASH_SHEETS.settings);
    var v = sh.getRange(1, 1, Math.min(sh.getLastRow(), 300), 17).getValues();
    var r = dashFindRow_(v, '월 예산');
    if (r < 1) return null;
    var out = [];
    for (var c = 2; c < 17; c++) {
      var name = String(v[r - 1][c]).trim();
      if (name) out.push({ name: name, budget: dashNum_(v[r][c]) });
    }
    return out;
  } catch (e) { return null; }
}

/* ---------- 고정 내역: 다음에 들어갈 예정인 건수 (PC '이번 달 할 일') ---------- */

function dashFixed_(ss) {
  try {
    var sh = ss.getSheetByName('고정 내역');
    if (!sh) return null;
    var tz = ss.getSpreadsheetTimeZone();
    var n = 0, items = [];
    var v = sh.getRange(7, 1, 50, 16).getValues();   // 7~56행: G 내용, H 금액, O 날짜, P 상태
    v.forEach(function (r) {
      if (String(r[15]).trim() === '추가 예정') { n++; if (items.length < 20) items.push({ desc: String(r[6]).trim(), amount: dashNum_(r[7]), date: dashStr_(r[14], tz) }); }
    });
    return { pending: n, items: items };
  } catch (e) { return null; }
}
