// 사용내역 입력을 시험하는 가짜 시트. 화면 시험용 서버로도 씀: node test/fake-entry.js 8123
const fs = require('fs'), vm = require('vm'), path = require('path');
const D = (s) => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8));
const ymd = (d) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
const colNo = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
function sheet() {
  const g = {}, sh = {
    get: (r, c) => g[r + ',' + c] ?? '', put: (r, c, v) => { g[r + ',' + c] = v; },
    getLastRow: () => Math.max(0, ...Object.keys(g).map((k) => +k.split(',')[0])),
    appendRow: (v) => { const r = sh.getLastRow() + 1; v.forEach((x, i) => sh.put(r, i + 1, x)); }, setFrozenRows() {},
    getRange(r, c, n = 1, m = 1) {
      if (typeof r === 'string') { const q = r.match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/); c = colNo(q[1]); m = q[3] ? colNo(q[3]) - c + 1 : 1; r = +q[2]; n = q[4] ? +q[4] - r + 1 : 1; }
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
function world(day = '2026-12-30') {
  const tabs = {}, props = { ADMIN_KEY: 'admin', DASH_KEY: 'view' };
  for (const n of ['가계부 기록', '설정', '회비 관리', '부채 관리', '고정 내역', '정산']) tabs[n] = sheet();
  const st = tabs['설정'], row = (sh, r, c, v) => v.forEach((x, i) => sh.put(r, c + i, x));
  [['가 카드', '신용카드', '가', '가 통장'], ['나 카드', '신용카드', '나', '나 통장'], ['현금', '현금', '공동', ''], ['가 체크', '체크카드', '가', '가 통장'], ['지역화폐', '기타', '공동', '가 통장'], ['나 체크', '체크카드', '나', '나 통장']].forEach((v, i) => row(st, 14 + i, 2, v));
  ['가 통장', '나 통장', '회비통장', '적금'].forEach((v, i) => st.put(38 + i, 2, v));
  st.put(70, 2, '수입 분류'); row(st, 71, 2, ['대분류', '급여', '금융소득']); row(st, 72, 2, ['소분류', '월급', '이자']); row(st, 73, 2, ['', '상여', '']);
  st.put(80, 2, '지출 분류'); row(st, 81, 2, ['대분류', '식비', '주거', '교통', '생활용품', '의료', '문화', '경조사', '용돈', '자동차', '여행']);
  row(st, 82, 2, ['소분류', '장보기', '관리비', '대중교통', '생필품', '병원', '영화', '축의금', '개인', '주유', '숙박']); row(st, 83, 2, ['', '외식', '가스', '택시', '', '약국', '책', '', '', '정비', '항공']);
  row(tabs['회비 관리'], 9, 2, ['여행', '회비통장']); row(tabs['회비 관리'], 10, 2, ['친정', '회비통장']); tabs['부채 관리'].put(9, 2, '전세 대출');
  row(tabs['고정 내역'], 7, 2, [true, 25, '지출', '주거', '관리비', '아파트 관리비', 200000, '가 카드']);
  [['커피', 4500, '외식'], ['커피', 5000, '외식'], ['동네마트', 42000, '장보기'], ['동네마트', 38000, '장보기']].forEach((v, i) => row(tabs['가계부 기록'], 4 + i, 2, [D(day), '지출', '식비', v[2], v[0], v[1], '가 카드', '', '', '', '', '20261231-000000']));
  const ss = { getSheetByName: (n) => tabs[n] || null, insertSheet: (n) => (tabs[n] = sheet()), getSpreadsheetTimeZone: () => 'Asia/Seoul' };
  const ctx = {
    console, Date, Logger: { log() {} }, LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) }, CacheService: { getScriptCache: () => ({ removeAll() {} }) },
    ContentService: { createTextOutput: (t) => ({ t, setMimeType() { return this; } }), MimeType: {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: (k) => { delete props[k]; } }) },
    Utilities: { formatDate: (d, tz, f) => f === 'yyyy-MM' ? ymd(d).slice(0, 7) : ymd(d) }, SpreadsheetApp: { getActiveSpreadsheet: () => ss, flush() {} }
  };
  vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/관리_API.gs'), 'utf8'), ctx);
  const post = (b) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ key: 'view', ...b }) } }).t);
  return { post, save: (o) => { const r = post({ action: 'entrySave', items: [o] }); return r.items ? r.items[0] : r; },
    rows: () => { const l = tabs['가계부 기록'], out = []; for (let r = 4; r <= l.getLastRow(); r++) if (l.get(r, 2)) out.push([ymd(l.get(r, 2)), ...Array.from({ length: 10 }, (_, i) => l.get(r, 3 + i))].filter((x) => x !== '').join(' ')); return out; } };
}
module.exports = { world };
if (require.main === module) {
  const w = world(), root = path.join(__dirname, '..'), mime = { js: 'text/javascript', css: 'text/css', html: 'text/html', svg: 'image/svg+xml', png: 'image/png' };
  require('http').createServer((q, s) => {
    const p = new URL(q.url, 'http://x').pathname; let b = '';
    if (q.method === 'POST') { q.on('data', (x) => { b += x; }); q.on('end', () => setTimeout(() => s.end(JSON.stringify(w.post(JSON.parse(b)))), 300)); return; }
    if (p === '/rows') { s.end(JSON.stringify(w.rows())); return; }
    try { const f = path.join(root, p === '/' ? 'index.html' : path.normalize(p)); s.setHeader('Content-Type', mime[f.split('.').pop()] || 'text/plain'); s.end(fs.readFileSync(f)); } catch (e) { s.statusCode = 404; s.end(); }
  }).listen(+process.argv[2] || 8123);
}
