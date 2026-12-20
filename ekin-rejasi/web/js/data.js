/*
 * Ekinlar va hududlar bo'yicha boshlang'ich ma'lumotlar.
 *
 * MUHIM: bu yerdagi raqamlar model ishlashi uchun TAXMINIY boshlang'ich qiymatlar.
 * Ular rasmiy statistika emas. Real foydalanishda Qishloq xo'jaligi vazirligi va
 * Statistika agentligi ma'lumotlari bilan almashtiriladi ("Davlat" roli →
 * "Parametrlar" bo'limi orqali yoki shu faylni yangilab).
 *
 * Birliklar:
 *   yield  — hosildorlik, tonna/ga (respublika o'rtacha)
 *   cost   — 1 ga uchun to'liq xarajat, so'm (urug', o'g'it, suv, texnika, ish haqi)
 *   price  — fermer xo'jaligidan sotish narxi, so'm/kg (muvozanat yilida)
 *   area   — o'tgan mavsumdagi taxminiy maydon, ga (bazaviy daraja)
 *   demand — yillik talab, tonna (ichki iste'mol + qayta ishlash + eksport)
 *   elast  — talabning narx bo'yicha elastikligi |ε|. Kichik bo'lsa, taklif oshganda
 *            narx keskin tushadi (sabzavotlar). Katta bo'lsa narx barqaror (jahon bozori).
 *   band   — narx o'zgarishi chegarasi [min, max] (eksport va import pariteti)
 *   water  — suv talabi: 1 kam, 2 o'rtacha, 3 ko'p, 4 juda ko'p
 *   waterM3 — mavsumiy sug'orish me'yori, m³/ga
 *   store  — saqlanuvchanlik: 1 tez buziladi, 2 o'rtacha, 3 yaxshi saqlanadi
 *   takroriy — g'alladan keyin takroriy ekin sifatida ekish mumkinmi
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.EkinData = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const GROUPS = {
    don: "Don ekinlari",
    texnik: 'Texnik ekinlar',
    sabzavot: 'Sabzavotlar',
    poliz: 'Poliz ekinlari',
    dukkakli: "Dukkakli ekinlar",
    moyli: "Moyli ekinlar",
    yem: "Yem-xashak ekinlari",
  };

  const CROPS = [
    { id: 'bugdoy', name: "Kuzgi bug'doy", icon: '🌾', group: 'don', yield: 6.0, cost: 14e6, price: 3000, area: 1050000, demand: 7000000, elast: 2.5, band: [0.85, 1.15], water: 2, waterM3: 5500, store: 3, sow: 'Sentabr–oktabr', days: 250, takroriy: false },
    { id: 'arpa', name: 'Arpa', icon: '🌾', group: 'don', yield: 3.5, cost: 9e6, price: 2800, area: 80000, demand: 300000, elast: 1.2, band: [0.8, 1.3], water: 1, waterM3: 3500, store: 3, sow: 'Oktabr yoki fevral–mart', days: 230, takroriy: false },
    { id: 'paxta', name: "G'o'za (paxta)", icon: '☁️', group: 'texnik', yield: 3.4, cost: 22e6, price: 7500, area: 950000, demand: 3300000, elast: 4, band: [0.88, 1.12], water: 3, waterM3: 7000, store: 3, sow: 'Aprel', days: 180, takroriy: false },
    { id: 'sholi', name: 'Sholi', icon: '🍚', group: 'don', yield: 5.0, cost: 20e6, price: 6000, area: 100000, demand: 520000, elast: 0.9, band: [0.7, 1.5], water: 4, waterM3: 25000, store: 3, sow: 'May', days: 130, takroriy: false },
    { id: 'makkajoxori', name: "Makkajo'xori (don)", icon: '🌽', group: 'don', yield: 7.0, cost: 16e6, price: 3200, area: 120000, demand: 950000, elast: 1.3, band: [0.8, 1.3], water: 3, waterM3: 7500, store: 3, sow: 'Aprel–may, takroriy: iyun', days: 120, takroriy: true },
    { id: 'kartoshka', name: 'Kartoshka', icon: '🥔', group: 'sabzavot', yield: 25, cost: 55e6, price: 3000, area: 95000, demand: 2500000, elast: 0.45, band: [0.45, 2.2], water: 2, waterM3: 5500, store: 2, sow: 'Mart–aprel, takroriy: iyul', days: 100, takroriy: true },
    { id: 'piyoz', name: 'Piyoz', icon: '🧅', group: 'sabzavot', yield: 35, cost: 35e6, price: 1800, area: 45000, demand: 1550000, elast: 0.35, band: [0.3, 3], water: 2, waterM3: 6000, store: 2, sow: 'Fevral–mart', days: 140, takroriy: false },
    { id: 'pomidor', name: 'Pomidor', icon: '🍅', group: 'sabzavot', yield: 35, cost: 55e6, price: 2500, area: 65000, demand: 2250000, elast: 0.4, band: [0.35, 2.5], water: 3, waterM3: 7000, store: 1, sow: "Aprel–may (ko'chat)", days: 120, takroriy: false },
    { id: 'sabzi', name: 'Sabzi', icon: '🥕', group: 'sabzavot', yield: 30, cost: 30e6, price: 1700, area: 45000, demand: 1330000, elast: 0.4, band: [0.35, 2.5], water: 2, waterM3: 5000, store: 2, sow: 'Mart, takroriy: iyul', days: 110, takroriy: true },
    { id: 'karam', name: 'Karam', icon: '🥬', group: 'sabzavot', yield: 40, cost: 30e6, price: 1300, area: 30000, demand: 1150000, elast: 0.4, band: [0.35, 2.5], water: 3, waterM3: 6500, store: 2, sow: 'Mart, takroriy: iyul', days: 110, takroriy: true },
    { id: 'bodring', name: 'Bodring', icon: '🥒', group: 'sabzavot', yield: 25, cost: 45e6, price: 2800, area: 30000, demand: 760000, elast: 0.45, band: [0.35, 2.5], water: 3, waterM3: 6000, store: 1, sow: 'Aprel–may', days: 90, takroriy: false },
    { id: 'sarimsoq', name: 'Sarimsoq', icon: '🧄', group: 'sabzavot', yield: 12, cost: 65e6, price: 9000, area: 8000, demand: 95000, elast: 0.35, band: [0.3, 3], water: 2, waterM3: 4500, store: 3, sow: 'Oktabr–noyabr', days: 240, takroriy: false },
    { id: 'qovun', name: 'Qovun', icon: '🍈', group: 'poliz', yield: 20, cost: 25e6, price: 2500, area: 50000, demand: 1000000, elast: 0.6, band: [0.4, 2], water: 2, waterM3: 5000, store: 1, sow: 'Aprel–may', days: 100, takroriy: false },
    { id: 'tarvuz', name: 'Tarvuz', icon: '🍉', group: 'poliz', yield: 30, cost: 22e6, price: 1200, area: 45000, demand: 1300000, elast: 0.5, band: [0.4, 2], water: 2, waterM3: 5000, store: 1, sow: 'Aprel–may', days: 90, takroriy: false },
    { id: 'mosh', name: 'Mosh', icon: '🫘', group: 'dukkakli', yield: 1.6, cost: 10e6, price: 14000, area: 70000, demand: 115000, elast: 2, band: [0.75, 1.4], water: 1, waterM3: 3000, store: 3, sow: 'Takroriy: iyun–iyul', days: 90, takroriy: true },
    { id: 'soya', name: 'Soya', icon: '🫛', group: 'dukkakli', yield: 2.5, cost: 13e6, price: 6500, area: 25000, demand: 120000, elast: 1.5, band: [0.8, 1.3], water: 2, waterM3: 4500, store: 3, sow: 'Aprel–may, takroriy: iyun', days: 110, takroriy: true },
    { id: 'kungaboqar', name: 'Kungaboqar', icon: '🌻', group: 'moyli', yield: 2.2, cost: 11e6, price: 6000, area: 30000, demand: 90000, elast: 1.5, band: [0.8, 1.3], water: 2, waterM3: 4000, store: 3, sow: 'Aprel', days: 110, takroriy: false },
    { id: 'beda', name: 'Beda (pichan)', icon: '🌱', group: 'yem', yield: 12, cost: 14e6, price: 2000, area: 250000, demand: 3100000, elast: 0.8, band: [0.6, 1.6], water: 3, waterM3: 9000, store: 3, sow: 'Mart yoki avgust–sentabr', days: 365, takroriy: false, perennial: true },
  ];

  // Hududlar: ekin maydoni (ga, taxminiy), suv ta'minoti indeksi (0..1, 1 — yaxshi),
  // hosildorlik koeffitsientlari (ekin guruhi yoki ekin bo'yicha; 0 — tavsiya etilmaydi).
  const REGIONS = [
    { id: 'qr', name: "Qoraqalpog'iston Respublikasi", short: "Qoraqalpog'iston", arable: 400000, water: 0.55, yf: { don: 0.8, texnik: 0.85, sabzavot: 0.85, poliz: 1.05, sholi: 1.0 } },
    { id: 'an', name: 'Andijon viloyati', short: 'Andijon', arable: 210000, water: 0.9, yf: { sabzavot: 1.1, don: 1.05, texnik: 1.05 } },
    { id: 'bu', name: 'Buxoro viloyati', short: 'Buxoro', arable: 230000, water: 0.65, yf: { texnik: 1.05, poliz: 1.05, sholi: 0.5 } },
    { id: 'fa', name: "Farg'ona viloyati", short: "Farg'ona", arable: 280000, water: 0.9, yf: { sabzavot: 1.1, don: 1.05 } },
    { id: 'ji', name: 'Jizzax viloyati', short: 'Jizzax', arable: 300000, water: 0.75, yf: { don: 0.95, poliz: 1.1, sholi: 0 } },
    { id: 'xo', name: 'Xorazm viloyati', short: 'Xorazm', arable: 220000, water: 0.65, yf: { poliz: 1.15, sholi: 1.1, don: 0.9 } },
    { id: 'nm', name: 'Namangan viloyati', short: 'Namangan', arable: 200000, water: 0.85, yf: { sabzavot: 1.05 } },
    { id: 'nv', name: 'Navoiy viloyati', short: 'Navoiy', arable: 110000, water: 0.65, yf: { don: 0.9, sabzavot: 0.9, sholi: 0 } },
    { id: 'qa', name: 'Qashqadaryo viloyati', short: 'Qashqadaryo', arable: 450000, water: 0.7, yf: { sholi: 0.5 } },
    { id: 'sa', name: 'Samarqand viloyati', short: 'Samarqand', arable: 330000, water: 0.85, yf: { kartoshka: 1.15, sabzavot: 1.05, sholi: 0.7 } },
    { id: 'si', name: 'Sirdaryo viloyati', short: 'Sirdaryo', arable: 250000, water: 0.8, yf: { texnik: 0.95, don: 0.95 } },
    { id: 'su', name: 'Surxondaryo viloyati', short: 'Surxondaryo', arable: 260000, water: 0.8, yf: { texnik: 1.05, sabzavot: 1.1 } },
    { id: 'to', name: 'Toshkent viloyati', short: 'Toshkent vil.', arable: 300000, water: 0.9, yf: { sabzavot: 1.1, kartoshka: 1.1 } },
  ];

  const WATER_LEVELS = [
    { v: 3, name: "Yaxshi (suv yetarli)" },
    { v: 2, name: "O'rtacha (ba'zan yetishmaydi)" },
    { v: 1, name: 'Kam (tez-tez yetishmaydi)' },
  ];

  const FARM_TYPES = [
    { id: 'fermer', name: "Fermer xo'jaligi" },
    { id: 'dehqon', name: "Dehqon xo'jaligi" },
    { id: 'tomorqa', name: 'Tomorqa' },
    { id: 'klaster', name: 'Klaster / agrofirma' },
  ];

  const PROGRAM_TYPES = {
    subsidy: { name: 'Subsidiya', unit: "so'm/ga", icon: '💵' },
    guarantee: { name: 'Kafolatlangan xarid', unit: "so'm/kg", icon: '🤝' },
    credit: { name: 'Imtiyozli kredit', unit: '% yillik', icon: '🏦' },
    insurance: { name: "Sug'urta yordami", unit: '% badal', icon: '🛡️' },
  };

  const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];

  return { GROUPS, CROPS, REGIONS, WATER_LEVELS, FARM_TYPES, PROGRAM_TYPES, MONTHS };
});
