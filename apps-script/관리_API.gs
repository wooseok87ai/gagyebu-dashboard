/**
 * 뿡이네 한눈에 · PC 관리 모드 API (1단계: 가계부 올리기 · 되돌리기 / 2단계: 월말 평가액 · 정산 · 고정 내역 / 3단계: 가계부 내역 · 계좌·자산)
 * - 대시보드_API.gs 와 같은 Apps Script 프로젝트에 새 파일로 붙여 넣으세요.
 * - 관리자 키: setupAdminKey 함수를 한 번 실행하면 스크립트 속성 ADMIN_KEY 를 만들고 로그에 보여 줘요.
 *   이 키는 우석 PC에만 넣어 주세요. 휴대폰의 접속 키(DASH_KEY)로는 '사용내역 입력' 메뉴로 적은 줄만 넣고 고치고 지울 수 있어요.
 * - 시트에 쓰는 곳: '앱 가져오기' B5:I (붙여넣기 칸)와 고친 칸, '가계부 기록' B:L + M(올린 묶음),
 *   '앱 기록' 탭(없으면 새로 만듦), '투자금 관리' 평가액 기록 T:W, '고정 내역' B:M 입력 칸.
 *   설정 화면에서 조회 연도를 바꾸면 '설정' 조회 연도 칸에 쓰고 '정산' E4(직접 지정)를 비워요. 수식 칸은 건드리지 않아요.
 *   폴리오에 들어온 추가저축 입금이 정산 금액과 같으면 '가계부 기록'에 정산 줄을 넣어요 (매일 저녁 한 번, PC 화면을 열 때도).
 *   이때 폴리오가 늦게 넣은 거래로 지난 순자산을 다시 계산했으면 '투자금 관리' 월말 평가액(V, W열)도 따라 고쳐요. 손으로 적은 값은 그대로 둬요.
 *   정산·회비 화면에서 회비 통장 총액을 적으면 늘어난 이자를 '가계부 기록'에 이체 한 줄(출금 계좌 없음)로 넣어요. 수입에는 안 잡혀요.
 *   분류·결제수단 화면에서는 '설정' 분류 표·결제수단 표와 '앱 가져오기' 변환 규칙(AD:AG, AQ:AS)에 써요.
 *   예산 탭에서는 '설정' 지출 분류 표의 월 예산 줄(86행)에 써요.
 *   지출 대분류 칸이 모자라면 목록·드롭다운·연간 보고서 줄·예산 합계 수식도 함께 한 칸 늘려요.
 *   사용내역 입력 화면에서는 '가계부 기록' B:L 에 쓰고 M열에 'w-…' 표시를 남겨요. 회비로 쓴 지출은 환급 이체 줄도 함께 넣고 고치고 지워요.
 *   회비·부채·원금 화면에서는 '회비 관리' B:F, '부채 관리' B:M, '투자금 관리' B·E 의 입력 칸(9~23행)에만 써요.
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
  var props = PropertiesService.getScriptProperties(), expected = props.getProperty('ADMIN_KEY'), view = props.getProperty('DASH_KEY');
  var entry = ['entryOpen', 'entrySave'].indexOf(body.action) >= 0;   // 접속 키로는 사용내역 입력만 할 수 있음
  if (!(expected && body.key === expected) && !(entry && view && body.key === view)) return admOut_({ ok: false, error: 'unauthorized' });
  var lock = LockService.getScriptLock();
  try {
    if (['ping', 'history', 'vals', 'ledgerList', 'accounts', 'manualOpen', 'year', 'cats', 'duesCheck', 'plans', 'entryOpen'].indexOf(body.action) < 0) lock.waitLock(30000);
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var res;
    switch (body.action) {
      case 'ping': res = { ok: true }; break;
      case 'preview': res = admPreview_(ss, body); break;
      case 'insert': res = admInsert_(ss, body); break;
      case 'manualOpen': res = admManualOpen_(ss); break;
      case 'manualInsert': res = admManualInsert_(ss, body); break;
      case 'entryOpen': res = admEntryOpen_(ss); break;
      case 'entrySave': res = admEntrySave_(ss, body); break;
      case 'cancel': admClearImport_(ss); PropertiesService.getScriptProperties().deleteProperty('ADM_PENDING'); res = { ok: true }; break;
      case 'history': res = admHistory_(ss); break;
      case 'undo': res = admUndo_(ss, body); break;
      case 'vals': res = admVals_(ss, body); break;
      case 'valsSave': res = admValsSave_(ss, body); break;
      case 'folioSet': res = admFolioSet_(body); break;
      case 'ledgerList': res = admLedgerList_(ss); break;
      case 'ledgerSave': res = admLedgerSave_(ss, body); break;
      case 'accounts': res = admAccounts_(ss); break;
      case 'accountSave': res = admAccountSave_(ss, body); break;
      case 'year': res = admYear_(ss); break;
      case 'yearSave': res = admYearSave_(ss, body); break;
      case 'cats': res = admCats_(ss); break;
      case 'catSave': res = admCatSave_(ss, body); break;
      case 'budgetSave': res = admBudgetSave_(ss, body); break;
      case 'paySave': res = admPaySave_(ss, body); break;
      case 'mapSave': res = admMapSave_(ss, body); break;
      case 'payMapSave': res = admPayMapSave_(ss, body); break;
      case 'folioMap': res = admFolioMap_(ss, body); break;
      case 'plans': res = admPlans_(ss); break;
      case 'dueSave': res = admDueSave_(ss, body); break;
      case 'debtSave': res = admDebtSave_(ss, body); break;
      case 'principalSave': res = admPrincipalSave_(ss, body); break;
      case 'settle': res = admSettle_(ss, body, false); break;
      case 'settleInsert': res = admSettle_(ss, body, true); break;
      case 'deposits': res = admDeposits_(ss); break;
      case 'depositSave': res = admDepositSave_(ss, body); break;
      case 'duesCheck': res = admDuesCheck_(ss, body); break;
      case 'duesInterest': res = admDuesInterest_(ss, body); break;
      case 'fixedList': res = admFixedMonth_(ss, body.month, function () { return admFixedList_(ss); }); break;
      case 'fixedSave': res = admFixedMonth_(ss, body.month, function () { return admFixedSave_(ss, body); }); break;
      case 'fixedInsert': res = admFixedMonth_(ss, body.month, function () { return admFixedInsert_(ss); }); break;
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
function admDashCacheClear_() { try { CacheService.getScriptCache().removeAll(['dash_v8', 'dash_v7']); } catch (e) { /* 무시 */ } }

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
  var man = admManualLines_(body.manual);   // 화면에서 직접 추가한 줄 (잘못된 줄이 있으면 아무것도 쓰기 전에 멈춤)
  if (man.error) return { ok: false, error: man.error };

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
  var dups = admManualDups_(ss, man, appLines.concat(fixed));
  if (dups) return dups;
  appLines = appLines.concat(man.lines);
  var ref = body.noRefund ? { rows: [], noAcct: 0 } : admRefunds_(ss, appLines);
  var all = appLines.concat(ref.rows, fixed);
  if (!all.length) return { ok: false, error: '넣을 줄이 없어요' };

  // 3) 가계부 기록 맨 아래에 날짜순으로 + M열에 묶음 표시, 앱 가져오기 비우기 + 기록 남기기
  var skipped = got.rows.length - chosen.length + got.bad.length;
  var file = pend.file + (man.lines.length ? ' + 직접 추가 ' + man.lines.length + '줄' : '');
  var put = admAppend_(ss, all, pend.id, file, appLines.length, ref.rows.length + fixed.length, skipped, got.ledgerLast);
  if (!put.ok) return put;
  var start = put.start, end = put.end, sums = put.sums;
  admClearImport_(ss);
  props.deleteProperty('ADM_PENDING');
  admDashCacheClear_();
  return { ok: true, id: pend.id, file: file, start: start, end: end, count: all.length, app: appLines.length, auto: ref.rows.length + fixed.length, skipped: skipped, noAcct: ref.noAcct, sums: sums };
}

// ---------- 직접 추가 (파일에서 빠진 몇 건을 화면에서 적어 넣기) ----------
function admLineKey_(l, tz) { return admYmd_(l[0], tz) + '|' + l[1] + '|' + Number(l[5]) + '|' + String(l[4]).replace(/^'(?=[=+@])/, '').trim(); }   // 수식 방지용 따옴표는 빼고 비교
function admLedgerKeys_(ss) {
  var tz = admTz_(ss), last = admLedgerLast_(ss);
  if (last < ADM.L_FIRST) return [];
  return ss.getSheetByName(ADM.LEDGER).getRange(ADM.L_FIRST, 2, last - ADM.L_FIRST + 1, 6).getValues()
    .filter(function (v) { return v[0] !== '' && v[0] != null; }).map(function (v) { return admLineKey_(v, tz); });
}
// 시트를 읽기만 함: 고를 값, 이미 있는 내역, 회비 환급을 미리 보여 줄 때 쓰는 계좌
function admManualOpen_(ss) {
  var keep = {}, pay = {}, du = ss.getSheetByName('회비 관리');
  if (du) du.getRange('B9:C23').getValues().forEach(function (v) { if (v[0] !== '') keep[v[0]] = String(v[1]); });
  ss.getSheetByName('설정').getRange('B14:E33').getValues().forEach(function (v) { if (v[0] !== '') pay[v[0]] = String(v[3]); });
  return { ok: true, options: admMoreOptions_(ss), keep: keep, pay: pay, have: admLedgerKeys_(ss), ledgerNext: admLedgerLast_(ss) + 1 };
}
function admManualLines_(rows) {
  var out = { lines: [], force: [], error: '' };
  (rows || []).forEach(function (o, i) {
    var d = admDateIn_(o.d), a = admNum_(o.a), t = String(o.t || '');
    if (!d || !a || ADM2.TYPES.indexOf(t) < 0) { out.error = out.error || '직접 추가한 ' + (i + 1) + '번째 줄의 날짜·구분·금액을 확인해 주세요'; return; }
    out.lines.push([d, t, admTxt_(o.c), admTxt_(o.s), admTxt_(o.n), a, admTxt_(o.p), admTxt_(o.o), admTxt_(o.i), admTxt_(o.l), admTxt_(o.m)]);
    out.force.push(o.force === true);
  });
  return out;
}
// 이미 있는 내역과 같은 줄은 '그래도 넣기'로 고른 것만 통과
function admManualDups_(ss, man, others) {
  if (!man.lines.length) return null;
  var tz = admTz_(ss), have = {}, dups = [];
  admLedgerKeys_(ss).forEach(function (k) { have[k] = true; });
  others.forEach(function (l) { have[admLineKey_(l, tz)] = true; });
  man.lines.forEach(function (l, i) { if (!man.force[i] && have[admLineKey_(l, tz)]) dups.push(i); });
  return dups.length ? { ok: false, error: '직접 추가한 줄 중 ' + dups.length + '줄이 이미 있는 내역이에요', dups: dups } : null;
}
// 파일 없이 직접 추가한 줄만 넣기. '앱 가져오기' 탭과 올리던 파일은 건드리지 않아요.
function admManualInsert_(ss, body) {
  var man = admManualLines_(body.manual);
  if (man.error) return { ok: false, error: man.error };
  if (!man.lines.length) return { ok: false, error: '넣을 줄이 없어요' };
  var dups = admManualDups_(ss, man, []);
  if (dups) return dups;
  var ref = admRefunds_(ss, man.lines), all = man.lines.concat(ref.rows), id = admBatchId_(ss);
  var put = admAppend_(ss, all, id, '직접 추가', man.lines.length, ref.rows.length, 0);
  if (!put.ok) return put;
  admDashCacheClear_();
  return { ok: true, id: id, file: '직접 추가', start: put.start, end: put.end, count: all.length, app: man.lines.length, auto: ref.rows.length, skipped: 0, noAcct: ref.noAcct, sums: put.sums };
}

// ---------- 사용내역 입력 (휴대폰과 PC에서 한 건씩 바로 적기) ----------
// 한 건마다 화면이 만든 번호(w-…)를 M열에 적어요. 같은 번호가 다시 오면 새로 넣지 않고 그 줄을 고치므로, 응답을 못 받아 다시 보내도 두 번 들어가지 않아요.
var ADM_EN = { ID: /^w-[a-z0-9]{8,30}$/, AUTO: '자동 환급', MAX: 50 };
function admEntryOptions_(ss) {
  var o = admMoreOptions_(ss), keep = {}, du = ss.getSheetByName('회비 관리');
  if (du) du.getRange('B9:C23').getValues().forEach(function (v) { if (v[0] !== '') keep[String(v[0])] = String(v[1]); });
  o.keep = keep; o.payAcct = {};
  ss.getSheetByName('설정').getRange('B14:E33').getValues().forEach(function (v) { if (v[0] !== '') o.payAcct[String(v[0])] = String(v[3]); });
  return o;
}
function admEntryOpen_(ss) {
  var tz = admTz_(ss), now = new Date(), from = admYmd_(new Date(now.getFullYear(), now.getMonth() - 1, 1), tz);   // 지난달 1일부터
  var last = admLedgerLast_(ss), rows = [], near = [], hist = {};
  if (last >= ADM.L_FIRST) ss.getSheetByName(ADM.LEDGER).getRange(ADM.L_FIRST, 2, last - ADM.L_FIRST + 1, 12).getValues().forEach(function (r) {   // B:M
    if (!(r[0] instanceof Date)) return;
    var id = String(r[11]), auto = String(r[10]) === ADM_EN.AUTO, o = { id: id };
    ADM.FIELDS.forEach(function (f, j) { o[f] = j === 0 ? admYmd_(r[0], tz) : j === 5 ? Number(r[5]) || 0 : String(r[j]); });
    if (o.d >= from) {
      if (ADM_EN.ID.test(id)) { if (!auto) rows.push(o); }
      else near.push([o.d, o.t, o.a, o.n.trim()]);
    }
    if (auto || o.m === '정산' || !o.n.trim() || !(o.t === '지출' || o.t === '수입')) return;
    var k = o.t + '|' + o.n.trim(), h = hist[k] || (hist[k] = { c: 0, d: '' });
    h.c++;
    if (o.d >= h.d) { h.d = o.d; h.v = [o.t, o.n.trim(), o.c, o.s, o.p, o.t === '수입' ? o.i : '']; }
  });
  var list = Object.keys(hist).map(function (k) { return hist[k]; }).sort(function (x, y) { return x.d < y.d ? 1 : x.d > y.d ? -1 : y.c - x.c; }).slice(0, 500);
  var fixed = ss.getSheetByName(ADM.FIXED) ? admFixedList_(ss).items.filter(function (f) { return f.use; }).map(function (f) { return [f.t, f.s, f.n]; }) : [];
  return { ok: true, options: admEntryOptions_(ss), rows: rows, near: near, hist: list.map(function (h) { return h.v.concat(h.c, h.d); }), fixed: fixed };
}
// 화면과 같은 기준으로 다시 확인해요. 고를 값은 지금 시트에 있는 이름만 받아요.
function admEntryProblem_(o, opt) {
  var d = admDateIn_(o.d), t = String(o.t || ''), has = function (list, v) { return (list || []).indexOf(String(v)) >= 0; };
  if (!d || d.getMonth() + 1 !== Number(String(o.d).slice(5, 7))) return '날짜를 확인해 주세요';
  if (ADM2.TYPES.indexOf(t) < 0) return '구분을 확인해 주세요';
  if (!admNum_(o.a)) return '금액을 확인해 주세요';
  if (t === '지출' || t === '수입') {
    var c = (opt.cats[t] || []).filter(function (x) { return x.name === o.c; })[0];
    if (!c) return '대분류를 골라 주세요';
    if (o.s && !has(c.subs, o.s)) return '소분류를 다시 골라 주세요';
  }
  if (o.p && !has(opt.pay, o.p)) return '결제수단을 다시 골라 주세요';
  if ((o.o && !has(opt.accounts, o.o)) || (o.i && !has(opt.accounts, o.i))) return '계좌를 다시 골라 주세요';
  if (o.l && !has((opt.dues || []).concat(opt.debts || []), o.l)) return '회비나 부채를 다시 골라 주세요';
  if (t === '지출' && !o.p && !o.o) return '결제수단을 골라 주세요';
  if ((t === '저축/투자' || t === '이체') && !o.o) return '보내는 계좌를 골라 주세요';
  if ((t === '수입' || t === '저축/투자' || t === '이체') && !o.i) return '받는 계좌를 골라 주세요';
  if (t === '부채상환' && !has(opt.debts, o.l)) return '갚는 부채를 골라 주세요';
  return '';
}
function admEntrySave_(ss, body) {
  var items = body.items || [];
  if (!items.length || items.length > ADM_EN.MAX) return { ok: false, error: '한 번에 ' + ADM_EN.MAX + '건까지 넣을 수 있어요' };
  var lg = ss.getSheetByName(ADM.LEDGER), opt = admEntryOptions_(ss), last = admLedgerLast_(ss), at = {};
  if (last >= ADM.L_FIRST) {
    var n = last - ADM.L_FIRST + 1, memo = lg.getRange(ADM.L_FIRST, 12, n, 2).getValues();   // L:M
    memo.forEach(function (v, i) {
      var id = String(v[1]); if (!ADM_EN.ID.test(id)) return;
      var x = at[id] || (at[id] = { main: 0, auto: 0 });
      x[String(v[0]) === ADM_EN.AUTO ? 'auto' : 'main'] = ADM.L_FIRST + i;
    });
  }
  var wipe = function (r) { if (r) lg.getRange(r, 2, 1, ADM.BATCH_COL - 1).clearContent(); };
  var write = function (r, line, id) {
    if (!r) { r = ++last; if (r > ADM.L_LAST) throw new Error('가계부 기록 칸이 부족해요 (' + ADM.L_LAST + '행까지)'); }
    lg.getRange(r, 2, 1, ADM.L_COLS + 1).setValues([line.concat(id)]);
    return r;
  };
  var out = items.map(function (o) {
    var id = String((o && o.id) || '');
    if (!ADM_EN.ID.test(id)) return { id: id, ok: false, error: '내역 번호가 잘못됐어요' };
    var x = at[id] || { main: 0, auto: 0 };
    if (o.del) { wipe(x.main); wipe(x.auto); delete at[id]; return { id: id, ok: true }; }
    if (o.edit && !x.main) return { id: id, ok: false, gone: true, error: '가계부에서 이미 지워진 내역이에요' };
    var bad = admEntryProblem_(o, opt);
    if (bad) return { id: id, ok: false, error: bad };
    var t = String(o.t), line = [admDateIn_(o.d), t, admTxt_(o.c), admTxt_(o.s), admTxt_(String(o.n || '').trim() || o.s), admNum_(o.a), t === '지출' ? admTxt_(o.p) : '', admTxt_(o.o), t === '지출' ? '' : admTxt_(o.i), admTxt_(o.l), admTxt_(o.m)];
    if (line[10] === ADM_EN.AUTO) line[10] = '';   // 환급 줄 표시와 헷갈리지 않게
    x.main = write(x.main, line, id);
    var ref = o.l ? admRefunds_(ss, [line]) : { rows: [], noAcct: 0 };
    if (ref.rows.length) x.auto = write(x.auto, ref.rows[0], id);
    else if (x.auto) { wipe(x.auto); x.auto = 0; }
    at[id] = x;
    return { id: id, ok: true, refund: ref.rows.length, noAcct: ref.noAcct };
  });
  SpreadsheetApp.flush();   // 잠금을 풀기 전에 시트에 다 적어서, 바로 뒤에 오는 저장이 같은 줄에 겹쳐 쓰지 않게
  admDashCacheClear_();
  return { ok: true, items: out };
}

// 가계부 기록 맨 아래에 줄을 날짜순으로 넣고, M열에 묶음 표시 + '앱 기록'에 한 줄 남김 (되돌리기 단위)
function admAppend_(ss, all, id, file, appN, autoN, skipped, ledgerLast) {
  var lg = ss.getSheetByName(ADM.LEDGER);
  if (ledgerLast == null) ledgerLast = admLedgerLast_(ss);
  var start = ledgerLast + 1, end = start + all.length - 1;
  if (end > ADM.L_LAST) return { ok: false, error: '가계부 기록 칸이 부족해요 (' + ADM.L_LAST + '행까지)' };
  all.sort(function (x, y) { return x[0] - y[0]; });
  lg.getRange(start, 2, all.length, ADM.L_COLS).setValues(all);
  lg.getRange(start, ADM.BATCH_COL, all.length, 1).setValues(all.map(function () { return [id]; }));
  if (lg.getRange(3, ADM.BATCH_COL).getValue() === '') lg.getRange(3, ADM.BATCH_COL).setValue('올린 묶음');
  var sums = { '수입': 0, '지출': 0, '저축/투자': 0 };
  all.forEach(function (l) { if (l[1] in sums) sums[l[1]] += Number(l[5]) || 0; });
  admLogSheet_(ss).appendRow([id, new Date(), file, appN, autoN, skipped, start, end, '입력됨', sums['수입'], sums['지출'], sums['저축/투자'], '']);
  return { ok: true, start: start, end: end, sums: sums };
}
function admLedgerLast_(ss) {
  var v = ss.getSheetByName(ADM.LEDGER).getRange(ADM.L_FIRST, 2, ADM.L_LAST - ADM.L_FIRST + 1, 1).getValues();
  for (var i = v.length - 1; i >= 0; i--) if (v[i][0] !== '' && v[i][0] != null) return ADM.L_FIRST + i;
  return ADM.L_FIRST - 1;
}
function admBatchId_(ss) { return Utilities.formatDate(new Date(), admTz_(ss), 'yyyyMMdd-HHmmss') + '-' + Math.random().toString(36).slice(2, 5); }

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


/* ======================= 2단계 ======================= */
var ADM2 = {
  INV: '투자금 관리', V_FIRST: 10, V_LAST: 2009,   // 평가액 기록 T:W (기준일, 계좌/자산, 평가액, 메모)
  SETTLE: '정산',
  TYPES: ['지출', '수입', '저축/투자', '이체', '부채상환']
};
function admYm_(s) { var m = String(s || '').match(/^(\d{4})-(\d{2})$/); return m ? { y: +m[1], m: +m[2] } : null; }
function admMonths_(tz, n, includeNow) {
  var now = new Date(), out = [];
  var y = now.getFullYear(), m = now.getMonth() + 1;
  if (!includeNow) { m--; if (!m) { m = 12; y--; } }
  for (var i = 0; i < n; i++) { out.push(y + '-' + (m < 10 ? '0' : '') + m); m--; if (!m) { m = 12; y--; } }
  return out;
}
function admNextMonth_() { var d = new Date(), y = d.getFullYear(), m = d.getMonth() + 2; if (m > 12) { m = 1; y++; } return y + '-' + (m < 10 ? '0' : '') + m; }
function admDefaultMonth_() {   // 25일이 지나면 이번 달, 아니면 지난달
  var now = new Date(), y = now.getFullYear(), m = now.getMonth() + 1;
  if (now.getDate() < 25) { m--; if (!m) { m = 12; y--; } }
  return y + '-' + (m < 10 ? '0' : '') + m;
}

// ---------- 월말 평가액 ----------
function admValRecords_(ss) {
  var tz = admTz_(ss), sh = ss.getSheetByName(ADM2.INV);
  var v = sh.getRange(ADM2.V_FIRST, 20, ADM2.V_LAST - ADM2.V_FIRST + 1, 4).getValues();
  var recs = [], empty = [];
  v.forEach(function (r, i) {
    if (r[0] instanceof Date && r[1] !== '') recs.push({ row: ADM2.V_FIRST + i, d: admYmd_(r[0], tz), acct: String(r[1]), v: admNum_(r[2]), memo: String(r[3] || '') });
    else if (r[0] === '' && r[1] === '' && r[2] === '') empty.push(ADM2.V_FIRST + i);
  });
  return { sh: sh, recs: recs, empty: empty };
}
function admValAccounts_(ss) {   // 설정 계좌 중 평가액을 적는 구분 (투자·연금·부동산)
  return ss.getSheetByName('설정').getRange('B38:E67').getValues()
    .filter(function (v) { return v[0] !== '' && ['투자', '연금', '부동산'].indexOf(String(v[2])) >= 0; })
    .map(function (v) { return { acct: String(v[0]), kind: String(v[1]), group: String(v[2]), owner: String(v[3]) }; });
}
function admVals_(ss, body) {
  // 12달치를 한 번에 보내요: 계좌마다 평가액 기록 전체, 폴리오는 달마다 마지막 기록. 화면이 달을 바꿀 때 다시 묻지 않아요.
  var tz = admTz_(ss), months = admMonths_(tz, 12, true);
  var R = admValRecords_(ss);
  var items = admValAccounts_(ss).map(function (a) {
    var mine = R.recs.filter(function (r) { return r.acct === a.acct; }).sort(function (x, y) { return x.d < y.d ? -1 : x.d > y.d ? 1 : 0; });
    return { acct: a.acct, group: a.group, owner: a.owner, kind: a.kind, recs: mine.map(function (r) { return { d: r.d, v: r.v, memo: r.memo }; }) };
  });
  var ends = {};
  months.forEach(function (ym) { var p = admYm_(ym); ends[ym] = admYmd_(new Date(p.y, p.m, 0), tz); });
  return { ok: true, month: admYm_(body.month) ? body.month : admDefaultMonth_(), months: months, ends: ends, items: items, folio: admFolioAll_(ss, months, ends, items) };
}
function admValsSave_(ss, body) {
  var p = admYm_(body.month);
  if (!p) return { ok: false, error: '달을 골라 주세요' };
  var tz = admTz_(ss), endDate = new Date(p.y, p.m, 0), endD = admYmd_(endDate, tz), startD = body.month + '-01';
  var known = {}; admValAccounts_(ss).forEach(function (a) { known[a.acct] = true; });
  var R = admValRecords_(ss), sh = R.sh, n = { add: 0, change: 0, del: 0 };
  (body.items || []).forEach(function (it) {
    if (!known[it.acct]) return;
    var v = admNum_(it.v), memo = String(it.memo == null ? '' : it.memo).slice(0, 100);
    if (/^[=+@]/.test(memo)) memo = "'" + memo;
    var cur = R.recs.filter(function (r) { return r.acct === it.acct && r.d >= startD && r.d <= endD; }).pop();
    if (cur) {
      if (v == null) { sh.getRange(cur.row, 20, 1, 4).clearContent(); n.del++; }
      else { sh.getRange(cur.row, 22, 1, 2).setValues([[v, memo]]); n.change++; }
    } else if (v != null) {
      var row = R.empty.shift();
      if (!row) throw new Error('평가액 기록 칸이 부족해요 (' + ADM2.V_LAST + '행까지)');
      sh.getRange(row, 20, 1, 4).setValues([[endDate, it.acct, v, memo]]);
      n.add++;
    }
  });
  var total = n.add + n.change + n.del;
  if (total) admLogSheet_(ss).appendRow([admBatchId_(ss), new Date(), '월말 평가액 ' + body.month + ' (새로 ' + n.add + ' · 고침 ' + n.change + ' · 지움 ' + n.del + ')', 0, total, 0, '', '', '평가액', '', '', '', '']);
  admDashCacheClear_();
  return { ok: true, month: body.month, end: endD, count: n };
}

// ---------- 정산 ----------
// 시트에 아무것도 쓰지 않고 읽기만 해요: 정산 월(C4)의 자세한 표(B8:L10)와 '월별 잉여금 (조회 연도)' 표(B16:N20)로
// 그해 달마다 넣을 줄을 한 번에 계산해서 보내고, 화면은 달을 바꿀 때 다시 묻지 않아요.
function admSettleAll_(ss) {
  var sh = ss.getSheetByName(ADM2.SETTLE), st = ss.getSheetByName('설정'), tz = admTz_(ss);
  var num = function (x) { return Number(x) || 0; };
  var c4 = sh.getRange('C4').getValue();
  var curYm = c4 instanceof Date ? Utilities.formatDate(c4, tz, 'yyyy-MM') : '';
  var tbl = sh.getRange('B8:L10').getValues();
  var detail = tbl.map(function (r) {
    return { name: String(r[0]), inc: num(r[1]), exp: num(r[2]), save: num(r[3]), debt: num(r[4]), dues: num(r[5]), surplus: num(r[6]), fill: num(r[7]), after: num(r[8]), send: num(r[9]), sent: num(r[10]) };
  });
  var msg = String(sh.getRange('B11').getValue() || '');
  var target = String(sh.getRange('I4').getValue() || '');
  var mt = sh.getRange('B16:N20').getValues();   // 16 월 시작, 17·18 사람별 잉여금, 19 보낼 추가저축, 20 실제 보낸
  var names = [String(mt[1][0]).replace(/\s*잉여금$/, ''), String(mt[2][0]).replace(/\s*잉여금$/, '')];
  if (!names[0] || !names[1]) names = [detail[0].name, detail[1].name];

  var acc = st.getRange('B38:E67').getValues().filter(function (v) { return v[0] !== ''; });
  var salary = function (who) {
    var own = acc.filter(function (v) { return v[2] === '단기자산' && v[3] === who; });
    var x = own.filter(function (v) { return String(v[0]).indexOf('급여') >= 0; })[0] || own[0];
    return x ? String(x[0]) : '';
  };
  var tAcc = acc.filter(function (v) { return v[0] === target; })[0];
  var ci = tAcc ? names.indexOf(tAcc[3]) : -1; if (ci < 0) ci = 0;
  var oi = 1 - ci, collector = salary(names[ci]), other = salary(names[oi]);

  // 가계부 기록은 채워진 줄까지만 한 번 읽음
  var last = admLedgerLast_(ss), has = {};
  if (last >= ADM.L_FIRST) {
    ss.getSheetByName(ADM.LEDGER).getRange(ADM.L_FIRST, 2, last - ADM.L_FIRST + 1, ADM.L_COLS).getValues().forEach(function (v) {
      if (!(v[0] instanceof Date)) return;
      var k = Utilities.formatDate(v[0], tz, 'yyyy-MM');
      var h = has[k] || (has[k] = { t: false, s: false });
      if (v[1] === '이체' && v[10] === '정산') h.t = true;
      if (v[1] === '저축/투자' && target && v[8] === target) h.s = true;
    });
  }

  var months = [];
  for (var j = 1; j <= 12; j++) {
    var hd = mt[0][j], ym = '';
    if (hd instanceof Date) ym = Utilities.formatDate(hd, tz, 'yyyy-MM');
    else { var m = String(hd).match(/(\d{2,4})-(\d{1,2})/); if (m) ym = (m[1].length === 2 ? '20' + m[1] : m[1]) + '-' + ('0' + m[2]).slice(-2); }
    if (!ym) continue;
    var sp = [num(mt[1][j]), num(mt[2][j])], send = num(mt[3][j]), sent = num(mt[4][j]);
    var empty = !sp[0] && !sp[1] && !send && !sent;
    if (empty && ym !== curYm) continue;
    var y = +ym.slice(0, 4), mo = +ym.slice(5, 7) - 1, day = new Date(y, mo + 1, 0);
    var h = has[ym] || {}, rows = [], notes = [], amt = Math.round(sp[oi]);
    if (h.t) notes.push('정산 이체는 이미 가계부에 있어요');
    else if (!collector || !other) notes.push('급여통장(설정 단기자산)을 찾지 못해 정산 이체를 넣을 수 없어요');
    else if (amt > 0) rows.push([day, '이체', '', '', '정산 이체 (' + names[oi] + '→' + names[ci] + ')', amt, '', other, collector, '', '정산']);
    else if (amt < 0) rows.push([day, '이체', '', '', '정산 이체 (' + names[ci] + '→' + names[oi] + ')', -amt, '', collector, other, '', '정산']);
    if (h.s) notes.push('추가저축은 이미 가계부에 있어요');
    else if (!target) notes.push('추가저축 계좌(정산 I4)가 비어 있어요');
    else if (send > 0) rows.push([day, '저축/투자', '', '', '추가저축', Math.round(send), '', collector, target, '', '정산']);
    else if (send < 0) notes.push('이번 달은 둘 합쳐 ' + Math.round(-send).toLocaleString() + '원 부족해서 추가저축이 없어요');
    months.push({ month: ym, surplus: sp, send: send, sent: sent, lines: rows, rows: rows.map(function (l) { return admView_(l, tz, 'settle'); }), notes: notes, detail: ym === curYm ? detail : null, msg: ym === curYm ? msg : '' });
  }
  return { names: names, target: target, cur: curYm, months: months };
}
function admSettle_(ss, body, doInsert) {
  var all = admSettleAll_(ss);
  var strip = function (m) { var o = {}; for (var k in m) if (k !== 'lines') o[k] = m[k]; return o; };
  if (!doInsert) return { ok: true, names: all.names, target: all.target, cur: all.cur, months: all.months.map(strip) };
  var m = all.months.filter(function (x) { return x.month === body.month; })[0];
  if (!m) return { ok: false, error: '그 달 정산을 찾지 못했어요 (정산 탭의 조회 연도만 넣을 수 있어요)' };
  if (!m.lines.length) return { ok: false, error: m.notes.join(' · ') || '넣을 정산 내역이 없어요' };
  var id = admBatchId_(ss);
  var put = admAppend_(ss, m.lines, id, '정산 ' + m.month, 0, m.lines.length, 0);
  if (!put.ok) return put;
  admDashCacheClear_();
  SpreadsheetApp.flush();
  var again = admSettleAll_(ss);
  return { ok: true, names: again.names, target: again.target, cur: again.cur, months: again.months.map(strip), done: { id: id, month: m.month, start: put.start, end: put.end, count: m.lines.length, sums: put.sums } };
}

// ---------- 추가저축 입금 맞추기 ----------
// 폴리오('내 증권' 시트 '거래' 탭)에 들어온 추가저축 입금을 가계부 줄과 맞춰요.
//  1) 가계부의 그달이나 전달에 같은 금액이 이미 있으면 끝난 것
//  2) 없고, 전달이나 그달 정산의 추가저축 금액과 같으면 '가계부에 정산 넣기'와 똑같이 그달 말일로 넣음
//  3) 금액이 다르면 넣지 않고 화면에서 어느 달 저축인지 물어봄. 고른 답은 스크립트 속성 DEPOSITS에 남김
var ADM_DEP = { FROM: '2027-01-01', TAB: '거래', MIN: 1000, PROP: 'DEPOSITS', DAYS: 400, CODE: 2 };   // CODE: 저녁 실행이 쓰는 코드를 고치면 1 올림
function admYmAdd_(ym, n) { var d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)); return d.toISOString().slice(0, 7); }
function admWon_(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ',') + '원'; }
function admDepRows_(target) {
  var props = PropertiesService.getScriptProperties(), at = props.getProperty('FOLIO_SHEET_ID') || props.getProperty('FOLIO_SHEET');
  if (!at) return null;
  var m = String(at).match(/\/d\/([a-zA-Z0-9_-]{20,})/), sh = SpreadsheetApp.openById(m ? m[1] : String(at).trim()).getSheetByName(ADM_DEP.TAB);
  if (!sh) throw new Error("내 증권 시트에 '" + ADM_DEP.TAB + "' 탭이 없어요");
  var n = sh.getLastRow() - 1, name = admFolioMapGet_()[target] || target, seen = {};
  if (n < 1) return [];
  var from = Utilities.formatDate(new Date(Date.now() - ADM_DEP.DAYS * 864e5), 'Asia/Seoul', 'yyyy-MM-dd');
  if (from < ADM_DEP.FROM) from = ADM_DEP.FROM;
  return sh.getRange(2, 2, n, 8).getValues().map(function (v) {   // B:I 날짜, 계좌, 구분, 종목코드, 종목명, 수량, 단가, 거래금액
    var d = v[0] instanceof Date ? Utilities.formatDate(v[0], 'Asia/Seoul', 'yyyy-MM-dd') : String(v[0]).replace(/^'/, '').slice(0, 10);
    return { d: d, acct: String(v[1]).replace(/^'/, ''), kind: String(v[2]), a: Math.round(admNum_(v[7]) || 0) };
  }).filter(function (x) { return x.acct === name && x.kind === '입금' && x.d >= from && x.a >= ADM_DEP.MIN; })
    .sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : 0; })
    .map(function (x) { var k = x.d + '|' + x.a; seen[k] = (seen[k] || 0) + 1; return { id: k + '|' + seen[k], d: x.d, a: x.a }; });
}
// 맞추기만 하고 시트에는 쓰지 않아요. deps 입금, lines 가계부에서 추가저축 계좌로 들어간 줄, months 정산, state 전에 넣었거나 고른 것
function admDepMatch_(deps, lines, months, state) {
  var out = { done: [], put: [], ask: [] }, usedLine = {}, usedMonth = {};
  var near = function (d) { var own = d.slice(0, 7); return [admYmAdd_(own, -1), own]; };   // 월초 입금은 전달 것을 먼저 봄
  var line = function (d, a) { var ms = near(d); for (var i = 0; i < 2; i++) for (var j = 0; j < lines.length; j++) if (!usedLine[lines[j].r] && lines[j].a === a && lines[j].d.slice(0, 7) === ms[i]) return lines[j]; return null; };
  var month = function (d, a) {
    var ms = near(d);
    for (var i = 0; i < 2; i++) for (var j = 0; j < months.length; j++) {
      var m = months[j];
      if (m.month === ms[i] && !usedMonth[m.month] && m.lines.some(function (l) { return l[1] === '저축/투자' && l[5] === a; })) return m;
    }
    return null;
  };
  var settle = function (list, d, a, had) {
    var l = line(d, a), m;
    if (l) { usedLine[l.r] = true; list.forEach(function (x) { out.done.push({ id: x.id, month: l.d.slice(0, 7) }); }); return true; }
    if (had || !(m = month(d, a))) return false;
    usedMonth[m.month] = true; out.put.push({ ids: list.map(function (x) { return x.id; }), d: d, a: a, month: m.month, lines: m.lines }); return true;
  };
  var left = deps.filter(function (x) {
    var st = state[x.id];
    if (settle([x], x.d, x.a, !!st)) return false;
    if (st && !st.undone) { out.done.push({ id: x.id, month: st.m || '' }); return false; }
    return true;
  });
  // 하루에 나눠 보낸 돈은 더해서도 맞춰 봄
  var days = {};
  left.forEach(function (x) { (days[x.d] = days[x.d] || []).push(x); });
  Object.keys(days).sort().forEach(function (d) {
    var g = days[d], sum = g.reduce(function (s, x) { return s + x.a; }, 0);
    if (g.length > 1 && settle(g, d, sum, g.some(function (x) { return state[x.id]; }))) return;
    out.ask = out.ask.concat(g);
  });
  out.ask = out.ask.map(function (x) { return { id: x.id, d: x.d, a: x.a, options: admDepOptions_(x, lines, months, usedLine) }; });
  return out;
}
function admDepOptions_(x, lines, months, usedLine) {
  var own = x.d.slice(0, 7), ms = [0, -1, -2, -3].map(function (n) { return admYmAdd_(own, n); }), out = [];
  if (Number(x.d.slice(8)) <= 15) ms.splice(1, 0, ms.shift());   // 월초면 전달을 맨 위에
  ms.forEach(function (ym, i) {
    var nm = (ym.slice(0, 4) === own.slice(0, 4) ? '' : ym.slice(0, 4) + '년 ') + Number(ym.slice(5)) + '월';
    var have = lines.filter(function (l) { return l.t === '저축/투자' && l.d.slice(0, 7) === ym; });
    if (i < 2) have.filter(function (l) { return !usedLine[l.r]; }).forEach(function (l) { out.push({ v: 'fix:' + l.r + ':' + l.a, t: nm + '에 적힌 ' + admWon_(l.a) + '을 이 금액으로 고치기' }); });
    var m = months.filter(function (y) { return y.month === ym; })[0];
    out.push({ v: 'add:' + ym, t: nm + ' 저축으로 ' + (have.length ? '한 줄 더 ' : '') + '적기' + (!have.length && m && m.send > 0 ? ' (정산 금액 ' + admWon_(m.send) + ')' : '') });
    // 저축과 다른 돈을 한 번에 넣은 때
    if (!have.length && m && m.send > 0 && Math.round(m.send) < x.a) out.push({ v: 'part:' + ym + ':' + Math.round(m.send), t: nm + ' 저축으로 정산 금액 ' + admWon_(m.send) + '만 적기' });
  });
  out.push({ v: 'skip', t: '적지 않기 (저축이 아니거나 이미 적었어요)' });
  return out;
}
function admDepState_(ss) {
  var st = {}, old = Utilities.formatDate(new Date(Date.now() - (ADM_DEP.DAYS + 30) * 864e5), 'Asia/Seoul', 'yyyy-MM-dd');
  try { st = JSON.parse(PropertiesService.getScriptProperties().getProperty(ADM_DEP.PROP) || '{}'); } catch (e) { /* 처음부터 */ }
  Object.keys(st).forEach(function (k) { if (k.slice(0, 10) < old) delete st[k]; });
  if (Object.keys(st).some(function (k) { return st[k].b; })) {   // 올리기 기록에서 되돌린 것은 다시 넣지 않고 물어봄
    var back = {};
    admHistory_(ss).items.forEach(function (x) { if (x.status === '되돌림') back[x.id] = true; });
    Object.keys(st).forEach(function (k) { if (st[k].b && back[st[k].b]) st[k].undone = true; else delete st[k].undone; });
  }
  return st;
}
function admDepKeep_(st) { PropertiesService.getScriptProperties().setProperty(ADM_DEP.PROP, JSON.stringify(st)); }
function admDepLook_(ss) {
  var all = admSettleAll_(ss), tz = admTz_(ss);
  if (!all.target) return null;
  var deps = admDepRows_(all.target);
  if (deps === null) return null;
  var last = admLedgerLast_(ss), lines = [];
  if (last >= ADM.L_FIRST) ss.getSheetByName(ADM.LEDGER).getRange(ADM.L_FIRST, 2, last - ADM.L_FIRST + 1, ADM.L_COLS).getValues().forEach(function (v, i) {
    if (v[0] instanceof Date && v[8] === all.target && (v[1] === '저축/투자' || v[1] === '이체')) lines.push({ r: ADM.L_FIRST + i, d: admYmd_(v[0], tz), t: v[1], a: Math.round(Number(v[5]) || 0) });
  });
  var st = admDepState_(ss);
  return { all: all, deps: deps, lines: lines, st: st, res: admDepMatch_(deps, lines, all.months, st) };
}
function admDeposits_(ss, nightly) {
  var auto = nightly || admDepTrigger_(), vals = { n: 0 }, x, made = [];
  try { vals = admFolioFix_(ss); } catch (e) { vals.error = String(e && e.message || e); }   // 평가액을 못 고쳐도 입금은 맞춰 봄
  x = admDepLook_(ss);
  if (!x) return { ok: true, linked: false, ask: [], vals: vals };
  x.res.put.forEach(function (p) {
    var id = admBatchId_(ss), put = admAppend_(ss, p.lines, id, '추가저축 입금 ' + p.d + ' → ' + p.month + ' 정산', 0, p.lines.length, 0);
    if (!put.ok) throw new Error(put.error);
    p.ids.forEach(function (k) { x.st[k] = { m: p.month, b: id }; });
    admDepKeep_(x.st);   // 한 건씩 바로 남겨서 중간에 멈춰도 다시 넣지 않음
    made.push({ id: id, month: p.month, a: p.a, count: p.lines.length });
  });
  if (made.length) { admDashCacheClear_(); SpreadsheetApp.flush(); }
  return { ok: true, linked: true, auto: auto, target: x.all.target, ask: x.res.ask, last: x.deps.length ? x.deps[x.deps.length - 1].d : '', made: made, vals: vals };
}
function admDepositSave_(ss, body) {
  var x = admDepLook_(ss), q = x && x.res.ask.filter(function (y) { return y.id === body.id; })[0];
  if (!q) return { ok: false, error: '이 입금은 이미 정리됐어요. 시트에서 다시 읽어 주세요' };
  var v = String(body.v || ''), o = q.options.filter(function (y) { return y.v === v; })[0];
  if (!o) return { ok: false, error: '그사이 가계부가 바뀌었어요. 다시 골라 주세요' };
  var saved = { m: '' };
  if (v.indexOf('add:') === 0 || v.indexOf('part:') === 0) {
    var ym = v.split(':')[1], amt = Number(v.split(':')[2]) || q.a, y = +ym.slice(0, 4), mo = +ym.slice(5), names = admDepWallet_(ss, x.all);
    if (!names) return { ok: false, error: '급여통장(설정 단기자산)을 찾지 못했어요' };
    var day = ym === q.d.slice(0, 7) ? admDateIn_(q.d) : new Date(y, mo, 0);   // 지난 달 저축은 그달 말일, 이번 달 저축은 입금한 날
    var id = admBatchId_(ss), put = admAppend_(ss, [[day, '저축/투자', '', '', '추가저축', amt, '', names, x.all.target, '', q.d + ' 입금' + (amt === q.a ? '' : ' ' + admWon_(q.a) + ' 중')]], id, '추가저축 입금 ' + q.d + ' → ' + ym, 1, 0, 0);
    if (!put.ok) return put;
    saved = { m: ym, b: id };
  } else if (v.indexOf('fix:') === 0) {
    var r = Number(v.split(':')[1]), was = Number(v.split(':')[2]), lg = ss.getSheetByName(ADM.LEDGER), memo = String(lg.getRange(r, 12).getValue() || '');
    lg.getRange(r, 7).setValue(q.a);
    lg.getRange(r, 12).setValue((memo ? memo + ' / ' : '') + q.d + ' 입금 금액으로 고침 (전: ' + admWon_(was) + ')');
    admLogSheet_(ss).appendRow([admBatchId_(ss), new Date(), '추가저축 ' + r + '행 ' + admWon_(was) + ' → ' + admWon_(q.a), 0, 0, 0, r, r, '고침', '', '', '', '']);
    saved.m = x.lines.filter(function (l) { return l.r === r; })[0].d.slice(0, 7);
  }
  x.st[q.id] = saved; admDepKeep_(x.st);
  admDashCacheClear_(); SpreadsheetApp.flush();
  return admDeposits_(ss);
}
// 폴리오에 거래를 늦게 넣어 지난 순자산이 다시 계산되면, 그 값을 옮겨 적은 월말 평가액도 따라 고쳐요.
// 폴리오는 고치기 전 값을 자산기록 D열에 남겨요. 가계부 값이 그중 하나와 같을 때만 고치니, 손으로 적거나 고친 값은 그대로예요.
function admFolioFix_(ss) {
  var props = PropertiesService.getScriptProperties(), at = props.getProperty('FOLIO_SHEET_ID') || props.getProperty('FOLIO_SHEET'), out = { n: 0 };
  if (!at) return out;
  var m = String(at).match(/\/d\/([a-zA-Z0-9_-]{20,})/), sh = SpreadsheetApp.openById(m ? m[1] : String(at).trim()).getSheetByName(FOLIO_TAB);
  if (!sh || sh.getLastRow() < 2) return out;
  var hist = {}, any = false;
  sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues().forEach(function (r) {
    var d = r[0] instanceof Date ? Utilities.formatDate(r[0], 'Asia/Seoul', 'yyyy-MM-dd') : String(r[0]).slice(0, 10), a = String(r[1]).replace(/^'/, '');
    if (r[3] !== '') any = true;
    (hist[a] = hist[a] || []).push({ d: d, v: Math.round(Number(r[2]) || 0), old: String(r[3]).split(',').map(function (x) { return Number(x); }).filter(function (x) { return x; }) });
  });
  if (!any) return out;
  // 가계부 계좌 하나에 폴리오 계좌 하나가 이어진 것만 봄
  var map = admFolioMapGet_(), link = ss.getSheetByName('폴리오 연결'), pair = {};
  if (link && link.getLastRow() > 1) link.getRange(2, 1, link.getLastRow() - 1, 2).getValues().forEach(function (r) { var h = String(r[1]).trim(); if (h) pair[h] = pair[h] ? '-' : String(r[0]).trim(); });
  var inv = ss.getSheetByName(ADM2.INV), tz = admTz_(ss), rng = inv.getRange(ADM2.V_FIRST, 20, ADM2.V_LAST - ADM2.V_FIRST + 1, 4), what = [];   // T:W
  rng.getValues().forEach(function (r, i) {
    var day = admYmd_(r[0], tz), name = String(r[1]), was = Math.round(Number(r[2]) || 0), list = hist[pair[name] || map[name] || name];
    if (!day || !was || !list) return;
    var from = Utilities.formatDate(new Date(new Date(day + 'T12:00:00+09:00').getTime() - 7 * 864e5), 'Asia/Seoul', 'yyyy-MM-dd'), h = null;
    list.forEach(function (x) { if (x.d <= day && x.d >= from && (!h || x.d >= h.d)) h = x; });
    if (!h || !h.v || h.v === was || h.old.indexOf(was) < 0) return;
    var row = ADM2.V_FIRST + i, memo = String(r[3] || '').replace(/ ?\/? ?늦게 넣은 거래 반영.*$/, '');
    inv.getRange(row, 22).setValue(h.v);
    inv.getRange(row, 23).setValue((memo ? memo + ' / ' : '') + '늦게 넣은 거래 반영 (전: ' + admWon_(h.old[0]) + ')');
    what.push(name + ' ' + day.slice(0, 7)); out.n++;
  });
  if (out.n) {
    admLogSheet_(ss).appendRow([admBatchId_(ss), new Date(), '월말 평가액 다시 맞춤: ' + what.join(', ').slice(0, 200), 0, out.n, 0, '', '', '고침', '', '', '', '']);
    admDashCacheClear_(); SpreadsheetApp.flush();
  }
  return out;
}
// 추가저축을 내보내는 급여통장: 추가저축 계좌 소유자의 통장, 소유자가 공동이면 첫 번째 사람의 통장 (정산 넣기와 같음)
function admDepWallet_(ss, all) {
  var acc = ss.getSheetByName('설정').getRange('B38:E67').getValues(), t = acc.filter(function (v) { return v[0] === all.target; })[0];
  var who = t && all.names.indexOf(t[3]) >= 0 ? t[3] : all.names[0], own = acc.filter(function (v) { return v[0] !== '' && v[2] === '단기자산' && v[3] === who; });
  var w = own.filter(function (v) { return String(v[0]).indexOf('급여') >= 0; })[0] || own[0];
  return w ? String(w[0]) : '';
}
// 매일 저녁 8시대에 한 번 (iMac이 폴리오에 새 거래를 적은 뒤). 처음 쓸 때 저절로 걸려요.
// 웹 앱에서 건 트리거는 그때 배포된 버전에 묶여 새로 배포해도 옛 코드로 돌아요. 그래서 CODE가 바뀌면 PC 화면을 열 때 새로 걸고 옛것을 지워요.
// 저녁 실행 자신은 옛 버전일 수 있어 트리거를 건드리지 않아요.
function admDepTrigger_() {
  try {
    var props = PropertiesService.getScriptProperties(), old = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'writeDeposits'; });
    if (old.length === 1 && props.getProperty('DEPOSITS_CODE') === String(ADM_DEP.CODE)) return true;
    ScriptApp.newTrigger('writeDeposits').timeBased().everyDays(1).atHour(20).inTimezone('Asia/Seoul').create();
    old.forEach(function (t) { ScriptApp.deleteTrigger(t); });
    props.setProperty('DEPOSITS_CODE', String(ADM_DEP.CODE));
    return true;
  } catch (e) { return false; }
}
/** 매일 저절로 실행돼요. 편집기에서 직접 한 번 실행해도 되고, 같은 입금을 두 번 적지 않아요. */
function writeDeposits() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { var r = admDeposits_(SpreadsheetApp.getActiveSpreadsheet(), true); Logger.log('새로 적은 정산 ' + (r.made || []).length + '건, 물어볼 입금 ' + r.ask.length + '건, 다시 맞춘 월말 평가액 ' + r.vals.n + '개'); }
  finally { lock.releaseLock(); }
}

// ---------- 회비 통장 이자 ----------
// 통장의 지금 총액 − 가계부의 회비 합계 = 아직 안 적은 이자. '이자' 회비의 보관 계좌에 있는 회비를 모두 더해 비교해요.
function admDuesCheck_(ss, body) {
  var total = admNum_(body.total);
  if (total == null || !isFinite(total) || total < 0) return { ok: false, error: '통장에 있는 총액을 숫자로 적어 주세요' };
  total = Math.round(total);
  var tz = admTz_(ss), today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var all = ss.getSheetByName('회비 관리').getRange('B9:I23').getValues().filter(function (v) { return v[0] !== ''; });
  var intDue = all.filter(function (v) { return String(v[0]).trim() === '이자'; })[0];
  if (!intDue || !intDue[1]) return { ok: false, error: "회비 관리 탭에 '이자' 회비와 보관 계좌가 있어야 해요" };
  var account = String(intDue[1]), bal = {};
  all.forEach(function (v) { if (String(v[1]) === account) bal[v[0]] = Number(v[7]) || 0; });
  // 현재 잔액에는 미리 넣어 둔 앞날 내역도 들어 있어서 오늘까지만 남김. 마지막으로 이자를 적은 날도 찾음
  var last = admLedgerLast_(ss), since = '';
  if (last >= ADM.L_FIRST) ss.getSheetByName(ADM.LEDGER).getRange(ADM.L_FIRST, 2, last - ADM.L_FIRST + 1, 20).getValues().forEach(function (v) {   // B:U
    if (!(v[9] in bal)) return;
    var d = admYmd_(v[0], tz);
    if (d > today) bal[v[9]] -= Number(v[19]) || 0;
    else if (v[9] === intDue[0] && Number(v[19]) > 0 && d > since) since = d;
  });
  var items = Object.keys(bal).map(function (k) { return { name: k, balance: Math.round(bal[k]) }; });
  var sum = items.reduce(function (s, x) { return s + x.balance; }, 0), diff = total - sum;
  // 금리와 지난 날수로 어림한 이자(세금 15.4% 뺌)보다 훨씬 크면 빠진 내역이 있을 수 있어 알려 줌
  var acc = ss.getSheetByName('설정').getRange('B38:H67').getValues().filter(function (v) { return v[0] === account; })[0];
  var rate = acc && typeof acc[6] === 'number' ? acc[6] : 0, guess = null;
  if (rate > 0 && since) guess = Math.round(Math.max(sum, 0) * rate * 0.846 * Math.max(0, (admDateIn_(today) - admDateIn_(since)) / 864e5) / 365);
  return { ok: true, account: account, total: total, sum: sum, diff: diff, items: items, since: since, guess: guess, big: guess != null && diff > guess * 1.5 + 1000, today: today };
}
function admDuesInterest_(ss, body) {
  var c = admDuesCheck_(ss, body);
  if (!c.ok) return c;
  if (c.diff !== Number(body.diff)) return { ok: false, error: '그사이 회비 잔액이 바뀌었어요. 새로 계산한 이자를 확인해 주세요', check: c };
  if (c.diff <= 0) return { ok: false, error: '새로 적을 이자가 없어요', check: c };
  // 생활비로 쓰는 돈이 아니라서 수입이 아닌 회비 적립으로 적음. 연간 보고서 '회비 통장' 줄도 이 줄은 빼고 셈
  var line = [admDateIn_(c.today), '이체', '', '', '회비 통장 이자', c.diff, '', '', c.account, '이자', '통장 총액 ' + c.total.toLocaleString() + '원에서 계산'];
  var id = admBatchId_(ss), put = admAppend_(ss, [line], id, '회비 통장 이자', 1, 0, 0);
  if (!put.ok) return put;
  admDashCacheClear_();
  return { ok: true, id: id, diff: c.diff, total: c.total };
}

// ---------- 조회 연도 ----------
function admYearCell_(ss) {   // 설정 탭 B열에서 '조회 연도'를 찾아 그 오른쪽 칸
  var st = ss.getSheetByName('설정'), v = st.getRange('B1:B12').getValues();
  for (var i = 0; i < v.length; i++) if (String(v[i][0]).trim() === '조회 연도') return { cell: st.getRange(i + 1, 3), start: v.map(function (x) { return String(x[0]).trim(); }).indexOf('시작 연도') + 1, st: st };
  throw new Error("설정 탭에서 '조회 연도' 칸을 찾지 못했어요");
}
// 다음 해로 넘어가면 앱에서 정산할 수 없게 되는 달: 추가저축을 안 보낸 달, 아직 비어 있는 12월
function admYearOpen_(ss, year) {
  var all = admSettleAll_(ss), dec = false, out = [];
  all.months.forEach(function (m) {
    if (Number(m.month.slice(0, 4)) !== year) return;
    var empty = !m.surplus[0] && !m.surplus[1] && !m.send && !m.sent;
    if (m.month.slice(5) === '12' && !empty) dec = true;
    if (all.target && m.send > 0 && !m.sent) out.push({ month: m.month, why: 'settle', amount: Math.round(m.send) });
  });
  if (!dec) out.push({ month: year + '-12', why: 'empty', amount: 0 });
  return out;
}
function admYear_(ss) {
  var c = admYearCell_(ss), year = admNum_(c.cell.getValue());
  var now = Number(Utilities.formatDate(new Date(), admTz_(ss), 'yyyy'));   // 기준일이 오늘을 넘지 않아서 올해까지만 고를 수 있어요
  var start = c.start ? admNum_(c.st.getRange(c.start, 3).getValue()) : null, years = [];
  for (var y = Math.min(start || year, year); y <= Math.max(now, year); y++) years.push(y);
  return { ok: true, year: year, years: years, open: year < now ? admYearOpen_(ss, year) : [] };
}
function admYearSave_(ss, body) {
  var cur = admYear_(ss), to = Number(body.year);
  if (cur.years.indexOf(to) < 0) return { ok: false, error: cur.years[0] + '년부터 ' + cur.years[cur.years.length - 1] + '년까지만 고를 수 있어요' };
  if (to === cur.year) return cur;
  if (to > cur.year && cur.open.length && body.force !== true) return { ok: false, error: '아직 끝나지 않은 달이 있어요', open: cur.open };
  admYearCell_(ss).cell.setValue(to);
  ss.getSheetByName(ADM2.SETTLE).getRange('E4').clearContent();   // 비워 두면 정산 월이 조회 연도를 따라가요
  SpreadsheetApp.flush();
  admLogSheet_(ss).appendRow([admBatchId_(ss), new Date(), '조회 연도 ' + cur.year + ' → ' + to, 0, 0, 0, '', '', '설정', '', '', '', '']);
  admDashCacheClear_();
  return admYear_(ss);
}

// ---------- 고정 내역 ----------
// 화면에서 고른 달을 잠깐 '고정 내역' E4(직접 지정)에 넣고 읽은 뒤 원래 값으로 되돌림
function admFixedMonth_(ss, month, fn) {
  var p = admYm_(month);
  if (!p) return fn();
  var fx = ss.getSheetByName(ADM.FIXED), c4 = fx.getRange('C4').getValue();
  if (c4 instanceof Date && c4.getFullYear() === p.y && c4.getMonth() === p.m - 1) return fn();   // 이미 그 달이면 시트에 안 씀
  var e4 = fx.getRange('E4'), old = e4.getValue();
  e4.setValue(new Date(p.y, p.m - 1, 1)); SpreadsheetApp.flush();
  try { return fn(); } finally { e4.setValue(old); }
}
var ADM_FX = ['use', 'day', 't', 'c', 's', 'n', 'a', 'p', 'o', 'i', 'l', 'm'];   // B:M
function admFixedList_(ss) {
  var tz = admTz_(ss), fx = ss.getSheetByName(ADM.FIXED), n = ADM.F_LAST - ADM.F_FIRST + 1;
  var v = fx.getRange(ADM.F_FIRST, 2, n, 12).getValues();
  var tail = fx.getRange(ADM.F_FIRST, 15, n, 2).getValues();
  var items = [];
  v.forEach(function (r, i) {
    if (r.slice(2).every(function (x) { return x === '' || x == null; })) return;
    var o = { r: ADM.F_FIRST + i };
    ADM_FX.forEach(function (f, j) { o[f] = f === 'use' ? r[j] === true : f === 'day' || f === 'a' ? (r[j] === '' ? '' : Number(r[j])) : String(r[j]); });
    o.date = admYmd_(tail[i][0], tz); o.status = String(tail[i][1] || '');
    items.push(o);
  });
  var mo = fx.getRange('C4').getValue();
  var opt = admOptions_(ss);
  var debt = ss.getSheetByName('부채 관리');
  opt.debts = debt ? debt.getRange('B9:B23').getValues().map(function (x) { return String(x[0]); }).filter(function (x) { return x && x.indexOf('부채') < 0 && x.indexOf('합계') < 0; }) : [];
  opt.types = ADM2.TYPES;
  return { ok: true, month: mo instanceof Date ? Utilities.formatDate(mo, tz, 'yyyy-MM') : String(mo || ''), months: admMonths_(tz, 4, true).reverse().concat(admNextMonth_()), pending: items.filter(function (o) { return o.status === '추가 예정'; }).length, items: items, options: opt, max: n };
}
function admFixedSave_(ss, body) {
  var fx = ss.getSheetByName(ADM.FIXED), n = ADM.F_LAST - ADM.F_FIRST + 1;
  var cur = fx.getRange(ADM.F_FIRST, 4, n, 10).getValues();
  var free = [];
  cur.forEach(function (r, i) { if (r.every(function (x) { return x === '' || x == null; })) free.push(ADM.F_FIRST + i); });
  var c = { add: 0, change: 0, del: 0 };
  (body.rows || []).forEach(function (o) {
    var r = Number(o.r) || 0;
    if (r && (r < ADM.F_FIRST || r > ADM.F_LAST)) return;
    if (o.del) { if (r) { fx.getRange(r, 2, 1, 12).clearContent(); fx.getRange(r, 2).setValue(false); c.del++; } return; }
    var line = ADM_FX.map(function (f) {
      var x = o[f];
      if (f === 'use') return x === true;
      if (f === 'day') { var d = Math.round(Number(x)); return d >= 1 && d <= 31 ? d : ''; }
      if (f === 'a') { var a = admNum_(x); return a == null ? '' : a; }
      if (f === 't' && ADM2.TYPES.indexOf(String(x)) < 0) return '지출';
      x = String(x == null ? '' : x).slice(0, 120);
      return /^[=+@]/.test(x) ? "'" + x : x;
    });
    if (!r) { r = free.shift(); if (!r) throw new Error('고정 내역 칸이 부족해요 (' + ADM.F_LAST + '행까지)'); c.add++; } else c.change++;
    fx.getRange(r, 2, 1, 12).setValues([line]);
  });
  SpreadsheetApp.flush();
  var total = c.add + c.change + c.del;
  if (total) admLogSheet_(ss).appendRow([admBatchId_(ss), new Date(), '고정 내역 (새로 ' + c.add + ' · 고침 ' + c.change + ' · 지움 ' + c.del + ')', 0, total, 0, '', '', '고정 내역', '', '', '', '']);
  var res = admFixedList_(ss); res.count = c;
  return res;
}
function admFixedInsert_(ss) {
  var fixed = admFixed_(ss).map(function (o) { return o.line; });
  if (!fixed.length) return { ok: false, error: "'추가 예정'인 고정 내역이 없어요" };
  var id = admBatchId_(ss);
  var fx = ss.getSheetByName(ADM.FIXED), mo = fx.getRange('C4').getValue();
  var label = '고정 내역 ' + (mo instanceof Date ? Utilities.formatDate(mo, admTz_(ss), 'yyyy-MM') : '');
  var put = admAppend_(ss, fixed, id, label, 0, fixed.length, 0);
  if (!put.ok) return put;
  SpreadsheetApp.flush();
  admDashCacheClear_();
  var res = admFixedList_(ss);
  res.done = { id: id, start: put.start, end: put.end, count: fixed.length, sums: put.sums };
  return res;
}


/* ======================= 폴리오(내 증권) 평가액 가져오기 ======================= */
// '내 증권' 시트의 '자산기록' 탭(날짜, 계좌, 순자산)을 읽기만 해요. 증권사 키나 계좌번호는 쓰지 않아요.
// 시트 ID와 계좌 짝은 스크립트 속성(FOLIO_SHEET_ID, FOLIO_MAP)에만 저장돼요.
var FOLIO_TAB = '자산기록';
function admFolioRows_() {
  var id = PropertiesService.getScriptProperties().getProperty('FOLIO_SHEET_ID');
  if (!id) return null;
  var sh = SpreadsheetApp.openById(id).getSheetByName(FOLIO_TAB);
  if (!sh) throw new Error("내 증권 시트에 '" + FOLIO_TAB + "' 탭이 없어요");
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 3).getValues().map(function (r) {
    var d = r[0] instanceof Date ? Utilities.formatDate(r[0], 'Asia/Seoul', 'yyyy-MM-dd') : String(r[0]).slice(0, 10);
    return { d: d, acct: String(r[1]).replace(/^'/, ''), v: Number(r[2]) };
  }).filter(function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(x.d) && x.acct && isFinite(x.v); });
}
function admFolioMapGet_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('FOLIO_MAP') || '{}'); } catch (e) { return {}; } }
// 설정 탭에서 계좌 이름을 바꿔도 짝이 이어지게, 계좌가 있던 줄(FOLIO_ROWS)을 함께 기억해요.
// 짝이 있던 이름이 사라지고 그 줄에 처음 보는 이름이 있으면 같은 계좌로 봐요.
function admFolioMapSync_(ss) {
  var props = PropertiesService.getScriptProperties(), map = admFolioMapGet_(), old = {}, now = {}, at = {}, moved = false;
  try { old = JSON.parse(props.getProperty('FOLIO_ROWS') || '{}'); } catch (e) {}
  ss.getSheetByName('설정').getRange(ADM_ACC.FIRST, 2, ADM_ACC.LAST - ADM_ACC.FIRST + 1, 1).getValues().forEach(function (r, i) {
    var n = String(r[0]); if (n) { now[n] = ADM_ACC.FIRST + i; at[ADM_ACC.FIRST + i] = n; }
  });
  Object.keys(map).forEach(function (k) {
    var n = !now[k] && old[k] ? at[old[k]] : '';
    if (n && !old[n] && !map[n]) { map[n] = map[k]; delete map[k]; moved = true; }
  });
  if (moved) props.setProperty('FOLIO_MAP', JSON.stringify(map));
  if (JSON.stringify(old) !== JSON.stringify(now)) props.setProperty('FOLIO_ROWS', JSON.stringify(now));
  return map;
}
function admFolioAll_(ss, months, ends, items) {
  var out = { linked: false, names: [], map: admFolioMapSync_(ss), byFolio: {} };
  var rows;
  try { rows = admFolioRows_(); } catch (e) { out.error = '내 증권 시트를 읽지 못했어요 (' + (e && e.message || e) + ')'; out.linked = true; return out; }
  if (rows === null) return out;
  out.linked = true;
  var seen = {}, best = {};   // best[폴리오 계좌][달] = 그달 마지막 기록
  rows.forEach(function (x) {
    seen[x.acct] = true;
    var ym = x.d.slice(0, 7), b = best[x.acct] || (best[x.acct] = {});
    if (ends[ym] && x.d <= ends[ym] && (!b[ym] || x.d >= b[ym].d)) b[ym] = { d: x.d, v: Math.round(x.v) };
  });
  out.names = Object.keys(seen).sort();
  out.lastDate = rows.reduce(function (m, x) { return x.d > m ? x.d : m; }, '');
  out.byFolio = best;
  return out;
}
function admFolioSet_(body) {
  var props = PropertiesService.getScriptProperties();
  if (body.clear) { props.deleteProperty('FOLIO_SHEET_ID'); return { ok: true, linked: false }; }
  var m = String(body.url || '').match(/\/d\/([a-zA-Z0-9_-]{20,})/) || String(body.url || '').match(/^([a-zA-Z0-9_-]{25,})$/);
  if (!m) return { ok: false, error: "'내 증권' 시트 주소를 붙여 넣어 주세요 (docs.google.com/spreadsheets/d/… 형태)" };
  var sh;
  try { sh = SpreadsheetApp.openById(m[1]).getSheetByName(FOLIO_TAB); }
  catch (e) { return { ok: false, error: '시트를 열지 못했어요. 같은 구글 계정의 시트인지, 스크립트 편집기에서 checkFolio를 한 번 실행해 권한을 허용했는지 확인해 주세요 (' + (e && e.message || e) + ')' }; }
  if (!sh) return { ok: false, error: "그 시트에 '" + FOLIO_TAB + "' 탭이 없어요. 폴리오의 '내 증권' 시트가 맞는지 확인해 주세요" };
  props.setProperty('FOLIO_SHEET_ID', m[1]);
  return { ok: true, linked: true };
}
function admFolioMap_(ss, body) {
  var known = {}; admValAccounts_(ss).forEach(function (a) { known[a.acct] = true; });
  var map = admFolioMapGet_();
  Object.keys(body.map || {}).forEach(function (k) {
    if (!known[k]) return;
    var v = String(body.map[k] || '').slice(0, 80);
    if (v) map[k] = v; else delete map[k];
  });
  PropertiesService.getScriptProperties().setProperty('FOLIO_MAP', JSON.stringify(map));
  return { ok: true, map: map };
}
/** 처음 한 번 편집기에서 실행: 다른 시트를 읽는 권한을 허용하고, 연결돼 있으면 자산기록 줄 수를 보여 줘요. */
function checkFolio() {
  var rows = admFolioRows_();
  Logger.log(rows === null ? '권한 확인 끝. 이제 PC 화면 › 월말 평가액에서 내 증권 시트 주소를 넣어 주세요.' : '내 증권 자산기록 ' + rows.length + '줄을 읽었어요.');
  SpreadsheetApp.getActiveSpreadsheet();
}


/* ======================= 3단계: 가계부 내역 · 계좌·자산 ======================= */
function admDateIn_(v) {
  var m = String(v || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
function admTxt_(x, n) { x = String(x == null ? '' : x).slice(0, n || 120); return /^[=+@]/.test(x) ? "'" + x : x; }
function admMoreOptions_(ss) {
  var o = admOptions_(ss), debt = ss.getSheetByName('부채 관리');
  o.debts = debt ? debt.getRange('B9:B23').getValues().map(function (x) { return String(x[0]); }).filter(function (x) { return x && x.indexOf('부채') < 0 && x.indexOf('합계') < 0; }) : [];
  o.types = ADM2.TYPES;
  return o;
}

// ---------- 가계부 내역 ----------
// 채워진 줄을 한 번에 보내고, 달·구분·검색은 화면에서 바로 걸러요.
function admLedgerList_(ss) {
  var tz = admTz_(ss), last = admLedgerLast_(ss), rows = [];
  if (last >= ADM.L_FIRST) {
    var v = ss.getSheetByName(ADM.LEDGER).getRange(ADM.L_FIRST, 2, last - ADM.L_FIRST + 1, 12).getValues();   // B:M
    v.forEach(function (r, i) {
      if (r[0] === '' || r[0] == null) return;
      rows.push([ADM.L_FIRST + i, admYmd_(r[0], tz) || String(r[0]), String(r[1]), String(r[2]), String(r[3]), String(r[4]), typeof r[5] === 'number' ? r[5] : admNum_(r[5]), String(r[6]), String(r[7]), String(r[8]), String(r[9]), String(r[10]), String(r[11])]);
    });
  }
  return { ok: true, cols: ['r', 'd', 't', 'c', 's', 'n', 'a', 'p', 'o', 'i', 'l', 'm', 'b'], rows: rows, options: admMoreOptions_(ss) };
}
// 고치기 전 값(orig)이 지금 시트와 같을 때만 고쳐요. 그사이 시트가 바뀌었으면 그 줄은 건너뛰어요.
function admLedgerSave_(ss, body) {
  var tz = admTz_(ss), lg = ss.getSheetByName(ADM.LEDGER), c = { change: 0, del: 0, skip: 0 }, skipped = [];
  (body.rows || []).forEach(function (o) {
    var r = Number(o.r);
    if (!(r >= ADM.L_FIRST && r <= ADM.L_LAST)) return;
    var now = lg.getRange(r, 2, 1, 11).getValues()[0];
    var key = function (d, a, n) { return d + '|' + Number(a) + '|' + String(n).trim(); };
    var o0 = o.orig || {};
    if (key(admYmd_(now[0], tz), now[5], now[4]) !== key(o0.d, o0.a, o0.n)) { c.skip++; skipped.push(r); return; }
    if (o.del) { lg.getRange(r, 2, 1, ADM.BATCH_COL - 1).clearContent(); c.del++; return; }
    var d = admDateIn_(o.d), a = admNum_(o.a);
    if (!d || a == null) { c.skip++; skipped.push(r); return; }
    var t = ADM2.TYPES.indexOf(String(o.t)) >= 0 ? String(o.t) : now[1];
    lg.getRange(r, 2, 1, 11).setValues([[d, t, admTxt_(o.c), admTxt_(o.s), admTxt_(o.n), a, admTxt_(o.p), admTxt_(o.o), admTxt_(o.i), admTxt_(o.l), admTxt_(o.m)]]);
    c.change++;
  });
  var total = c.change + c.del;
  if (total) admLogSheet_(ss).appendRow([admBatchId_(ss), new Date(), '가계부 내역 (고침 ' + c.change + ' · 지움 ' + c.del + ')', 0, total, c.skip, '', '', '내역 고침', '', '', '', '']);
  admDashCacheClear_();
  SpreadsheetApp.flush();
  var res = admLedgerList_(ss); res.count = c; res.skipped = skipped;
  return res;
}

// ---------- 계좌·자산 ----------
var ADM_ACC = { FIRST: 38, LAST: 67 };   // 설정 B:K = 이름, 종류, 자산 구분, 소유자, 금융기관, 시작 잔액, 금리, 가입일, 만기일, 월 납입액
function admAccounts_(ss) {
  var tz = admTz_(ss), st = ss.getSheetByName('설정');
  var v = st.getRange(ADM_ACC.FIRST, 2, ADM_ACC.LAST - ADM_ACC.FIRST + 1, 10).getValues();
  var items = [];
  v.forEach(function (r, i) {
    if (r[0] === '') return;
    items.push({ r: ADM_ACC.FIRST + i, name: String(r[0]), kind: String(r[1]), group: String(r[2]), owner: String(r[3]), bank: String(r[4]),
      start: typeof r[5] === 'number' ? r[5] : null, rate: typeof r[6] === 'number' ? r[6] : null, from: admYmd_(r[7], tz), to: admYmd_(r[8], tz), monthly: typeof r[9] === 'number' ? r[9] : null });
  });
  var groups = st.getRange('I6:I12').getValues().map(function (x) { return String(x[0]); }).filter(Boolean);
  var owners = st.getRange('E6:E10').getValues().map(function (x) { return String(x[0]); }).filter(Boolean);
  var kinds = ['입출금', '파킹/CMA', '예금', '적금', '청약', 'ISA', '주식/펀드', '연금저축', 'IRP', '저축성 보험', '부동산', '기타'];
  items.forEach(function (it) { if (it.kind && kinds.indexOf(it.kind) < 0) kinds.push(it.kind); });
  var inv = ss.getSheetByName(ADM2.INV).getRange('B9:B23').getValues().map(function (x) { return String(x[0]); }).filter(Boolean);
  var fx = admFixedList_(ss).items;
  items.forEach(function (it) { it.inInv = inv.indexOf(it.name) >= 0; it.fixed = fx.filter(function (f) { return f.i === it.name && f.t === '저축/투자'; }).map(function (f) { return { r: f.r, use: f.use, day: f.day, a: f.a, o: f.o }; }); });
  return { ok: true, items: items, groups: groups, owners: owners, kinds: kinds, max: ADM_ACC.LAST - ADM_ACC.FIRST + 1 };
}
function admAccountSave_(ss, body) {
  var st = ss.getSheetByName('설정'), o = body || {};
  var rate = admNum_(o.rate); if (rate != null && rate > 1) rate = rate / 100;   // 3.5 → 3.5%
  var from = admDateIn_(o.from), to = admDateIn_(o.to), monthly = admNum_(o.monthly);
  var cur = admAccounts_(ss);
  if (cur.groups.indexOf(String(o.group)) < 0) return { ok: false, error: '자산 구분을 골라 주세요' };
  var r = Number(o.r) || 0, name = String(o.name || '').trim();
  var note = [];
  if (r) {
    var it = cur.items.filter(function (x) { return x.r === r; })[0];
    if (!it || it.name !== String(o.orig || '')) return { ok: false, error: '설정 탭의 계좌 줄이 그사이 바뀌었어요. 새로고침해 주세요' };
    // 이름과 시작 잔액은 바꾸지 않아요 (가계부 기록이 이름으로 이어져 있어요)
    st.getRange(r, 3, 1, 4).setValues([[admTxt_(o.kind, 30), String(o.group), admTxt_(o.owner, 20), admTxt_(o.bank, 40)]]);
    st.getRange(r, 8, 1, 4).setValues([[rate == null ? '' : rate, from || '', to || '', monthly == null ? '' : monthly]]);
    name = it.name;
  } else {
    if (!name) return { ok: false, error: '계좌 이름을 적어 주세요' };
    if (/\d{6,}|\d+-\d+-\d+/.test(name)) return { ok: false, error: '계좌번호 대신 "하은 새적금"처럼 부를 이름을 적어 주세요' };
    if (cur.items.some(function (x) { return x.name === name; })) return { ok: false, error: "'" + name + "' 계좌가 이미 있어요" };
    var v = st.getRange(ADM_ACC.FIRST, 2, ADM_ACC.LAST - ADM_ACC.FIRST + 1, 12).getValues();   // B:M, 메모만 있는 줄도 피함
    var free = 0;
    for (var i = 0; i < v.length; i++) if (v[i].every(function (x) { return x === '' || x == null; })) { free = ADM_ACC.FIRST + i; break; }
    if (!free) return { ok: false, error: '설정 탭 계좌 표에 빈 줄이 없어요 (' + ADM_ACC.LAST + '행까지)' };
    // 시작 잔액(G)은 시작 연도 1/1 기준이라 새 계좌는 비워 둬요. 잔액은 가계부 입금으로 쌓여요.
    st.getRange(free, 2, 1, 10).setValues([[admTxt_(name, 40), admTxt_(o.kind, 30), String(o.group), admTxt_(o.owner, 20), admTxt_(o.bank, 40), '', rate == null ? '' : rate, from || '', to || '', monthly == null ? '' : monthly]]);
    r = free;
    if (o.group === '투자' || o.group === '연금') {
      var inv = ss.getSheetByName(ADM2.INV), iv = inv.getRange('B9:B23').getValues(), slot = 0;
      for (var k = 0; k < iv.length; k++) if (iv[k][0] === '') { slot = 9 + k; break; }
      if (slot) { inv.getRange(slot, 2).setValue(name); note.push('투자금 관리 표에도 넣었어요'); } else note.push('투자금 관리 표에 빈 줄이 없어 넣지 못했어요');
    }
  }
  // 고정 내역의 저축/투자 줄 (입금 계좌 = 이 계좌): 하나면 같이 맞추고, 없으면 원할 때 새로 만들고, 여럿이면 건드리지 않아요
  var mine = admFixedList_(ss).items.filter(function (f) { return f.i === name && f.t === '저축/투자'; });
  if (mine.length > 1) { if (o.fixedEdit || o.fixed) note.push('고정 내역에 이 계좌 줄이 ' + mine.length + '개라 고정 내역 화면에서 직접 고쳐 주세요'); }
  else if (mine.length === 1 && (o.fixedEdit || (monthly > 0 && Number(mine[0].a) !== monthly))) {
    var f0 = mine[0], fe = o.fixedEdit || {}, row = {};
    ADM_FX.forEach(function (k) { row[k] = f0[k]; });
    row.r = f0.r;
    if ('use' in fe) row.use = fe.use === true;
    if (fe.day) row.day = Math.round(Number(fe.day));
    if (fe.from) row.o = String(fe.from);
    if (monthly > 0) row.a = monthly;
    admFixedSave_(ss, { rows: [row] });
    note.push('고정 내역 줄도 맞췄어요 (' + (row.use ? '켜짐' : '꺼짐') + ', 매달 ' + row.day + '일 ' + Math.round(Number(row.a) || 0).toLocaleString() + '원, ' + row.o + '에서)');
  }
  if (!mine.length && o.fixed && monthly > 0) {
    var day = Math.round(Number(o.fixed.day)) || (from ? from.getDate() : 25);
    if (!String(o.fixed.from || '')) return { ok: false, error: '매달 돈이 나갈 계좌를 골라 주세요' };
    admFixedSave_(ss, { rows: [{ r: 0, use: true, day: day, t: '저축/투자', c: '', s: '', n: name + ' 납입', a: monthly, p: '', o: o.fixed.from, i: name, l: '', m: '' }] });
    note.push('고정 내역에 매달 ' + day + '일 ' + Math.round(monthly).toLocaleString() + '원 줄을 넣었어요');
  }
  SpreadsheetApp.flush();
  admLogSheet_(ss).appendRow([admBatchId_(ss), new Date(), (o.r ? '계좌 고침 ' : '계좌 추가 ') + name, 0, 1, 0, '', '', '계좌', '', '', '', '']);
  admDashCacheClear_();
  var res = admAccounts_(ss); res.saved = { r: r, name: name, notes: note };
  return res;
}


/* ======================= 회비 · 부채 · 투자 시작 원금 ======================= */
// '회비 관리' B:F, '부채 관리' B:M, '투자금 관리' B·E 의 9~23행 입력 칸에만 써요. 나머지 칸은 수식이라 저절로 다시 계산돼요.
// 회비와 부채는 가계부 기록의 '연결' 칸이 이름으로 찾으니, 이미 쓴 이름은 바꾸거나 지우지 않아요.
var ADM_PL = {
  FIRST: 9, LAST: 23, INTEREST: '이자',   // 통장 이자 맞추기가 이 이름으로 찾음
  DUE: { tab: '회비 관리', what: '회비', cols: 5, head: '회비명' }, DEBT: { tab: '부채 관리', what: '부채', cols: 12, head: '부채명' },
  KINDS: ['주택담보대출', '전세대출', '신용대출', '마이너스통장', '학자금대출', '자동차할부', '카드할부', '기타'],
  METHODS: ['원리금균등', '원금균등', '만기일시', '할부', '기타']
};
function admPlanRows_(ss, tab, head, cols) {
  var sh = ss.getSheetByName(tab);
  if (!sh || String(sh.getRange(ADM_PL.FIRST - 1, 2).getValue()).indexOf(head) !== 0) throw new Error("'" + tab + "' 탭의 표 위치가 바뀌어서 멈췄어요");
  return sh.getRange(ADM_PL.FIRST, 2, ADM_PL.LAST - ADM_PL.FIRST + 1, cols).getValues();
}
function admPlans_(ss) {
  var tz = admTz_(ss), st = ss.getSheetByName('설정'), n = ADM_PL.LAST - ADM_PL.FIRST + 1;
  var num = function (x) { return typeof x === 'number' ? x : null; };
  // 이름마다 몇 번 쓰였는지: 가계부 기록 K, 고정 내역 L. 계좌마다 이체가 몇 줄인지도 셈
  var use = {}, moves = {}, fixed = {}, hit = function (k, f) { k = String(k); if (k) { var u = use[k] || (use[k] = { l: 0, f: 0, m: 0 }); u[f]++; } };
  var last = admLedgerLast_(ss);
  if (last >= ADM.L_FIRST) ss.getSheetByName(ADM.LEDGER).getRange(ADM.L_FIRST, 3, last - ADM.L_FIRST + 1, 9).getValues().forEach(function (v) {   // C:K
    hit(v[8], 'l');
    if (v[0] === '이체') [v[6], v[7]].forEach(function (a) { if (a !== '') moves[a] = (moves[a] || 0) + 1; });
  });
  ss.getSheetByName(ADM.FIXED).getRange(ADM.F_FIRST, 2, ADM.F_LAST - ADM.F_FIRST + 1, 12).getValues().forEach(function (v) {   // B:M
    var k = String(v[10]); if (!k) return;
    hit(k, 'f'); (fixed[k] || (fixed[k] = [])).push({ use: v[0] === true, day: num(v[1]), t: String(v[2]), a: num(v[6]) });
  });
  var sig = function (v, cols) { return JSON.stringify(v.slice(0, cols)); };
  var base = function (v, i, D) { var k = String(v[0]); return { r: ADM_PL.FIRST + i, name: k, sig: sig(v, D.cols), use: use[k] || { l: 0, f: 0, m: 0 }, fixed: fixed[k] || [] }; };

  var dues = [], debts = [], inv = [], inTable = {};
  admPlanRows_(ss, ADM_PL.DUE.tab, ADM_PL.DUE.head, 8).forEach(function (v, i) {   // B:I
    if (v[0] === '') return;
    var o = base(v, i, ADM_PL.DUE);
    o.acct = String(v[1]); o.monthly = num(v[2]); o.target = num(v[3]); o.start = num(v[4]); o.balance = num(v[7]); o.lock = o.name.trim() === ADM_PL.INTEREST;
    dues.push(o);
  });
  admPlanRows_(ss, ADM_PL.DEBT.tab, ADM_PL.DEBT.head, 14).forEach(function (v, i) {   // B:O
    if (v[0] === '') return;
    var o = base(v, i, ADM_PL.DEBT);
    o.kind = String(v[1]); o.owner = String(v[2]); o.bank = String(v[3]); o.principal = num(v[4]); o.rate = num(v[5]); o.method = String(v[6]);
    o.from = admYmd_(v[7], tz); o.to = admYmd_(v[8], tz); o.monthly = num(v[9]); o.baseDate = admYmd_(v[10], tz); o.base = num(v[11]); o.balance = num(v[13]);
    debts.push(o);
  });
  var acc = st.getRange(ADM_ACC.FIRST, 2, ADM_ACC.LAST - ADM_ACC.FIRST + 1, 6).getValues().filter(function (v) { return v[0] !== ''; }), first = {};   // B:G
  acc.forEach(function (v) { first[v[0]] = num(v[5]) || 0; });
  admPlanRows_(ss, ADM2.INV, '투자 계좌', 8).forEach(function (v, i) {   // B:I
    if (v[0] === '') return;
    inTable[v[0]] = true;
    inv.push({ r: ADM_PL.FIRST + i, name: String(v[0]), sig: sig([v[0], v[3]], 2), group: String(v[1]), owner: String(v[2]), start: num(v[3]), first: first[v[0]] || 0, net: num(v[4]), principal: num(v[5]), value: num(v[6]) });
  });
  acc.forEach(function (v) { if ((v[2] === '투자' || v[2] === '연금') && !inTable[v[0]]) inv.push({ r: 0, name: String(v[0]), sig: '', group: String(v[2]), owner: String(v[3]), start: null, first: first[v[0]], net: null, principal: null, value: null }); });
  return {
    ok: true, dues: dues, debts: debts, inv: inv, max: n, moves: moves, startYear: num(st.getRange('C6').getValue()),
    accounts: acc.map(function (v) { return String(v[0]); }), owners: st.getRange('E6:E9').getValues().map(function (x) { return String(x[0]); }).filter(Boolean),
    kinds: ADM_PL.KINDS, methods: ADM_PL.METHODS
  };
}
function admPlanDone_(ss, what, msg) {
  SpreadsheetApp.flush();
  admLogSheet_(ss).appendRow([admBatchId_(ss), new Date(), msg, 0, 1, 0, '', '', what, '', '', '', '']);
  admDashCacheClear_();
  var res = admPlans_(ss); res.saved = { msg: msg };
  return res;
}
// 고칠 줄 찾기. 화면에서 본 뒤 시트의 입력 칸이 하나라도 바뀌었으면 null
function admPlanFind_(list, o) { return list.filter(function (x) { return x.r === Number(o.r) && x.sig === String(o.sig); })[0] || null; }
function admPlanName_(cur, it, name, D) {
  if (it && it.name === name) return '';
  var bad = admBadName_(name, D.what), why = it ? admUsed_(it.use) : '';
  if (bad) return bad;
  if (/\d{6,}|\d+-\d+-\d+/.test(name)) return '계좌번호 대신 부를 이름을 적어 주세요';
  if (name.indexOf('부채') >= 0 || name.indexOf('합계') >= 0) return "이름에 '부채'나 '합계'를 넣으면 시트의 제목 줄과 헷갈려서 쓸 수 없어요";
  if (admSame_(name, ADM_PL.INTEREST) || (it && it.lock)) return "'" + ADM_PL.INTEREST + "'는 통장 이자 맞추기가 쓰는 이름이라 바꾸거나 새로 만들 수 없어요";
  if (why) return "'" + it.name + "'은(는) " + why + '에서 쓰고 있어서 이름을 바꿀 수 없어요';
  if (cur.dues.concat(cur.debts).some(function (x) { return x !== it && admSame_(x.name, name); })) return "'" + name + "' 이름이 회비나 부채에 이미 있어요";
  return '';
}
function admPlanWrite_(ss, D, it, line) {
  var sh = ss.getSheetByName(D.tab), r = it ? it.r : 0;
  if (!r) {
    var v = admPlanRows_(ss, D.tab, D.head, D.cols);
    for (var i = 0; i < v.length && !r; i++) if (v[i].every(function (x) { return x === ''; })) r = ADM_PL.FIRST + i;
    if (!r) return false;
  }
  sh.getRange(r, 2, 1, D.cols).setValues([line]);
  return true;
}
// 줄을 지우고 아래 줄을 한 칸씩 올림 (대시보드가 빈 줄에서 읽기를 멈춰서 가운데가 비면 안 됨)
function admPlanDel_(ss, D, r) {
  var g = ss.getSheetByName(D.tab).getRange(ADM_PL.FIRST, 2, ADM_PL.LAST - ADM_PL.FIRST + 1, D.cols), f = g.getFormulas();
  var v = g.getValues().map(function (row, i) { return row.map(function (x, j) { return f[i][j] || x; }); });
  v.splice(r - ADM_PL.FIRST, 1); v.push(v[0].map(function () { return ''; }));
  g.setValues(v);
}
function admPlanAsk_(o, why) { return why.length && o.force !== true ? { ok: false, ask: true, error: why.join(' ') } : null; }

// ---------- 회비 ----------
function admDueSave_(ss, o) {
  var D = ADM_PL.DUE, cur = admPlans_(ss), it = null, name = String(o.name == null ? '' : o.name).trim(), why = [], ask;
  if (o.r) { it = admPlanFind_(cur.dues, o); if (!it) return ADM_MOVED; }
  // 어떤 통장이 처음 회비 통장이 되거나 더는 아니게 되면, 그 통장의 지난 이체가 정산에 들어가거나 빠져요
  var others = function (a) { return cur.dues.some(function (x) { return x !== it && x.acct === a; }); };
  var shift = function (a) { if (a && cur.moves[a] && !others(a)) why.push("'" + a + "'의 지난 이체 " + cur.moves[a] + '줄이 정산 계산에서 회비로 다뤄지는지가 바뀌어 지난 정산 금액이 달라질 수 있어요.'); };
  if (o.del) {
    if (!it) return ADM_MOVED;
    if (it.lock) return { ok: false, error: "'" + it.name + "'는 통장 이자 맞추기가 쓰는 회비라 지울 수 없어요" };
    if (admUsed_(it.use)) return { ok: false, error: "'" + it.name + "'은(는) " + admUsed_(it.use) + '에서 쓰고 있어서 지울 수 없어요' };
    shift(it.acct);
    if ((ask = admPlanAsk_(o, why))) return ask;
    admPlanDel_(ss, D, it.r);
    return admPlanDone_(ss, '회비', '회비 지움: ' + it.name);
  }
  var bad = admPlanName_(cur, it, name, D), acct = String(o.acct || ''), monthly = admNum_(o.monthly), target = admNum_(o.target), start = admNum_(o.start);
  if (bad) return { ok: false, error: bad };
  if (!(it && it.acct === acct)) {
    if (cur.accounts.indexOf(acct) < 0) return { ok: false, error: '돈을 모아 두는 통장을 골라 주세요' };
    if (it && (it.lock || it.use.l)) return { ok: false, error: it.lock ? "'" + it.name + "'의 통장은 통장 이자 맞추기가 써서 여기서 바꿀 수 없어요" : '지난 기록 ' + it.use.l + '줄이 ' + it.acct + ' 기준으로 적혀 있어서, 통장을 바꾸면 회비 잔액이 틀어져요. 새 통장으로 모으려면 회비를 새로 추가해 주세요' };
    if (it) shift(it.acct);
    shift(acct);
  }
  if ([monthly, target, start].some(function (x) { return x != null && (!isFinite(x) || x < 0); })) return { ok: false, error: '금액은 0원 이상으로 적어 주세요' };
  if (it ? (it.start || 0) !== (start || 0) : start) why.push('시작 잔액은 ' + cur.startYear + '년 1월 1일부터 있던 돈으로 계산돼서, 지난달들의 회비 잔액도 함께 바뀌어요.');
  if (!(it && it.name === name)) { var old = admPlanOrphan_(ss, name); if (old) why.push("가계부 기록에 '" + name + "'(으)로 연결된 " + old + '줄이 이미 있어서 그 줄도 함께 계산돼요.'); }
  if ((ask = admPlanAsk_(o, why))) return ask;
  var v = function (x) { return x == null ? '' : x; };
  if (!admPlanWrite_(ss, D, it, [name, acct, v(monthly), v(target), v(start)])) return { ok: false, error: '회비 표가 다 찼어요 (' + cur.max + '개까지)' };
  return admPlanDone_(ss, '회비', (it ? '회비 고침: ' : '회비 추가: ') + name);
}
function admPlanOrphan_(ss, name) {
  var last = admLedgerLast_(ss);
  return last < ADM.L_FIRST ? 0 : ss.getSheetByName(ADM.LEDGER).getRange(ADM.L_FIRST, 11, last - ADM.L_FIRST + 1, 1).getValues().filter(function (v) { return String(v[0]) === name; }).length;
}

// ---------- 부채 ----------
function admDebtSave_(ss, o) {
  var D = ADM_PL.DEBT, cur = admPlans_(ss), it = null, name = String(o.name == null ? '' : o.name).trim(), why = [], ask;
  if (o.r) { it = admPlanFind_(cur.debts, o); if (!it) return ADM_MOVED; }
  if (o.del) {
    if (!it) return ADM_MOVED;
    if (admUsed_(it.use)) return { ok: false, error: "'" + it.name + "'은(는) " + admUsed_(it.use) + '에서 쓰고 있어서 지울 수 없어요' };
    if ((ask = admPlanAsk_(o, ['지우면 지난달들의 부채에서도 ' + Math.round(it.balance || 0).toLocaleString() + '원이 빠져 순자산이 그만큼 늘어나 보여요. 다 갚은 것이면 지우지 말고 가계부에 부채상환으로 적어 주세요.']))) return ask;
    admPlanDel_(ss, D, it.r);
    return admPlanDone_(ss, '부채', '부채 지움: ' + it.name);
  }
  var bad = admPlanName_(cur, it, name, D);
  if (bad) return { ok: false, error: bad };
  var kind = String(o.kind || ''), owner = String(o.owner || ''), method = String(o.method || '');
  if (cur.kinds.indexOf(kind) < 0 && !(it && it.kind === kind)) return { ok: false, error: '종류를 골라 주세요' };
  if (cur.owners.indexOf(owner) < 0 && !(it && it.owner === owner)) return { ok: false, error: '사용자를 골라 주세요' };
  if (cur.methods.indexOf(method) < 0 && !(it && it.method === method)) return { ok: false, error: '갚는 방식을 골라 주세요' };
  var principal = admNum_(o.principal), rate = admNum_(o.rate), monthly = admNum_(o.monthly), base = admNum_(o.base);
  if (!(principal > 0) || !isFinite(principal)) return { ok: false, error: '빌린 원금을 적어 주세요' };
  if (rate != null && !(rate >= 0 && rate < 1)) return { ok: false, error: '금리는 0%에서 100% 사이로 적어 주세요' };
  if ([monthly, base].some(function (x) { return x != null && (!isFinite(x) || x < 0); })) return { ok: false, error: '금액은 0원 이상으로 적어 주세요' };
  // 날짜가 조금이라도 이상하면 멈춤 (2026-02-31처럼 없는 날은 다음 달로 넘어가 버려서 다시 비교)
  var tz = admTz_(ss), dates = {}, names = { from: '빌린 날', to: '만기일', baseDate: '잔액 기준일' };
  for (var k in names) {
    var s = String(o[k] == null ? '' : o[k]).trim(), d = s ? admDateIn_(s) : null;
    if (s && admYmd_(d, tz) !== s) return { ok: false, error: names[k] + '을 2026-12-31 모양으로 적어 주세요' };
    dates[k] = d;
  }
  if (!dates.from) return { ok: false, error: '빌린 날을 적어 주세요' };
  if (dates.to && dates.to <= dates.from) return { ok: false, error: '만기일이 빌린 날보다 빨라요' };
  if (!dates.baseDate !== (base == null)) return { ok: false, error: '지금 남은 금액과 그 기준일은 둘 다 적거나 둘 다 비워 주세요' };
  if (dates.baseDate && dates.baseDate < dates.from) return { ok: false, error: '잔액 기준일이 빌린 날보다 빨라요' };
  if (it && (it.principal !== principal || it.from !== admYmd_(dates.from, tz) || it.baseDate !== admYmd_(dates.baseDate, tz) || it.base !== base)) why.push('원금, 빌린 날, 남은 금액을 바꾸면 지난달들의 부채와 순자산도 다시 계산돼요.');
  if (!(it && it.name === name)) { var old = admPlanOrphan_(ss, name); if (old) why.push("가계부 기록에 '" + name + "'(으)로 연결된 " + old + '줄이 이미 있어서 그 줄도 함께 계산돼요.'); }
  if ((ask = admPlanAsk_(o, why))) return ask;
  var v = function (x) { return x == null ? '' : x; };
  if (!admPlanWrite_(ss, D, it, [name, kind, owner, admTxt_(o.bank, 40), principal, v(rate), method, dates.from, v(dates.to), v(monthly), v(dates.baseDate), v(base)])) return { ok: false, error: '부채 표가 다 찼어요 (' + cur.max + '개까지)' };
  return admPlanDone_(ss, '부채', (it ? '부채 고침: ' : '부채 추가: ') + name);
}

// ---------- 투자 시작 원금 ----------
// 비우면 설정 탭의 시작 잔액을 원금으로 봐요. 표에 없는 투자·연금 계좌는 빈 줄에 함께 넣어요.
function admPrincipalSave_(ss, o) {
  var cur = admPlans_(ss), it = cur.inv.filter(function (x) { return x.r === Number(o.r) && x.name === String(o.name) && x.sig === String(o.sig); })[0];
  if (!it) return ADM_MOVED;
  var v = admNum_(o.start), sh = ss.getSheetByName(ADM2.INV), r = it.r;
  if (v != null && (!isFinite(v) || v < 0)) return { ok: false, error: '시작 원금은 0원 이상으로 적어 주세요' };
  if (!r) {
    var t = sh.getRange(ADM_PL.FIRST, 2, cur.max, 4).getValues();
    for (var i = 0; i < t.length && !r; i++) if (t[i][0] === '' && t[i][3] === '') r = ADM_PL.FIRST + i;
    if (!r) return { ok: false, error: '투자금 관리 표가 다 찼어요 (' + cur.max + '개까지)' };
    sh.getRange(r, 2).setValue(it.name);
  }
  sh.getRange(r, 5).setValue(v == null ? '' : v);
  return admPlanDone_(ss, '투자 원금', '투자 시작 원금: ' + it.name + ' ' + (v == null ? '비움' : Math.round(v).toLocaleString() + '원'));
}


/* ======================= 4단계: 분류 · 결제수단 · 앱 카테고리 연결 ======================= */
// 설정 탭: 분류 표(대분류가 한 칸씩 오른쪽으로), 결제수단 표 B:H. 앱 가져오기 탭: 변환 규칙 표.
// 이미 쓴 이름은 바꾸거나 지우지 않아요 (가계부 기록이 이름으로 이어져 있어요).
var ADM_CAT = {
  '수입': { HEAD: 71, SUB: 72, SUB_LAST: 81, LAST: 8 },               // C:H
  '지출': { HEAD: 85, BUDGET: 86, SUB: 87, SUB_LAST: 98, LAST: 17 },  // C:O, 모자라면 Q까지 늘림
  LIST: 28, LIST_FIRST: 6                                              // AB 대분류 목록, AC 소분류 목록
};
var ADM_PAY = { FIRST: 14, LAST: 33, KINDS: ['신용카드', '체크카드', '현금', '계좌이체', '간편결제', '상품권/포인트'] };
var ADM_MAP = { FIRST: 5, LAST: 59, PAY_LAST: 24, EXCL: '(제외)' };

function admA1_(col) { var s = ''; while (col > 0) { s = String.fromCharCode(65 + (col - 1) % 26) + s; col = Math.floor((col - 1) / 26); } return s; }
function admSame_(a, b) { return String(a).trim().toLowerCase() === String(b).trim().toLowerCase(); }
function admBadName_(x, what) {
  if (!x) return what + ' 이름을 적어 주세요';
  if (x.length > 20) return what + ' 이름은 20자까지 적을 수 있어요';
  if (/^[=+@'\-]/.test(x) || x.indexOf('|') >= 0) return what + " 이름은 = + @ - ' 로 시작하거나 | 를 넣을 수 없어요";
  if (/^[\d\s.,:\/%\-]+$/.test(x) || /^(true|false)$/i.test(x)) return what + ' 이름에 글자를 넣어 주세요 (숫자만 있으면 시트가 날짜나 금액으로 바꿔요)';
  if (['월 예산', '합계', '미분류', ADM_MAP.EXCL].indexOf(x) >= 0 || x.indexOf('대분류') === 0) return "'" + x + "'은(는) 시트에서 따로 쓰는 이름이에요";
  return '';
}
function admCats_(ss) {
  var st = ss.getSheetByName('설정'), ap = ss.getSheetByName(ADM.IMPORT), fx = ss.getSheetByName(ADM.FIXED);
  var v = st.getRange(1, 1, 98, 17).getValues();
  if (String(v[ADM_CAT['수입'].HEAD - 1][1]).indexOf('대분류') !== 0 || String(v[ADM_CAT['지출'].HEAD - 1][1]).indexOf('대분류') !== 0 || String(v[ADM_CAT['지출'].BUDGET - 1][1]) !== '월 예산')
    throw new Error('설정 탭의 분류 표 위치가 바뀌어서 멈췄어요');

  // 어디에 몇 번 쓰였는지: 가계부 기록 · 고정 내역 · 앱 연결
  var use = {}, hit = function (k, f) { var u = use[k] || (use[k] = { l: 0, f: 0, m: 0 }); u[f]++; };
  var count = function (t, c, s, p, f) {
    if (c !== '') { hit('c|' + t + '|' + c, f); if (s !== '') hit('s|' + t + '|' + c + '|' + s, f); }
    if (p !== '') hit('p|' + p, f);
  };
  var last = admLedgerLast_(ss);
  if (last >= ADM.L_FIRST) ss.getSheetByName(ADM.LEDGER).getRange(ADM.L_FIRST, 3, last - ADM.L_FIRST + 1, 6).getValues().forEach(function (r) { count(r[0], r[1], r[2], r[5], 'l'); });
  if (fx) fx.getRange(ADM.F_FIRST, 4, ADM.F_LAST - ADM.F_FIRST + 1, 6).getValues().forEach(function (r) { count(r[0], r[1], r[2], r[5], 'f'); });
  var maps = [], pmaps = [], mapFree = 0;
  ap.getRange(ADM_MAP.FIRST, 30, ADM_MAP.LAST - ADM_MAP.FIRST + 1, 4).getValues().forEach(function (r, i) {   // AD:AG
    if (r[1] === '') { if (r[0] === '' && r[2] === '' && r[3] === '') mapFree++; return; }
    maps.push({ r: ADM_MAP.FIRST + i, t: String(r[0]), app: String(r[1]), c: String(r[2]), s: String(r[3]) });
    count(r[0], r[2], r[3], '', 'm');
  });
  ap.getRange(ADM_MAP.FIRST, 43, ADM_MAP.PAY_LAST - ADM_MAP.FIRST + 1, 3).getValues().forEach(function (r, i) {   // AQ:AS
    if (r[0] === '') return;
    pmaps.push({ r: ADM_MAP.FIRST + i, app: String(r[0]), pay: String(r[1]), acct: String(r[2]) });
    count('', '', '', r[1], 'm');
  });
  var used = function (k) { return use[k] || { l: 0, f: 0, m: 0 }; };

  var loan = String(v[7][2]), cats = {};
  ['지출', '수입'].forEach(function (t) {
    var D = ADM_CAT[t], list = [];
    for (var c = 3; c <= D.LAST; c++) {
      var name = String(v[D.HEAD - 1][c - 1]);
      if (name === '') continue;
      var subs = [];
      for (var r = D.SUB; r <= D.SUB_LAST; r++) {
        var s = String(v[r - 1][c - 1]);
        if (s !== '') subs.push({ r: r, name: s, use: used('s|' + t + '|' + name + '|' + s), lock: t === '지출' && s === loan });
      }
      list.push({ col: c, name: name, budget: D.BUDGET && typeof v[D.BUDGET - 1][c - 1] === 'number' ? v[D.BUDGET - 1][c - 1] : null, use: used('c|' + t + '|' + name), subs: subs });
    }
    cats[t] = { list: list, max: D.LAST - 2, subMax: D.SUB_LAST - D.SUB + 1 };
  });
  var pays = [];
  for (var p = ADM_PAY.FIRST; p <= ADM_PAY.LAST; p++) {
    var w = v[p - 1];
    if (w[1] !== '') pays.push({ r: p, name: String(w[1]), kind: String(w[2]), owner: String(w[3]), acct: String(w[4]), bank: String(w[5]), day: String(w[6]), memo: String(w[7]), use: used('p|' + w[1]) });
  }
  var pick = function (from, to, col) { var o = []; for (var i = from; i <= to; i++) if (v[i - 1][col] !== '') o.push(String(v[i - 1][col])); return o; };
  return {
    ok: true, cats: cats, pays: pays, payMax: ADM_PAY.LAST - ADM_PAY.FIRST + 1, maps: maps, mapFree: mapFree, pmaps: pmaps,
    owners: pick(6, 9, 4), accounts: pick(ADM_ACC.FIRST, ADM_ACC.LAST, 1), kinds: ADM_PAY.KINDS, excl: ADM_MAP.EXCL, options: admOptions_(ss)
  };
}
function admUsed_(u) {
  var w = [];
  if (u.l) w.push('가계부 기록 ' + u.l + '줄'); if (u.f) w.push('고정 내역 ' + u.f + '줄'); if (u.m) w.push('앱 연결 ' + u.m + '줄');
  return w.join(', ');
}
var ADM_MOVED = { ok: false, error: '시트의 이 줄이 그사이 바뀌었어요. 새 내용을 보고 다시 해 주세요' };
function admCatsDone_(ss, what, msg, mapChanged) {
  SpreadsheetApp.flush();
  // 변환 규칙이 바뀌면 미리보기에서 본 분류와 달라질 수 있어, 올리던 파일은 다시 올리게 함
  if (mapChanged) PropertiesService.getScriptProperties().deleteProperty('ADM_PENDING');
  admLogSheet_(ss).appendRow([admBatchId_(ss), new Date(), msg, 0, 1, 0, '', '', what, '', '', '', '']);
  admDashCacheClear_();
  var res = admCats_(ss); res.saved = { msg: msg };
  return res;
}

// ---------- 분류 ----------
function admCatSave_(ss, o) {
  var t = String(o.t), D = t === '수입' || t === '지출' ? ADM_CAT[t] : null;
  if (!D) return { ok: false, error: '수입인지 지출인지 골라 주세요' };
  var st = ss.getSheetByName('설정'), cur = admCats_(ss).cats[t], name = String(o.name == null ? '' : o.name).trim(), op = String(o.op), bad;
  var cat = cur.list.filter(function (x) { return x.col === Number(o.col) && x.name === String(o.cat); })[0];
  if (op !== 'addCat' && !cat) return ADM_MOVED;

  if (op === 'addCat') {
    if ((bad = admBadName_(name, '대분류'))) return { ok: false, error: bad };
    if (cur.list.some(function (x) { return admSame_(x.name, name); })) return { ok: false, error: "'" + name + "' 대분류가 이미 있어요" };
    var subs = [];
    for (var i = 0; i < (o.subs || []).length; i++) {
      var s = String(o.subs[i]).trim(); if (!s) continue;
      if ((bad = admBadName_(s, '소분류'))) return { ok: false, error: bad };
      if (subs.some(function (x) { return admSame_(x, s); })) return { ok: false, error: "소분류 '" + s + "'을(를) 두 번 적었어요" };
      subs.push(s);
    }
    if (!subs.length) return { ok: false, error: '소분류를 하나 이상 적어 주세요' };
    if (subs.length > cur.subMax) return { ok: false, error: '소분류는 ' + cur.subMax + '개까지 넣을 수 있어요' };
    var budget = admNum_(o.budget);
    if (budget != null && budget < 0) return { ok: false, error: '월 예산은 0원 이상으로 적어 주세요' };
    var taken = {}, col = 0; cur.list.forEach(function (x) { taken[x.col] = true; });
    for (var c = 3; c <= D.LAST && !col; c++) if (!taken[c]) col = c;
    if (!col) return { ok: false, error: t + ' 대분류는 ' + cur.max + '개까지 넣을 수 있어요' };
    if (t === '지출') admCatWiden_(ss, col);   // 이름을 쓰기 전에 자리부터 만듦. 중간에 멈춰도 다시 하면 이어서 됨
    st.getRange(D.SUB, col, subs.length, 1).setValues(subs.map(function (x) { return [x]; }));
    if (D.BUDGET) st.getRange(D.BUDGET, col).setValue(budget == null ? '' : budget);
    st.getRange(D.HEAD, col).setValue(name);
    return admCatsDone_(ss, '분류', t + ' 대분류 추가: ' + name + ' (' + subs.join(', ') + ')');
  }
  if (op === 'addSub') {
    if ((bad = admBadName_(name, '소분류'))) return { ok: false, error: bad };
    if (cat.subs.some(function (x) { return admSame_(x.name, name); })) return { ok: false, error: cat.name + "에 '" + name + "'이(가) 이미 있어요" };
    var has = {}, row = 0; cat.subs.forEach(function (x) { has[x.r] = true; });
    for (var r = D.SUB; r <= D.SUB_LAST && !row; r++) if (!has[r]) row = r;
    if (!row) return { ok: false, error: cat.name + '의 소분류 ' + cur.subMax + '칸이 다 찼어요' };
    st.getRange(row, cat.col).setValue(name);
    return admCatsDone_(ss, '분류', t + ' 소분류 추가: ' + cat.name + ' › ' + name);
  }

  // 이름 바꾸기 · 지우기: 아직 안 쓴 것만
  var sub = null;
  if (o.sub) { sub = cat.subs.filter(function (x) { return x.name === String(o.sub); })[0]; if (!sub) return ADM_MOVED; }
  var it = sub || cat, why = admUsed_(it.use);
  if (sub ? sub.lock : cat.subs.some(function (x) { return x.lock; })) return { ok: false, error: '대출 이자로 정해 둔 분류라 바꾸거나 지울 수 없어요' };
  if (why) return { ok: false, error: "'" + it.name + "'은(는) " + why + '에서 쓰고 있어서 바꾸거나 지울 수 없어요' };
  if (op === 'rename') {
    if ((bad = admBadName_(name, sub ? '소분류' : '대분류'))) return { ok: false, error: bad };
    if ((sub ? cat.subs : cur.list).some(function (x) { return x !== it && admSame_(x.name, name); })) return { ok: false, error: "'" + name + "'이(가) 이미 있어요" };
    st.getRange(sub ? sub.r : D.HEAD, cat.col).setValue(name);
    return admCatsDone_(ss, '분류', '분류 이름 바꿈: ' + it.name + ' → ' + name);
  }
  if (op === 'del') {
    if (sub) {   // 아래 칸을 한 칸씩 올려 빈칸이 남지 않게
      if (cat.subs.length === 1) return { ok: false, error: '소분류가 하나는 있어야 해요. 대분류를 통째로 지워 주세요' };
      var left = cat.subs.filter(function (x) { return x !== sub; }).map(function (x) { return [x.name]; });
      while (left.length < cur.subMax) left.push(['']);
      st.getRange(D.SUB, cat.col, cur.subMax, 1).setValues(left);
    } else {
      st.getRange(D.HEAD, cat.col).setValue('');
      if (D.BUDGET) st.getRange(D.BUDGET, cat.col).setValue('');
      st.getRange(D.SUB, cat.col, cur.subMax, 1).clearContent();
    }
    return admCatsDone_(ss, '분류', '분류 지움: ' + (sub ? cat.name + ' › ' : '') + it.name);
  }
  return { ok: false, error: '모르는 요청이에요' };
}
// 월 예산: 여러 분류를 한 번에. 하나라도 시트와 어긋나면 아무것도 쓰지 않음
function admBudgetSave_(ss, o) {
  var D = ADM_CAT['지출'], list = admCats_(ss).cats['지출'].list, todo = [];
  var items = Array.isArray(o.items) ? o.items : [];
  if (!items.length) return { ok: false, error: '바뀐 예산이 없어요' };
  for (var i = 0; i < items.length; i++) {
    var x = items[i], cat = list.filter(function (c) { return c.col === Number(x.col) && c.name === String(x.cat); })[0];
    if (!cat || cat.budget !== admNum_(x.was)) return ADM_MOVED;
    var b = admNum_(x.budget);
    if ((b == null && x.budget !== '' && x.budget != null) || (b != null && !(b >= 0 && b <= 1e9))) return { ok: false, error: cat.name + ' 예산은 0원부터 10억 원까지 숫자로 적어 주세요' };
    todo.push({ cat: cat, b: b ? Math.round(b) : '' });   // 0원 = 예산 없음
  }
  var st = ss.getSheetByName('설정'), won = function (n) { return n ? Math.round(n).toLocaleString() + '원' : '없음'; };
  todo.forEach(function (t) { st.getRange(D.BUDGET, t.cat.col).setValue(t.b); });
  return admCatsDone_(ss, '예산', '월 예산 고침: ' + todo.map(function (t) { return t.cat.name + ' ' + won(t.cat.budget) + ' → ' + won(t.b); }).join(', '));
}
// 지출 대분류가 들어갈 칸(col)이 시트 곳곳에 이어져 있는지 보고, 없는 것만 만듦
function admCatWiden_(ss, col) {
  var D = ADM_CAT['지출'], st = ss.getSheetByName('설정'), L = admA1_(col), P = admA1_(col - 1), rp = ss.getSheetByName('연간 보고서');
  // 먼저 읽어서 확인만 하고, 모양이 다르면 아무것도 쓰기 전에 멈춤
  var fb = rp.getRange(1, 2, rp.getLastRow(), 1).getFormulas(), vb = rp.getRange(1, 2, rp.getLastRow(), 1).getValues();
  var top = 0, end = 0, wired = false;
  for (var i = 0; i < vb.length; i++) {
    if (!top) { if (String(vb[i][0]) === '지출 분류별 현황') top = i + 3; continue; }   // 제목, 머리글 다음 줄
    if (i + 1 < top) continue;
    if (String(vb[i][0]) === '합계') { end = i; break; }                                 // 마지막 분류 줄
    if (fb[i][0].indexOf('$' + L + '$' + D.HEAD) >= 0) wired = true;
  }
  if (!top || end <= top) throw new Error('연간 보고서의 지출 분류 표를 찾지 못해 멈췄어요');
  var bud = rp.getRange(1, 3, top - 1, 13).getFormulas(), re = /(\$C\$86:)\$([A-Z]+)\$86/g, budRow = 0;
  bud.forEach(function (r, i) { if (r[0].search(re) >= 0) budRow = i + 1; });
  if (!budRow) throw new Error('연간 보고서의 예산 합계 수식을 찾지 못해 멈췄어요');

  // 1) 설정: 목록(자동) 한 칸 + 소분류 목록, 새 칸 모양은 왼쪽 칸과 같게
  var a = ADM_CAT.LIST_FIRST + 6 + (col - 3), subN = D.SUB_LAST - D.SUB + 1, b = ADM_CAT.LIST_FIRST + 60 + (col - 3) * subN;
  if (st.getRange(a, ADM_CAT.LIST).getFormula() === '') {
    st.getRange(D.HEAD - 1, col - 1, D.SUB_LAST - D.HEAD + 2, 1).copyTo(st.getRange(D.HEAD - 1, col), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    st.getRange(b, ADM_CAT.LIST + 1, subN, 1).setFormulas(Array.apply(null, Array(subN)).map(function (_, k) { var x = '$' + L + '$' + (D.SUB + k); return ['=IF(' + x + '="","",' + x + ')']; }));
    st.getRange(a, ADM_CAT.LIST).setFormula("=IF('설정'!$" + L + '$' + D.HEAD + '="","",\'설정\'!$' + L + '$' + D.HEAD + ')');
  }
  // 2) 연간 보고서: 마지막 분류 줄 바로 위에 한 줄 (합계·차트 범위가 저절로 늘어나게 가운데에 넣음)
  if (!wired) {
    var w = rp.getLastColumn() - 1, row = end;
    rp.insertRowsBefore(row, 1);
    rp.getRange(row - 1, 2, 1, w).copyTo(rp.getRange(row, 2, 1, w));
    var ref = function (r) { return "'설정'!$" + L + '$' + r; };
    rp.getRange(row, 2).setFormula('=IF(' + ref(D.HEAD) + '="","",' + ref(D.HEAD) + ')');
    rp.getRange(row, 17).setFormula('=IF($B' + row + '="","",' + ref(D.BUDGET) + ')');
  }
  // 3) 지출 예산 대비: 예산 합계 범위
  var line = rp.getRange(budRow, 3, 1, 13), f0 = line.getFormulas()[0];
  var f1 = f0.map(function (f) { return f.replace(re, function (all, head, to) { return to.length === 1 && to < L ? head + '$' + L + '$86' : all; }); });
  if (f1.join() !== f0.join()) line.setFormulas([f1]);
  // 4) 시트에서 고를 때 쓰는 드롭다운 범위 (다시 해도 같은 결과)
  var rule = function (c, first, n) { return SpreadsheetApp.newDataValidation().requireValueInRange(st.getRange(first, c, n, 1), true).setAllowInvalid(true).build(); };
  var rc = rule(ADM_CAT.LIST, ADM_CAT.LIST_FIRST, a - ADM_CAT.LIST_FIRST + 1), rs = rule(ADM_CAT.LIST + 1, ADM_CAT.LIST_FIRST, b + subN - ADM_CAT.LIST_FIRST);
  [[ADM.LEDGER, ADM.L_FIRST, 4, ADM.L_LAST], [ADM.FIXED, ADM.F_FIRST, 5, ADM.F_LAST], [ADM.IMPORT, ADM_MAP.FIRST, 32, ADM_MAP.LAST]].forEach(function (x) {
    var sh = ss.getSheetByName(x[0]), n = x[3] - x[1] + 1;
    sh.getRange(x[1], x[2], n, 1).setDataValidation(rc); sh.getRange(x[1], x[2] + 1, n, 1).setDataValidation(rs);
  });
}

// ---------- 결제수단 ----------
function admPaySave_(ss, o) {
  var st = ss.getSheetByName('설정'), cur = admCats_(ss), r = Number(o.r) || 0, it = null, name = String(o.name == null ? '' : o.name).trim(), bad;
  if (r) { it = cur.pays.filter(function (x) { return x.r === r && x.name === String(o.orig); })[0]; if (!it) return ADM_MOVED; }
  var why = it ? admUsed_(it.use) : '';
  if (o.del) {
    if (!it) return ADM_MOVED;
    if (why) return { ok: false, error: "'" + it.name + "'은(는) " + why + '에서 쓰고 있어서 지울 수 없어요' };
    st.getRange(r, 2, 1, 7).clearContent();
    return admCatsDone_(ss, '결제수단', '결제수단 지움: ' + it.name);
  }
  if (!it || name !== it.name) {
    if ((bad = admBadName_(name, '결제수단'))) return { ok: false, error: bad };
    if (/\d{6,}|\d+-\d+-\d+/.test(name)) return { ok: false, error: '카드번호 대신 "우석-새카드"처럼 부를 이름을 적어 주세요' };
    if (it && why) return { ok: false, error: "'" + it.name + "'은(는) " + why + '에서 쓰고 있어서 이름을 바꿀 수 없어요' };
    if (cur.pays.some(function (x) { return x.r !== r && admSame_(x.name, name); })) return { ok: false, error: "'" + name + "' 결제수단이 이미 있어요" };
  }
  if (cur.kinds.indexOf(String(o.kind)) < 0 && !(it && it.kind === String(o.kind))) return { ok: false, error: '종류를 골라 주세요' };
  if (cur.owners.indexOf(String(o.owner)) < 0 && !(it && it.owner === String(o.owner))) return { ok: false, error: '사용자를 골라 주세요' };
  if (cur.accounts.indexOf(String(o.acct)) < 0 && !(it && it.acct === String(o.acct))) return { ok: false, error: '돈이 빠져나가는 통장을 골라 주세요' };
  // 통장을 바꾸면 이 결제수단으로 적은 지난 기록의 잔액까지 다시 계산돼요
  if (it && it.use.l && it.acct !== String(o.acct) && o.force !== true)
    return { ok: false, ask: 'acct', error: '이 결제수단으로 적은 지난 ' + it.use.l + '줄도 ' + o.acct + '에서 나간 것으로 바뀌어 두 통장의 지난 잔액이 달라져요. 이제부터만 바꾸려면 새 결제수단으로 추가해 주세요' };
  if (!it) for (var i = ADM_PAY.FIRST; i <= ADM_PAY.LAST && !r; i++) if (st.getRange(i, 2, 1, 7).getValues()[0].every(function (x) { return x === ''; })) r = i;
  if (!r) return { ok: false, error: '결제수단 표에 빈 줄이 없어요 (' + ADM_PAY.LAST + '행까지)' };
  st.getRange(r, 2, 1, 5).setValues([[name, String(o.kind), String(o.owner), String(o.acct), admTxt_(o.bank, 40)]]);   // 결제일·메모(G:H)는 그대로
  return admCatsDone_(ss, '결제수단', (it ? '결제수단 고침: ' : '결제수단 추가: ') + name);
}

// ---------- 앱 카테고리 연결 ----------
function admMapSave_(ss, o) {
  var ap = ss.getSheetByName(ADM.IMPORT), cur = admCats_(ss), r = Number(o.r) || 0, it = null, bad;
  if (r) { it = cur.maps.filter(function (x) { return x.r === r && x.app === String(o.orig) && x.t === String(o.origT); })[0]; if (!it) return ADM_MOVED; }
  if (o.del) {
    if (!it) return ADM_MOVED;
    ap.getRange(r, 30, 1, 4).clearContent();
    return admCatsDone_(ss, '앱 연결', '카테고리 연결 지움: ' + it.t + ' ' + it.app, true);
  }
  var t = String(o.t), app = String(o.app == null ? '' : o.app).trim(), c = String(o.c || ''), s = String(o.s || '');
  if (!cur.cats[t]) return { ok: false, error: '수입인지 지출인지 골라 주세요' };
  if ((!it || it.app !== app) && (bad = admBadName_(app, '앱 카테고리'))) return { ok: false, error: bad };
  if (cur.maps.some(function (x) { return x.r !== r && x.t === t && admSame_(x.app, app); })) return { ok: false, error: t + " '" + app + "' 연결이 이미 있어요. 그 줄을 고쳐 주세요" };
  if (c === ADM_MAP.EXCL) s = it && it.c === c && it.s ? it.s : '입력 안 함';
  else {
    var cat = cur.cats[t].list.filter(function (x) { return x.name === c; })[0];
    if (!cat) return { ok: false, error: '대분류를 골라 주세요' };
    if (!cat.subs.some(function (x) { return x.name === s; })) return { ok: false, error: '소분류를 골라 주세요' };
  }
  if (!r) {
    var v = ap.getRange(ADM_MAP.FIRST, 30, ADM_MAP.LAST - ADM_MAP.FIRST + 1, 4).getValues();
    for (var i = 0; i < v.length && !r; i++) if (v[i].every(function (x) { return x === ''; })) r = ADM_MAP.FIRST + i;
    if (!r) return { ok: false, error: '연결 표에 빈 줄이 없어요 (' + ADM_MAP.LAST + '행까지)' };
  }
  ap.getRange(r, 30, 1, 4).setValues([[t, app, c, s]]);
  if (ap.getRange(r, 34).getFormula() === '') ap.getRange(r, 34).setFormula('=IF(AE' + r + '="","",AD' + r + '&"|"&AE' + r + ')');
  return admCatsDone_(ss, '앱 연결', '카테고리 연결: ' + t + ' ' + app + ' → ' + (c === ADM_MAP.EXCL ? '넣지 않음' : c + ' › ' + s), true);
}
function admPayMapSave_(ss, o) {
  var ap = ss.getSheetByName(ADM.IMPORT), cur = admCats_(ss), r = Number(o.r) || 0, it = null, bad;
  if (r) { it = cur.pmaps.filter(function (x) { return x.r === r && x.app === String(o.orig); })[0]; if (!it) return ADM_MOVED; }
  if (o.del) {
    if (!it) return ADM_MOVED;
    ap.getRange(r, 43, 1, 3).clearContent();
    return admCatsDone_(ss, '앱 연결', '지불 방식 연결 지움: ' + it.app, true);
  }
  var app = String(o.app == null ? '' : o.app).trim(), pay = String(o.pay || ''), acct = String(o.acct || '');
  if ((!it || it.app !== app) && (bad = admBadName_(app, '앱 지불 방식'))) return { ok: false, error: bad };
  if (cur.pmaps.some(function (x) { return x.r !== r && admSame_(x.app, app); })) return { ok: false, error: "'" + app + "' 연결이 이미 있어요. 그 줄을 고쳐 주세요" };
  if (!cur.pays.some(function (x) { return x.name === pay; })) return { ok: false, error: '결제수단을 골라 주세요' };
  if (acct && cur.accounts.indexOf(acct) < 0) return { ok: false, error: '입금 계좌를 다시 골라 주세요' };
  if (!r) {   // 표 가운데에 안내 글이 합쳐진 칸(17~22행)이 있어 그 줄은 피함
    var rg = ap.getRange(ADM_MAP.FIRST, 43, ADM_MAP.PAY_LAST - ADM_MAP.FIRST + 1, 3), v = rg.getValues(), no = {};
    rg.getMergedRanges().forEach(function (m) { for (var k = m.getRow(); k <= m.getLastRow(); k++) no[k] = true; });
    for (var i = 0; i < v.length && !r; i++) if (!no[ADM_MAP.FIRST + i] && v[i].every(function (x) { return x === ''; })) r = ADM_MAP.FIRST + i;
    if (!r) return { ok: false, error: '지불 방식 연결 표에 빈 줄이 없어요 (' + ADM_MAP.PAY_LAST + '행까지)' };
  }
  ap.getRange(r, 43, 1, 3).setValues([[app, pay, acct]]);
  return admCatsDone_(ss, '앱 연결', '지불 방식 연결: ' + app + ' → ' + pay, true);
}
