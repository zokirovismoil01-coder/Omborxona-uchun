# Metodologiya

Bu hujjat «Ekin rejasi» qanday hisoblashini, qaysi jahon tajribasiga tayanishini va
davlat bilan sheriklik qanday tashkil etilishi mumkinligini tushuntiradi.

## 1. Muammo: «o'rgimchak to'ri» sikli

Bir yil piyoz qimmat bo'lsa, keyingi yil ko'pchilik piyoz ekadi. Taklif keskin oshadi va narx qulaydi.
Undan keyingi yil hamma piyozdan qochadi va narx yana ko'tariladi. Iqtisodda bu **o'rgimchak to'ri
teoremasi** (cobweb theorem, Kaldor, 1934) deb ataladi. Sababi: har bir fermer o'tgan yilgi narxga
qarab qaror qiladi va boshqalar nima ekayotganini bilmaydi.

Yechim: boshqalarning **niyati** ekishdan oldin ma'lum bo'lsa, sikl susayadi.

## 2. Jahon tajribasi

| Tajriba | Mohiyati | Ilovada |
|---|---|---|
| **USDA Prospective Plantings** (AQSh, 1920-yillardan) | Har yili mart oyida ~73 ming fermerdan ekish niyati so'raladi. Natija bozorlar uchun eng muhim hisobotlardan biri | Fermerlarning e'lonlari, e'lon qilish muddati (standart: 1-mart) |
| **WASDE** (AQSh), **CASDE** (Xitoy) | Har oylik talab-taklif balansi: ishlab chiqarish, iste'mol, eksport, zaxira | Har bir ekin bo'yicha taklif/talab nisbati va narx indeksi |
| **IACS / yagona ariza** (Yevropa Ittifoqi) | Fermer har yili bitta arizada barcha ekinlarini e'lon qiladi; to'lovlar shu ma'lumotga bog'lanadi | Davlat dasturlari e'lon qilingan rejaga bog'lanadi |
| **Kontrakt fermerchilik** (Hindiston, Tailand, Keniya) | Qayta ishlovchi ekishdan oldin narx va hajmni kafolatlaydi | Xaridorlar talabi va fermer qiziqishi |
| **Narx sug'urtasi, minimal kafolatli narx** (Hindiston MSP, Xitoy) | Davlat narx tushishi xavfini qisman o'z zimmasiga oladi | Kafolatli xarid, sug'urta dasturlari va salbiy ssenariy hisobida |
| **Statistik maxfiylik** (Eurostat, USDA NASS) | Kichik guruhlar bo'yicha raqamlar e'lon qilinmaydi | Katakda kamida 3 xo'jalik qoidasi |

## 3. Hisob-kitob

Barcha formulalar `web/js/engine.js` faylida. Ular testlar bilan tekshirilgan (`tests/engine.test.js`).

### 3.1. Bazaviy maydon

Har bir ekinning o'tgan yilgi respublika maydoni (`area`) viloyatlarga ularning haydaladigan yer
ulushi bo'yicha taqsimlanadi. Ekin yetishmaydigan viloyatlar hisobga olinmaydi (masalan, Jizzaxda sholi).
Viloyatning **odatiy ekin maydoni** shu ulushlar yig'indisiga teng.

### 3.2. Maydon prognozi: nisbat bahosi va ishonchlilik vazni

E'lonlar barcha fermerlarni qamramaydi. Shuning uchun har bir viloyat bo'yicha:

```
qamrov      c = e'lon qilingan maydon / odatiy ekin maydoni
vazn        w = c / (c + k),   k = 0,03
baho        A = w · (e'lon qilingan ekin maydoni / c) + (1 − w) · bazaviy maydon
```

Bu **nisbat bahosi** (ratio estimator) va **ishonchlilik nazariyasi** (Bühlmann credibility)
uyg'unligi. Ma'lumot kam bo'lsa, prognoz o'tgan yilga yaqin qoladi. Qamrov oshgan sari e'lonlarga
ko'proq ishoniladi. Qamrov 3% bo'lganda ikkalasi teng vaznli, 20% da e'lonlar vazni ~87%.

Umumiy **ishonchlilik** ham shu formula bilan hisoblanadi: past (< 35%), o'rta, yuqori (≥ 70%).

### 3.3. Talab-taklif balansi

```
taklif  S = Σ viloyatlar (A · hosildorlik · viloyat koeffitsienti)
talab   D = max(ichki iste'mol + eksport, xaridorlar e'lon qilgan talab)
nisbat  r = S / D
```

| r | Holat |
|---|---|
| < 0,9 | 🟢 Taqchil: talab yuqori |
| 0,9–1,1 | 🟡 Muvozanat |
| 1,1–1,3 | 🟠 Ortiqcha |
| > 1,3 | 🔴 Kuchli ortiqcha: narx tushadi |

### 3.4. Narx prognozi

Talabning narx bo'yicha elastikligi ε dan foydalaniladi:

```
narx indeksi  P/P₀ = r^(−1/ε),  [quyi chegara, yuqori chegara] oralig'ida
```

Chegaralar eksport va import paritetini aks ettiradi. Narx juda tushsa, eksport ochiladi.
Juda oshsa, import kiradi. Tez buziladigan ekinlarda (pomidor, bodring) elastiklik past va
chegara keng. Paxta va bug'doyda narx asosan davlat yoki birja orqali belgilanadi va chegara tor.

### 3.5. Fermer iqtisodiyoti

Har bir ekin uchun 1 gektarga:

```
hosil    = hosildorlik · viloyat koeffitsienti · suv koeffitsienti
tushum   = hosil · kutilayotgan narx  (+ subsidiya, kafolatli xarid)
foyda    = tushum − xarajat           (+ imtiyozli kredit tejami)
```

**Suv koeffitsienti** ekinning suv talabi (1–4) va fermerning suv ta'minoti (yaxshi, o'rta,
kam) jadvalidan olinadi. Masalan, sholi suv kam bo'lgan yerda hosilning 80% ini yo'qotadi.

**Salbiy ssenariy.** Taklif kutilganidan 20% ko'p chiqsa (tez buziladigan ekinlarda 30%),
narx qancha tushadi va foyda qancha bo'ladi. **Ball** quyidagicha hisoblanadi:

```
ball = (1 − α) · kutilgan foyda + α · salbiy ssenariydagi foyda,   α = 0,35
```

Sug'urta dasturi bo'lsa, α kamayadi. Shu tufayli reyting «eng daromadli»ni emas,
**daromad va xavf muvozanati** eng yaxshisini ko'rsatadi (portfel nazariyasidagi kabi).

### 3.6. Portfel

Fermerning yeri 2–4 ekinga bo'linadi. Bitta ekin ulushi 50% dan oshmaydi. Ulushlar ball bo'yicha
taqsimlanadi. Bug'doy yoki arpa ekilgan bo'lsa, iyun–iyul oylari uchun takroriy ekin taklif qilinadi
(mosh, soya, makkajo'xori va hokazo; hosildorlik ~80%).

### 3.7. Qayta aloqa

Fermerlar tavsiyaga amal qilgan sari taqchil ekinlar maydoni oshadi va ortiqcha ekinlar maydoni
kamayadi. Balans har bir yangi e'londan keyin qayta hisoblanadi. Shu sababli tavsiya
**muvozanatni o'zi tiklaydi** va hammani bitta ekinga yo'naltirmaydi. Bu niyatlar so'rovnomasining
oddiy prognozdan asosiy ustunligi.

## 4. Maxfiylik va ishonch

- **Kamida 3 xo'jalik.** Ochiq statistikada viloyat × ekin katagida 3 tadan kam xo'jalik bo'lsa,
  maydon ko'rsatilmaydi. Shu tariqa alohida fermerning rejasi aniqlanmaydi.
- **Telefon raqami** xaridorga faqat fermer qiziqish bildirib, rozilik berganda ko'rsatiladi.
- **Kirish kaliti** serverda faqat SHA-256 xeshi ko'rinishida saqlanadi. Ro'yxatdan o'tish uchun
  parol talab qilinmaydi: kalit qurilmada saqlanadi.
- **Hisobni o'chirish** barcha shaxsiy ma'lumotlarni serverdan o'chiradi.
- **Lokalizatsiya.** Server O'zbekiston hududida joylashtirilishi kerak (shaxsga doir ma'lumotlar
  to'g'risidagi qonun).

## 5. Davlat bilan sheriklik

| Davlat qila oladi | Natija |
|---|---|
| E'lon qilishni subsidiya va imtiyozli kredit olishning **shartiga** aylantirish (IACS kabi) | Qamrov 60–90% gacha oshadi va prognoz aniqlashadi |
| Taqchil ekinlarga (soya, kungaboqar, kartoshka) **subsidiya** yoki **kafolatli xarid** e'lon qilish | Fermerlar tavsiyasi darhol o'zgaradi va taqchillik kamayadi |
| Ortiqcha ekinlar uchun **sug'urta** yoki saqlash infratuzilmasini (sovutgichli omborlar) qo'llab-quvvatlash | Narx qulashining zarari kamayadi |
| Bazaviy ko'rsatkichlarni rasmiy statistika bilan yangilab borish | Hisob-kitob ishonchliligi oshadi |
| Yig'ilgan statistikadan import/eksport kvotalari va zaxiralarni rejalashtirishda foydalanish | Bozor barqarorlashadi |

## 6. Rivojlantirish yo'nalishlari

1. **OneID** orqali kirish va **SMS tasdiqlash** (soxta e'lonlarga qarshi).
2. **Kadastr** bilan bog'lash: e'lon qilingan maydonni yer uchastkasi bilan tekshirish.
3. **Sun'iy yo'ldosh** (Sentinel-2) tasvirlari bilan mavsum davomida haqiqiy ekilgan ekinni aniqlash
   va e'lonlar aniqligini baholash.
4. **Tovar-xom ashyo birjasi** (UzEx) va dehqon bozorlari narxlarini avtomatik olish.
5. Smartfoni yo'q dehqonlar uchun **SMS/USSD** va mahalla orqali e'lon qilish.
6. Mavsum oxirida prognozni haqiqiy natija bilan solishtirib, koeffitsientlarni (k, ε, α) kalibrlash.
