const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server/server.js');

let app;
let base;

async function call(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}),
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data, headers: res.headers };
}

const farmer = (name, region, land, extra) =>
  call('POST', '/api/register', Object.assign({ role: 'farmer', name, region, land, water: 3, farmType: 'fermer' }, extra)).then((r) => {
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data.token;
  });

test.before(async () => {
  app = createApp({ dbPath: ':memory:', govCode: 'sir-123', demo: false, rateLimit: false, now: () => new Date(2026, 11, 20) });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + app.server.address().port;
});

test.after(() => app.close());

test('meta: mavsum, muddat va ekinlar', async () => {
  const r = await call('GET', '/api/meta');
  assert.equal(r.status, 200);
  assert.equal(r.data.season, 2027);
  assert.equal(r.data.deadline, '2027-03-01');
  assert.equal(r.data.demo, false);
  assert.ok(r.data.crops.length >= 15);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
});

test("ro'yxatdan o'tish tekshiruvlari", async () => {
  assert.equal((await call('POST', '/api/register', { role: 'farmer', name: 'A', region: 'an' })).status, 400); // yer yo'q
  assert.equal((await call('POST', '/api/register', { role: 'farmer', name: 'Ali', region: 'xx', land: 5 })).status, 400);
  assert.equal((await call('POST', '/api/register', { role: 'farmer', name: 'Ali', region: 'an', land: 5, phone: '12345' })).status, 400);
  assert.equal((await call('POST', '/api/register', { role: 'gov', name: 'Vazirlik', govCode: 'xato' })).status, 403);
  assert.equal((await call('POST', '/api/register', { role: 'admin', name: 'X' })).status, 400);
});

test("rejani e'lon qilish va statistikaga tushishi", async () => {
  const t = await farmer('Aziz', 'an', 10, { phone: '+998 90 123-45-67' });
  let r = await call('PUT', '/api/intentions', { season: 2027, items: [{ crop: 'piyoz', area: 6 }, { crop: 'bugdoy', area: 4 }, { crop: 'mosh', area: 4, takroriy: true }] }, t);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.count, 3);

  r = await call('GET', '/api/me', null, t);
  assert.equal(r.data.user.phone, '+998901234567');
  assert.equal(r.data.intentions.length, 3);

  // Yerdan ko'p maydon rad etiladi
  r = await call('PUT', '/api/intentions', { season: 2027, items: [{ crop: 'piyoz', area: 20 }] }, t);
  assert.equal(r.status, 422);
  // Noma'lum ekin
  r = await call('PUT', '/api/intentions', { season: 2027, items: [{ crop: 'banan', area: 1 }] }, t);
  assert.equal(r.status, 400);
  // Boshqa mavsum
  r = await call('PUT', '/api/intentions', { season: 2026, items: [] }, t);
  assert.equal(r.status, 409);
  // Avtorizatsiyasiz
  r = await call('PUT', '/api/intentions', { season: 2027, items: [] });
  assert.equal(r.status, 401);

  r = await call('GET', '/api/stats?season=2027');
  assert.equal(r.status, 200);
  const piyoz = r.data.balance.rows.find((x) => x.crop === 'piyoz');
  assert.equal(piyoz.declared, 6);
  assert.equal(piyoz.farmers, 1);
  // Bitta fermer — hududiy raqam yashirilgan
  const an = piyoz.byRegion.find((b) => b.region === 'an');
  assert.equal(an.declared, null);
  assert.equal(an.hidden, true);
  assert.equal(r.data.balance.regions.find((x) => x.id === 'an').hidden, true);
});

test('3 va undan ortiq fermer bo\'lsa hududiy raqam ko\'rinadi', async () => {
  for (const n of ['B', 'C']) {
    const t = await farmer('Fermer ' + n, 'an', 5);
    const r = await call('PUT', '/api/intentions', { season: 2027, items: [{ crop: 'piyoz', area: 2 }] }, t);
    assert.equal(r.status, 200);
  }
  const r = await call('GET', '/api/stats?season=2027');
  const an = r.data.balance.rows.find((x) => x.crop === 'piyoz').byRegion.find((b) => b.region === 'an');
  assert.equal(an.declared, 10);
  assert.equal(an.farmers, 3);
});

test('xaridor talabi va fermer qiziqishi', async () => {
  const buyer = (await call('POST', '/api/register', { role: 'buyer', name: 'Olim', org: 'Konserva MChJ', region: 'sa', phone: '998911112233' })).data.token;
  const f = await farmer('Dilshod', 'sa', 8, { phone: '+998933334455' });

  assert.equal((await call('POST', '/api/demands', { crop: 'pomidor', tonnes: 500, price: 2400 }, f)).status, 403);
  let r = await call('POST', '/api/demands', { crop: 'pomidor', region: 'sa', tonnes: 500, price: 2400, period: 'Iyul' }, buyer);
  assert.equal(r.status, 200);
  const id = r.data.id;

  r = await call('GET', '/api/demands');
  const d = r.data.demands.find((x) => x.id === id);
  assert.equal(d.org, 'Konserva MChJ');
  assert.equal(d.user_id, undefined);

  r = await call('POST', '/api/demands/' + id + '/interest', { tonnes: 120, share: true }, f);
  assert.equal(r.status, 200);
  r = await call('GET', '/api/my/interests', null, f);
  assert.equal(r.data.interests[0].demandId, id);

  r = await call('GET', '/api/my/demands', null, buyer);
  assert.equal(r.data.demands[0].farmers[0].phone, '+998933334455');
  assert.equal(r.data.demands[0].farmers[0].tonnes, 120);

  // Boshqa xaridor yopa olmaydi
  const other = (await call('POST', '/api/register', { role: 'buyer', name: 'X', org: 'Y', region: 'to' })).data.token;
  assert.equal((await call('DELETE', '/api/demands/' + id, null, other)).status, 404);
  assert.equal((await call('DELETE', '/api/demands/' + id, null, buyer)).status, 200);
});

test('davlat: dastur, parametr, muddat va hisobot', async () => {
  const g = (await call('POST', '/api/register', { role: 'gov', name: 'Vazirlik', govCode: 'sir-123' })).data.token;
  const f = await farmer('Farrux', 'ji', 3);
  assert.equal((await call('POST', '/api/gov/programs', { crop: 'soya', type: 'subsidy', amount: 1e6 }, f)).status, 403);

  let r = await call('POST', '/api/gov/programs', { crop: 'soya', type: 'subsidy', amount: 1500000, note: "Import o'rnini bosish" }, g);
  assert.equal(r.status, 200);
  r = await call('GET', '/api/meta');
  assert.equal(r.data.programs.length, 1);
  assert.equal(r.data.programs[0].crop, 'soya');

  r = await call('PUT', '/api/gov/crops/soya', { demand: 200000, note: 'Maydonni kengaytirish tavsiya etiladi' }, g);
  assert.equal(r.status, 200);
  assert.equal(r.data.crop.demand, 200000);
  r = await call('GET', '/api/meta');
  assert.equal(r.data.crops.find((c) => c.id === 'soya').note, 'Maydonni kengaytirish tavsiya etiladi');
  // Qaytarish
  await call('PUT', '/api/gov/crops/soya', {}, g);
  r = await call('GET', '/api/meta');
  assert.equal(r.data.crops.find((c) => c.id === 'soya').demand, 120000);

  r = await call('GET', '/api/gov/report.csv', null, g);
  assert.equal(r.status, 200);
  assert.ok(r.headers.get('content-type').startsWith('text/csv'));
  assert.ok(r.data.includes('"Ekin";'));

  // Muddat o'tgach e'lon qabul qilinmaydi
  r = await call('PUT', '/api/gov/settings', { deadline: '2026-12-01' }, g);
  assert.equal(r.data.deadline, '2026-12-01');
  r = await call('PUT', '/api/intentions', { season: 2027, items: [{ crop: 'soya', area: 1 }] }, f);
  assert.equal(r.status, 409);
  await call('PUT', '/api/gov/settings', { deadline: '2027-03-01' }, g);
});

test("hisobni o'chirish ma'lumotlarni ham o'chiradi", async () => {
  const t = await farmer('Vaqtinchalik', 'to', 2);
  await call('PUT', '/api/intentions', { season: 2027, items: [{ crop: 'karam', area: 2 }] }, t);
  let r = await call('GET', '/api/stats?season=2027');
  assert.equal(r.data.balance.rows.find((x) => x.crop === 'karam').declared, 2);
  assert.equal((await call('DELETE', '/api/me', null, t)).status, 200);
  r = await call('GET', '/api/stats?season=2027');
  assert.equal(r.data.balance.rows.find((x) => x.crop === 'karam').declared, 0);
  assert.equal((await call('GET', '/api/me', null, t)).status, 401);

  // Xaridor hisobi o'chirilsa, uning talablari ham ro'yxatdan yo'qoladi
  const b = (await call('POST', '/api/register', { role: 'buyer', name: 'Z', org: 'Vaqtinchalik MChJ', region: 'to' })).data.token;
  r = await call('POST', '/api/demands', { crop: 'piyoz', region: 'to', tonnes: 50, price: 1500 }, b);
  const id = r.data.id;
  r = await call('GET', '/api/demands');
  assert.ok(r.data.demands.some((x) => x.id === id));
  assert.equal((await call('DELETE', '/api/me', null, b)).status, 200);
  r = await call('GET', '/api/demands');
  assert.ok(!r.data.demands.some((x) => x.id === id));
});

test('statik fayllar va xavfsizlik', async () => {
  let r = await call('GET', '/config.js');
  assert.ok(r.data.includes('location.origin'));
  r = await call('GET', '/../server/server.js');
  assert.notEqual(r.status, 200);
  r = await call('GET', '/api/yoq');
  assert.equal(r.status, 404);
  const res = await fetch(base + '/api/intentions', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer x' }, body: '{bad' });
  assert.equal(res.status, 400);
});
