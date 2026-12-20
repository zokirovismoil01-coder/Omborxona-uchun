/*
 * NAMUNA (demo) ma'lumotlar. Server ulanmaganda yoki taqdimot uchun ishlatiladi.
 * Bular haqiqiy statistika EMAS: ilova qanday ishlashini ko'rsatish uchun
 * tasodifiy, lekin takrorlanuvchi (seed) usulda yaratiladi.
 *
 * Ssenariy "o'rgimchak to'ri" (cobweb) muammosini ko'rsatadi: o'tgan yili narxi
 * baland bo'lgan piyoz, sarimsoq, qovunni ko'pchilik ekmoqchi, kartoshka va
 * sabzini esa kam — natijada birinchilarida narx tushishi, ikkinchilarida
 * taqchillik kutiladi.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EkinDemo = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const BIAS = { piyoz: 1.45, sarimsoq: 1.6, qovun: 1.25, pomidor: 1.1, soya: 1.15, mosh: 1.1, kartoshka: 0.8, sabzi: 0.85, karam: 0.9, kungaboqar: 0.9, tarvuz: 0.9 };
  const FARM_SIZE = { don: 35, texnik: 60, sabzavot: 3, poliz: 4, dukkakli: 8, moyli: 15, yem: 10 };
  const TAK_SHARE = { mosh: 0.85, soya: 0.4, makkajoxori: 0.25, kartoshka: 0.15, sabzi: 0.3, karam: 0.3 };

  /** Hudud × ekin bo'yicha e'lon qilingan maydonlar (namuna). */
  function cells(D, E, season) {
    const r = rng((season || 2027) * 7919);
    const covs = {};
    D.REGIONS.forEach((reg) => { covs[reg.id] = 0.1 + r() * 0.15; });
    const out = [];
    const farmers = {};
    D.CROPS.forEach((crop) => {
      let den = 0;
      D.REGIONS.forEach((reg) => { if (E.regionFactor(reg, crop) > 0) den += reg.arable; });
      D.REGIONS.forEach((reg) => {
        const f = E.regionFactor(reg, crop);
        if (f <= 0 || den <= 0) return;
        const base = (crop.area * reg.arable) / den;
        const area = base * covs[reg.id] * (BIAS[crop.id] || 1) * (0.85 + r() * 0.3);
        if (area < 1) return;
        const n = Math.max(1, Math.round((area / (FARM_SIZE[crop.group] || 10)) * (0.8 + r() * 0.4)));
        out.push({ region: reg.id, crop: crop.id, area: Math.round(area), tak: Math.round(area * (TAK_SHARE[crop.id] || 0)), farmers: n });
        farmers[reg.id] = (farmers[reg.id] || 0) + n;
      });
    });
    // Bir xo'jalik o'rtacha 2–3 ekin e'lon qiladi
    Object.keys(farmers).forEach((k) => { farmers[k] = Math.round(farmers[k] / 2.3); });
    return { cells: out, regionFarmers: farmers };
  }

  function demands(season) {
    return [
      { id: 'demo-d1', org: "Namuna: yog'-moy korxonasi", crop: 'soya', region: 'all', tonnes: 25000, price: 6800, period: 'Oktabr–noyabr', note: 'Forward shartnoma, 30% avans', interested: 14 },
      { id: 'demo-d2', org: 'Namuna: konserva zavodi', crop: 'pomidor', region: 'sa', tonnes: 18000, price: 2300, period: 'Iyul–avgust', note: 'Sanoatbop navlar, zavodgacha yetkazib berish', interested: 9 },
      { id: 'demo-d3', org: 'Namuna: eksport kompaniyasi', crop: 'mosh', region: 'all', tonnes: 12000, price: 14500, period: 'Oktabr', note: 'Eksport sifati, saralangan', interested: 21 },
      { id: 'demo-d4', org: 'Namuna: sovutgichli ombor', crop: 'kartoshka', region: 'to', tonnes: 9000, price: 3100, period: 'Sentabr–oktabr', note: "Urug'lik bilan ta'minlash mumkin", interested: 6 },
      { id: 'demo-d5', org: 'Namuna: chorvachilik klasteri', crop: 'makkajoxori', region: 'all', tonnes: 30000, price: 3300, period: 'Sentabr–oktabr', note: 'Yem uchun, quritilgan don', interested: 11 },
      { id: 'demo-d6', org: 'Namuna: sabzavot eksportyori', crop: 'sabzi', region: 'fa', tonnes: 6000, price: 1900, period: 'Iyun–iyul', note: '', interested: 4 },
    ].map((d) => Object.assign({ season, demo: true }, d));
  }

  function programs(season) {
    return [
      { id: 'demo-p1', crop: 'soya', type: 'subsidy', amount: 1500000, region: 'all', note: "Namuna: import o'rnini bosuvchi ekinlar uchun" },
      { id: 'demo-p2', crop: 'bugdoy', type: 'guarantee', amount: 3100, volume: 2000000, region: 'all', note: 'Namuna: davlat zaxirasi uchun xarid' },
      { id: 'demo-p3', crop: 'kungaboqar', type: 'credit', amount: 10, region: 'all', note: 'Namuna: imtiyozli kredit liniyasi' },
      { id: 'demo-p4', crop: 'kartoshka', type: 'insurance', amount: 50, region: 'all', note: "Namuna: sug'urta badalining yarmi qoplanadi" },
      { id: 'demo-p5', crop: 'paxta', type: 'subsidy', amount: 1000000, region: 'all', note: "Namuna: tomchilatib sug'orishni joriy etganlar uchun" },
    ].map((p) => Object.assign({ season, demo: true }, p));
  }

  return { rng, cells, demands, programs };
});
