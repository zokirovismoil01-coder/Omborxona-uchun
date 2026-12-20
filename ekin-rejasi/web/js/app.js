/*
 * Ekin rejasi — ilova interfeysi.
 * Rollar: fermer/dehqon, xaridor (korxona, eksportyor), davlat mutaxassisi.
 * Oflayn ishlaydi: oxirgi ma'lumotlar qurilmada saqlanadi, reja internet paydo bo'lganda yuboriladi.
 */
(function () {
  'use strict';

  const D = window.EkinData;
  const E = window.EkinEngine;
  const Demo = window.EkinDemo;
  const TL = window.Translit;
  const Native = window.AndroidBridge || null;
  const CFG = window.EKIN_CONFIG || {};
  const KEY = 'ekin-rejasi-v1';
  const fmt = E.fmt;
  const MONTHS = D.MONTHS;
  const REG = {};
  D.REGIONS.forEach((r) => { REG[r.id] = r; });

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const round = (x, d) => Math.round(x * Math.pow(10, d || 0)) / Math.pow(10, d || 0);

  const ROLE_NAMES = { farmer: 'Fermer / dehqon', buyer: 'Xaridor', gov: 'Davlat mutaxassisi' };
  const VIEWS = {
    farmer: ['tavsiya', 'reja', 'bozor', 'takliflar', 'profil'],
    buyer: ['bozor', 'talab', 'profil'],
    gov: ['panel', 'bozor', 'dastur', 'param', 'profil'],
  };
  const NAV = {
    tavsiya: ['🧭', 'Tavsiya'], reja: ['📝', 'Rejam'], bozor: ['📊', 'Bozor'], takliflar: ['🤝', 'Takliflar'],
    talab: ['📦', 'Talabim'], panel: ['🏛️', 'Panel'], dastur: ['💵', 'Dasturlar'], param: ['⚙️', 'Parametrlar'], profil: ['👤', 'Profil'],
  };
  const PALETTE = 5;

  // ---------- Holat ----------

  function blank() {
    return {
      v: 1,
      profile: null,
      token: null,
      tokenServer: null,
      plans: {},
      planState: {},
      interests: {},
      myDemands: [],
      remoteDemands: [],
      local: { programs: [], params: {}, deadline: null },
      cache: null,
      settings: { serverUrl: null, cyr: false },
    };
  }

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.v === 1) return Object.assign(blank(), s);
    } catch (e) { /* bo'sh holatdan boshlaymiz */ }
    return blank();
  }

  let S = load();
  let net = { state: 'demo', error: '' };
  let memo = null;
  let pendingGovCode = '';
  const ui = { view: null, obRole: null, recFilter: 'all', marketRegion: 'all', marketSort: 'signal', expanded: {}, busy: false };

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(S));
    } catch (e) {
      toast("Saqlab bo'lmadi: qurilma xotirasi to'lgan");
    }
  }

  function invalidate() { memo = null; }

  function server() {
    const u = S.settings.serverUrl != null ? S.settings.serverUrl : CFG.serverUrl || '';
    return String(u).trim().replace(/\/+$/, '');
  }

  // ---------- Ma'lumotlar modeli ----------

  function myPlan(season) {
    return S.plans[season || model().season] || [];
  }

  function model() {
    if (memo) return memo;
    const sv = server();
    let m = null;
    const c = S.cache;
    if (sv && c && c.server === sv && c.meta && c.stats) {
      m = {
        demo: !!c.meta.demo,
        remote: true,
        season: c.meta.season,
        deadline: c.meta.deadline,
        crops: c.meta.crops,
        programs: c.meta.programs || [],
        demands: c.demands || [],
        bal: c.stats.balance,
        at: c.at,
        govEnabled: c.meta.govEnabled,
      };
    }
    if (!m) {
      const season = E.defaultSeason();
      const crops = E.mergeCrops(D.CROPS, S.local.params);
      const programs = Demo.programs(season).concat(S.local.programs);
      const mine = S.myDemands.map((d) => Object.assign({ org: (S.profile && (S.profile.org || S.profile.name)) || 'Siz', interested: 0, mine: true }, d));
      const demands = Demo.demands(season).concat(mine);
      const dm = Demo.cells(D, E, season);
      const cells = dm.cells.slice();
      const rf = Object.assign({}, dm.regionFarmers);
      const st = S.planState[season];
      const plan = S.plans[season] || [];
      if (S.profile && S.profile.role === 'farmer' && st && st.sentAt && plan.length) {
        plan.forEach((it) => cells.push({ region: S.profile.region, crop: it.crop, area: +it.area, tak: it.takroriy ? +it.area : 0, farmers: 1 }));
        rf[S.profile.region] = (rf[S.profile.region] || 0) + 1;
      }
      m = {
        demo: true,
        remote: false,
        pending: !!sv,
        season,
        deadline: S.local.deadline || E.defaultDeadline(season),
        crops,
        programs,
        demands,
        bal: E.balance({ crops, regions: D.REGIONS, cells, regionFarmers: rf, demands }),
        govEnabled: true,
      };
    }
    m.deadlinePassed = E.daysLeft(m.deadline) < 0;
    m.cropById = {};
    m.crops.forEach((cr) => { m.cropById[cr.id] = cr; });
    m.rowById = {};
    m.bal.rows.forEach((r) => { m.rowById[r.crop] = r; });
    memo = m;
    return m;
  }

  function recsList() {
    const m = model();
    if (!m.recs) {
      const p = S.profile || {};
      m.recs = E.recommend(m.bal, { crops: m.crops, region: REG[p.region], water: +p.water || 0, programs: m.programs });
    }
    return m.recs;
  }

  // ---------- Server bilan aloqa ----------

  async function api(method, path, body) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => ctrl && ctrl.abort(), 20000);
    const headers = { Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (S.token && S.tokenServer === server()) headers.Authorization = 'Bearer ' + S.token;
    let res;
    try {
      res = await fetch(server() + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: ctrl && ctrl.signal });
    } catch (e) {
      const err = new Error(e.name === 'AbortError' ? 'Server javob bermadi' : "Serverga ulanib bo'lmadi");
      err.network = true;
      throw err;
    } finally {
      clearTimeout(timer);
    }
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json().catch(() => ({})) : await res.text();
    if (!res.ok) {
      const err = new Error((data && data.error) || 'Server xatosi (' + res.status + ')');
      err.status = res.status;
      if (res.status === 401) {
        S.token = null;
        save();
      }
      throw err;
    }
    return data;
  }

  async function ensureRegistered() {
    const sv = server();
    if (!sv || !S.profile) return;
    if (S.token && S.tokenServer === sv) return;
    const body = Object.assign({}, S.profile, { govCode: pendingGovCode });
    const r = await api('POST', '/api/register', body);
    S.token = r.token;
    S.tokenServer = sv;
    pendingGovCode = '';
    save();
  }

  function planPayload(season) {
    return { season, items: myPlan(season).map((it) => ({ crop: it.crop, area: +it.area, takroriy: !!it.takroriy, month: it.month || null })) };
  }

  let syncing = null;
  function refresh() {
    const sv = server();
    if (!sv) {
      net = { state: 'demo' };
      renderStatus();
      return Promise.resolve();
    }
    if (syncing) return syncing;
    net = { state: 'syncing' };
    renderStatus();
    syncing = (async () => {
      try {
        if (S.profile && !(S.token && S.tokenServer === sv)) {
          try {
            await ensureRegistered();
          } catch (e) {
            if (e.network) throw e;
            toast("Ro'yxatdan o'tib bo'lmadi: " + e.message);
          }
        }
        const p = S.profile;
        const authed = !!(p && S.token && S.tokenServer === sv);
        let [meta, stats, dem] = await Promise.all([api('GET', '/api/meta'), api('GET', '/api/stats'), api('GET', '/api/demands')]);
        if (authed && p.role === 'farmer') {
          const st = S.planState[meta.season];
          if (st && st.queued && !meta.deadlinePassed) {
            await api('PUT', '/api/intentions', planPayload(meta.season));
            S.planState[meta.season] = { sentAt: Date.now() };
            toast("✅ Rejangiz serverga yuborildi");
            stats = await api('GET', '/api/stats');
          }
          const mi = await api('GET', '/api/my/interests');
          S.interests = {};
          mi.interests.forEach((x) => { S.interests[x.demandId] = x; });
          if (!(S.plans[meta.season] || []).length) {
            const me = await api('GET', '/api/me');
            if (me.intentions && me.intentions.length) {
              S.plans[meta.season] = me.intentions.map((x) => ({ id: uid(), crop: x.crop, area: x.area, takroriy: !!x.takroriy, month: x.month || null }));
              S.planState[meta.season] = { sentAt: me.intentions[0].updated_at };
            }
          }
        } else if (authed) {
          const md = await api('GET', '/api/my/demands');
          S.remoteDemands = md.demands || [];
        }
        S.cache = { server: sv, at: Date.now(), meta, stats, demands: dem.demands || [] };
        net = { state: 'online' };
        save();
      } catch (e) {
        net = { state: 'offline', error: e.message };
      } finally {
        syncing = null;
        invalidate();
        render();
      }
    })();
    return syncing;
  }

  // ---------- Yordamchi chizmalar ----------

  function sigBadge(row) {
    const s = E.SIGNALS[row.signal];
    return '<span class="badge t-' + s.tone + '">' + s.icon + ' ' + s.name + '</span>';
  }

  function meter(row) {
    const w = (Math.min(row.ratio, 2) / 2) * 100;
    return '<div class="meter" title="Kutilayotgan hosil / talab"><i class="fill-' + E.SIGNALS[row.signal].tone + '" style="width:' + w.toFixed(1) + '%"></i><b></b></div>';
  }

  function dateText(key) {
    const [y, m, d] = String(key).split('-').map(Number);
    return d + '-' + MONTHS[m - 1] + ' ' + y;
  }

  function deadlineText(m) {
    const left = E.daysLeft(m.deadline);
    const [, mo, da] = m.deadline.split('-').map(Number);
    const t = da + '-' + MONTHS[mo - 1];
    if (left < 0) return 'muddat tugagan (' + t + ')';
    if (left === 0) return 'bugun oxirgi kun (' + t + ')';
    return t + 'gacha (' + left + ' kun qoldi)';
  }

  function timeText(ts) {
    const d = new Date(ts);
    return d.getDate() + '-' + MONTHS[d.getMonth()] + ', ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  const CONF = { low: 'Past', mid: "O'rtacha", high: 'Yuqori' };

  function demoBanner(m) {
    if (!m.demo) return '';
    if (m.remote) {
      return '<div class="banner"><span class="bi">🧪</span><div><b>Taqdimot rejimi.</b> Serverda haqiqiy e\'lonlarga namuna ma\'lumotlar qo\'shib ko\'rsatilmoqda.</div></div>';
    }
    return '<div class="banner"><span class="bi">🧪</span><div><b>Namuna rejimi.</b> Statistika haqiqiy emas, faqat ilova qanday ishlashini ko\'rsatadi. ' +
      (m.pending ? 'Serverga hali ulanib bo\'lmadi. ' : 'Markaziy server ulanganda butun respublika ma\'lumotlari ko\'rinadi. ') +
      '<a href="#" data-act="go" data-view="profil">Sozlash</a></div></div>';
  }

  function offlineBanner() {
    if (net.state !== 'offline' || !S.cache) return '';
    return '<div class="banner info"><span class="bi">📡</span><div>Internet yo\'q. Oxirgi ma\'lumotlar: ' + esc(timeText(S.cache.at)) + '. <a href="#" data-act="refresh">Qayta urinish</a></div></div>';
  }

  function empty(icon, text) {
    return '<div class="empty"><span class="ei">' + icon + '</span>' + text + '</div>';
  }

  function cropLabel(c) {
    return c ? c.icon + ' ' + esc(c.name) : '';
  }

  function regionName(id) {
    return id === 'all' || !id ? 'Butun respublika' : (REG[id] ? REG[id].short : id);
  }

  function opt(value, label, sel) {
    return '<option value="' + esc(value) + '"' + (String(value) === String(sel) ? ' selected' : '') + '>' + esc(label) + '</option>';
  }

  function field(label, input, hint) {
    return '<label class="field"><span>' + label + '</span>' + input + (hint ? '<small>' + hint + '</small>' : '') + '</label>';
  }

  function regionSelect(name, sel, withAll, allLabel) {
    return '<select name="' + name + '">' + (withAll ? opt('all', allLabel || 'Butun respublika', sel) : '') +
      D.REGIONS.map((r) => opt(r.id, r.name, sel)).join('') + '</select>';
  }

  function cropSelect(name, sel, m, withSignal) {
    return '<select name="' + name + '" data-change="cropPick">' + m.crops.map((c) => {
      const r = m.rowById[c.id];
      return opt(c.id, c.icon + ' ' + c.name + (withSignal && r ? ' — ' + E.SIGNALS[r.signal].short : ''), sel);
    }).join('') + '</select>';
  }

  function programText(p) {
    if (p.type === 'subsidy') return fmt.money(p.amount) + '/ga';
    if (p.type === 'guarantee') return fmt.num(p.amount) + " so'm/kg" + (p.volume ? ', ' + fmt.t(p.volume) + ' gacha' : '');
    if (p.type === 'credit') return fmt.num(p.amount, 1) + '% yillik';
    return 'badalning ' + fmt.num(p.amount) + '% i';
  }

  // ---------- Ekranlar ----------

  const RENDER = {};

  function viewOnboarding() {
    if (!ui.obRole) {
      return '<section class="card hero"><h2>Bu yil nima ekish foydali?</h2>' +
        '<p class="muted">Respublika fermerlari va dehqonlarining ekish rejalari asosida talab va taklifni oldindan ko\'rsatadigan ilova.</p>' +
        '<ol class="steps"><li>Mavsumdan oldin nima va qancha ekmoqchiligingizni e\'lon qilasiz.</li>' +
        '<li>Ilova butun respublika bo\'yicha kutilayotgan hosilni talab bilan solishtiradi.</li>' +
        '<li>Narx tushish xavfi past, foydasi yuqori ekinlarni tavsiya qiladi. Davlat va xaridorlar takliflari ham shu yerda.</li></ol></section>' +
        '<div class="section-title"><h2>Siz kimsiz?</h2></div><div class="roles">' +
        '<button class="role" data-act="obRole" data-role="farmer"><span class="ri">👨‍🌾</span><span><b>Fermer yoki dehqon</b><small>Ekish rejamni e\'lon qilaman va tavsiya olaman</small></span></button>' +
        '<button class="role" data-act="obRole" data-role="buyer"><span class="ri">🏭</span><span><b>Xaridor</b><small>Qayta ishlash korxonasi, eksportyor, ulgurji savdo</small></span></button>' +
        '<button class="role" data-act="obRole" data-role="gov"><span class="ri">🏛️</span><span><b>Davlat mutaxassisi</b><small>Vazirlik, hokimlik: monitoring va qo\'llab-quvvatlash dasturlari</small></span></button>' +
        '</div><p class="tiny muted center" style="margin-top:14px">Ma\'lumotlaringiz faqat umumlashtirilgan statistikada ishlatiladi.</p>';
    }
    return '<section class="card"><div class="row"><button class="icon-btn" data-act="obBack" aria-label="Orqaga">←</button><h2 style="margin:0">' +
      esc(ROLE_NAMES[ui.obRole]) + '</h2></div>' + profileForm(ui.obRole, {}, true) + '</section>';
  }

  function profileForm(role, p, isNew) {
    const m = model();
    let h = '<form data-form="profile" data-role="' + role + '" data-new="' + (isNew ? 1 : 0) + '" autocomplete="on">';
    if (role === 'buyer') h += field('Tashkilot nomi', '<input name="org" required maxlength="120" value="' + esc(p.org) + '" placeholder="Masalan: «Bog\'bon» MChJ">');
    h += field(role === 'gov' ? 'Idora yoki bo\'lim' : role === 'buyer' ? "Mas'ul shaxs" : 'Ism-familiya yoki xo\'jalik nomi',
      '<input name="name" required maxlength="80" value="' + esc(p.name) + '" autocomplete="name">');
    h += field('Telefon' + (role === 'farmer' ? ' (ixtiyoriy)' : ''), '<input name="phone" type="tel" inputmode="tel" maxlength="20" placeholder="+998 90 123 45 67" value="' + esc(p.phone) + '">',
      role === 'farmer' ? 'Xaridorga aloqa ulashishni tanlasangizgina ko\'rinadi' : '');
    if (role === 'gov') {
      h += field('Hudud', regionSelect('region', p.region || '', false).replace('<select name="region">', '<select name="region"><option value="">Respublika</option>'));
      if (server() && !(m.remote && m.demo)) h += field('Kirish kodi', '<input name="govCode" type="password" autocomplete="off" ' + (isNew ? 'required' : '') + '>', 'Server administratori beradi');
    } else {
      h += field(role === 'farmer' ? 'Viloyat' : 'Hudud', regionSelect('region', p.region || 'to', false));
    }
    if (role === 'farmer') {
      h += field('Tuman (ixtiyoriy)', '<input name="district" maxlength="60" value="' + esc(p.district) + '">');
      h += '<div class="two">' + field("Xo'jalik turi", '<select name="farmType">' + D.FARM_TYPES.map((f) => opt(f.id, f.name, p.farmType || 'fermer')).join('') + '</select>') +
        field('Yer maydoni (ga)', '<input name="land" type="number" inputmode="decimal" min="0.01" max="100000" step="0.01" required value="' + esc(p.land || '') + '">') + '</div>';
      h += field("Suv ta'minoti", '<select name="water">' + D.WATER_LEVELS.map((w) => opt(w.v, w.name, p.water || 2)).join('') + '</select>', 'Tavsiyalarda suv ko\'p talab qiladigan ekinlar shunga qarab baholanadi');
      if (isNew) h += '<label class="check"><input type="checkbox" name="consent" required><span>Ekish rejam faqat umumlashtirilgan statistikada (ismimsiz) ishlatilishiga roziman</span></label>';
    }
    h += '<button class="btn primary block" type="submit">' + (isNew ? 'Boshlash' : 'Saqlash') + '</button></form>';
    return h;
  }

  // --- Fermer: Tavsiya ---

  RENDER.tavsiya = function () {
    const m = model();
    const p = S.profile;
    const list = recsList();
    const land = +p.land || 0;
    const st = S.planState[m.season] || {};
    const plan = myPlan();
    const planState = !plan.length ? "Bo'sh" : st.sentAt && !st.dirty ? 'Yuborildi ✓' : st.queued ? 'Navbatda ⏳' : 'Yuborilmagan';
    let h = demoBanner(m) + offlineBanner();
    h += '<section class="card hero"><h2>Assalomu alaykum, ' + esc(p.name.split(' ')[0]) + '!</h2>' +
      '<p class="muted small">' + m.season + '-yil mavsumi · e\'lon qilish ' + esc(deadlineText(m)) + '</p><div class="kpis">' +
      '<div class="kpi"><span class="kl">E\'lon qilgan xo\'jaliklar</span><span class="kv">' + fmt.num(m.bal.totalFarmers) + '</span></div>' +
      '<div class="kpi"><span class="kl">Maydon qamrovi</span><span class="kv">' + fmt.share(m.bal.coverage) + '</span></div>' +
      '<div class="kpi"><span class="kl">Prognoz ishonchliligi</span><span class="kv">' + CONF[m.bal.confLevel] + '</span></div>' +
      '<div class="kpi"><span class="kl">Sizning rejangiz</span><span class="kv">' + planState + '</span></div></div>' +
      '<div class="actions"><button class="btn light" data-act="go" data-view="reja">📝 Rejamni ko\'rish</button></div></section>';

    const pf = E.portfolio(list, land);
    if (pf) {
      const total = pf.items.reduce((s, it) => s + it.area, 0) || 1;
      h += '<section class="card"><h2>🎯 ' + fmt.ha(land) + ' yeringiz uchun tavsiya</h2><div class="stack">' +
        pf.items.map((it, i) => '<span class="palette-' + (i % PALETTE) + '" style="width:' + ((it.area / total) * 100).toFixed(1) + '%">' + m.cropById[it.crop].icon + '</span>').join('') +
        '</div><div class="legend">' + pf.items.map((it, i) => '<span><i class="palette-' + (i % PALETTE) + '"></i>' + esc(m.cropById[it.crop].name) + ' — <b>' + fmt.ha(it.area) + '</b></span>').join('') + '</div>' +
        '<p>Kutilayotgan foyda: <b class="' + (pf.profit < 0 ? 'c-bad' : 'c-good') + '">' + fmt.money(pf.profit) + '</b></p>' +
        (pf.second ? '<p class="small">➕ G\'alladan keyin takroriy ' + cropLabel(m.cropById[pf.second.crop]) + ' (' + fmt.ha(pf.second.area) + ') ham hisobga olingan</p>' : '') +
        '<div class="actions"><button class="btn primary" data-act="applyPortfolio">Shu taqsimotni rejaga olish</button></div>' +
        '<p class="tiny muted">Yer 2–4 ekinga bo\'linadi: bitta ekin narxi tushsa, zarar kamroq bo\'ladi. Hisob joriy prognoz bo\'yicha.</p></section>';
    }

    const filters = [['all', 'Hammasi'], ['top', 'Tavsiya etiladi'], ['avoid', 'Ehtiyot bo\'ling']];
    const ok = list.filter((x) => x.ok);
    const shown = ok.filter((x) => ui.recFilter === 'all' || (ui.recFilter === 'top' ? x.tier === 'top' : x.tier === 'avoid'));
    h += '<div class="section-title"><h2>Ekinlar reytingi</h2><span class="tiny muted">' + esc(REG[p.region] ? REG[p.region].short : '') + ', 1 ga uchun</span></div>' +
      '<div class="chips">' + filters.map((f) => '<button class="chip' + (ui.recFilter === f[0] ? ' active' : '') + '" data-act="recFilter" data-f="' + f[0] + '">' + f[1] + '</button>').join('') + '</div>';
    h += shown.length ? shown.map((x) => recCard(x, ok.indexOf(x))).join('') : empty('🌱', "Bu bo'limda ekin yo'q");
    h += '<p class="tiny muted center">Tavsiyalar taxminiy prognoz. Yakuniy qaror sizniki: tuproq, urug\', texnika va sotuv imkoniyatlaringizni ham hisobga oling. <a href="#" data-act="method">Qanday hisoblanadi?</a></p>';
    return h;
  };

  function riskBadge(e) {
    const r = e.downside / Math.max(e.cost, 1);
    if (r > 0.4) return '<span class="badge t-warn" title="Taklif 20% ko\'p chiqsa foyda keskin kamayadi">Xavf yuqori</span>';
    if (r > 0.15) return '<span class="badge t-ok">Xavf o\'rtacha</span>';
    return '<span class="badge t-good">Xavf past</span>';
  }

  function recCard(x, i) {
    const c = x.crop;
    const e = x.e;
    const open = !!ui.expanded[c.id];
    let h = '<article class="crop ' + x.tier + '"><div class="crop-head"><span class="rank">' + (i + 1) + '</span><span class="crop-icon">' + c.icon + '</span>' +
      '<div class="grow"><span class="crop-name">' + esc(c.name) + '</span><span class="crop-meta">' + sigBadge(x.row) + ' ' + riskBadge(e) +
      (c.takroriy ? ' <span class="badge t-info">takroriy</span>' : '') + (e.programs.length ? ' <span class="badge t-good">🏛️ davlat</span>' : '') + '</span></div>' +
      '<div class="money ' + (e.profit < 0 ? 'c-bad' : '') + '">' + fmt.money(e.profit) + '<small>foyda / 1 ga</small></div></div>';
    if (open) {
      h += '<div class="facts">' +
        '<div><span>Hosildorlik</span>' + fmt.num(e.yieldHa, 1) + ' t/ga</div>' +
        '<div><span>Kutilgan narx</span>' + fmt.num(e.price) + " so'm/kg</div>" +
        '<div><span>Xarajat</span>' + fmt.money(e.cost) + '/ga</div>' +
        '<div><span>Rentabellik</span>' + fmt.share(Math.max(e.roi, -9)) + '</div>' +
        '<div><span>Yomon ssenariyda</span><b class="' + (e.pessProfit < 0 ? 'c-bad' : '') + '">' + fmt.money(e.pessProfit) + '</b></div>' +
        '<div><span>Suv</span>' + fmt.num(c.waterM3) + ' m³/ga</div>' +
        '<div><span>1 m³ suvdan foyda</span>' + fmt.num(e.waterEff) + " so'm</div>" +
        '<div><span>Ekish</span>' + esc(c.sow) + '</div></div>' +
        '<ul class="reasons">' + x.reasons.map((r) => '<li class="r-' + r.t + '">' + esc(r.s) + '</li>').join('') + '</ul>';
    }
    h += '<div class="row"><button class="expander" data-act="toggle" data-id="' + c.id + '">' + (open ? 'Yopish ▲' : 'Nega? Batafsil ▼') + '</button><span class="spacer"></span>' +
      '<button class="btn small ghost" data-act="crop" data-crop="' + c.id + '">📊 Bozor</button>' +
      '<button class="btn small" data-act="addPlan" data-crop="' + c.id + '">＋ Rejaga</button></div></article>';
    return h;
  }

  // --- Fermer: Reja ---

  RENDER.reja = function () {
    const m = model();
    const p = S.profile;
    const land = +p.land || 0;
    const plan = myPlan();
    const list = recsList();
    const ev = E.evaluatePlan(plan, list, land);
    const st = S.planState[m.season] || {};
    let h = demoBanner(m) + offlineBanner();

    const used = Math.min(ev.mainArea, Math.max(land, ev.mainArea));
    const scale = Math.max(land, ev.mainArea) || 1;
    h += '<section class="card"><h2>📝 ' + m.season + '-yil ekish rejam</h2>' +
      '<p class="small muted">Yer: <b>' + fmt.ha(land) + '</b> · asosiy ekinlar: <b>' + fmt.ha(ev.mainArea) + '</b>' + (ev.takArea ? ' · takroriy: <b>' + fmt.ha(ev.takArea) + '</b>' : '') +
      (ev.free > 0.005 ? ' · bo\'sh: <b>' + fmt.ha(ev.free) + '</b>' : '') + '</p>' +
      '<div class="progress">' + ev.lines.filter((l) => !l.item.takroriy).map((l, i) => '<i class="palette-' + (i % PALETTE) + '" style="width:' + ((l.item.area / scale) * 100).toFixed(1) + '%"></i>').join('') + '</div>' +
      (used > land + 0.001 ? '<p class="small c-bad">Rejadagi maydon yeringizdan ko\'p</p>' : '');
    if (!plan.length) {
      h += empty('🌾', 'Rejangiz hali bo\'sh. «Tavsiya» bo\'limidan tayyor taqsimotni oling yoki ekinlarni o\'zingiz qo\'shing.');
    } else {
      h += '<ul class="list">' + ev.lines.map((l) => {
        const c = l.x.crop;
        return '<li><button class="li-btn" data-act="editItem" data-id="' + l.item.id + '"><span class="crop-icon">' + c.icon + '</span><span class="grow"><span class="crop-name">' + esc(c.name) + '</span>' +
          '<span class="crop-meta">' + fmt.ha(+l.item.area) + (l.item.takroriy ? ' · takroriy' : '') + (l.item.month ? ' · ' + MONTHS[l.item.month - 1] : '') + ' · ' + sigBadge(l.x.row) + '</span></span></button>' +
          '<span class="money ' + (l.profit < 0 ? 'c-bad' : '') + '">' + fmt.money(l.profit) + '<small>foyda</small></span></li>';
      }).join('') + '</ul>';
    }
    h += '<div class="actions"><button class="btn" data-act="addPlan">＋ Ekin qo\'shish</button>' + (plan.length ? '<button class="btn" data-act="sharePlan">📤 Ulashish</button>' : '') + '</div></section>';

    if (plan.length) {
      h += '<section class="card"><h2>💰 Joriy prognoz bo\'yicha</h2><table class="table">' +
        '<tr><td>Kutilayotgan daromad</td><td class="r">' + fmt.money(ev.revenue) + '</td></tr>' +
        '<tr><td>Xarajatlar</td><td class="r">' + fmt.money(ev.cost) + '</td></tr>' +
        '<tr><td><b>Foyda</b></td><td class="r"><b class="' + (ev.profit < 0 ? 'c-bad' : 'c-good') + '">' + fmt.money(ev.profit) + '</b></td></tr>' +
        '<tr><td>Taklif 20% ko\'p chiqsa</td><td class="r ' + (ev.pessProfit < 0 ? 'c-bad' : '') + '">' + fmt.money(ev.pessProfit) + '</td></tr></table>';
      if (ev.warnings.length) h += '<ul class="reasons">' + ev.warnings.map((w) => '<li class="r-' + w.t + '">' + esc(w.s) + '</li>').join('') + '</ul>';
      else h += '<ul class="reasons"><li class="r-good">Reja muvozanatli: jiddiy xavf topilmadi</li></ul>';
      h += '</section>';
    }

    let status;
    if (st.sentAt && !st.dirty) status = '✅ ' + (m.remote ? 'Respublika statistikasiga yuborilgan' : 'Namuna statistikaga qo\'shilgan') + ': ' + timeText(st.sentAt);
    else if (st.queued) status = '⏳ Internet paydo bo\'lganda avtomatik yuboriladi';
    else if (st.sentAt) status = '✏️ O\'zgarishlar hali yuborilmagan';
    else status = 'Reja hali e\'lon qilinmagan';
    h += '<section class="card"><h2>📤 E\'lon qilish</h2><p class="small">' + status + '</p>' +
      (m.deadlinePassed ? '<p class="small c-bad">E\'lon qilish muddati tugagan.</p>' : '<p class="small muted">Muddat: ' + esc(deadlineText(m)) + '. Muddatgacha istalgancha o\'zgartirishingiz mumkin.</p>') +
      '<button class="btn primary block" data-act="submitPlan"' + (!plan.length || m.deadlinePassed || ui.busy ? ' disabled' : '') + '>' +
      (ui.busy ? '<span class="spinner"></span>' : st.sentAt ? 'O\'zgarishlarni yuborish' : 'Rejani e\'lon qilish') + '</button>' +
      '<p class="tiny muted">E\'lon qilish majburiyat emas. Rejangiz ismingizsiz, faqat umumiy raqamlar ichida ko\'rinadi. Siz qancha aniq yozsangiz, tavsiyalar hamma uchun shuncha to\'g\'ri chiqadi.</p></section>';
    return h;
  };

  // --- Bozor ---

  RENDER.bozor = function () {
    const m = model();
    const bal = m.bal;
    const reg = ui.marketRegion;
    let h = demoBanner(m) + offlineBanner();
    h += '<section class="card"><h2>📊 ' + m.season + '-yil bozor prognozi</h2>' +
      '<p class="small muted">Fermerlar e\'lon qilgan rejalar butun maydonga kengaytirilib, kutilayotgan hosil yillik talab bilan solishtiriladi.</p>' +
      '<div class="kpis"><div class="kpi"><span class="kl">Xo\'jaliklar</span><span class="kv">' + fmt.num(bal.totalFarmers) + '</span></div>' +
      '<div class="kpi"><span class="kl">E\'lon qilingan maydon</span><span class="kv">' + fmt.ha(bal.totalDeclared) + '</span></div>' +
      '<div class="kpi"><span class="kl">Qamrov</span><span class="kv">' + fmt.share(bal.coverage) + '</span></div>' +
      '<div class="kpi"><span class="kl">Ishonchlilik</span><span class="kv">' + CONF[bal.confLevel] + '</span></div></div>' +
      (m.remote && m.at ? '<p class="tiny muted">Yangilangan: ' + timeText(m.at) + '</p>' : '') +
      '<label class="field" style="margin:10px 0 0"><span>Hudud</span><select data-change="marketRegion">' + opt('all', 'Butun respublika', reg) + D.REGIONS.map((r) => opt(r.id, r.name, reg)).join('') + '</select></label></section>';

    const sorts = [['signal', 'Holat'], ['change', "Maydon o'zgarishi"], ['price', 'Narx'], ['name', 'Nomi']];
    h += '<div class="chips">' + sorts.map((s) => '<button class="chip' + (ui.marketSort === s[0] ? ' active' : '') + '" data-act="marketSort" data-s="' + s[0] + '">' + s[1] + '</button>').join('') + '</div>';
    const order = { glut: 0, surplus: 1, deficit: 2, balanced: 3 };
    const rows = bal.rows.slice().sort((a, b) => {
      if (ui.marketSort === 'change') return b.areaChange - a.areaChange;
      if (ui.marketSort === 'price') return a.priceIndex - b.priceIndex;
      if (ui.marketSort === 'name') return m.cropById[a.crop].name.localeCompare(m.cropById[b.crop].name);
      return order[a.signal] - order[b.signal] || Math.abs(b.ratio - 1) - Math.abs(a.ratio - 1);
    });

    if (reg !== 'all') {
      const rr = bal.regions.find((x) => x.id === reg) || {};
      h += '<section class="card"><h2>' + esc(REG[reg].name) + '</h2>' +
        (rr.hidden ? '<p class="small muted">Bu hududda e\'lon qilganlar hali kam (3 tadan kam) — raqamlar maxfiylik uchun yashirilgan.</p>'
          : '<p class="small muted">E\'lon qilgan xo\'jaliklar: <b>' + fmt.num(rr.farmers || 0) + '</b> · e\'lon qilingan maydon: <b>' + fmt.ha(rr.declared || 0) + '</b> · qamrov: <b>' + fmt.share(rr.cov || 0) + '</b></p>') +
        '<table class="table"><tr><th>Ekin</th><th class="r">E\'lon</th><th class="r">Taxminiy</th><th>Respublika</th></tr>' +
        rows.map((r) => {
          const b = r.byRegion.find((x) => x.region === reg) || {};
          const c = m.cropById[r.crop];
          return '<tr data-act="crop" data-crop="' + r.crop + '" style="cursor:pointer"><td>' + c.icon + ' ' + esc(c.name) + '</td><td class="r">' + (b.hidden ? '<span class="muted">maxfiy</span>' : fmt.ha(b.declared || 0)) + '</td>' +
            '<td class="r">' + (b.hidden ? '—' : fmt.ha(b.est || 0)) + '</td><td>' + sigBadge(r) + '</td></tr>';
        }).join('') + '</table><p class="tiny muted">Narx respublika bozorida shakllanadi, shuning uchun holat respublika bo\'yicha ko\'rsatiladi.</p></section>';
      return h;
    }

    h += '<section class="card">' + rows.map((r) => {
      const c = m.cropById[r.crop];
      return '<button class="market-row" data-act="crop" data-crop="' + r.crop + '"><div class="crop-head"><span class="crop-icon">' + c.icon + '</span>' +
        '<div class="grow"><span class="crop-name">' + esc(c.name) + '</span><span class="crop-meta">Maydon ' + fmt.ha(r.projArea) + ' (' + fmt.pct(r.areaChange) + ') · narx <b class="' + (r.priceIndex < 0.95 ? 'c-bad' : r.priceIndex > 1.05 ? 'c-good' : '') + '">' + fmt.pct(r.priceIndex - 1) + '</b></span></div>' + sigBadge(r) + '</div>' +
        meter(r) + '<div class="meter-legend"><span>Hosil: ' + fmt.t(r.projSupply) + '</span><span>Talab: ' + fmt.t(r.demand) + '</span></div></button>';
    }).join('') + '</section>';
    h += '<p class="tiny muted center">Chiziq o\'rtasi — talab (100%). O\'ngga o\'tsa, taklif ko\'p va narx tushadi; chapda bo\'lsa, taqchillik.</p>';
    return h;
  };

  function openCrop(id) {
    const m = model();
    const c = m.cropById[id];
    const r = m.rowById[id];
    if (!c || !r) return;
    const progs = m.programs.filter((p) => p.crop === id);
    const dems = m.demands.filter((d) => d.crop === id);
    const regs = r.byRegion.slice().sort((a, b) => (b.est || 0) - (a.est || 0));
    let h = '<p>' + sigBadge(r) + ' <span class="small muted">Hosil talabning ' + fmt.share(r.ratio) + ' ini qoplaydi</span></p>' + meter(r) +
      '<table class="table">' +
      '<tr><td>O\'tgan yilgi maydon</td><td class="r">' + fmt.ha(c.area) + '</td></tr>' +
      '<tr><td>E\'lon qilingan</td><td class="r">' + fmt.ha(r.declared) + ' · ' + fmt.num(r.farmers) + ' xo\'jalik</td></tr>' +
      '<tr><td><b>Taxminiy maydon</b></td><td class="r"><b>' + fmt.ha(r.projArea) + '</b> (' + fmt.pct(r.areaChange) + ')</td></tr>' +
      '<tr><td>O\'rtacha hosildorlik</td><td class="r">' + fmt.num(c.yield, 1) + ' t/ga</td></tr>' +
      '<tr><td><b>Kutilayotgan hosil</b></td><td class="r"><b>' + fmt.t(r.projSupply) + '</b></td></tr>' +
      '<tr><td>Yillik talab' + (r.buyerDemand ? ' <span class="tiny muted">(xaridorlar: ' + fmt.t(r.buyerDemand) + ')</span>' : '') + '</td><td class="r">' + fmt.t(r.demand) + '</td></tr>' +
      '<tr><td>' + (r.gapTonnes >= 0 ? 'Yetishmaydi' : 'Ortiqcha') + '</td><td class="r ' + (r.gapTonnes >= 0 ? 'c-good' : 'c-bad') + '">' + fmt.t(Math.abs(r.gapTonnes)) + ' ≈ ' + fmt.ha(Math.abs(r.gapHa)) + '</td></tr>' +
      '<tr><td>Narx (odatiy → kutilayotgan)</td><td class="r">' + fmt.num(c.price) + ' → <b>' + fmt.num(r.expPrice) + "</b> so'm/kg (" + fmt.pct(r.priceIndex - 1) + ')</td></tr></table>';
    if (c.note) h += '<div class="banner info" style="margin-top:10px"><span class="bi">🏛️</span><div><b>Vazirlik tavsiyasi:</b> ' + esc(c.note) + '</div></div>';
    h += '<h3 class="small muted">Hududlar bo\'yicha</h3><table class="table"><tr><th>Hudud</th><th class="r">E\'lon</th><th class="r">Taxminiy</th></tr>' +
      regs.filter((b) => (b.est || 0) > 0 || b.hidden).map((b) => '<tr><td>' + esc(REG[b.region].short) + '</td><td class="r">' + (b.hidden ? '<span class="muted">maxfiy</span>' : fmt.ha(b.declared || 0)) + '</td><td class="r">' + (b.hidden ? '—' : fmt.ha(b.est)) + '</td></tr>').join('') + '</table>';
    h += '<h3 class="small muted">Agrotexnika</h3><div class="facts"><div><span>Ekish muddati</span>' + esc(c.sow) + '</div><div><span>Vegetatsiya</span>' + c.days + ' kun</div>' +
      '<div><span>Sug\'orish me\'yori</span>' + fmt.num(c.waterM3) + ' m³/ga</div><div><span>Saqlanuvchanlik</span>' + ['', 'Tez buziladi', "O'rtacha", 'Yaxshi'][c.store] + '</div></div>';
    if (progs.length) h += '<h3 class="small muted">Davlat qo\'llab-quvvatlashi</h3><ul class="reasons">' + progs.map((p) => '<li class="r-good">' + D.PROGRAM_TYPES[p.type].name + ': ' + esc(programText(p)) + ' · ' + esc(regionName(p.region)) + '</li>').join('') + '</ul>';
    if (dems.length) h += '<h3 class="small muted">Xaridorlar talabi</h3><ul class="reasons">' + dems.map((d) => '<li class="r-good">' + esc(d.org) + ': ' + fmt.t(d.tonnes) + ', ' + fmt.num(d.price) + " so'm/kg</li>").join('') + '</ul>';
    h += '<div class="actions">' + (S.profile.role === 'farmer' ? '<button class="btn primary" data-act="addPlan" data-crop="' + id + '">＋ Rejaga qo\'shish</button>' : '') +
      (dems.length && S.profile.role === 'farmer' ? '<button class="btn" data-act="go" data-view="takliflar">🤝 Takliflar</button>' : '') + '</div>';
    openSheet(c.icon + ' ' + c.name, h);
  }

  // --- Fermer: Takliflar ---

  RENDER.takliflar = function () {
    const m = model();
    let h = demoBanner(m) + offlineBanner();
    h += '<div class="section-title"><h2>🏛️ Davlat dasturlari</h2></div>';
    h += m.programs.length ? m.programs.map(programCard).join('') : '<section class="card">' + empty('🏛️', "Bu mavsum uchun dastur e'lon qilinmagan") + '</section>';
    h += '<div class="section-title"><h2>🤝 Xaridorlar takliflari</h2><span class="tiny muted">kontrakt asosida</span></div>';
    h += '<p class="small muted" style="margin:0 2px 10px">Ekishdan oldin xaridor bilan kelishsangiz, hosilni qayerga sotishni bilasiz. Qiziqish bildirsangiz, xaridor siz bilan bog\'lanadi.</p>';
    h += m.demands.length ? m.demands.map((d) => demandCard(d, m, true)).join('') : '<section class="card">' + empty('📦', "Hozircha taklif yo'q") + '</section>';
    return h;
  };

  function programCard(p, canDelete) {
    const m = model();
    const t = D.PROGRAM_TYPES[p.type];
    return '<article class="crop"><div class="crop-head"><span class="crop-icon">' + t.icon + '</span><div class="grow"><span class="crop-name">' + t.name + ': ' + cropLabel(m.cropById[p.crop]) + '</span>' +
      '<span class="crop-meta">' + esc(regionName(p.region)) + (p.note ? ' · ' + esc(p.note) : '') + '</span></div><div class="money c-good">' + esc(programText(p)) + '</div></div>' +
      (canDelete ? '<div class="row"><span class="spacer"></span><button class="btn small danger" data-act="delProgram" data-id="' + esc(p.id) + '">O\'chirish</button></div>' : '') + '</article>';
  }

  function demandCard(d, m, farmerView) {
    const c = m.cropById[d.crop];
    const r = m.rowById[d.crop];
    const diff = r && r.expPrice ? d.price / r.expPrice - 1 : 0;
    const mine = S.interests[d.id];
    return '<article class="crop"><div class="crop-head"><span class="crop-icon">' + (c ? c.icon : '📦') + '</span><div class="grow"><span class="crop-name">' + esc(c ? c.name : d.crop) + ' — ' + fmt.t(d.tonnes) + '</span>' +
      '<span class="crop-meta">' + esc(d.org) + ' · ' + esc(regionName(d.region)) + (d.period ? ' · ' + esc(d.period) : '') + '</span></div>' +
      '<div class="money">' + fmt.num(d.price) + "<small>so'm/kg</small></div></div>" +
      '<p class="small">' + (Math.abs(diff) >= 0.02 ? '<span class="badge ' + (diff > 0 ? 't-good' : 't-warn') + '">prognozdan ' + fmt.pct(diff) + '</span> ' : '') +
      (d.note ? esc(d.note) : '') + ' <span class="muted tiny">· ' + fmt.num(d.interested || 0) + ' ta fermer qiziqqan</span></p>' +
      (farmerView ? '<div class="row"><span class="spacer"></span>' + (mine ? '<button class="btn small" data-act="interest" data-id="' + esc(d.id) + '">✓ Qiziqish bildirilgan</button>'
        : '<button class="btn small primary" data-act="interest" data-id="' + esc(d.id) + '">Qiziqaman</button>') + '</div>' : '') + '</article>';
  }

  // --- Xaridor: Talabim ---

  RENDER.talab = function () {
    const m = model();
    let h = demoBanner(m) + offlineBanner();
    h += '<section class="card"><h2>📦 Xom ashyo talabingiz</h2><p class="small muted">Talabingizni ekishdan oldin e\'lon qiling: fermerlar uni ko\'radi, qiziqish bildiradi va siz kerakli hajmni oldindan shartnoma bilan ta\'minlaysiz. Talabingiz respublika balansida ham hisobga olinadi.</p>' +
      '<button class="btn primary block" data-act="newDemand">＋ Yangi talab e\'lon qilish</button></section>';
    const list = m.remote ? S.remoteDemands : S.myDemands;
    if (!list.length) return h + '<section class="card">' + empty('📭', "Siz hali talab e'lon qilmagansiz") + '</section>';
    h += list.map((d) => {
      const c = m.cropById[d.crop];
      const farmers = d.farmers || [];
      return '<article class="crop"><div class="crop-head"><span class="crop-icon">' + c.icon + '</span><div class="grow"><span class="crop-name">' + esc(c.name) + ' — ' + fmt.t(d.tonnes) + '</span>' +
        '<span class="crop-meta">' + fmt.num(d.price) + " so'm/kg · " + esc(regionName(d.region)) + (d.period ? ' · ' + esc(d.period) : '') + '</span></div>' + sigBadge(m.rowById[d.crop]) + '</div>' +
        (m.remote ? (farmers.length ? '<h3>Qiziqqan fermerlar (' + farmers.length + ')</h3><ul class="list">' + farmers.map((f) => '<li><span class="grow"><b>' + esc(f.name) + '</b><span class="crop-meta">' + esc(regionName(f.region)) + (f.district ? ', ' + esc(f.district) : '') +
          (f.tonnes ? ' · ' + fmt.t(f.tonnes) : '') + '</span></span>' + (f.phone ? '<a class="btn small notr" href="tel:' + esc(f.phone) + '">📞 ' + esc(f.phone) + '</a>' : '<span class="tiny muted">aloqa yopiq</span>') + '</li>').join('') + '</ul>'
          : '<p class="small muted">Hali qiziqish bildirilmagan</p>') : '<p class="tiny muted">Namuna rejimi: talab faqat shu qurilmada saqlangan.</p>') +
        '<div class="row"><span class="spacer"></span><button class="btn small danger" data-act="closeDemand" data-id="' + esc(d.id) + '">Yopish</button></div></article>';
    }).join('');
    return h;
  };

  // --- Davlat: Panel ---

  RENDER.panel = function () {
    const m = model();
    const bal = m.bal;
    let h = demoBanner(m) + offlineBanner();
    h += '<section class="card hero"><h2>🏛️ ' + m.season + '-yil mavsumi monitoringi</h2><p class="muted small">E\'lon qilish ' + esc(deadlineText(m)) + '</p><div class="kpis">' +
      '<div class="kpi"><span class="kl">E\'lon qilgan xo\'jaliklar</span><span class="kv">' + fmt.num(bal.totalFarmers) + '</span></div>' +
      '<div class="kpi"><span class="kl">E\'lon qilingan maydon</span><span class="kv">' + fmt.ha(bal.totalDeclared) + '</span></div>' +
      '<div class="kpi"><span class="kl">Qamrov</span><span class="kv">' + fmt.share(bal.coverage) + '</span></div>' +
      '<div class="kpi"><span class="kl">Ishonchlilik</span><span class="kv">' + CONF[bal.confLevel] + '</span></div></div>' +
      '<div class="actions"><button class="btn light" data-act="report">📄 Hisobot (Excel)</button></div></section>';

    const def = bal.rows.filter((r) => r.signal === 'deficit').sort((a, b) => b.gapTonnes * m.cropById[b.crop].price - a.gapTonnes * m.cropById[a.crop].price);
    const sur = bal.rows.filter((r) => r.signal === 'glut' || r.signal === 'surplus').sort((a, b) => a.gapHa / m.cropById[a.crop].area - b.gapHa / m.cropById[b.crop].area);
    const line = (r, good) => {
      const c = m.cropById[r.crop];
      return '<li><button class="li-btn" data-act="crop" data-crop="' + r.crop + '"><span class="crop-icon">' + c.icon + '</span><span class="grow"><span class="crop-name">' + esc(c.name) + '</span>' +
        '<span class="crop-meta">' + (good ? 'Yetishmaydi: ' : 'Ortiqcha: ') + fmt.t(Math.abs(r.gapTonnes)) + ' ≈ ' + fmt.ha(Math.abs(r.gapHa)) + ' · narx ' + fmt.pct(r.priceIndex - 1) + '</span></span>' + sigBadge(r) + '</button></li>';
    };
    h += '<section class="card"><h2>🟢 Taqchillik — ko\'proq ekish kerak</h2>' + (def.length ? '<ul class="list">' + def.map((r) => line(r, true)).join('') + '</ul>' : empty('✅', "Taqchil ekin yo'q")) + '</section>';
    h += '<section class="card"><h2>🔴 Ortiqcha taklif — narx tushish xavfi</h2>' + (sur.length ? '<ul class="list">' + sur.map((r) => line(r, false)).join('') + '</ul>' : empty('✅', "Ortiqcha ekin yo'q")) + '</section>';

    const hints = [];
    def.slice(0, 3).forEach((r) => {
      const c = m.cropById[r.crop];
      const has = m.programs.some((p) => p.crop === r.crop);
      hints.push('<li class="r-info"><b>' + esc(c.name) + ':</b> ' + fmt.ha(r.gapHa) + ' yetishmaydi. ' + (has ? "Mavjud dastur yetarlimi — tekshiring" : "Subsidiya, kafolatlangan xarid yoki imtiyozli kredit bilan rag'batlantirish mumkin") + '.</li>');
    });
    sur.slice(0, 3).forEach((r) => {
      const c = m.cropById[r.crop];
      hints.push('<li class="r-warn"><b>' + esc(c.name) + ':</b> ' + fmt.ha(Math.abs(r.gapHa)) + " ortiqcha. Fermerlarni xabardor qilish, saqlash va qayta ishlash quvvatlarini tayyorlash, eksport yo'llarini ochish tavsiya etiladi.</li>");
    });
    if (hints.length) h += '<section class="card"><h2>💡 Siyosat bo\'yicha takliflar</h2><ul class="reasons">' + hints.join('') + '</ul><div class="actions"><button class="btn" data-act="go" data-view="dastur">💵 Dastur qo\'shish</button><button class="btn" data-act="go" data-view="param">✍️ Tavsiya yozish</button></div></section>';

    const regs = bal.regions.slice().sort((a, b) => (a.cov || 0) - (b.cov || 0));
    const maxCov = Math.max.apply(null, regs.map((x) => x.cov || 0).concat([0.01]));
    h += '<section class="card"><h2>🗺️ Hududlar qamrovi</h2><p class="small muted">Qamrov past hududlarda targ\'ibot kerak — prognoz aniqligi shunga bog\'liq.</p><ul class="list">' +
      regs.map((x) => '<li><span class="grow"><span class="row"><b class="grow">' + esc(REG[x.id].short) + '</b><span class="small">' + (x.hidden ? '<span class="muted">maxfiy</span>' : fmt.share(x.cov || 0) + ' · ' + fmt.num(x.farmers) + ' xo\'jalik') + '</span></span>' +
        '<span class="bar"><i style="width:' + (((x.cov || 0) / maxCov) * 100).toFixed(1) + '%;' + ((x.cov || 0) < 0.05 ? 'background:var(--warn)' : '') + '"></i></span></span></li>').join('') + '</ul></section>';
    return h;
  };

  // --- Davlat: Dasturlar ---

  RENDER.dastur = function () {
    const m = model();
    let h = demoBanner(m) + offlineBanner();
    h += '<section class="card"><h2>💵 Qo\'llab-quvvatlash dasturlari</h2><p class="small muted">Dasturlar fermerlar tavsiyasidagi foyda hisobiga darhol ta\'sir qiladi: subsidiya xarajatni kamaytiradi, kafolatlangan xarid narxni ushlab turadi, sug\'urta xavfni kamaytiradi. Shu orqali taqchil ekinlarga yo\'naltirish mumkin.</p>' +
      '<button class="btn primary block" data-act="newProgram">＋ Yangi dastur</button></section>';
    if (!m.programs.length) return h + '<section class="card">' + empty('🏛️', "Dastur yo'q") + '</section>';
    return h + m.programs.map((p) => programCard(p, !p.demo)).join('');
  };

  // --- Davlat: Parametrlar ---

  RENDER.param = function () {
    const m = model();
    let h = demoBanner(m) + offlineBanner();
    h += '<section class="card"><h2>📅 Mavsum</h2><form data-form="settings" class="row wrap" style="align-items:flex-end">' +
      '<label class="field grow" style="margin:0"><span>' + m.season + '-yil mavsumi uchun e\'lon qilish muddati</span><input type="date" name="deadline" required value="' + esc(m.deadline) + '"></label>' +
      '<button class="btn primary" type="submit">Saqlash</button></form></section>';
    h += '<section class="card"><h2>⚙️ Ekinlar parametrlari</h2><p class="small muted">Talab, narx, xarajat va hosildorlikni rasmiy ma\'lumotlar bilan yangilang. «Vazirlik tavsiyasi» matni fermerlarga ko\'rinadi.</p><ul class="list">' +
      m.crops.map((c) => '<li><button class="li-btn" data-act="editCrop" data-crop="' + c.id + '"><span class="crop-icon">' + c.icon + '</span><span class="grow"><span class="crop-name">' + esc(c.name) + '</span>' +
        '<span class="crop-meta">Talab ' + fmt.t(c.demand) + ' · ' + fmt.num(c.price) + " so'm/kg · " + fmt.num(c.yield, 1) + ' t/ga' + (c.note ? ' · 📝' : '') + '</span></span><span class="muted">›</span></button></li>').join('') +
      '</ul></section>';
    return h;
  };

  // --- Profil ---

  RENDER.profil = function () {
    const m = model();
    const p = S.profile;
    const sv = server();
    let h = '<section class="card"><div class="row"><span class="crop-icon">' + { farmer: '👨‍🌾', buyer: '🏭', gov: '🏛️' }[p.role] + '</span><div class="grow"><span class="crop-name">' + esc(p.org || p.name) + '</span>' +
      '<span class="crop-meta">' + esc(ROLE_NAMES[p.role]) + (p.region ? ' · ' + esc(REG[p.region].short) : '') + (p.role === 'farmer' ? ' · ' + fmt.ha(+p.land) : '') + '</span></div>' +
      '<button class="btn small" data-act="editProfile">Tahrirlash</button></div></section>';

    let st;
    if (!sv) st = '<span class="badge t-ok">🧪 Namuna rejimi</span>';
    else if (net.state === 'online') st = '<span class="badge t-good">● Ulangan</span>';
    else if (net.state === 'syncing') st = '<span class="badge t-info">Yangilanmoqda…</span>';
    else st = '<span class="badge t-bad">● Ulanmagan</span> <span class="small muted">' + esc(net.error || '') + '</span>';
    h += '<section class="card"><h2>🌐 Markaziy server</h2><p>' + st + '</p>' +
      '<form data-form="server"><label class="field"><span>Server manzili</span><input name="url" type="url" inputmode="url" class="notr" placeholder="https://ekin.example.uz" value="' + esc(sv) + '"></label>' +
      '<div class="actions"><button class="btn primary" type="submit">Ulash</button>' + (sv ? '<button class="btn" type="button" data-act="refresh">🔄 Yangilash</button><button class="btn" type="button" data-act="demoMode">Namuna rejimi</button>' : '') + '</div></form>' +
      '<p class="tiny muted">Server butun respublika e\'lonlarini yig\'adi. Usiz ilova namuna ma\'lumotlar bilan ishlaydi.</p></section>';

    h += '<section class="card"><h2>🔤 Yozuv</h2><div class="seg notr" role="radiogroup"><button data-act="cyr" data-v="0" class="' + (S.settings.cyr ? '' : 'active') + '">Lotin</button><button data-act="cyr" data-v="1" class="' + (S.settings.cyr ? 'active' : '') + '">Кирилл</button></div></section>';

    h += '<section class="card"><h2>📚 Ma\'lumot</h2><div class="actions" style="flex-direction:column">' +
      '<button class="btn" data-act="method">❓ Tavsiyalar qanday hisoblanadi?</button>' +
      '<button class="btn" data-act="report">📄 Bozor hisobotini yuklab olish (Excel)</button>' +
      '<button class="btn" data-act="shareApp">📤 Ilovani ulashish</button></div></section>';

    h += '<section class="card"><h2>⚠️ Hisob</h2><p class="small muted">' + (S.token ? 'Hisobni o\'chirsangiz, serverdagi rejangiz va qiziqishlaringiz ham o\'chiriladi.' : 'Qurilmadagi barcha ma\'lumotlar o\'chiriladi.') + '</p>' +
      '<button class="btn danger block" data-act="logout">Hisobni o\'chirish</button></section>';
    h += '<p class="tiny muted center">Ekin rejasi ' + esc(appVersion()) + ' · ' + m.season + '-yil mavsumi</p>';
    return h;
  };

  function appVersion() {
    try {
      if (Native && Native.appVersion) return 'v' + Native.appVersion();
    } catch (e) { /* ko'prik yo'q */ }
    return 'veb';
  }

  // ---------- Chizish ----------

  function finish(el) {
    if (S.settings.cyr && TL) TL.apply(el);
  }

  function renderStatus() {
    const b = $('statusBtn');
    if (!S.profile) {
      b.hidden = true;
      return;
    }
    b.hidden = false;
    const sv = server();
    let h;
    if (!sv) h = '<span class="dot"></span>Namuna';
    else if (net.state === 'syncing') h = '<span class="spinner" style="width:10px;height:10px;border-width:2px"></span>Yangilanmoqda';
    else if (net.state === 'online') h = '<span class="dot on"></span>Onlayn';
    else h = '<span class="dot off"></span>Oflayn';
    b.innerHTML = h;
    finish(b);
  }

  function render() {
    const v = $('view');
    const nav = $('nav');
    $('appTitle').textContent = 'Ekin rejasi';
    if (!S.profile) {
      nav.hidden = true;
      $('subtitle').textContent = "Fermerlar uchun bozor prognozi";
      v.innerHTML = viewOnboarding();
      finish(v);
      finish($('subtitle').parentElement);
      renderStatus();
      return;
    }
    const views = VIEWS[S.profile.role];
    if (!views.includes(ui.view)) ui.view = views[0];
    nav.hidden = false;
    nav.innerHTML = views.map((k) => '<button data-act="go" data-view="' + k + '" class="' + (k === ui.view ? 'active' : '') + '"' + (k === ui.view ? ' aria-current="page"' : '') + '><span class="ni">' + NAV[k][0] + '</span>' + NAV[k][1] + '</button>').join('');
    $('subtitle').textContent = model().season + '-yil mavsumi · ' + ROLE_NAMES[S.profile.role];
    v.innerHTML = RENDER[ui.view]();
    finish(v);
    finish(nav);
    finish($('subtitle').parentElement);
    renderStatus();
  }

  function go(view) {
    closeSheet();
    ui.view = view;
    render();
    window.scrollTo(0, 0);
  }

  // ---------- Oyna va xabar ----------

  const sheet = $('sheet');
  function openSheet(title, html) {
    $('sheetTitle').textContent = title;
    $('sheetBody').innerHTML = html;
    if (!sheet.open) sheet.showModal();
    finish(sheet);
    $('sheetBody').scrollTop = 0;
  }
  function closeSheet() {
    if (sheet.open) sheet.close();
  }
  sheet.addEventListener('click', (e) => {
    if (e.target === sheet) closeSheet();
  });

  let toastTimer = null;
  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.hidden = false;
    finish(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
  }

  function download(name, content, type) {
    if (Native && Native.saveFile) {
      Native.saveFile(name, content, type);
      return;
    }
    const blob = new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1000);
  }

  function share(text) {
    if (Native && Native.share) {
      Native.share(text);
      return;
    }
    if (navigator.share) {
      navigator.share({ text }).catch(() => {});
      return;
    }
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('Nusxa olindi'), () => {});
  }

  // ---------- Reja amallari ----------

  function setPlan(items) {
    const s = model().season;
    S.plans[s] = items;
    const st = S.planState[s] || {};
    S.planState[s] = Object.assign({}, st, { dirty: true, queued: false });
    save();
    invalidate();
  }

  function planItemSheet(item, cropId) {
    const m = model();
    const p = S.profile;
    const isNew = !item;
    const land = +p.land || 0;
    const ev = E.evaluatePlan(myPlan(), recsList(), land);
    const first = recsList().find((x) => x.ok && x.tier === 'top') || recsList()[0];
    const crop = item ? item.crop : cropId || first.crop.id;
    const free = Math.max(0, land - ev.mainArea);
    const area = item ? item.area : round(Math.max(Math.min(free || land * 0.3, land), 0.01), land < 1 ? 2 : 1);
    const c = m.cropById[crop];
    let h = '<form data-form="planItem" data-id="' + (item ? item.id : '') + '">' +
      field('Ekin', cropSelect('crop', crop, m, true)) +
      '<div id="cropHint" class="small muted" style="margin:-6px 0 10px">' + cropHint(crop) + '</div>' +
      '<div class="two">' + field('Maydon (ga)', '<input name="area" type="number" inputmode="decimal" min="0.01" step="0.01" required value="' + esc(area) + '">', 'Bo\'sh yer: ' + fmt.ha(free + (item && !item.takroriy ? +item.area : 0))) +
      field('Ekish oyi', '<select name="month">' + opt('', '—', item && item.month) + MONTHS.map((mn, i) => opt(i + 1, mn, item && item.month)).join('') + '</select>') + '</div>' +
      '<label class="check" id="takBox"' + (c.takroriy ? '' : ' hidden') + '><input type="checkbox" name="takroriy"' + (item && item.takroriy ? ' checked' : '') + '><span>Takroriy ekin (g\'alladan keyin, o\'sha yerga)</span></label>' +
      '<div class="actions">' + (isNew ? '' : '<button class="btn danger" type="button" data-act="delItem" data-id="' + item.id + '">O\'chirish</button>') +
      '<button class="btn primary" type="submit">' + (isNew ? 'Qo\'shish' : 'Saqlash') + '</button></div></form>';
    openSheet(isNew ? "Rejaga ekin qo'shish" : 'Ekinni tahrirlash', h);
  }

  function cropHint(id) {
    const m = model();
    const x = recsList().find((r) => r.crop.id === id);
    if (!x) return '';
    return sigBadge(x.row) + ' Foyda: <b>' + fmt.money(x.e.profit) + '/ga</b> · ekish: ' + esc(x.crop.sow) + (!x.ok ? ' · <span class="c-bad">hududingiz uchun tavsiya etilmaydi</span>' : '') + (m.deadlinePassed ? '' : '');
  }

  async function submitPlan() {
    const m = model();
    const s = m.season;
    const p = S.profile;
    const ev = E.evaluatePlan(myPlan(s), recsList(), +p.land);
    if (m.deadlinePassed) return toast("E'lon qilish muddati tugagan");
    if (ev.mainArea > (+p.land || 0) * 1.05 + 0.01) return toast("Asosiy ekinlar maydoni yeringizdan ko'p — tuzating");
    if (!server()) {
      S.planState[s] = { sentAt: Date.now() };
      save();
      invalidate();
      render();
      toast("✅ Rejangiz namuna statistikaga qo'shildi. Bozor bo'limida ta'sirini ko'ring");
      return;
    }
    ui.busy = true;
    render();
    try {
      await ensureRegistered();
      await api('PUT', '/api/intentions', planPayload(s));
      S.planState[s] = { sentAt: Date.now() };
      save();
      toast("✅ Rejangiz respublika statistikasiga qo'shildi");
      ui.busy = false;
      await refresh();
    } catch (e) {
      if (e.network) {
        S.planState[s] = Object.assign({}, S.planState[s], { queued: true });
        toast("Internet yo'q: reja saqlandi va keyin avtomatik yuboriladi");
      } else toast(e.message);
      save();
    } finally {
      ui.busy = false;
      render();
    }
  }

  // ---------- Hodisalar ----------

  const ACT = {
    go: (el) => go(el.dataset.view),
    closeSheet: () => closeSheet(),
    refresh: () => refresh(),
    obRole: (el) => { ui.obRole = el.dataset.role; render(); },
    obBack: () => { ui.obRole = null; render(); },
    toggle: (el) => { ui.expanded[el.dataset.id] = !ui.expanded[el.dataset.id]; render(); },
    recFilter: (el) => { ui.recFilter = el.dataset.f; render(); },
    marketSort: (el) => { ui.marketSort = el.dataset.s; render(); },
    crop: (el) => openCrop(el.dataset.crop),
    method: () => openSheet('Qanday hisoblanadi?', methodology()),
    addPlan: (el) => {
      if (model().deadlinePassed) return toast("E'lon qilish muddati tugagan, reja o'zgartirilmaydi");
      planItemSheet(null, el.dataset.crop);
    },
    editItem: (el) => {
      const it = myPlan().find((x) => x.id === el.dataset.id);
      if (it) planItemSheet(it);
    },
    delItem: (el) => {
      setPlan(myPlan().filter((x) => x.id !== el.dataset.id));
      closeSheet();
      render();
    },
    applyPortfolio: () => {
      const pf = E.portfolio(recsList(), +S.profile.land);
      if (!pf) return;
      if (myPlan().length && !confirm('Joriy rejangiz tavsiya etilgan taqsimot bilan almashtirilsinmi?')) return;
      const items = pf.items.map((it) => ({ id: uid(), crop: it.crop, area: it.area, takroriy: false, month: null }));
      if (pf.second) items.push({ id: uid(), crop: pf.second.crop, area: pf.second.area, takroriy: true, month: 6 });
      setPlan(items);
      go('reja');
      toast("Taqsimot rejaga olindi. Tekshirib, e'lon qiling");
    },
    submitPlan: () => submitPlan(),
    sharePlan: () => {
      const m = model();
      const text = m.season + "-yil ekish rejam:\n" + myPlan().map((it) => '• ' + m.cropById[it.crop].name + ' — ' + fmt.ha(+it.area) + (it.takroriy ? ' (takroriy)' : '')).join('\n') + "\n\n«Ekin rejasi» ilovasida tuzildi";
      share(S.settings.cyr ? TL.text(text) : text);
    },
    shareApp: () => share("«Ekin rejasi» — mavsumdan oldin nima ekish foydali ekanini respublika fermerlari rejasi asosida ko'rsatadigan ilova. Rejangizni e'lon qiling va tavsiya oling."),
    interest: (el) => interestSheet(el.dataset.id),
    newDemand: () => demandSheet(),
    closeDemand: async (el) => {
      if (!confirm('Talab yopilsinmi?')) return;
      const id = el.dataset.id;
      if (model().remote) {
        try {
          await api('DELETE', '/api/demands/' + encodeURIComponent(id));
          await refresh();
        } catch (e) { toast(e.message); }
      } else {
        S.myDemands = S.myDemands.filter((d) => d.id !== id);
        save();
        invalidate();
        render();
      }
    },
    newProgram: () => programSheet(),
    delProgram: async (el) => {
      if (!confirm("Dastur o'chirilsinmi?")) return;
      const id = el.dataset.id;
      if (model().remote) {
        try {
          await api('DELETE', '/api/gov/programs/' + encodeURIComponent(id));
          await refresh();
        } catch (e) { toast(e.message); }
      } else {
        S.local.programs = S.local.programs.filter((p) => p.id !== id);
        save();
        invalidate();
        render();
      }
    },
    editCrop: (el) => cropParamSheet(el.dataset.crop),
    resetCrop: async (el) => {
      const id = el.dataset.crop;
      if (model().remote) {
        try {
          await api('PUT', '/api/gov/crops/' + id, {});
          await refresh();
        } catch (e) { return toast(e.message); }
      } else {
        delete S.local.params[id];
        save();
        invalidate();
        render();
      }
      closeSheet();
      toast('Boshlang\'ich qiymatlar tiklandi');
    },
    report: async () => {
      const m = model();
      let csv;
      if (m.remote && S.profile.role === 'gov' && S.token) {
        try {
          csv = await api('GET', '/api/gov/report.csv?season=' + m.season);
          if (csv.charCodeAt(0) !== 0xfeff) csv = '\ufeff' + csv;
        } catch (e) { return toast(e.message); }
      } else csv = E.reportCsv(m.bal, m.crops, m.season);
      download('ekin-rejasi-' + m.season + '.csv', csv, 'text/csv;charset=utf-8');
    },
    editProfile: () => openSheet('Profil', profileForm(S.profile.role, S.profile, false)),
    cyr: (el) => {
      S.settings.cyr = el.dataset.v === '1';
      save();
      render();
    },
    demoMode: () => {
      S.settings.serverUrl = '';
      save();
      invalidate();
      net = { state: 'demo' };
      render();
      toast('Namuna rejimiga o\'tildi');
    },
    logout: async () => {
      if (!confirm("Hisob va barcha ma'lumotlar o'chirilsinmi?")) return;
      if (S.token && server()) {
        try {
          await api('DELETE', '/api/me');
        } catch (e) {
          if (!confirm("Serverdagi ma'lumotlarni o'chirib bo'lmadi (" + e.message + "). Baribir qurilmadan o'chirilsinmi?")) return;
        }
      }
      const keep = { serverUrl: S.settings.serverUrl, cyr: S.settings.cyr };
      S = blank();
      S.settings = keep;
      save();
      invalidate();
      ui.view = null;
      ui.obRole = null;
      render();
    },
  };

  function interestSheet(id) {
    const m = model();
    const d = m.demands.find((x) => x.id === id);
    if (!d) return;
    const c = m.cropById[d.crop];
    const mine = S.interests[id];
    const planned = myPlan().filter((it) => it.crop === d.crop).reduce((s, it) => s + +it.area, 0);
    const tonnes = mine ? mine.tonnes : planned ? round(planned * c.yield, 1) : '';
    const h = '<p class="small">' + esc(d.org) + ' · ' + fmt.t(d.tonnes) + ' · <b>' + fmt.num(d.price) + " so'm/kg</b> · " + esc(regionName(d.region)) + '</p>' +
      '<form data-form="interest" data-id="' + esc(id) + '">' +
      field('Qancha sotishingiz mumkin (tonna)', '<input name="tonnes" type="number" inputmode="decimal" min="0" step="0.1" value="' + esc(tonnes) + '">', planned ? 'Rejangizda ' + fmt.ha(planned) + ' ' + esc(c.name.toLowerCase()) + ' bor' : '') +
      (S.profile.phone ? '' : field('Telefon raqamingiz', '<input name="phone" type="tel" inputmode="tel" placeholder="+998 90 123 45 67">', 'Xaridor siz bilan bog\'lanishi uchun')) +
      '<label class="check"><input type="checkbox" name="share" checked><span>Telefon raqamimni shu xaridorga ko\'rsatishga roziman</span></label>' +
      '<div class="actions">' + (mine ? '<button class="btn danger" type="button" data-act="removeInterest" data-id="' + esc(id) + '">Bekor qilish</button>' : '') +
      '<button class="btn primary" type="submit">' + (mine ? 'Yangilash' : 'Qiziqish bildirish') + '</button></div></form>';
    openSheet(c.icon + ' ' + c.name + ' — taklif', h);
  }

  ACT.removeInterest = async (el) => {
    const id = el.dataset.id;
    if (model().remote && !String(id).startsWith('demo-')) {
      try {
        await api('POST', '/api/demands/' + encodeURIComponent(id) + '/interest', { remove: true });
      } catch (e) { return toast(e.message); }
    }
    delete S.interests[id];
    save();
    closeSheet();
    render();
    toast('Qiziqish bekor qilindi');
  };

  function demandSheet() {
    const m = model();
    const crop = (m.bal.rows.find((r) => r.signal === 'deficit') || m.bal.rows[0]).crop;
    const h = '<form data-form="demand">' + field('Ekin', cropSelect('crop', crop, m, true)) +
      '<div class="two">' + field('Hajm (tonna)', '<input name="tonnes" type="number" inputmode="decimal" min="1" step="1" required>') +
      field("Narx (so'm/kg)", '<input name="price" type="number" inputmode="numeric" min="1" step="1" required value="' + Math.round(m.rowById[crop].expPrice) + '">', 'Prognoz narxi taklif qilindi') + '</div>' +
      field('Hudud', regionSelect('region', 'all', true)) +
      field('Qabul qilish muddati', '<input name="period" maxlength="40" placeholder="Masalan: Sentabr–oktabr">') +
      field('Shartlar', '<input name="note" maxlength="200" placeholder="Avans, navi, sifat talablari, yetkazib berish">') +
      '<button class="btn primary block" type="submit">E\'lon qilish</button></form>';
    openSheet("Talab e'lon qilish", h);
  }

  function programSheet() {
    const m = model();
    const crop = (m.bal.rows.find((r) => r.signal === 'deficit') || m.bal.rows[0]).crop;
    const types = Object.keys(D.PROGRAM_TYPES);
    const h = '<form data-form="program">' + field('Turi', '<select name="type" data-change="progType">' + types.map((t) => opt(t, D.PROGRAM_TYPES[t].icon + ' ' + D.PROGRAM_TYPES[t].name, 'subsidy')).join('') + '</select>') +
      field('Ekin', cropSelect('crop', crop, m, true)) +
      '<div class="two"><label class="field"><span id="amountLabel">Miqdor (' + D.PROGRAM_TYPES.subsidy.unit + ')</span><input name="amount" type="number" inputmode="decimal" min="0" step="any" required></label>' +
      '<label class="field" id="volumeBox" hidden><span>Hajm (tonna)</span><input name="volume" type="number" inputmode="decimal" min="0" step="1"></label></div>' +
      field('Hudud', regionSelect('region', 'all', true)) +
      field('Izoh', '<input name="note" maxlength="200" placeholder="Shartlar, murojaat joyi">') +
      '<button class="btn primary block" type="submit">Qo\'shish</button></form>';
    openSheet('Yangi dastur', h);
  }

  function cropParamSheet(id) {
    const m = model();
    const c = m.cropById[id];
    const base = D.CROPS.find((x) => x.id === id);
    const f = (k, label, step) => field(label, '<input name="' + k + '" type="number" inputmode="decimal" min="0" step="' + (step || 'any') + '" value="' + esc(c[k]) + '">', 'Boshlang\'ich: ' + fmt.num(base[k], k === 'yield' || k === 'elast' ? 2 : 0));
    const h = '<form data-form="cropParams" data-crop="' + id + '">' +
      '<div class="two">' + f('demand', 'Yillik talab (t)') + f('area', "O'tgan yilgi maydon (ga)") + '</div>' +
      '<div class="two">' + f('price', "Narx (so'm/kg)") + f('cost', "Xarajat (so'm/ga)") + '</div>' +
      '<div class="two">' + f('yield', 'Hosildorlik (t/ga)') + f('elast', 'Talab elastikligi |ε|') + '</div>' +
      field('Vazirlik tavsiyasi (fermerlarga ko\'rinadi)', '<textarea name="note" rows="3" maxlength="300" placeholder="Masalan: maydonni 15% ga qisqartirish tavsiya etiladi">' + esc(c.note || '') + '</textarea>') +
      '<div class="actions"><button class="btn" type="button" data-act="resetCrop" data-crop="' + id + '">Tiklash</button><button class="btn primary" type="submit">Saqlash</button></div>' +
      '<p class="tiny muted">Elastiklik kichik bo\'lsa (sabzavotlar 0,3–0,5), taklif oshganda narx keskin tushadi. Jahon bozoriga bog\'liq ekinlarda (paxta, bug\'doy) katta qiymat qo\'yiladi.</p></form>';
    openSheet(c.icon + ' ' + c.name, h);
  }

  function methodology() {
    return '<ol class="reasons" style="padding-left:0">' +
      '<li class="r-info"><b>E\'lonlar yig\'iladi.</b> Fermerlar mavsumdan oldin qaysi ekinni qancha maydonda ekmoqchiligini yozadi (AQShning «Prospective Plantings» so\'rovi va Yevropa Ittifoqidagi yillik ekin deklaratsiyasi kabi).</li>' +
      '<li class="r-info"><b>Butun hududga kengaytiriladi.</b> Har bir hududda e\'lon qilingan maydon shu hududning odatiy ekin maydoniga nisbatan olinadi va butun hududga ko\'paytiriladi. E\'lonlar kam bo\'lsa, natija o\'tgan yilgi maydonga yaqinroq qoladi — «ishonchlilik» ko\'rsatkichi shuni bildiradi.</li>' +
      '<li class="r-info"><b>Balans tuziladi.</b> Kutilayotgan hosil (maydon × hosildorlik) yillik talab bilan solishtiriladi: ichki iste\'mol, qayta ishlash, eksport va xaridorlar e\'lon qilgan hajm.</li>' +
      '<li class="r-info"><b>Narx baholanadi.</b> Taklif talabdan oshsa narx tushadi. Sabzavotlarda talab kam o\'zgaradi, shuning uchun 20–30% ortiqcha hosil narxni ikki baravar tushirishi mumkin. Jahon bozoriga bog\'liq ekinlarda narx barqarorroq.</li>' +
      '<li class="r-info"><b>Sizga moslanadi.</b> Hududingiz hosildorligi, suv ta\'minotingiz, davlat subsidiyasi, kafolatlangan xarid va sug\'urta hisobga olinib, 1 ga foyda topiladi. Reyting «yomon ssenariy»ni (taklif 20% ko\'p chiqishi) ham hisobga oladi.</li>' +
      '<li class="r-info"><b>Xavf taqsimlanadi.</b> Yer 2–4 ekinga bo\'linadi, bitta ekinga yerning yarmidan ko\'pi berilmaydi.</li></ol>' +
      '<p class="small muted">Maqsad — «o\'rgimchak to\'ri» davrini to\'xtatish: o\'tgan yili qimmat bo\'lgan ekinni hamma ekadi, narx qulaydi, keyingi yili esa taqchillik bo\'ladi. Hamma bir-birining rejasini oldindan ko\'rsa, ekinlar muvozanatli taqsimlanadi.</p>' +
      '<p class="small muted">Boshlang\'ich ko\'rsatkichlar taxminiy. Ular davlat mutaxassislari tomonidan rasmiy ma\'lumotlar bilan yangilanadi.</p>';
  }

  // ---------- Formalar ----------

  const FORMS = {
    profile: async (form, fd) => {
      const role = form.dataset.role;
      const isNew = form.dataset.new === '1';
      const p = {
        role,
        name: String(fd.get('name') || '').trim(),
        phone: String(fd.get('phone') || '').replace(/[\s\-()]/g, ''),
        region: String(fd.get('region') || ''),
        district: String(fd.get('district') || '').trim(),
        farmType: String(fd.get('farmType') || ''),
        land: fd.get('land') != null ? round(Number(fd.get('land')), 2) : 0,
        water: Number(fd.get('water') || 2),
        org: String(fd.get('org') || '').trim(),
      };
      if (p.phone && !/^\+?998\d{9}$/.test(p.phone)) return toast("Telefon raqami +998XXXXXXXXX ko'rinishida bo'lishi kerak");
      if (p.phone && !p.phone.startsWith('+')) p.phone = '+' + p.phone;
      if (fd.get('govCode')) pendingGovCode = String(fd.get('govCode'));
      const prev = S.profile;
      S.profile = p;
      save();
      invalidate();
      if (server()) {
        try {
          if (!isNew && S.token && S.tokenServer === server()) await api('PUT', '/api/me', p);
          else await ensureRegistered();
        } catch (e) {
          if (!e.network) {
            if (isNew) S.profile = null;
            else S.profile = prev;
            save();
            invalidate();
            render();
            return toast(e.message);
          }
          toast("Internet yo'q: profil saqlandi, serverga keyin yuboriladi");
        }
      }
      closeSheet();
      ui.obRole = null;
      if (isNew) ui.view = null;
      render();
      if (!isNew) toast('Saqlandi');
      refresh();
    },
    planItem: (form, fd) => {
      const id = form.dataset.id;
      const crop = String(fd.get('crop'));
      const c = model().cropById[crop];
      const it = {
        id: id || uid(),
        crop,
        area: round(Number(fd.get('area')), 2),
        takroriy: !!fd.get('takroriy') && !!c.takroriy,
        month: fd.get('month') ? Number(fd.get('month')) : null,
      };
      if (!(it.area > 0)) return toast('Maydonni kiriting');
      let plan = myPlan().slice();
      const dup = plan.find((x) => x.crop === it.crop && !!x.takroriy === it.takroriy && x.id !== it.id);
      if (dup) {
        if (!id) {
          dup.area = round(+dup.area + it.area, 2);
          plan = plan.map((x) => (x.id === dup.id ? dup : x));
        } else return toast("Bu ekin rejada allaqachon bor — o'shani tahrirlang");
      } else if (id) plan = plan.map((x) => (x.id === id ? it : x));
      else plan.push(it);
      setPlan(plan);
      closeSheet();
      if (ui.view !== 'reja') go('reja');
      else render();
      toast(id ? 'Saqlandi' : "Rejaga qo'shildi: " + c.name);
    },
    interest: async (form, fd) => {
      const id = form.dataset.id;
      const tonnes = Number(fd.get('tonnes')) || 0;
      const shareC = !!fd.get('share');
      const phone = String(fd.get('phone') || '').replace(/[\s\-()]/g, '');
      if (phone) {
        if (!/^\+?998\d{9}$/.test(phone)) return toast("Telefon raqami +998XXXXXXXXX ko'rinishida bo'lishi kerak");
        S.profile.phone = phone.startsWith('+') ? phone : '+' + phone;
        save();
      }
      if (shareC && !S.profile.phone) return toast('Aloqa uchun telefon raqamini kiriting');
      if (model().remote && !String(id).startsWith('demo-')) {
        try {
          await ensureRegistered();
          if (phone) await api('PUT', '/api/me', S.profile);
          await api('POST', '/api/demands/' + encodeURIComponent(id) + '/interest', { tonnes, share: shareC });
        } catch (e) { return toast(e.message); }
      }
      S.interests[id] = { demandId: id, tonnes, share: shareC };
      save();
      closeSheet();
      render();
      toast('✅ Qiziqishingiz xaridorga yuborildi');
    },
    demand: async (form, fd) => {
      const d = {
        crop: String(fd.get('crop')),
        tonnes: Number(fd.get('tonnes')),
        price: Number(fd.get('price')),
        region: String(fd.get('region') || 'all'),
        period: String(fd.get('period') || '').trim(),
        note: String(fd.get('note') || '').trim(),
      };
      if (!(d.tonnes > 0) || !(d.price > 0)) return toast('Hajm va narxni kiriting');
      if (model().remote) {
        try {
          await ensureRegistered();
          await api('POST', '/api/demands', d);
          closeSheet();
          await refresh();
        } catch (e) { return toast(e.message); }
      } else {
        S.myDemands.unshift(Object.assign({ id: 'loc-' + uid(), season: model().season }, d));
        save();
        invalidate();
        closeSheet();
        render();
      }
      toast("✅ Talab e'lon qilindi");
    },
    program: async (form, fd) => {
      const p = {
        type: String(fd.get('type')),
        crop: String(fd.get('crop')),
        amount: Number(fd.get('amount')),
        volume: fd.get('volume') ? Number(fd.get('volume')) : null,
        region: String(fd.get('region') || 'all'),
        note: String(fd.get('note') || '').trim(),
      };
      if (!(p.amount >= 0)) return toast('Miqdorni kiriting');
      if (model().remote) {
        try {
          await ensureRegistered();
          await api('POST', '/api/gov/programs', p);
          closeSheet();
          await refresh();
        } catch (e) { return toast(e.message); }
      } else {
        S.local.programs.unshift(Object.assign({ id: 'loc-' + uid() }, p));
        save();
        invalidate();
        closeSheet();
        render();
      }
      toast("✅ Dastur qo'shildi — fermerlar tavsiyasi yangilandi");
    },
    cropParams: async (form, fd) => {
      const id = form.dataset.crop;
      const base = D.CROPS.find((x) => x.id === id);
      const o = {};
      E.EDITABLE.forEach((k) => {
        const v = Number(fd.get(k));
        if (fd.get(k) !== '' && isFinite(v) && v > 0 && Math.abs(v - base[k]) > 1e-9) o[k] = v;
      });
      const note = String(fd.get('note') || '').trim();
      if (note) o.note = note;
      if (model().remote) {
        try {
          await ensureRegistered();
          await api('PUT', '/api/gov/crops/' + id, o);
          closeSheet();
          await refresh();
        } catch (e) { return toast(e.message); }
      } else {
        if (Object.keys(o).length) S.local.params[id] = o;
        else delete S.local.params[id];
        save();
        invalidate();
        closeSheet();
        render();
      }
      toast('✅ Saqlandi — balans qayta hisoblandi');
    },
    settings: async (form, fd) => {
      const deadline = String(fd.get('deadline'));
      if (model().remote) {
        try {
          await ensureRegistered();
          await api('PUT', '/api/gov/settings', { deadline });
          await refresh();
        } catch (e) { return toast(e.message); }
      } else {
        S.local.deadline = deadline;
        save();
        invalidate();
        render();
      }
      toast('✅ Muddat saqlandi');
    },
    server: async (form, fd) => {
      let url = String(fd.get('url') || '').trim().replace(/\/+$/, '');
      if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
      if (!url) return ACT.demoMode();
      const prev = S.settings.serverUrl;
      S.settings.serverUrl = url;
      try {
        await api('GET', '/api/health');
      } catch (e) {
        S.settings.serverUrl = prev;
        return toast("Serverga ulanib bo'lmadi: " + e.message);
      }
      save();
      invalidate();
      toast('✅ Server ulandi');
      await refresh();
    },
  };

  const CHANGES = {
    marketRegion: (el) => { ui.marketRegion = el.value; render(); },
    cropPick: (el) => {
      const hint = $('cropHint');
      if (hint) {
        hint.innerHTML = cropHint(el.value);
        finish(hint);
      }
      const box = $('takBox');
      if (box) box.hidden = !model().cropById[el.value].takroriy;
      const price = el.form && el.form.querySelector('[name=price]');
      if (price && el.form.dataset.form === 'demand') price.value = Math.round(model().rowById[el.value].expPrice);
    },
    progType: (el) => {
      const t = D.PROGRAM_TYPES[el.value];
      const lbl = $('amountLabel');
      lbl.textContent = 'Miqdor (' + t.unit + ')';
      finish(lbl.parentElement);
      $('volumeBox').hidden = el.value !== 'guarantee';
    },
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    const fn = ACT[el.dataset.act];
    if (!fn) return;
    e.preventDefault();
    fn(el, e);
  });

  document.addEventListener('submit', (e) => {
    const f = e.target;
    const fn = FORMS[f.dataset.form];
    if (!fn) return;
    e.preventDefault();
    fn(f, new FormData(f));
  });

  document.addEventListener('change', (e) => {
    const el = e.target.closest('[data-change]');
    if (el && CHANGES[el.dataset.change]) CHANGES[el.dataset.change](el);
  });

  window.addEventListener('online', () => refresh());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && server() && (!S.cache || Date.now() - S.cache.at > 5 * 60000)) refresh();
  });

  // Android ilovasi bilan aloqa
  window.onNativeBack = () => {
    if (sheet.open) {
      closeSheet();
      return true;
    }
    if (!S.profile && ui.obRole) {
      ui.obRole = null;
      render();
      return true;
    }
    if (S.profile && ui.view !== VIEWS[S.profile.role][0]) {
      go(VIEWS[S.profile.role][0]);
      return true;
    }
    return false;
  };
  window.onNativeFileSaved = (status) => {
    if (status === 'saved') toast('💾 Fayl saqlandi');
    else if (status === 'error') toast("Faylni saqlab bo'lmadi");
  };

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !Native) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  render();
  refresh();
})();
