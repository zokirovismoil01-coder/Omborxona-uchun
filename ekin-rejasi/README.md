# 🌱 Ekin rejasi

Fermer va dehqon xo'jaliklari mavsum oldidan **nima ekmoqchi ekanini** ilova orqali e'lon qiladi.
Barcha e'lonlar respublika bo'yicha yig'iladi, talab bilan solishtiriladi va har bir xo'jalikka
**«bu yil nima ekish ma'qul»** tavsiyasi beriladi. Bir ekinga hamma yopirilib, narx qulashining
(piyoz, sarimsoq, pomidor yillari) oldi olinadi. Taqchil ekinlar oldindan ko'rinadi.

Usul jahon tajribasiga tayanadi: AQShning *Prospective Plantings* so'rovnomasi va WASDE
balanslari, Yevropa Ittifoqining yagona ariza (IACS) tizimi, kontrakt fermerchilik.
Batafsil: [docs/METODOLOGIYA.md](docs/METODOLOGIYA.md).

## Kimlar uchun

| Rol | Nima qiladi |
|---|---|
| 👨‍🌾 **Fermer / dehqon** | Yer maydoni, hudud va suv ta'minotini kiritadi. Ekinlar reytingi, kutilayotgan foyda, xavf darajasi va 2–4 ekinli tavsiya taqsimotini oladi. O'z rejasini e'lon qiladi (statistikaga qo'shiladi). Xaridorlarning oldindan buyurtmalariga qiziqish bildiradi. |
| 🏭 **Xaridor / qayta ishlovchi** (konserva zavodi, eksportyor, klaster) | Ekishdan oldin xom ashyo talabini e'lon qiladi: ekin, hajm, narx, muddat. Qiziqqan fermerlar ro'yxatini (rozilik bergan bo'lsa telefoni bilan) ko'radi. Talab respublika balansiga qo'shiladi. |
| 🏛 **Davlat** (vazirlik, hokimlik) | Hudud va ekinlar bo'yicha panel, qamrov va ishonchlilik. Subsidiya, kafolatli xarid, imtiyozli kredit va sug'urta dasturlarini e'lon qiladi; ular fermerlar tavsiyasiga darhol ta'sir qiladi. Bazaviy ko'rsatkichlarni (hosildorlik, narx, talab) tahrirlaydi. CSV hisobot oladi. |

## Imkoniyatlar

- **Talab-taklif balansi.** Har bir ekin bo'yicha kutilayotgan maydon, hosil, talab va nisbat. Holatlar: 🟢 taqchil, 🟡 muvozanat, 🟠 ortiqcha, 🔴 narx tushadi.
- **Narx prognozi.** Talab elastikligi orqali, eksport/import pariteti chegarasida.
- **Shaxsiy tavsiya.** Hudud hosildorligi, suv ta'minoti, davlat dasturlari va salbiy ssenariy (taklif +20%) hisobga olinadi. Xavf darajasi alohida ko'rsatiladi.
- **Portfel.** Yerni 2–4 ekinga bo'lish taklifi (bir ekin ulushi ≤ 50%), bug'doy va arpadan keyin takroriy ekin.
- **Kontrakt fermerchilik.** Xaridor talablari va fermerlar qiziqishi bir joyda.
- **Maxfiylik.** Hudud × ekin katagida 3 tadan kam xo'jalik bo'lsa, raqam ko'rsatilmaydi. Telefon faqat fermer roziligi bilan beriladi.
- **Internetsiz ishlash.** Reja qurilmada saqlanadi va aloqa tiklanganda yuboriladi.
- **Lotin / kirill** yozuvi (bir tugma bilan).

## Tuzilishi

```
ekin-rejasi/
├── web/            Ilova (HTML/CSS/JS, yig'ishsiz). Brauzerda ham, Android ichida ham ishlaydi
│   └── js/
│       ├── data.js     Ekinlar (18), viloyatlar (13), bazaviy ko'rsatkichlar
│       ├── engine.js   Hisob-kitob yadrosi: balans, narx, iqtisod, tavsiya, portfel
│       ├── demo.js     Namuna ma'lumotlar (server ulanmaganda)
│       ├── translit.js Lotin → kirill
│       └── app.js      Interfeys
├── server/server.js Markaziy server (Node.js 22, SQLite, tashqi kutubxonasiz)
├── android/        Android ilova (WebView qobig'i)
├── tests/          Yadro va server testlari
└── docs/           Metodologiya
```

## Ishga tushirish

### 1. Sinab ko'rish (kompyuterda)

Node.js 22.5 yoki yangisi kerak.

```bash
cd ekin-rejasi
npm test                 # 24 ta test
DEMO=1 GOV_CODE=sinov npm start
# brauzerda: http://localhost:8080
```

`DEMO=1` bo'lsa, haqiqiy e'lonlarga namuna ma'lumotlar qo'shib ko'rsatiladi (taqdimot uchun).
Haqiqiy ishga tushirishda `DEMO` ni o'rnatmang.

### 2. Serverni internetga chiqarish (VPS)

Domen (masalan `ekin.example.uz`) server IP manziliga yo'naltirilgan bo'lsin.

```bash
cd ekin-rejasi
GOV_CODE='uzun-maxfiy-kod' DOMAIN=ekin.example.uz docker compose up -d
```

Caddy https sertifikatini avtomatik oladi. Ma'lumotlar `ekin-data` Docker hajmida saqlanadi.
Zaxira nusxa olish: `docker compose exec app cp /data/ekin.db /data/zaxira-$(date +%F).db`.

| O'zgaruvchi | Ma'nosi |
|---|---|
| `GOV_CODE` | «Davlat» roli bilan ro'yxatdan o'tish kodi. Faqat mas'ul xodimlarga beriladi |
| `DEMO=1` | Namuna ma'lumotlarni qo'shib ko'rsatish |
| `TRUST_PROXY=1` | Teskari proksi ortida mijoz IP manzilini to'g'ri aniqlash |
| `PORT`, `DB_PATH` | Port (8080) va SQLite fayli |

> **Ma'lumotlarni lokalizatsiya qilish.** «Shaxsga doir ma'lumotlar to'g'risida»gi qonunga ko'ra
> O'zbekiston fuqarolarining shaxsiy ma'lumotlari O'zbekiston hududidagi serverlarda saqlanishi kerak.
> Serverni mahalliy data-markazda joylashtiring.

### 3. Android ilova (APK)

APK GitHub Actions orqali avtomatik yig'iladi (`.github/workflows/ekin-rejasi-apk.yml`) va
**Releases** bo'limiga `ekin-v1.0.N` nomi bilan joylanadi.

- Ilovani serverga ulash: repozitoriyada **Settings → Secrets and variables → Actions → Variables**
  bo'limida `EKIN_SERVER_URL` = `https://ekin.example.uz` qo'shing va yig'ishni qayta ishga tushiring.
  Server manzilini ilova ichida ham («Profil → Server manzili») o'zgartirish mumkin.
- Play Market uchun maxfiy imzo kaliti: `EKIN_KEYSTORE_BASE64`, `EKIN_KEYSTORE_PASSWORD`,
  `EKIN_KEY_ALIAS`, `EKIN_KEY_PASSWORD` sirlarini qo'shing. Ular bo'lmasa, repozitoriyadagi
  sinov kaliti (`android/app/ekin-release.jks`) ishlatiladi. Bu kalit hammaga ochiq, shuning uchun
  faqat sinov uchun yaroqli.

Server ulanmagan APK **namuna (demo) rejimida** ishlaydi: barcha imkoniyatlar ko'rinadi,
lekin statistika haqiqiy emas.

## Muhim eslatma

Bazaviy ko'rsatkichlar (`web/js/data.js`: maydon, hosildorlik, narx, talab) ochiq manbalar asosidagi
**taxminiy** qiymatlar. Ishga tushirishdan oldin ularni Statistika agentligi va Qishloq xo'jaligi
vazirligi ma'lumotlari bilan yangilash kerak. Buni «Davlat» rolidagi «Parametrlar» bo'limida
kod yozmasdan qilish mumkin.
