// 사용내역 입력(관리_API.gs)을 가짜 시트로 확인해요. 숫자와 이름은 모두 지어낸 것이에요.
const test = require('node:test'), assert = require('node:assert');
const { world } = require('./fake-entry.js');
const A = (o) => Object.assign({ id: 'w-aaaaaaaa1', d: '2027-01-02', t: '지출', c: '식비', s: '장보기', n: '마트', a: 35000, p: '가 카드', o: '', i: '', l: '', m: '' }, o);

test('접속 키로는 입력만 할 수 있음', () => {
  const w = world();
  assert.equal(w.post({ action: 'entryOpen' }).ok, true);
  for (const action of ['ledgerList', 'ledgerSave', 'undo', 'insert', 'manualInsert']) assert.equal(w.post({ action }).error, 'unauthorized');
  assert.equal(w.post({ action: 'entryOpen', key: 'x' }).error, 'unauthorized');
  assert.equal(w.post({ action: 'entryOpen', key: undefined }).error, 'unauthorized');
  assert.equal(w.post({ action: 'entryOpen', key: 'admin' }).ok, true);
});
test('넣고, 다시 보내도 한 줄이고, 고치고, 지움', () => {
  const w = world(), before = w.rows().length;
  assert.equal(w.save(A()).ok, true); assert.equal(w.save(A()).ok, true); assert.equal(w.rows().length, before + 1);
  assert.equal(w.save(A({ edit: true, a: 36000 })).ok, true); assert.match(w.rows().at(-1), /^2027-01-02 지출 식비 장보기 마트 36000 가 카드/);
  assert.equal(w.save({ id: 'w-aaaaaaaa1', del: true }).ok, true); assert.equal(w.rows().length, before);
  assert.equal(w.save({ id: 'w-aaaaaaaa1', del: true }).ok, true);
  assert.equal(w.save(A({ edit: true })).gone, true); assert.equal(w.rows().length, before);
});
test('회비로 쓴 지출은 환급 줄이 함께 바뀜', () => {
  const w = world(), n = w.rows().length;
  w.save(A({ l: '여행' })); assert.equal(w.rows().length, n + 2); assert.match(w.rows().at(-1), /이체.*여행 환급 \(마트\) 35000.*회비통장 가 통장 여행/);
  w.save(A({ id: 'w-bbbbbbbb2', n: '다른 것' }));
  w.save(A({ l: '여행', a: 1000, edit: true })); assert.equal(w.rows().length, n + 3); assert.equal(w.rows().filter((x) => / 1000 /.test(x)).length, 2);
  w.save(A({ edit: true })); assert.equal(w.rows().length, n + 2);
  w.save(A({ l: '여행', edit: true })); w.save({ id: 'w-aaaaaaaa1', del: true }); assert.equal(w.rows().length, n + 1);
});
test('잘못된 값은 그 건만 거절', () => {
  const w = world(), n = w.rows().length, bad = [{ c: '없음' }, { s: '없음' }, { p: '없음' }, { a: 0 }, { d: '2027-02-31' }, { p: '' }, { t: '이체', o: '가 통장' }, { t: '부채상환', l: '여행', o: '가 통장' }, { id: '아무거나' }];
  const r = w.post({ action: 'entrySave', items: bad.map((x, i) => A({ id: 'w-cccccccc' + i, ...x })).concat(A()) }).items;
  assert.deepEqual(r.map((x) => x.ok), bad.map(() => false).concat(true)); assert.equal(w.rows().length, n + 1);
});
test('수식은 글자로, 파일로 올린 줄은 안 건드림', () => {
  const w = world(); w.save(A({ n: '=1+1' })); assert.match(w.rows().at(-1), /'=1\+1/);
  const d = w.post({ action: 'entryOpen' }); assert.equal(d.rows.length, 1); assert.deepEqual(d.hist.find((h) => h[1] === '커피').slice(0, 5), ['지출', '커피', '식비', '외식', '가 카드']);
  assert.equal(w.save({ id: '20261231-000000', del: true }).ok, false); assert.match(w.rows()[0], /커피/);
});
