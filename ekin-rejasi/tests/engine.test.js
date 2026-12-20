const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../web/js/data.js');
const E = require('../web/js/engine.js');
const Demo = require('../web/js/demo.js');

const crops = E.mergeCrops(D.CROPS, null);
const byId = (list, id) => list.find((x) => x.crop === id || (x.crop && x.crop.id === id));

/** Har bir ekinni o'tgan yilgi maydonida, qamrov ulushida e'lon qilish. */
function cellsAtBaseline(cov, bias) {
  const out = [];
  crops.forEach((crop) => {
    let den = 0;
    D.REGIONS.forEach((r) => { if (E.regionFactor(r, crop) > 0) den += r.arable; });
    D.REGIONS.forEach((r) => {
      if (E.regionFactor(r, crop) <= 0) return;
      const area = ((crop.area * r.arable) / den) * cov * ((bias && bias[crop.id]) || 1);
      out.push({ region: r.id, crop: crop.id, area, tak: 0, farmers: 10 });
    });
  });
  return out;
}

test("ma'lumot yo'q bo'lsa — o'tgan yilgi maydon qaytadi", () => {
  const bal = E.balance({ crops, regions: D.REGIONS, cells: [] });
  assert.equal(bal.coverage, 0);
  bal.rows.forEach((r) => {
    const c = crops.find((x) => x.id === r.crop);
    assert.ok(Math.abs(r.projArea - c.area) < 1, r.crop);
    assert.ok(Math.abs(r.areaChange) < 1e-6);
  });
});

test("o'zgarishsiz e'lonlar maydonni o'zgartirmaydi", () => {
  const bal = E.balance({ crops, regions: D.REGIONS, cells: cellsAtBaseline(0.2) });
  assert.ok(Math.abs(bal.coverage - 0.2) < 1e-6);
  bal.rows.forEach((r) => assert.ok(Math.abs(r.areaChange) < 1e-6, r.crop));
});

test("piyoz 50% ko'p e'lon qilinsa — ortiqcha taklif va narx pasayishi", () => {
  const bal = E.balance({ crops, regions: D.REGIONS, cells: cellsAtBaseline(0.3, { piyoz: 1.5 }) });
  const r = byId(bal.rows, 'piyoz');
  assert.ok(r.areaChange > 0.4, 'maydon oshgan');
  assert.equal(r.signal, 'glut');
  assert.ok(r.priceIndex < 0.6, 'narx keskin tushadi');
  assert.ok(r.priceIndex >= crops.find((c) => c.id === 'piyoz').band[0], 'chegaradan pastga tushmaydi');
  assert.ok(r.gapHa < 0, 'ortiqcha maydon manfiy');
});

test('jahon bozoridagi ekinda (paxta) narx tor chegarada qoladi', () => {
  const bal = E.balance({ crops, regions: D.REGIONS, cells: cellsAtBaseline(0.3, { paxta: 1.6 }) });
  const r = byId(bal.rows, 'paxta');
  assert.ok(r.priceIndex >= 0.88 - 1e-9 && r.priceIndex < 1);
});

test("qamrov kam bo'lsa natija bazaga yaqin (ishonchlilik vazni)", () => {
  const low = E.balance({ crops, regions: D.REGIONS, cells: cellsAtBaseline(0.005, { piyoz: 3 }) });
  const high = E.balance({ crops, regions: D.REGIONS, cells: cellsAtBaseline(0.4, { piyoz: 3 }) });
  assert.equal(low.confLevel, 'low');
  assert.ok(byId(low.rows, 'piyoz').areaChange < byId(high.rows, 'piyoz').areaChange);
});

test("xaridor talabi bazaviy talabdan ko'p bo'lsa hisobga olinadi", () => {
  const bal = E.balance({ crops, regions: D.REGIONS, cells: [], demands: [{ crop: 'soya', tonnes: 500000 }] });
  assert.equal(byId(bal.rows, 'soya').demand, 500000);
});

test('tavsiya: taqchil ekin ortiqcha ekindan yuqori turadi', () => {
  const bal = E.balance({ crops, regions: D.REGIONS, cells: cellsAtBaseline(0.3, { piyoz: 1.6, kartoshka: 0.7 }) });
  const list = E.recommend(bal, { crops, region: D.REGIONS.find((r) => r.id === 'sa'), water: 3, programs: [] });
  const pos = (id) => list.findIndex((x) => x.crop.id === id);
  assert.ok(pos('kartoshka') < pos('piyoz'));
  assert.equal(list[pos('piyoz')].tier, 'avoid');
});

test("tavsiya: suv kam bo'lsa sholi tavsiya etilmaydi", () => {
  const bal = E.balance({ crops, regions: D.REGIONS, cells: [] });
  const ctx = (water) => ({ crops, region: D.REGIONS.find((r) => r.id === 'xo'), water, programs: [] });
  const dry = byId(E.recommend(bal, ctx(1)), 'sholi');
  const wet = byId(E.recommend(bal, ctx(3)), 'sholi');
  assert.ok(dry.e.profit < wet.e.profit);
  assert.ok(dry.reasons.some((r) => r.s.includes('Suv')));
});

test('tavsiya: davlat subsidiyasi foydani oshiradi', () => {
  const bal = E.balance({ crops, regions: D.REGIONS, cells: [] });
  const region = D.REGIONS.find((r) => r.id === 'ji');
  const a = byId(E.recommend(bal, { crops, region, water: 2, programs: [] }), 'soya');
  const b = byId(E.recommend(bal, { crops, region, water: 2, programs: [{ crop: 'soya', type: 'subsidy', amount: 2e6, region: 'all' }] }), 'soya');
  assert.equal(Math.round(b.e.profit - a.e.profit), 2e6);
});

test("hududga mos kelmaydigan ekin ro'yxat oxirida", () => {
  const bal = E.balance({ crops, regions: D.REGIONS, cells: [] });
  const list = E.recommend(bal, { crops, region: D.REGIONS.find((r) => r.id === 'ji'), water: 3, programs: [] });
  const rice = byId(list, 'sholi');
  assert.equal(rice.ok, false);
  assert.equal(rice.tier, 'avoid');
});

test("portfel: yer to'liq taqsimlanadi, bitta ekin 50% dan oshmaydi", () => {
  const dm = Demo.cells(D, E, 2027);
  const bal = E.balance({ crops, regions: D.REGIONS, cells: dm.cells, regionFarmers: dm.regionFarmers });
  const list = E.recommend(bal, { crops, region: D.REGIONS.find((r) => r.id === 'an'), water: 3, programs: [] });
  [0.3, 1.5, 12, 250].forEach((land) => {
    const p = E.portfolio(list, land);
    const sum = p.items.reduce((s, it) => s + it.area, 0);
    assert.ok(Math.abs(sum - land) < 0.011, 'yig\'indi ' + sum + ' ≠ ' + land);
    if (land >= 2) p.items.forEach((it) => assert.ok(it.area <= land * 0.5 + 0.11, it.crop + ' ' + it.area));
    p.items.forEach((it) => assert.notEqual(byId(list, it.crop).tier, 'avoid'));
  });
});

test("reja bahosi: yerdan ko'p maydon va ortiqcha ekin haqida ogohlantiradi", () => {
  const bal = E.balance({ crops, regions: D.REGIONS, cells: cellsAtBaseline(0.3, { piyoz: 1.7 }) });
  const list = E.recommend(bal, { crops, region: D.REGIONS.find((r) => r.id === 'fa'), water: 2, programs: [] });
  const ev = E.evaluatePlan([{ crop: 'piyoz', area: 8 }, { crop: 'bugdoy', area: 6 }, { crop: 'mosh', area: 6, takroriy: true }], list, 10);
  assert.equal(ev.mainArea, 14);
  assert.equal(ev.takArea, 6);
  assert.ok(ev.warnings.some((w) => w.s.includes('yeringizdan')));
  assert.ok(ev.warnings.some((w) => w.s.startsWith('Piyoz')));
});

test('maxfiylik: 3 tadan kam fermerli kataklar yashiriladi', () => {
  const out = E.suppress([{ region: 'an', crop: 'piyoz', area: 5, farmers: 2 }, { region: 'an', crop: 'soya', area: 50, farmers: 3 }]);
  assert.equal(out[0].area, null);
  assert.equal(out[0].hidden, true);
  assert.equal(out[1].area, 50);
});

test('formatlash', () => {
  assert.equal(E.fmt.t(1550000), '1,55 mln t');
  assert.equal(E.fmt.ha(52340), '52 ming ga');
  assert.equal(E.fmt.ha(2.5), '2,5 ga');
  assert.equal(E.fmt.money(31200000), "31,2 mln so'm");
  assert.equal(E.fmt.money(-1150000), "−1,15 mln so'm");
  assert.equal(E.fmt.num(1234567), '1\u00a0234\u00a0567');
  assert.equal(E.fmt.pct(-0.35), '−35%');
  assert.equal(E.fmt.pct(0.158), '+16%');
});

test('mavsum va muddat', () => {
  assert.equal(E.defaultSeason(new Date(2026, 11, 20)), 2027);
  assert.equal(E.defaultSeason(new Date(2027, 2, 1)), 2027);
  assert.equal(E.defaultDeadline(2027), '2027-03-01');
  assert.equal(E.daysLeft('2027-03-01', new Date(2027, 1, 27, 12)), 3);
  assert.ok(E.daysLeft('2027-03-01', new Date(2027, 2, 2)) < 0);
});

test('CSV hisobot Excel uchun BOM va nuqtali vergul bilan', () => {
  const bal = E.balance({ crops, regions: D.REGIONS, cells: [] });
  const csv = E.reportCsv(bal, crops, 2027);
  assert.ok(csv.startsWith('\ufeff"Ekin";'));
  assert.equal(csv.split('\r\n').length, crops.length + 3);
});
