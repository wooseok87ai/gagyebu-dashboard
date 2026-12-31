/**
 * 뿡이네 한눈에 · PC 관리 모드 API (1단계: 가계부 올리기 · 되돌리기)
 * - 대시보드_API.gs 와 같은 Apps Script 프로젝트에 새 파일로 붙여 넣으세요.
 * - 관리자 키: setupAdminKey 함수를 한 번 실행하면 스크립트 속성 ADMIN_KEY 를 만들고 로그에 보여 줘요.
 *   이 키는 우석 PC에만 넣어 주세요. 휴대폰의 보기 키(DASH_KEY)로는 시트를 바꿀 수 없어요.
 * - 시트에 쓰는 곳: '앱 가져오기' B5:I (붙여넣기 칸)와 고친 칸, '가계부 기록' B:L + M(올린 묶음),
 *   '앱 기록' 탭(없으면 새로 만듦). 수식 칸은 건드리지 않아요.
 * - 바꾼 뒤에는 배포 > 배포 관리 > 수정 > 새 버전으로 다시 배포해 주세요.
 */

var ADM = {
  IMPORT: '앱 가져오기', LEDGER: '가계부 기록', FIXED: '고정 내역', LOG: '앱 기록',
  FIRST: 5, LAST: 3003, TEMPLATE: 3004,          // 앱 가져오기
  L_FIRST: 4, L_LAST: 13003, L_COLS: 11,         // 가계부 기록 B:L
  BATCH_COL: 13,                                  // 가계부 기록 M = 올린 묶음
  F_FIRST: 7, F_LAST: 56,                         // 고정 내역
  FIELDS: ['d', 't', 'c', 's', 'n', 'a', 'p', 'o', 'i', 'l', 'm']   // P:Z 순서
};
var ADM_LOG_HEAD = ['묶음', '올린 때', '파일', '앱 내역', '자동 추가', '건너뜀', '시작 행', '끝 행', '상태', '수입', '지출', '저축/투자', '되돌린 때'];

function doPost(e) {
  var body;
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return admOut_({ ok: false, error: '요청을 읽지 못했어요' }); }
  var expected = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!expected || body.key !== expected) return admOut_({ ok: false, error: 'unauthorized' });
  var lock = LockService.getScriptLock();
  try {
    if (body.action !== 'ping' && body.action !== 'history') lock.waitLock(30000);
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var res;
    switch (body.action) {
      case 'ping': res = { ok: true }; break;
      case 'preview': res = admPreview_(ss, body); break;
      case 'insert': res = admInsert_(ss, body); break;
      case 'cancel': admClearImport_(ss); PropertiesService.getScriptProperties().deleteProperty('ADM_PENDING'); res = { ok: true }; break;
      case 'history': res = admHistory_(ss); break;
      case 'undo': res = admUndo_(ss, body); break;
      default: res = { ok: false, error: '모르는 요청이에요' };
    }
    return admOut_(res);
  } catch (err) {
    return admOut_({ ok: false, error: String(err && err.message || err) });
  } finally {
    try { lock.releaseLock(); } catch (x) { /* 잠그지 않았으면 무시 */ }
  }
}

/** 관리자 키를 한 번 만들어 스크립트 속성에 저장하고 로그에 보여 줍니다. */
function setupAdminKey() {
  var props = PropertiesService.getScriptProperties();
  var k = props.getProperty('ADMIN_KEY');
  if (!k) {
    k = 'adm' + Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
    props.setProperty('ADMIN_KEY', k);
  }
  Logger.log('관리자 키: ' + k);
}

function admOut_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function admTz_(ss) { return ss.getSpreadsheetTimeZone() || 'Asia/Seoul'; }
function admYmd_(v, tz) { return v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : ''; }
function admNum_(v) { return typeof v === 'number' ? v : (v === '' || v == null ? null : (isNaN(Number(String(v).replace(/[,원\s]/g, ''))) ? null : Number(String(v).replace(/[,원\s]/g, '')))); }
function admDashCacheClear_() { try { CacheService.getScriptCache().removeAll(['dash_v6', 'dash_v5', 'dash_v4']); } catch (e) { /* 무시 */ } }

// 앱 가져오기 붙여넣기 칸을 비우고 변환 수식을 되살림
function admClearImport_(ss) {
  var ap = ss.getSheetByName(ADM.IMPORT), n = ADM.LAST - ADM.FIRST + 1;
  ap.getRange(ADM.FIRST, 2, n, 8).clearContent();
  ap.getRange(ADM.TEMPLATE, 11, 1, 17).copyTo(ap.getRange(ADM.FIRST, 11, n, 17));
}

// 고를 수 있는 값들 (대분류·소분류는 설정 탭의 분류 표, 결제수단·계좌·회비는 설정·회비 관리 표)
function admOptions_(ss) {
  var st = ss.getSheetByName('설정');
  var vals = st.getRange(1, 2, Math.min(st.getLastRow(), 300), 16).getValues();   // B:Q
  var cats = {};
  for (var r = 0; r < vals.length; r++) {
    if (String(vals[r][0]).indexOf('대분류') !== 0) continue;
    var title = r > 0 ? String(vals[r - 1][0]) : '';
    var kind = title.indexOf('수입') >= 0 ? '수입' : title.indexOf('지출') >= 0 ? '지출' : '';
    if (!kind) continue;
    var list = [];
    for (var c = 1; c < 16; c++) if (vals[r][c] !== '') list.push({ name: String(vals[r][c]), subs: [], col: c });
    for (var k = r + 1; k < vals.length; k++) {
      if (String(vals[k][0]) === '월 예산') continue;
      var any = false;
      list.forEach(function (x) { var v = vals[k][x.col]; if (v !== '') { any = true; x.subs.push(String(v)); } });
      if (!any) break;
    }
    cats[kind] = list.map(function (x) { return { name: x.name, subs: x.subs }; });
  }
  var col = function (sh, a1) { return sh ? sh.getRange(a1).getValues().map(function (v) { return String(v[0]); }).filter(function (v) { return v; }) : []; };
  return {
    cats: cats,
    pay: col(st, 'B14:B33'),
    accounts: col(st, 'B38:B67'),
    dues: col(ss.getSheetByName('회비 관리'), 'B9:B23')
  };
}

// 앱 정리 결과(P:AA)와 붙여 넣은 원본(B:L)을 읽어 줄마다 상태를 매김
function admReadImport_(ss) {
  var tz = admTz_(ss), ap = ss.getSheetByName(ADM.IMPORT), n = ADM.LAST - ADM.FIRST + 1;
  var res = ap.getRange(ADM.FIRST, 16, n, 12).getValues();     // P:AA
  var raw = ap.getRange(ADM.FIRST, 2, n, 11).getValues();      // B:L (원본 + K 날짜 변환, L 금액 변환)

  // 이미 가계부 기록에 있는 내역 (날짜·구분·금액·내용이 같으면 같은 내역으로 봄)
  var lg = ss.getSheetByName(ADM.LEDGER);
  var lv = lg.getRange(ADM.L_FIRST, 2, ADM.L_LAST - ADM.L_FIRST + 1, 6).getValues();
  var have = {}, last = ADM.L_FIRST - 1;
  lv.forEach(function (v, i) {
    if (v[0] === '' || v[0] == null) return;
    last = ADM.L_FIRST + i;
    have[admYmd_(v[0], tz) + '|' + v[1] + '|' + Number(v[5]) + '|' + String(v[4]).trim()] = true;
  });

  var rows = [], seen = {};
  for (var i = 0; i < n; i++) {
    var v = res[i];
    if (!(v[0] instanceof Date) || v[5] === '' || v[5] == null) continue;
    var o = { r: ADM.FIRST + i, line: v.slice(0, 11) };
    ADM.FIELDS.forEach(function (f, j) { o[f] = j === 0 ? admYmd_(v[0], tz) : (j === 5 ? Number(v[5]) : String(v[j])); });
    o.flag = String(v[11] || '');
    var key = o.d + '|' + o.t + '|' + o.a + '|' + o.n.trim();
    if (o.c === '(제외)') o.kind = 'excl';
    else if (have[key]) o.kind = 'dup';
    else o.kind = 'app';
    if (o.kind === 'app' && seen[key]) o.same = true;   // 파일 안에서 같은 줄이 또 있음 (넣기는 함)
    seen[key] = true;
    rows.push(o);
  }
  // 날짜나 금액을 못 읽은 줄 (정리 결과에 안 나옴)
  var bad = [];
  for (var b = 0; b < n; b++) {
    var w = raw[b];
    var filled = w.slice(0, 8).some(function (x) { return x !== '' && x != null; });
    if (!filled) continue;
    if (!(w[9] instanceof Date || typeof w[9] === 'number') || w[10] === '' || w[10] == null) {
      bad.push({ r: ADM.FIRST + b, raw: w.slice(0, 8).map(function (x) { return x instanceof Date ? admYmd_(x, tz) : String(x); }) });
    }
  }
  return { rows: rows, bad: bad, ledgerLast: last };
}

// 고정 내역 중 '추가 예정'
function admFixed_(ss) {
  var tz = admTz_(ss), fx = ss.getSheetByName(ADM.FIXED);
  if (!fx) return [];
  var n = ADM.F_LAST - ADM.F_FIRST + 1;
  var body = fx.getRange(ADM.F_FIRST, 4, n, 10).getValues();   // D:M
  var tail = fx.getRange(ADM.F_FIRST, 15, n, 2).getValues();   // O 날짜, P 상태
  var out = [];
  for (var i = 0; i < n; i++) {
    if (tail[i][1] !== '추가 예정' || !(tail[i][0] instanceof Date)) continue;
    var line = [tail[i][0]].concat(body[i]);
    var o = { r: ADM.F_FIRST + i, kind: 'fixed', line: line };
    ADM.FIELDS.forEach(function (f, j) { o[f] = j === 0 ? admYmd_(line[0], tz) : (j === 5 ? Number(line[5]) : String(line[j])); });
    out.push(o);
  }
  return out;
}

// 회비로 결제한 지출 → 회비 통장에서 결제한 사람 계좌로 돌려받는 이체 (기존 입력 버튼과 같은 규칙)
function admRefunds_(ss, lines) {
  var du = ss.getSheetByName('회비 관리'), st = ss.getSheetByName('설정');
  if (!du || !st) return { rows: [], noAcct: 0 };
  var keep = {}, pay = {};
  du.getRange('B9:C23').getValues().forEach(function (v) { if (v[0] !== '') keep[v[0]] = v[1]; });
  st.getRange('B14:E33').getValues().forEach(function (v) { if (v[0] !== '') pay[v[0]] = v[3]; });
  var out = [], noAcct = 0;
  lines.forEach(function (v) {
    var dues = v[9];
    if (v[1] !== '지출' || !dues || !(dues in keep)) return;
    var from = keep[dues], to = v[7] || pay[v[6]] || '';
    if (!from || !to) { noAcct++; return; }
    if (from === to) return;
    out.push([v[0], '이체', '', '', dues + ' 환급 (' + v[4] + ')', v[5], '', from, to, dues, '자동 환급']);
  });
  return { rows: out, noAcct: noAcct };
}

function admView_(line, tz, kind) {
  var o = { kind: kind };
  ADM.FIELDS.forEach(function (f, j) { o[f] = j === 0 ? admYmd_(line[0], tz) : (j === 5 ? Number(line[5]) : String(line[j])); });
  return o;
}

function admPreview_(ss, body) {
  var rows = body.rows;
  if (!rows || !rows.length) return { ok: false, error: '파일에 내역이 없어요' };
  if (rows.length > ADM.LAST - ADM.FIRST + 1) return { ok: false, error: '한 번에 ' + (ADM.LAST - ADM.FIRST + 1) + '줄까지 올릴 수 있어요' };
  var tz = admTz_(ss), ap = ss.getSheetByName(ADM.IMPORT);
  admClearImport_(ss);
  var safe = rows.map(function (r) {
    var x = [];
    for (var c = 0; c < 8; c++) {
      var v = r[c] == null ? '' : String(r[c]).trim();
      if (c !== 0 && c !== 7 && /^[=+@]/.test(v)) v = "'" + v;   // 메모가 수식으로 바뀌지 않게
      if (c === 7) v = v.replace(/[,원\s]/g, '');
      x.push(v);
    }
    return x;
  });
  ap.getRange(ADM.FIRST, 2, safe.length, 8).setValues(safe);
  SpreadsheetApp.flush();
  var got = admReadImport_(ss);
  var appLines = got.rows.filter(function (o) { return o.kind === 'app' && !o.flag; }).map(function (o) { return o.line; });
  var ref = admRefunds_(ss, appLines);
  var id = Utilities.formatDate(new Date(), tz, 'yyyyMMdd-HHmmss');
  PropertiesService.getScriptProperties().setProperty('ADM_PENDING', JSON.stringify({ id: id, file: String(body.file || '').slice(0, 80), n: rows.length }));
  return {
    ok: true, id: id, file: body.file || '', total: rows.length,
    rows: got.rows.map(function (o) { delete o.line; return o; }), bad: got.bad,
    refunds: ref.rows.map(function (l) { return admView_(l, tz, 'refund'); }), noAcct: ref.noAcct,
    fixed: admFixed_(ss).map(function (o) { delete o.line; return o; }),
    ledgerNext: got.ledgerLast + 1,
    options: admOptions_(ss)
  };
}

function admInsert_(ss, body) {
  var props = PropertiesService.getScriptProperties();
  var pend = JSON.parse(props.getProperty('ADM_PENDING') || 'null');
  if (!pend || pend.id !== body.id) return { ok: false, error: '미리보기가 바뀌었어요. 파일을 다시 올려 주세요.' };
  var tz = admTz_(ss), ap = ss.getSheetByName(ADM.IMPORT);

  // 1) 고친 칸을 앱 가져오기 정리 결과에 적음 (시트에서 손으로 고치는 것과 같음)
  (body.edits || []).forEach(function (e) {
    var j = ADM.FIELDS.indexOf(e.f);
    var r = Number(e.r);
    if (j < 0 || j === 0 || r < ADM.FIRST || r > ADM.LAST) return;
    var v = j === 5 ? admNum_(e.v) : String(e.v == null ? '' : e.v);
    if (typeof v === 'string' && /^[=+@]/.test(v)) v = "'" + v;
    ap.getRange(r, 16 + j).setValue(v == null ? '' : v);
  });
  SpreadsheetApp.flush();

  // 2) 넣을 줄 고르기
  var got = admReadImport_(ss);
  var skip = {}, take = {}, skipFixed = {};
  (body.skip || []).forEach(function (r) { skip[r] = true; });
  (body.take || []).forEach(function (r) { take[r] = true; });
  (body.skipFixed || []).forEach(function (r) { skipFixed[r] = true; });
  var chosen = got.rows.filter(function (o) { return o.kind === 'app' ? !skip[o.r] : (o.kind === 'dup' && take[o.r]); });
  var flagged = chosen.filter(function (o) { return o.flag; });
  if (flagged.length) return { ok: false, error: '확인 필요 ' + flagged.length + '줄이 남아 있어요 (' + flagged.map(function (o) { return o.d.slice(5) + ' ' + o.n + ': ' + o.flag; }).slice(0, 3).join(', ') + ')', flagged: flagged.map(function (o) { return { r: o.r, flag: o.flag }; }) };
  var appLines = chosen.map(function (o) { return o.line; });
  var fixed = admFixed_(ss).filter(function (o) { return !skipFixed[o.r]; }).map(function (o) { return o.line; });
  var ref = body.noRefund ? { rows: [], noAcct: 0 } : admRefunds_(ss, appLines);
  var all = appLines.concat(ref.rows, fixed);
  if (!all.length) return { ok: false, error: '넣을 줄이 없어요' };

  // 3) 가계부 기록 맨 아래에 날짜순으로 + M열에 묶음 표시
  var lg = ss.getSheetByName(ADM.LEDGER);
  var start = got.ledgerLast + 1, end = start + all.length - 1;
  if (end > ADM.L_LAST) return { ok: false, error: '가계부 기록 칸이 부족해요 (' + ADM.L_LAST + '행까지)' };
  all.sort(function (x, y) { return x[0] - y[0]; });
  lg.getRange(start, 2, all.length, ADM.L_COLS).setValues(all);
  lg.getRange(start, ADM.BATCH_COL, all.length, 1).setValues(all.map(function () { return [pend.id]; }));
  if (lg.getRange(3, ADM.BATCH_COL).getValue() === '') lg.getRange(3, ADM.BATCH_COL).setValue('올린 묶음');

  // 4) 앱 가져오기 비우기 + 기록 남기기
  admClearImport_(ss);
  props.deleteProperty('ADM_PENDING');
  var sums = { '수입': 0, '지출': 0, '저축/투자': 0 };
  all.forEach(function (l) { if (l[1] in sums) sums[l[1]] += Number(l[5]) || 0; });
  var skipped = got.rows.length - chosen.length + got.bad.length;
  var log = admLogSheet_(ss);
  log.appendRow([pend.id, new Date(), pend.file, appLines.length, ref.rows.length + fixed.length, skipped, start, end, '입력됨', sums['수입'], sums['지출'], sums['저축/투자'], '']);
  admDashCacheClear_();
  return { ok: true, id: pend.id, file: pend.file, start: start, end: end, count: all.length, app: appLines.length, auto: ref.rows.length + fixed.length, skipped: skipped, noAcct: ref.noAcct, sums: sums };
}

function admLogSheet_(ss) {
  var sh = ss.getSheetByName(ADM.LOG);
  if (!sh) {
    sh = ss.insertSheet(ADM.LOG);
    sh.getRange(1, 1, 1, ADM_LOG_HEAD.length).setValues([ADM_LOG_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('B:B').setNumberFormat('yyyy-mm-dd hh:mm');
    sh.getRange('J:L').setNumberFormat('#,##0');
    sh.getRange('M:M').setNumberFormat('yyyy-mm-dd hh:mm');
  }
  return sh;
}

function admHistory_(ss) {
  var tz = admTz_(ss), sh = ss.getSheetByName(ADM.LOG);
  if (!sh || sh.getLastRow() < 2) return { ok: true, items: [] };
  var v = sh.getRange(2, 1, sh.getLastRow() - 1, ADM_LOG_HEAD.length).getValues();
  var items = v.filter(function (r) { return r[0] !== ''; }).map(function (r) {
    return {
      id: String(r[0]), at: r[1] instanceof Date ? Utilities.formatDate(r[1], tz, 'yyyy-MM-dd HH:mm') : String(r[1]),
      file: String(r[2]), app: Number(r[3]) || 0, auto: Number(r[4]) || 0, skipped: Number(r[5]) || 0,
      start: Number(r[6]) || 0, end: Number(r[7]) || 0, status: String(r[8]),
      sums: { '수입': Number(r[9]) || 0, '지출': Number(r[10]) || 0, '저축/투자': Number(r[11]) || 0 },
      undoneAt: r[12] instanceof Date ? Utilities.formatDate(r[12], tz, 'yyyy-MM-dd HH:mm') : ''
    };
  }).reverse();
  var latest = items.filter(function (x) { return x.status === '입력됨'; })[0];
  if (latest) latest.canUndo = true;
  return { ok: true, items: items };
}

// 가장 최근에 입력한 묶음만 되돌림: 그 묶음 표시(M열)가 있는 줄의 B:M 을 비움. 손으로 넣은 줄은 그대로.
function admUndo_(ss, body) {
  var hist = admHistory_(ss).items;
  var latest = hist.filter(function (x) { return x.status === '입력됨'; })[0];
  if (!latest || latest.id !== body.id) return { ok: false, error: '가장 최근에 입력한 묶음만 되돌릴 수 있어요' };
  var lg = ss.getSheetByName(ADM.LEDGER);
  var n = ADM.L_LAST - ADM.L_FIRST + 1;
  var m = lg.getRange(ADM.L_FIRST, ADM.BATCH_COL, n, 1).getValues();
  var runs = [], cur = null, count = 0;
  for (var i = 0; i < n; i++) {
    if (String(m[i][0]) === latest.id) {
      count++;
      if (cur && cur.end === i - 1) cur.end = i; else { cur = { start: i, end: i }; runs.push(cur); }
    }
  }
  if (!count) return { ok: false, error: '가계부 기록에서 이 묶음 줄을 찾지 못했어요' };
  runs.forEach(function (r) { lg.getRange(ADM.L_FIRST + r.start, 2, r.end - r.start + 1, ADM.BATCH_COL - 1).clearContent(); });
  var sh = ss.getSheetByName(ADM.LOG);
  var ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  for (var k = ids.length - 1; k >= 0; k--) {
    if (String(ids[k][0]) === latest.id) { sh.getRange(k + 2, 9).setValue('되돌림'); sh.getRange(k + 2, 13).setValue(new Date()); break; }
  }
  admDashCacheClear_();
  return { ok: true, id: latest.id, cleared: count };
}
