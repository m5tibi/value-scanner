# Mondom a Tutit! · Value – projektösszefoglaló és terv

_Állapot: 2026. november 18. · Tulajdonos: Varga Tibor (Tibi, @m5tibi) · Nyelv: magyar_

## 1. A cél

A **mondomatutit.hu** átalakítása: a régi meccs előtti tippek helyett **Pinnacle-alapú value-tippeket** árul,
egy Telegram-csatornán, **automatikus (Stripe) előfizetéssel**.

- Csak tippeket adunk. **Irodát nem ajánlunk**: hogy hol fogad, az előfizető dolga (pl. a legális vegas.hu is jó).
- A régi mondomatutit.hu-tagok a 90perc.hu-ra kerültek át. A mondomatutit.hu neve és domainje az új value-szolgáltatásé lesz.
- A 90perc.hu (repo: `m5tibi/vip-value-tipster`) **külön termék** marad: foci-tippek, Pro csomag 14 990 Ft/hó, Stripe.

## 2. Ami már működik (repo: `m5tibi/value-scanner`)

### Szolgáltatások a Renderen (auto-deploy a GitHub `main` ágról)
| Szolgáltatás | Típus | Parancs | Feladat |
|---|---|---|---|
| `value-scanner` | Cron (10 percenként) | `node src/index.js --tick` | Szkennelés, eredmény-elszámolás, napi riportok |
| `sportfolio-figyelo` | Background Worker | `node src/sportfolio/listener.js` | Telegram userbot: Sportfolio-csatornák figyelése (**csak privát használatra**) |

Adatbázis: **Supabase Postgres** (`DATABASE_URL`); a séma a `sql/schema.sql` fájlban van, és indításkor fut le (idempotens migrációk).

### A value-logika röviden
- **Adatforrás:** The Odds API (20 ezres csomag, $30/hó, minden hónap 1-jén nullázódik, UTC). Ugyanezt a keretet a VIP Value Tipster is használja (~175 kredit/nap).
- **Éles ár (sharp):** Pinnacle. **Lágy irodák (soft):** `onexbet, marathonbet, betsson, nordicbet, unibet_se, williamhill, sport888, coolbet, tipico_de`.
- **Reálérték:** a Pinnacle-oddsból vig nélkül (power de-vig). Jelzés akkor megy ki, ha az előny ≥ `MIN_EDGE` (2%). Ha egy csoportban mindkét oldal átmegy a küszöbön, a jelzést elvetjük (`mindket_oldal`). A 2-utas és a 3-utas h2h külön csoport (`h2h` / `h2h@3`).
- **Tét:** negyed Kelly, 0,25 egységre kerekítve. A nyilvános csatornában **legfeljebb 1 egység**, alsóbb osztályban és kupában fél tét.
- **Kreditbeosztás:** `DAILY_CREDIT_BUDGET=auto` (a megmaradt havi keretből naponta számolja, `src/budget.js`; a VIP Value Tipster fogyasztását méri), `MIN_QUOTA_REMAINING=1500`, a fel nem használt keret átvihető (`scan_carry`).
- **Ligaválasztás:** `SPORTS=auto`, hetente felmérjük a ligákat, és az utolsó 21 nap uniója alapján választunk (`src/discover.js`).
- **Piacok:** a dashboardon `MARKETS=h2h,spreads`.
- **Széles lefedés (2026-12-27):** `WIDE_SPORTS` (alap: `WIDE_LEAGUES` a `src/config.js`-ben – Championship, League One/Two, a top ligák második vonala, portugál, skót, dán, svéd, lengyel, török, görög élvonal, J1, K League 1, brazil, argentin) mindig a ligalistán van, a feltérképezés pedig 35 ligát választ (`DISCOVER_TOP`, korábban 25). A napi kreditkeret nem nő, a körforgás osztja el; meccs nélküli liga lekérése ingyenes. Cél: a reggeli 90perc-jelöltek (digest) a TMP teljes kínálatának nagyobb részét lefedjék. Kikapcsolás: `WIDE_SPORTS=` (üres).
- **Gólgazdag ligák (2026-11-20):** `PINNED_SPORTS` (alap: `GOAL_LEAGUES` a `src/config.js`-ben – A-League, Eredivisie, Bundesliga, belga, svájci, osztrák, norvég élvonal, MLS) mindig a ligalistán van; `GOAL_SPORTS`-ban a `totals` piacot is kérjük; `ALT_TOTALS_SPORTS`-ban meccsenként az `alternate_totals` vonalakat is (pl. 5,5 felett = „6+ gól”), körönként max. `ALT_TOTALS_MAX_EVENTS` (3) meccs, meccsenként legfeljebb `ALT_TOTALS_EVERY_MIN` (240) percenként, 1 kredit/meccs. Az alternatív vonalak a `totals` piacba olvadnak (`mergeAltTotals`), így az elszámolás és a szöveg változatlan. Nyitott kérdés: a Pinnacle ad-e `alternate_totals`-t az Odds API-n – a privát log „Alternatív gólvonalak: … kredit” sora és a jelzések mutatják meg.
- **TippmixPro-forrás (2026-11-23):** focinál a szkenner a TippmixPro oddsait is lekéri (`src/tippmix/`, WAMP-websocket, vendégként, ingyenes), és a Pinnacle-reálértékhez méri. Az ilyen jelzések `source='tmp'`, a nyilvános posztban „🇭🇺 Ez az odds magyar irodánál is elérhető”. A külföldi irodás tippek is maradnak. `TMP_ENABLED=0` kikapcsolja.
- **Jégkorong a TMP-n és bővebb riport (2026-12-27):** a TMP-feed a jégkorongot is párosítja (NHL/AHL → USA, Liiga/Mestis → Finnország; sportId `TMP_HOCKEY_ID`, alap 6). Csak a hosszabbítást is tartalmazó periódusú TMP-piacot veszi át (a TMP-n „Teljes esemény”; gólszám: „Pontszám”/„gólszám” piacnév) (győztes, gólszám, ázsiai hendikep), mert a Pinnacle-é is ilyen; a 60 perces 1X2/gólszám/hendikep kimarad. A jégkorong-gólszám és -hendikep `*` kizárása (`SOFT_EXCLUDE`) ezért a TMP-re nem vonatkozik. Ellenőrzés a Render Shellben: `node src/tippmix/probe.js hoki` (kiírja a piacneveket és periódusokat; ha a sportId vagy a piacnév más, itt látszik). A reggeli riportban új rész: kosár és jégkorong ligánként × piac × forrás (TMP/külföldi), ROI-val és CLV-vel – ez a januári papíros próba mérése. A reggeli 90perc-jelöltek közé bekerül a focis hendikep is: ázsiai vonal +5%-os, a 0-s vonal (DNB) sima single küszöbbel; nem focis hendikep továbbra sem.
- **Minőségmérés:** a fő mutató a **CLV** (a Pinnacle-záróárhoz képest); a papíros ROI ennél kevésbé fontos.

### Telegram
- **Privát csatorna** (`TELEGRAM_CHAT_ID`): minden jelzés, plusz reggel 9-kor papíros riport és szkennelési diagnosztika.
- **Reggeli 90perc-jelöltek** (2026-12-12, privát csatorna, `DIGEST_AT`, alap 05:45): az aznapi jelzések közül azok, amelyek a 90perc.hu VIP-szabályainak is megfelelnek (odds ≥ 1,50; nincs hendikep, döntetlen, Under; előny ≥ +3%, Over és 1,50–1,69 / 2,10–2,50 oddsnál +5%), és TMP-n vagy `DIGEST_BOOKS` irodánál (alap: onexbet, a 22bet/SpinBetter megfelelője) jöttek. A hajnali szűrővel együtt ez a VIP-tippek fő forrása (`src/digest.js`). Kikapcsolás: `DIGEST_ENABLED=0`.
- **Privát lóverseny-lista** (2026-12-12, `RACING_AT`, alap 10:30, 13:30 és 16:30, csak ha van `ODDSRELAY_API_KEY`): a következő `RACING_WINDOW_H` (8) óra brit/ír futamaiból (5–30 futó, `RACING_MIN_FIELD`/`RACING_MAX_FIELD`; a lovak legalább felénél legyen tőzsdei ár, `RACING_MIN_EXCHANGE`) a 4–20 közötti oddsú lovak, győztes és Top 3 minimummal (fair + `RACING_MARGIN`, 5%). A fair győzelmi esély a tőzsdei győztes-árakból jön (árrés nélkül), a Top 3 Harville-modellel (`src/racing/digest.js`). Egy futás 250 OddsRelay-token (a próbaidő 50 000 token / 14 nap). A Betlabel a Top 3-at csak a futam napján teszi ki. **Betlabel-szűrő** (2026-12-13, `RACING_BL_FILTER`, alap be): a Betlabel a Top 3-at fix képlettel árazza (Top 3 ≈ 1 + (győztes − 1) / 5,5, `RACING_BL_RATIO`), a győztes ára pedig nagyjából a legjobb brit irodáé; a lista csak azokat a lovakat mutatja, ahol ez a becsült ár eléri a minimumot.
- **Tipstrr-tippek** (2026-12-12, csak privát): a figyelő (`sportfolio-figyelo`) a @TipstrrTipsBot üzeneteit is olvassa (`TIPSTRR_BOT`), és a `tipstrr_tips` táblába menti. Focitippnél azonnal küldi a Pinnacle-modell fair oddsát és minimumát a `match_previews` adatból (ha a meccs ott van). Ló-tippnél nyugtát küld, a győztes/Top 3 minimumot pedig a szkenner a futam előtti 6 órában adja meg (OddsRelay, legfeljebb `RACING_TIP_EVERY_MIN` (60) percenként egy lekérés). Kód: `src/tipstrr/`.
- **Lóverseny-elszámolás** (2026-12-12): a lista lovai és a Tipstrr-lovak a `racing_picks` táblába kerülnek (a legutóbbi lista minimumaival). `RACING_SETTLE_AT` (alap 22:45 és 09:15) időpontokban a PuntersEdge `/racing/results` (2 kredit, ingyenes kulcs: `PUNTERSEDGE_API_KEY`) alapján elszámol, és összesítőt küld: Top 3-arány, győztesek, profit a minimum oddson 1-1 egységgel (ha a modell pontos, hosszú távon kb. +5%). Ismeretlen eredményformátumnál egyszer elküldi a mezőneveket (`pe_results_diag`). Kód: `src/racing/results.js`.
- **Kézi eredmény** (2026-12-31): az Odds API néhány ligához nem ad eredményt (`/scores`): Mestis, Liiga, AHL, PWHL, NPB, KBO, tenisz, krikett stb. (`NO_SCORES_SPORTS`, előtaggal is). Ezekre nem kérünk eredményt. Ha egy nyilvános tipp a kezdés után `MANUAL_ALERT_HOURS` (3) órával sincs elszámolva, a privát csatornába egyszer szól („⚠️ Kézi eredmény kell”), a link: `ADMIN_RESULTS_URL` (alap `https://mondomatutit.hu/admin/value-eredmenyek`). Ott a végeredményt (hosszabbítással, büntetőkkel együtt) vagy az „elmaradt” jelölést kell megadni (`manual_home`, `manual_away`, `manual_void`); a szkenner a következő körben elszámolja, és kiküldi a „Lefutott tipp” üzenetet.
- **Nyilvános csatorna – „Mondom a Tutit! · Value”** (`PUBLIC_CHAT_ID`, `PUBLIC_BOT_TOKEN`). Jelenleg **csak teszt, egyedül Tibi látja**.
  - Szűrés: előny ≥ `PUBLIC_MIN_EDGE` (0.02), odds 1,50–5,00, meccsenként 1 tipp, folyamatos sorszám (#N, sosem ismétlődik).
  - Formátum: nincs irodanév; látszik az „Odds most · fair · előny”, a „✅ Csak akkor, ha az odds ≥ …” és a „💰 Tét”; a csapatnevek koppintásra másolhatók (`<code>`); a válogatottak neve magyarul (`src/names.js`); 18+ lábléc.
  - Ha az odds javul, követő jelzés megy (🔔).
  - Reggel 9-kor napi eredményposzt: a tegnapi tippek, majd a **csatorna saját** összesítője („eddigi tippjei … óta”, 30 nap után „utolsó 30 napja”).

### Eredmények (2026. nov. 17.)
- A rendszer összes jelzése, 30 nap: 78 elszámolt tipp, ROI +7,3%, **CLV +4,1%**, a tippek 75%-ánál pozitív CLV.
- A nyilvános csatorna nov. 12. óta: 34 tipp, +10,28 egység, CLV +3,2%. A ROI még nagyrészt szórás.

## 3. Teendők (prioritás szerint)

### A) Nyilvános indulás előkészítése
1. **A sorszám nullázása induláskor** (#1-től), és a tesztidőszak üzeneteinek törlése a csatornából. Ehhez kell egy egyszeri migráció vagy egy `PUBLIC_NO_OFFSET` változó. Az új összesítő csak az indulás utáni tippeket számolja (pl. egy `PUBLIC_SINCE` dátum alapján).
2. Egy „utólag elszámolva” sor a napi posztban azoknak a tippeknek, amelyek eredménye később érkezett (opcionális).
3. A csatorna leírása, logója és kitűzött üzenete: hogyan használd a tippeket, mi az egység, mi a CLV, felelős játék, 18+.

### B) Előfizetés (Stripe → Telegram-meghívó) – **ez a fő fejlesztés**
**Eldöntendő (Tibi):**
- Melyik kód és Stripe-fiók kezelje: a mondomatutit.hu meglévő FastAPI-repója (`m5tibi/foci-telegram-bot`), vagy egy új, kicsi szolgáltatás ebben a repóban?
- Ár és csomagok: havi, esetleg negyedéves; legyen-e próbaidő.

**Javasolt folyamat:**
1. A nyilvános csatornát **privát csatornává** alakítjuk. A jelenlegi `PUBLIC_*` csatorna lesz a fizetős.
2. A mondomatutit.hu-n egy Stripe Checkout (subscription) gomb van. Sikeres fizetés után a webhook (`checkout.session.completed`) a bottal létrehoz egy **egyszer használható meghívót**: `createChatInviteLink` `member_limit: 1` és lejárat beállítással. Ezt a vevő e-mailben és a köszönőoldalon kapja meg.
   - A kapcsolás alternatívája: a vevő a bot `/start <token>` parancsával köti össze a Stripe-ügyfelet a Telegram-felhasználójával. Ez megbízhatóbb, mert így tudjuk, kit kell kiléptetni.
3. Lemondáskor vagy sikertelen fizetéskor (`customer.subscription.deleted`, `invoice.payment_failed` a türelmi idő után) a tagot kiléptetjük: `banChatMember`, majd `unbanChatMember`, így később újra csatlakozhat.
4. Adatbázis-tábla: `subscribers` (stripe_customer_id, subscription_id, telegram_user_id, status, current_period_end).
5. Napi egyeztetés (cron): a Stripe-státuszt összevetjük a csatornatagokkal, és a lejártakat kiléptetjük.
6. A bot legyen a csatorna admina, „Invite users” és „Ban users” joggal.

### C) Statisztika-oldal a mondomatutit.hu-n
- A nyilvános tippek eredménysora, havi bontás, ROI, CLV, odds-sávok.
- Adatforrás: egy csak olvasható API vagy Supabase-nézet, amely **csak a lezárt nyilvános tippeket** mutatja. Függő tippet soha nem adunk ki.

### D) Később / feltételhez kötött
- A The Odds API **100 ezres csomagja ($59)**, ha a tippszám kevés vagy több liga kell.
- Fizetős adatforrás (pinnapi és/vagy OddsPapi, ~$136/hó) csak akkor, ha az előfizetők száma kitermeli. Az adatforrás-teszt eredménye: a pinnapi a jó Pinnacle-forrás, magyar irodát egyik szolgáltatás sem ad. A teszt `PROBE=1`-gyel kapcsolható vissza.
- Blogabet-profil a **90perc.hu VIP single tippjeivel** kirakatként. Ez nem ennek a repónak a része. Kézi feladás, robotos feladás nem lesz, mert a Blogabet letilthatja érte a fiókot.

## 4. Kötelező szabályok (nem alkudható)
- **A Sportfolio-tartalom soha nem kerül nyilvánosságra.** A nyilvános és a fizetős csatorna csak a szkenner **saját** jelzéseit kapja.
- **A `.env` és a `node_modules` soha nem kerül a GitHubra** (a repo nyilvános). A kulcsok a Render Environment beállításaiba mennek, chatbe nem.
- Ugyanaz a `TG_SESSION` nem futhat két helyen egyszerre (PC és Render).
- Ne legyen `.github` workflow, ami szkennel: ez duplán fogyasztaná az Odds API keretét.
- Minden módosítás előtt `git fetch && git rebase origin/main`, mert több munkamenet is pushol a repóba.
- Push előtt minden tesztnek zöldnek kell lennie: `npm test` (jelenleg 87 teszt).
- A felhasználói szövegek magyarul legyenek, tizedesvesszővel. Irodanév ne kerüljön nyilvános posztba.

## 5. Hasznos fájlok
- `src/index.js`: tick, szkennelés, nyilvános folyamat, napi posztok
- `src/public.js`: a nyilvános formátumok (jelzés, napi eredmény, tét)
- `src/scanner.js`, `src/markets.js`, `src/devig.js`: a value-matek
- `src/db.js`, `sql/schema.sql`: adatbázis
- `src/discover.js`: ligafelmérés
- `src/telegram.js`: üzenetküldés újrapróbálással
- `src/sportfolio/*`: a privát figyelő (OddsHub-parser, megerősítés)
- `render.yaml`, `.env.example`: konfiguráció

- **Muse eredeti vs. végleges portfólió (2026-12-29-től január végéig):** `docs/muse-vs-vegleges.csv`. Naponta minden tipp egy sor: `muse` = csak a Muse eredeti portfóliójában volt, `vegleges` = csak a javított (kiadott) portfólióban, `mindketto` = mindkettőben. Profit egységben (a tét szerint). 2027-02-01-én ütemezett feladat értékeli: profit, ROI, találati arány változatonként, és hol tértünk el.
