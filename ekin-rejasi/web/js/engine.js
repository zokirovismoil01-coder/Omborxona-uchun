/*
 * Hisob-kitob yadrosi: talab-taklif balansi, narx kutilmasi va fermerga tavsiya.
 * Bir xil kod ham serverda (Node.js), ham ilovada (brauzer / Android) ishlaydi.
 *
 * Usul (batafsil: docs/METODOLOGIYA.md):
 *  1. Fermerlar e'lon qilgan maydonlar hudud bo'yicha qamrov ulushiga bo'linib,
 *     butun hududga kengaytiriladi (nisbat baholovchisi). Ma'lumot kam bo'lsa,
 *     natija o'tgan yilgi maydonga yaqinlashtiriladi (ishonchlilik vazni).
 *  2. Kutilayotgan hosil = maydon × hosildorlik. Balans = hosil / talab.
 *  3. Narx kutilmasi: P = P0 × balans^(−1/ε), eksport/import chegaralari bilan.
 *  4. Fermer uchun: hudud hosildorligi, suv, davlat dasturlari va narx xavfini
 *     hisobga olgan holda 1 ga foyda; xavfga tuzatilgan ball bo'yicha saralanadi.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EkinEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const OPTS = {
    credK: 0.03, // ishonchlilik doimiysi: qamrov 3% bo'lganda ma'lumot va baza teng vaznli
    shock: 0.2, // salbiy ssenariy: taklif 20% ko'p chiqsa
    riskWeight: 0.35, // salbiy ssenariyning balldagi ulushi
    minCell: 3, // hudud × ekin katagida kamida 3 fermer bo'lmasa, raqam yashiriladi
    deficit: 0.9,
    surplus: 1.1,
    strong: 1.3,
  };

  const EDITABLE = ['yield', 'cost', 'price', 'area', 'demand', 'elast'];
  const MARKET_RATE = 22; // tijorat krediti foizi (taxminiy), imtiyozli kredit tejamini hisoblash uchun
  const TAKROR_YIELD = 0.8; // takroriy ekinda hosildorlik pasayishi

  // Suv talabi (1..4) × fermerning suv ta'minoti (1..3) → hosil koeffitsienti
  const WATER_PENALTY = {
    1: { 1: 0.95, 2: 1, 3: 1 },
    2: { 1: 0.8, 2: 0.95, 3: 1 },
    3: { 1: 0.55, 2: 0.8, 3: 1 },
    4: { 1: 0.2, 2: 0.55, 3: 1 },
  };

  const SIGNALS = {
    deficit: { name: 'Taqchil', short: 'Talab yuqori', tone: 'good', icon: '🟢' },
    balanced: { name: 'Muvozanat', short: 'Muvozanat', tone: 'ok', icon: '🟡' },
    surplus: { name: "Ortiqcha", short: "Taklif ko'p", tone: 'warn', icon: '🟠' },
    glut: { name: "Kuchli ortiqcha", short: 'Narx tushadi', tone: 'bad', icon: '🔴' },
  };

  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

  // ---------- Formatlash (o'zbekcha) ----------

  function num(x, d) {
    if (x == null || !isFinite(x)) return '—';
    d = d || 0;
    let s = Math.abs(x).toFixed(d);
    if (d > 0) s = s.replace(/\.?0+$/, '');
    const parts = s.split('.');
    const int = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
    return (x < 0 && Math.abs(x) >= Math.pow(10, -d) / 2 ? '−' : '') + int + (parts[1] ? ',' + parts[1] : '');
  }

  function big(x, unit) {
    if (x == null || !isFinite(x)) return '—';
    const a = Math.abs(x);
    let s;
    if (a >= 1e9) s = num(x / 1e9, a >= 1e11 ? 0 : a >= 1e10 ? 1 : 2) + ' mlrd';
    else if (a >= 1e6) s = num(x / 1e6, a >= 1e8 ? 0 : a >= 1e7 ? 1 : 2) + ' mln';
    else if (a >= 1e4) s = num(x / 1e3, 0) + ' ming';
    else s = num(x, a < 10 ? 2 : a < 100 ? 1 : 0);
    return unit ? s + ' ' + unit : s;
  }

  const fmt = {
    num,
    big,
    money: (x) => big(x, "so'm"),
    t: (x) => big(x, 't'),
    ha: (x) => big(x, 'ga'),
    pct: (x, d) => (x > 0 ? '+' : '') + num(x * 100, d || 0) + '%',
    share: (x) => num(x * 100, x < 0.1 ? 1 : 0) + '%',
  };

  // ---------- Yordamchilar ----------

  function regionFactor(region, crop) {
    if (!region || !region.yf) return 1;
    if (Object.prototype.hasOwnProperty.call(region.yf, crop.id)) return region.yf[crop.id];
    if (Object.prototype.hasOwnProperty.call(region.yf, crop.group)) return region.yf[crop.group];
    return 1;
  }

  /** Davlat tomonidan o'zgartirilgan parametrlarni qo'llaydi. overrides: {cropId: {yield, price, ..., note}} */
  function mergeCrops(crops, overrides) {
    return crops.map((c) => {
      const m = Object.assign({}, c);
      const o = overrides && overrides[c.id];
      if (o) {
        EDITABLE.forEach((k) => {
          const v = Number(o[k]);
          if (o[k] != null && o[k] !== '' && isFinite(v) && v > 0) m[k] = v;
        });
        if (o.note) m.note = String(o.note).slice(0, 300);
      }
      return m;
    });
  }

  function priceIndex(crop, ratio) {
    if (!(ratio > 0)) return crop.band[1];
    return clamp(Math.pow(ratio, -1 / crop.elast), crop.band[0], crop.band[1]);
  }

  function signalOf(ratio, o) {
    if (ratio < o.deficit) return 'deficit';
    if (ratio > o.strong) return 'glut';
    if (ratio > o.surplus) return 'surplus';
    return 'balanced';
  }

  function waterLevelOfRegion(region) {
    if (!region) return 2;
    return region.water >= 0.85 ? 3 : region.water >= 0.7 ? 2 : 1;
  }

  // ---------- 1. Balans ----------

  /**
   * input: {
   *   crops, regions,
   *   cells: [{region, crop, area, tak, farmers}]  — e'lon qilingan maydonlar (tak — takroriy qismi)
   *   regionFarmers: {regionId: n}                 — hudud bo'yicha e'lon qilgan fermerlar soni
   *   demands: [{crop, tonnes}]                    — xaridorlar e'lon qilgan talab
   *   opts
   * }
   */
  function balance(input) {
    const o = Object.assign({}, OPTS, input.opts);
    const crops = input.crops;
    const regions = input.regions;
    const cells = input.cells || [];
    const rf = input.regionFarmers || {};

    // Har bir ekinning o'tgan yilgi maydoni hududlarga ekin maydoni ulushi bo'yicha taqsimlanadi
    const baseCR = {};
    const cropland = {};
    regions.forEach((r) => { cropland[r.id] = 0; });
    crops.forEach((crop) => {
      let den = 0;
      regions.forEach((r) => { if (regionFactor(r, crop) > 0) den += r.arable; });
      baseCR[crop.id] = {};
      regions.forEach((r) => {
        const b = regionFactor(r, crop) > 0 && den > 0 ? (crop.area * r.arable) / den : 0;
        baseCR[crop.id][r.id] = b;
        cropland[r.id] += b;
      });
    });

    const reg = {};
    regions.forEach((r) => {
      reg[r.id] = { id: r.id, cropland: cropland[r.id], declared: 0, declaredBase: 0, farmers: rf[r.id] || 0 };
    });
    const dec = {};
    const farmersByCrop = {};
    cells.forEach((c) => {
      const area = Math.max(0, Number(c.area) || 0);
      const tak = Math.min(area, Math.max(0, Number(c.tak) || 0));
      const r = reg[c.region];
      if (!r) return;
      r.declared += area;
      r.declaredBase += area - tak;
      dec[c.crop] = dec[c.crop] || {};
      dec[c.crop][c.region] = (dec[c.crop][c.region] || 0) + area;
      farmersByCrop[c.crop] = (farmersByCrop[c.crop] || 0) + (Number(c.farmers) || 0);
    });

    // Qamrov: hududdagi odatiy ekin maydonining qancha qismi e'lon qilingan
    let totalCropland = 0;
    let totalDeclared = 0;
    let totalFarmers = 0;
    Object.values(reg).forEach((x) => {
      x.cov = x.cropland > 0 ? Math.min(1, x.declared / x.cropland) : 0;
      x.w = x.cov / (x.cov + o.credK);
      totalCropland += x.cropland;
      totalDeclared += x.declared;
      totalFarmers += x.farmers;
    });
    const coverage = totalCropland > 0 ? Math.min(1, totalDeclared / totalCropland) : 0;
    const confidence = coverage / (coverage + o.credK);

    const buyer = {};
    (input.demands || []).forEach((d) => {
      buyer[d.crop] = (buyer[d.crop] || 0) + Math.max(0, Number(d.tonnes) || 0);
    });

    const rows = crops.map((crop) => {
      let projArea = 0;
      let projSupply = 0;
      let declared = 0;
      const byRegion = [];
      regions.forEach((r) => {
        const f = regionFactor(r, crop);
        const x = reg[r.id];
        const d = (dec[crop.id] && dec[crop.id][r.id]) || 0;
        declared += d;
        const base = baseCR[crop.id][r.id];
        const est = x.cov > 0 ? x.w * (d / x.cov) + (1 - x.w) * base : base;
        projArea += est;
        projSupply += est * crop.yield * (f > 0 ? f : 0.6);
        byRegion.push({ region: r.id, declared: d, est });
      });
      const demand = Math.max(crop.demand, buyer[crop.id] || 0);
      const ratio = demand > 0 ? projSupply / demand : 1;
      const pIdx = priceIndex(crop, ratio);
      const avgYield = projArea > 0 ? projSupply / projArea : crop.yield;
      return {
        crop: crop.id,
        declared,
        farmers: farmersByCrop[crop.id] || 0,
        projArea,
        projSupply,
        demand,
        buyerDemand: buyer[crop.id] || 0,
        ratio,
        signal: signalOf(ratio, o),
        priceIndex: pIdx,
        expPrice: crop.price * pIdx,
        areaChange: crop.area > 0 ? projArea / crop.area - 1 : 0,
        gapTonnes: demand - projSupply,
        gapHa: (demand - projSupply) / avgYield,
        byRegion,
      };
    });

    return {
      coverage,
      confidence,
      confLevel: confidence < 0.35 ? 'low' : confidence < 0.7 ? 'mid' : 'high',
      totalCropland,
      totalDeclared,
      totalFarmers,
      regions: Object.values(reg),
      rows,
      opts: o,
    };
  }

  // ---------- 2. Fermer iqtisodiyoti ----------

  function programsFor(programs, cropId, regionId) {
    return (programs || []).filter(
      (p) => p.crop === cropId && (!p.region || p.region === 'all' || p.region === regionId)
    );
  }

  /** ctx: {region (obyekt), water (1..3), programs} */
  function economics(crop, row, ctx, o) {
    o = o || OPTS;
    const f = ctx.region ? regionFactor(ctx.region, crop) : 1;
    const avail = ctx.water || waterLevelOfRegion(ctx.region);
    const wp = WATER_PENALTY[crop.water][avail] || 1;
    const scarce = ctx.region && ctx.region.water < 0.7 && crop.water >= 3 ? 0.9 : 1;
    const yieldHa = crop.yield * Math.max(f, 0) * wp * scarce;

    const progs = programsFor(ctx.programs, crop.id, ctx.region && ctx.region.id);
    let subsidy = 0;
    let guarantee = null;
    let credit = null;
    let insurance = 0;
    progs.forEach((p) => {
      const amount = Number(p.amount) || 0;
      if (p.type === 'subsidy') subsidy += amount;
      else if (p.type === 'guarantee') {
        if (!guarantee || amount > guarantee.price) guarantee = { price: amount, volume: Number(p.volume) || 0 };
      } else if (p.type === 'credit') credit = credit == null ? amount : Math.min(credit, amount);
      else if (p.type === 'insurance') insurance = Math.max(insurance, amount);
    });

    const shock = o.shock + (crop.store === 1 ? 0.1 : 0);
    const pessIdx = priceIndex(crop, row.ratio * (1 + shock));
    const effPrice = (idx) => {
      let p = crop.price * idx;
      if (guarantee && guarantee.price > p) {
        const share = guarantee.volume > 0 && row.projSupply > 0 ? Math.min(1, guarantee.volume / row.projSupply) : 1;
        p = share * guarantee.price + (1 - share) * p;
      }
      return p;
    };
    const price = effPrice(row.priceIndex);
    const pessPrice = effPrice(pessIdx);
    // Xarajatning ~60% i kredit hisobidan, o'rtacha 6 oyga
    const creditSaving = credit != null && credit < MARKET_RATE ? (crop.cost * 0.6 * (MARKET_RATE - credit)) / 100 * 0.5 : 0;
    const cost = crop.cost - creditSaving;
    const revenue = yieldHa * 1000 * price;
    const profit = revenue - cost + subsidy;
    const pessProfit = yieldHa * 1000 * pessPrice - cost + subsidy;
    const rw = o.riskWeight * (1 - Math.min(insurance, 100) / 200);
    const score = (1 - rw) * profit + rw * pessProfit;
    return {
      yieldHa,
      price,
      pessPrice,
      revenue,
      cost,
      subsidy,
      creditSaving,
      profit,
      pessProfit,
      downside: profit - pessProfit,
      score,
      roi: cost > 0 ? profit / cost : 0,
      waterEff: profit / crop.waterM3,
      suitability: f,
      waterFactor: wp * scarce,
      avail,
      programs: progs,
      guarantee,
      insurance,
      credit,
    };
  }

  function reasonsFor(crop, row, e) {
    const out = [];
    const p = (x) => Math.round(x * 100);
    if (row.signal === 'deficit') out.push({ t: 'good', s: 'Talab yuqori: kutilayotgan hosil talabning ' + p(row.ratio) + '% ini qoplaydi' });
    else if (row.signal === 'glut') out.push({ t: 'bad', s: "Ortiqcha taklif: talabdan " + p(row.ratio - 1) + "% ko'p hosil kutilmoqda" });
    else if (row.signal === 'surplus') out.push({ t: 'warn', s: "Taklif talabdan " + p(row.ratio - 1) + "% ko'p" });
    else out.push({ t: 'ok', s: 'Talab va taklif muvozanatda' });

    if (Math.abs(row.priceIndex - 1) >= 0.05) {
      out.push({
        t: row.priceIndex > 1 ? 'good' : 'bad',
        s: 'Kutilayotgan narx: ' + num(row.expPrice) + " so'm/kg (" + fmt.pct(row.priceIndex - 1) + ')',
      });
    }
    if (Math.abs(row.areaChange) >= 0.1) {
      out.push({
        t: row.areaChange > 0 && row.signal !== 'deficit' ? 'warn' : 'info',
        s: "Fermerlar bu ekinni o'tgan yilga nisbatan " + fmt.pct(row.areaChange) + (row.areaChange > 0 ? " ko'p" : ' kam') + ' ekmoqchi',
      });
    }
    if (e.subsidy) out.push({ t: 'good', s: 'Davlat subsidiyasi: ' + fmt.money(e.subsidy) + '/ga' });
    if (e.guarantee) out.push({ t: 'good', s: 'Kafolatlangan xarid narxi: ' + num(e.guarantee.price) + " so'm/kg" });
    if (e.creditSaving) out.push({ t: 'good', s: 'Imtiyozli kredit (' + num(e.credit, 1) + '%): ~' + fmt.money(e.creditSaving) + '/ga tejam' });
    if (e.insurance) out.push({ t: 'good', s: "Sug'urta badalining " + num(e.insurance) + '% ini davlat qoplaydi' });
    if (e.waterFactor < 0.9) out.push({ t: 'bad', s: 'Suv yetishmasligi hosilni ~' + p(1 - e.waterFactor) + '% kamaytirishi mumkin' });
    if (e.suitability === 0) out.push({ t: 'bad', s: 'Hududingiz uchun tavsiya etilmaydi' });
    else if (e.suitability >= 1.1) out.push({ t: 'good', s: 'Hududingizda hosildorlik respublika o\'rtachasidan yuqori' });
    else if (e.suitability < 0.9) out.push({ t: 'warn', s: "Hududingizda hosildorlik o'rtachadan past" });
    if (crop.store === 1) out.push({ t: 'warn', s: 'Tez buziladi — sotuv kanalini oldindan kelishib oling' });
    if (row.buyerDemand > 0) out.push({ t: 'good', s: 'Xaridorlar ' + fmt.t(row.buyerDemand) + ' sotib olishga taklif bergan' });
    if (crop.note) out.push({ t: 'info', s: 'Vazirlik tavsiyasi: ' + crop.note });
    return out;
  }

  /**
   * Fermer uchun ekinlar reytingi.
   * ctx: {crops, region (obyekt), water, programs}
   */
  function recommend(bal, ctx) {
    const rows = {};
    bal.rows.forEach((r) => { rows[r.crop] = r; });
    const list = ctx.crops
      .filter((c) => rows[c.id])
      .map((crop) => {
        const row = rows[crop.id];
        const e = economics(crop, row, ctx, bal.opts);
        return { crop, row, e, reasons: reasonsFor(crop, row, e), score: e.score, ok: e.suitability > 0 };
      });
    list.sort((a, b) => (b.ok - a.ok) || (b.score - a.score));
    let rank = 0;
    list.forEach((x) => {
      x.tier = !x.ok || x.row.signal === 'glut' || x.e.profit <= 0 ? 'avoid' : rank++ < 5 ? 'top' : 'mid';
    });
    return list;
  }

  /** Yerni 2–4 ta ekinga taqsimlash (diversifikatsiya). */
  function portfolio(list, land) {
    land = Number(land) || 0;
    if (land <= 0) return null;
    const maxN = land < 2 ? 2 : land < 10 ? 3 : 4;
    const cands = list
      .filter((x) => x.ok && x.tier !== 'avoid' && x.score > 0 && !(x.crop.perennial && land < 5) && x.crop.id !== 'mosh')
      .slice(0, maxN);
    if (!cands.length) return null;
    let cap = land < 2 ? 0.7 : 0.5;
    if (cands.length * cap < 1) cap = 1 / cands.length;
    const sum = cands.reduce((s, x) => s + x.score, 0);
    let shares = cands.map((x) => x.score / sum);
    for (let i = 0; i < 6; i++) {
      let excess = 0;
      shares = shares.map((s) => {
        if (s > cap) {
          excess += s - cap;
          return cap;
        }
        return s;
      });
      const under = shares.map((s) => s < cap - 1e-9);
      const uSum = shares.reduce((a, s, j) => a + (under[j] ? s : 0), 0);
      if (excess < 1e-9 || uSum === 0) break;
      shares = shares.map((s, j) => (under[j] ? s + (excess * s) / uSum : s));
    }
    const step = land < 1 ? 0.01 : 0.1;
    const items = cands.map((x, j) => ({ crop: x.crop.id, area: Math.round((land * shares[j]) / step) * step, x }));
    const diff = Math.round((land - items.reduce((s, it) => s + it.area, 0)) / step) * step;
    const last = items[items.length - 1];
    last.area = Math.max(0, Math.round((last.area + diff) / step) * step);
    const out = items.filter((it) => it.area > 0).map((it) => ({
      crop: it.crop,
      area: Number(it.area.toFixed(2)),
      profit: it.x.e.profit * it.area,
    }));
    const grain = out.find((it) => it.crop === 'bugdoy' || it.crop === 'arpa');
    let second = null;
    if (grain) {
      const s = list.find((x) => x.ok && x.crop.takroriy && x.tier !== 'avoid' && x.e.revenue * TAKROR_YIELD - x.e.cost + x.e.subsidy > 0);
      if (s) second = { crop: s.crop.id, area: grain.area, profit: (s.e.revenue * TAKROR_YIELD - s.e.cost + s.e.subsidy) * grain.area };
    }
    return {
      items: out,
      second,
      profit: out.reduce((s, it) => s + it.profit, 0) + (second ? second.profit : 0),
    };
  }

  /** Fermer rejasini baholash. items: [{crop, area, takroriy}] */
  function evaluatePlan(items, list, land) {
    const by = {};
    list.forEach((x) => { by[x.crop.id] = x; });
    let mainArea = 0;
    let takArea = 0;
    let revenue = 0;
    let cost = 0;
    let profit = 0;
    let pessProfit = 0;
    const warnings = [];
    const lines = [];
    items.forEach((it) => {
      const x = by[it.crop];
      const area = Number(it.area) || 0;
      if (!x || area <= 0) return;
      const k = it.takroriy ? TAKROR_YIELD : 1;
      const rev = x.e.revenue * k * area;
      const c = x.e.cost * area;
      const sub = x.e.subsidy * area;
      const pr = rev - c + sub;
      const pp = ((x.e.revenue * k * x.e.pessPrice) / (x.e.price || 1)) * area - c + sub;
      if (it.takroriy) takArea += area;
      else mainArea += area;
      revenue += rev;
      cost += c;
      profit += pr;
      pessProfit += pp;
      lines.push({ item: it, x, revenue: rev, cost: c, profit: pr });
      if (!x.ok) warnings.push({ t: 'bad', s: x.crop.name + ': hududingiz uchun tavsiya etilmaydi' });
      if (x.row.signal === 'glut') warnings.push({ t: 'bad', s: x.crop.name + ': ortiqcha taklif xavfi, narx ' + fmt.pct(x.row.priceIndex - 1) + ' o\'zgarishi kutilmoqda' });
      else if (x.row.signal === 'surplus') warnings.push({ t: 'warn', s: x.crop.name + ": taklif talabdan ko'p" });
      if (x.e.waterFactor < 0.8) warnings.push({ t: 'bad', s: x.crop.name + ': suv yetishmasligi xavfi' });
      if (pr < 0) warnings.push({ t: 'bad', s: x.crop.name + ": joriy prognoz bo'yicha zarar kutilmoqda" });
    });
    land = Number(land) || 0;
    if (land > 0 && mainArea > land * 1.001) warnings.unshift({ t: 'bad', s: 'Asosiy ekinlar maydoni (' + fmt.ha(mainArea) + ') yeringizdan (' + fmt.ha(land) + ") ko'p" });
    if (land > 0 && takArea > land * 1.001) warnings.unshift({ t: 'bad', s: "Takroriy ekinlar maydoni yeringizdan ko'p" });
    if (mainArea >= 2 && lines.length) {
      const maxLine = lines.filter((l) => !l.item.takroriy).sort((a, b) => b.item.area - a.item.area)[0];
      if (maxLine && maxLine.item.area / mainArea > 0.75 && lines.filter((l) => !l.item.takroriy).length < 3) {
        warnings.push({ t: 'warn', s: 'Yerning ' + fmt.share(maxLine.item.area / mainArea) + ' i bitta ekinda — narx xavfini kamaytirish uchun 2–3 ekinga bo\'lish tavsiya etiladi' });
      }
    }
    return { lines, mainArea, takArea, revenue, cost, profit, pessProfit, warnings, free: Math.max(0, land - mainArea) };
  }

  // ---------- 3. Maxfiylik va hisobot ----------

  /** Kamida minCell fermer bo'lmagan kataklarda maydonni yashiradi. */
  function suppress(cells, min) {
    min = min || OPTS.minCell;
    return cells.map((c) => (c.farmers >= min ? c : { region: c.region, crop: c.crop, area: null, tak: null, farmers: c.farmers, hidden: true }));
  }

  function csvCell(v) {
    if (typeof v === 'number') return String(Math.round(v * 100) / 100).replace('.', ',');
    return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  }

  function reportCsv(bal, crops, season) {
    const byId = {};
    crops.forEach((c) => { byId[c.id] = c; });
    const head = ['Ekin', "E'lon qilingan maydon (ga)", "E'lon qilgan xo'jaliklar", 'Taxminiy jami maydon (ga)', "O'tgan yilga nisbatan (%)", 'Kutilayotgan hosil (t)', 'Talab (t)', 'Balans (%)', 'Holat', "Narx kutilmasi (so'm/kg)", "Narx o'zgarishi (%)", "Yetishmaydi (+) / ortiqcha (−), ga"];
    const lines = [head.map(csvCell).join(';')];
    bal.rows.forEach((r) => {
      const c = byId[r.crop];
      lines.push([
        c.name, r.declared, r.farmers, r.projArea, r.areaChange * 100, r.projSupply, r.demand,
        r.ratio * 100, SIGNALS[r.signal].name, r.expPrice, (r.priceIndex - 1) * 100, r.gapHa,
      ].map(csvCell).join(';'));
    });
    lines.push('');
    lines.push([csvCell('Mavsum'), csvCell(season), csvCell('Qamrov (%)'), csvCell(bal.coverage * 100), csvCell('Ishonchlilik (%)'), csvCell(bal.confidence * 100)].join(';'));
    return '\ufeff' + lines.join('\r\n');
  }

  // ---------- 4. Mavsum ----------

  /** Sentabrdan boshlab keyingi yil mavsumi rejalashtiriladi. */
  function defaultSeason(date) {
    const d = date || new Date();
    return d.getMonth() >= 8 ? d.getFullYear() + 1 : d.getFullYear();
  }

  function defaultDeadline(season) {
    return season + '-03-01';
  }

  function daysLeft(deadline, now) {
    if (!deadline) return null;
    const [y, m, d] = deadline.split('-').map(Number);
    const end = new Date(y, m - 1, d, 23, 59, 59);
    const ms = end - (now || new Date());
    return ms < 0 ? Math.floor(ms / 86400000) : Math.ceil(ms / 86400000);
  }

  return {
    OPTS,
    SIGNALS,
    EDITABLE,
    TAKROR_YIELD,
    fmt,
    regionFactor,
    mergeCrops,
    priceIndex,
    balance,
    economics,
    recommend,
    portfolio,
    evaluatePlan,
    suppress,
    reportCsv,
    defaultSeason,
    defaultDeadline,
    daysLeft,
  };
});
