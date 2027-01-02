// 추가저축 입금 맞추기(관리_API.gs)를 가짜 시트로 확인해요. 숫자는 모두 지어낸 것이에요.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), vm = require('vm'), path = require('path');
const D = (s) => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8));
const ymd = (d) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
const colNo = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
function sheet(name) {
  const g = {}, sh = {
    g, get: (r, c) => g[r + ',' + c] ?? '', put: (r, c, v) => { g[r + ',' + c] = v; },
    getLastRow: () => Math.max(0, ...Object.keys(g).filter((k) => g[k] !== '').map((k) => +k.split(',')[0])),
    appendRow: (v) => { const r = sh.getLastRow() + 1; v.forEach((x, i) => sh.put(r, i + 1, x)); }, setFrozenRows() {},
    getRange(r, c, n = 1, m = 1) {
      if (typeof r === 'string') { const q = r.match(/^([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/); c = colNo(q[1]); m = q[3] ? colNo(q[3]) - c + 1 : 1; n = q[4] ? +q[4] - +q[2] + 1 : 1; r = +q[2] || 1; }
      const o = {
        getValues: () => Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => sh.get(r + i, c + j))), getValue: () => sh.get(r, c),
        setValues: (v) => { v.forEach((row, i) => row.forEach((x, j) => sh.put(r + i, c + j, x))); return o; }, setValue: (v) => { sh.put(r, c, v); return o; },
        setFontWeight: () => o, setNumberFormat: () => o, clearContent: () => { for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) delete g[(r + i) + ',' + (c + j)]; return o; }
      };
      return o;
    }
  };
  return sh;
}
function world({ hist = [], vals = [], links = [], year = '2027', settle = {}, ledger = [], deposits = [] }) {
  const tabs = {}, props = { FOLIO_SHEET_ID: 'x'.repeat(30) }, triggers = [], book = (t) => ({ getSheetByName: (n) => t[n] || null, insertSheet: (n) => (t[n] = sheet(n)), getSpreadsheetTimeZone: () => 'Asia/Seoul' });
  for (const n of ['가계부 기록', '정산', '설정', '투자금 관리', '폴리오 연결']) tabs[n] = sheet(n);
  const s = tabs['정산'];
  s.put(4, 3, D(year + '-01-01')); s.put(4, 9, '추가저축'); s.put(8, 2, '가'); s.put(9, 2, '나'); s.put(17, 2, '가 잉여금'); s.put(18, 2, '나 잉여금');
  for (let m = 1; m <= 12; m++) {
    const ym = year + '-' + String(m).padStart(2, '0'), x = settle[ym]; s.put(16, 2 + m, D(ym + '-01'));
    if (x) { s.put(17, 2 + m, x[0]); s.put(18, 2 + m, x[1]); s.put(19, 2 + m, x[0] + x[1]); }
  }
  [['가 급여통장', '', '단기자산', '가'], ['나 급여통장', '', '단기자산', '나'], ['추가저축', '', '투자', '공동']].forEach((v, i) => v.forEach((x, j) => tabs['설정'].put(38 + i, 2 + j, x)));
  ledger.forEach((v, i) => [D(v[0]), v[1], '', '', v[2], v[3], '', v[4] || '', v[5] || '', '', v[6] || ''].forEach((x, j) => tabs['가계부 기록'].put(4 + i, 2 + j, x)));
  const tr = sheet('거래'); tr.put(1, 1, '번호');
  const add = (d, a, kind = '입금', acct = '추가저축') => tr.appendRow(['n', D(d), acct, kind, '', '이체입금', 0, 0, a]);
  deposits.forEach((x) => add(...x));
  const hs = sheet('자산기록'); [['날짜', '계좌', '순자산', '고치기 전'], ...hist].forEach((v, i) => v.forEach((x, j) => hs.put(1 + i, 1 + j, x)));
  vals.forEach((v, i) => [D(v[0]), v[1], v[2], v[3] || ''].forEach((x, j) => tabs['투자금 관리'].put(10 + i, 20 + j, x)));
  [['폴리오 계좌', '가계부 계좌'], ...links].forEach((v, i) => v.forEach((x, j) => tabs['폴리오 연결'].put(1 + i, 1 + j, x)));
  const ctx = {
    console, Logger: { log() {} }, LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) }, CacheService: { getScriptCache: () => ({ removeAll() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    Utilities: { formatDate: (d, tz, f) => f === 'yyyy-MM' ? ymd(d).slice(0, 7) : f === 'yyyyMMdd-HHmmss' ? ymd(d).replace(/-/g, '') + '-000000' : ymd(d) },
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => book({ '거래': tr, '자산기록': hs }), flush() {} },
    ScriptApp: { getProjectTriggers: () => triggers.slice(), deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1), newTrigger: (fn) => { const t = { getHandlerFunction: () => fn, timeBased: () => t, everyDays: () => t, atHour: () => t, inTimezone: () => t, create: () => triggers.push(t) }; return t; } }
  };
  const ss = book(tabs);
  vm.createContext(ctx); ctx.Date = Date;
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/관리_API.gs'), 'utf8'), ctx);
  const rows = () => { const l = tabs['가계부 기록'], out = []; for (let r = 4; r <= l.getLastRow(); r++) if (l.get(r, 2)) out.push([ymd(l.get(r, 2)), l.get(r, 3), l.get(r, 6), l.get(r, 7), l.get(r, 9), l.get(r, 10)].join(' ')); return out; };
  const surplus = (ym, x) => { const c = 2 + Number(ym.slice(5)); s.put(17, c, x[0]); s.put(18, c, x[1]); s.put(19, c, x[0] + x[1]); };
  const values = () => vals.map((_, i) => [tabs['투자금 관리'].get(10 + i, 22), tabs['투자금 관리'].get(10 + i, 23)]);
  return { props, nightly: () => ctx.writeDeposits(), values, surplus, run: () => JSON.parse(JSON.stringify(ctx.admDeposits_(ss))), save: (id, v) => JSON.parse(JSON.stringify(ctx.admDepositSave_(ss, { id, v }))), undo: (id) => ctx.admUndo_(ss, { id }), rows, add, triggers, settle: (m) => ctx.admSettle_(ss, { month: m }, true) };
}
const J = { '2027-01': [1000000, 500000] };

test('월초 입금이 전달 정산과 같으면 전달 말일로 한 번만 적음', () => {
  const w = world({ settle: J, deposits: [['2027-02-02', 1500000]] }), r = w.run();
  assert.equal(r.made.length, 1); assert.deepEqual(r.ask, []);
  assert.deepEqual(w.rows(), ['2027-01-31 이체 정산 이체 (나→가) 500000 나 급여통장 가 급여통장', '2027-01-31 저축/투자 추가저축 1500000 가 급여통장 추가저축']);
  assert.equal(w.run().made.length, 0); assert.equal(w.rows().length, 2); assert.equal(w.triggers.length, 1);
});
test('말일 전에 넣어도 그달 저축', () => { const w = world({ settle: J, deposits: [['2027-01-30', 1500000]] }); w.run(); assert.match(w.rows()[1], /^2027-01-31 저축/); });
test('이미 적힌 달은 건너뜀, 시작일 전과 다른 계좌는 안 봄', () => {
  const w = world({ settle: J, ledger: [['2026-12-31', '저축/투자', '추가저축', 1700000, '가 급여통장', '추가저축']], deposits: [['2027-01-01', 1700000], ['2026-12-05', 999999], ['2027-01-05', 800000, '입금', '일반계좌'], ['2027-01-06', 5000, '출금'], ['2027-01-07', 1]] });
  const r = w.run(); assert.deepEqual([r.made, r.ask], [[], []]); assert.equal(w.rows().length, 1);
});
test('입금을 먼저 적고 나중에 정산 넣기를 눌러도 두 번 적지 않음', () => { const w = world({ settle: J, deposits: [['2027-02-02', 1500000]] }); w.run(); assert.equal(w.settle('2027-01').ok, false); assert.equal(w.rows().length, 2); });
test('금액이 다르면 묻고, 고른 달 말일로 적음', () => {
  const w = world({ settle: J, deposits: [['2027-02-02', 1400000]] }), q = w.run().ask[0];
  assert.equal(w.rows().length, 0); assert.equal(q.options[0].t, '1월 저축으로 적기 (정산 금액 1,500,000원)');
  assert.deepEqual(w.save(q.id, 'add:2027-01').ask, []); assert.deepEqual(w.rows(), ['2027-01-31 저축/투자 추가저축 1400000 가 급여통장 추가저축']);
  assert.equal(w.save(q.id, 'add:2027-01').ok, false); assert.equal(w.rows().length, 1);
});
test('이미 적힌 금액과 다르면 고치기를 고를 수 있음', () => {
  const w = world({ settle: J, ledger: [['2027-01-31', '저축/투자', '추가저축', 1500000, '가 급여통장', '추가저축']], deposits: [['2027-02-02', 1400000]] }), q = w.run().ask[0];
  assert.match(q.options[0].t, /1월에 적힌 1,500,000원을 이 금액으로 고치기/);
  assert.deepEqual(w.save(q.id, q.options[0].v).ask, []); assert.match(w.rows().join(), /^2027-01-31 저축\/투자 추가저축 1400000/); assert.deepEqual(w.run().ask, []);
});
test('저축보다 많이 넣었으면 정산 금액만 적을 수 있음', () => {
  const w = world({ settle: J, deposits: [['2027-02-02', 2500000]] }), q = w.run().ask[0], o = q.options.find((x) => x.t === '1월 저축으로 정산 금액 1,500,000원만 적기');
  assert.deepEqual(w.save(q.id, o.v).ask, []); assert.match(w.rows()[0], /^2027-01-31 저축\/투자 추가저축 1500000/); assert.deepEqual(w.run().ask, []);
});
test('적지 않기를 고르면 다시 묻지 않음', () => { const w = world({ settle: J, deposits: [['2027-02-02', 70000]] }); w.save(w.run().ask[0].id, 'skip'); assert.deepEqual([w.run().ask, w.rows()], [[], []]); });
test('되돌리면 다시 넣지 않고 물어봄', () => {
  const w = world({ settle: J, deposits: [['2027-02-02', 1500000]] }); assert.equal(w.undo(w.run().made[0].id).ok, true);
  const r = w.run(); assert.equal(r.made.length, 0); assert.equal(r.ask.length, 1); assert.equal(w.rows().length, 0);
  assert.deepEqual(w.save(r.ask[0].id, 'add:2027-01').ask, []); assert.equal(w.rows().length, 1); assert.deepEqual(w.run().ask, []);
});
test('하루에 나눠 보낸 돈은 더해서 맞춤', () => { const w = world({ settle: J, deposits: [['2027-02-02', 1000000], ['2027-02-02', 500000]] }), r = w.run(); assert.equal(r.made.length, 1); assert.deepEqual(r.ask, []); assert.deepEqual(w.run().ask, []); });
test('가계부를 늦게 올려 정산이 나중에 맞으면 그때 저절로 적음', () => {
  const w = world({ settle: { '2027-01': [900000, 500000] }, deposits: [['2027-02-02', 1500000]] }); assert.equal(w.run().ask.length, 1);
  w.surplus('2027-01', [1000000, 500000]); const r = w.run(); assert.deepEqual([r.made.length, r.ask.length, w.rows().length], [1, 0, 2]);
});
test('폴리오가 다시 계산한 월말 값만 따라 고치고 손으로 적은 값은 둠', () => {
  const w = world({ links: [['ISA', '하은 ISA'], ['연금', '연금'], ['가', '합친 계좌'], ['나', '합친 계좌']],
    hist: [['2027-01-29', 'ISA', 900, '800'], ['2027-01-30', 'ISA', 1000, '850, 900'], ['2027-02-01', 'ISA', 5, '4'], ['2027-01-31', '연금', 700, '600'], ['2027-01-31', '가', 50, '40'], ['2027-02-28', '연금', 800]],
    vals: [['2027-01-31', '하은 ISA', 850], ['2027-01-31', '연금', 610, '직접 적음'], ['2027-01-31', '합친 계좌', 40], ['2027-02-28', '연금', 800], ['2026-12-31', '하은 ISA', 850]] });
  assert.equal(w.run().vals.n, 1);
  assert.deepEqual(w.values(), [[1000, '늦게 넣은 거래 반영 (전: 850원)'], [610, '직접 적음'], [40, ''], [800, ''], [850, '']]);
  assert.equal(w.run().vals.n, 0);
});
test('코드가 바뀌면 PC 화면을 열 때만 트리거를 새로 걸고 하나만 남김', () => {
  const w = world({}); w.run(); const a = w.triggers[0]; w.run(); assert.equal(w.triggers[0], a);
  w.props.DEPOSITS_CODE = '1'; w.nightly(); assert.equal(w.triggers[0], a);
  w.run(); assert.equal(w.triggers.length, 1); assert.notEqual(w.triggers[0], a);
});
