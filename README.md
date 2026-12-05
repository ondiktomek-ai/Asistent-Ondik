# 🏙️ OndiVerse

Osobní AI asistent jako 3D městečko robotů-agentů. Každý agent má vlastní **box**, ve kterém
bydlí (postel, noční stolek) i pracuje (pracoviště podle zaměření). Boxy stojí v kruhu kolem
**radnice**, sídla CEO Ondřeje Tomka. Na radnici sedí i hlavní asistent **Ondik**, který si s tebou
povídá přes Claude – a je to **Jarvis**: nahlas ti přednese hlášení a mluví s tebou hlasem
(časem ti bude umět i zavolat).

Ovládání: tažením otáčíš, kolečkem (na telefonu dvěma prsty) přibližuješ, kliknutím na box
nebo radnici se kamera přiblíží a otevře detail. V noci jdou roboti k posteli.

## Instalace na jedno kliknutí

### Windows
1. Stáhni projekt jako ZIP (na GitHubu **Code → Download ZIP**) a **rozbal ho** (pravé tlačítko →
   *Extrahovat vše…*) někam, kde zůstane – třeba do *Dokumentů*. Nespouštěj ho přímo ze ZIPu.
2. V rozbalené složce dvakrát klikni na **`Nainstalovat-Windows.bat`**.
   Instalace:
   - zkontroluje Node.js a když chybí, nabídne jeho instalaci,
   - stáhne knihovny a sestaví městečko,
   - zeptá se na **Claude API klíč** a heslo (heslo jen pro přístup z telefonu),
   - když máš víc monitorů, zeptá se, **na kterém** má městečko běžet a jestli přes celou obrazovku,
   - vytvoří na ploše ikonu **OndiVerse**.
3. Hotovo – od teď stačí **dvojklik na ikonu na ploše**.

Ikona spustí server (minimalizované okno *OndiVerse – server* na liště – jeho zavřením
městečko vypneš) a otevře městečko jako samostatné okno bez lišty prohlížeče (Chrome nebo Edge).
Pokud se instalace zeptá na „neznámého vydavatele“, zvol *Další informace → Přesto spustit*.

### Mac
1. Stáhni ZIP z GitHubu a rozbal ho (třeba do *Dokumentů*).
2. Na **`Nainstalovat-Mac.command`** klikni **pravým tlačítkem → Otevřít** (poprvé to macOS jinak nedovolí).
3. Na ploše se objeví aplikace **OndiVerse**. Server poběží na pozadí do vypnutí počítače;
   ručně ho vypneš příkazem `scripts/zastavit.sh`.

### Druhý monitor a celá obrazovka
- Monitor a celou obrazovku nastavíš v souboru `.env` (`OKNO_POZICE=x,y`, `OKNO_CELA_OBRAZOVKA=ano`)
  – na Windows je za tebe vyplní instalace.
- V městečku je vpravo nahoře tlačítko **⛶** pro celou obrazovku; v okně funguje i **F11**.
- Okno si jinak pamatuje, kde jsi ho naposledy nechal.

### Aktualizace
Stáhni nový ZIP, rozbal ho **přes původní složku** (nastavení `.env` a historie chatu v `data/`
zůstanou) a klikni na ikonu na ploše. Ikona sama pozná novou verzi: doinstaluje knihovny,
sestaví ji (okno serveru bude chvíli vidět) a restartuje běžící server.
Když se instalace po rozbalení ptá znovu na API klíč, rozbalil jsi ZIP do jiné složky.

### Ruční spuštění (pro pokročilé)
```bash
npm install
cp .env.example .env   # doplň ANTHROPIC_API_KEY
npm start              # http://localhost:8787
```

## Přístup z telefonu (Tailscale)

Nejjednodušší a bezpečný způsob, jak se z mobilu dostat ke kanceláři na počítači – odkudkoli,
bez otevírání portů na routeru:

1. Nainstaluj **Tailscale** na počítač (<https://tailscale.com/download>) a do telefonu (App Store / Google Play)
   a na obou se přihlas stejným účtem.
2. V `.env` musí být vyplněné `OFFICE_PASSWORD` (jinak server poslouchá jen lokálně).
   Na Windows při prvním spuštění povol přístup ve firewallu.
3. V telefonu otevři `http://NAZEV-POCITACE:8787` – název počítače najdeš v aplikaci Tailscale.
4. Zadej heslo a v prohlížeči zvol **Přidat na plochu**. Kancelář se pak otevírá jako aplikace.

Telefon se ke kanceláři dostane, jen když počítač běží a `npm start` je spuštěné.

## Vývoj

```bash
npm run dev:server   # API server s automatickým restartem (port 8787)
npm run dev          # kancelář s hot-reloadem na http://localhost:5173
```

### Testy

```bash
npm test             # automatické testy (asi 10 s), bez internetu a bez útraty
```

Testy jsou ve složce `tests/` a používají vestavěný `node:test` (žádná knihovna navíc). Každý soubor
běží s vlastní dočasnou složkou dat (`DATA_DIR`) – skutečná `data/` se nikdy nečtou ani nemění.
Claude API, Gmail, Telegram ani nic jiného na internetu se nevolá: síť je podvržená (`globalThis.fetch`,
DNS), schránka Gmail nahrazená falešnou a hodiny falešné (`mock.timers`).

Co hlídají:
- **Kasa** – zůstatky a součty za měsíc, srovnání zůstatku, zaplacená faktura vydaná/přijatá → příjem/výdaj
  na správném účtu (a zpět na „čeká“ ho odebere), hlídání splatnosti (po splatnosti / dnes / brzy),
  párování kontaktů podle IČO a názvu bez diakritiky, duplicitní faktury, faktury ke kontrole.
- **Pošťák** – odpověď (Re:, In-Reply-To, citace) a upomínka s fakturou v příloze, přečtené zpět
  přes mailparser i s češtinou; poznání faktur v poště; třídění bez AI (kategorie Gmailu, ruční pravidla).
- **Upozornění** – první běh bez záplavy, každá věc jednou, opakované připomínky faktur po splatnosti,
  tiché hodiny a ranní shrnutí (Telegram podvržený).
- **Přístup** – kdo smí ze sítě (domácí síť, Tailscale, ne internet) a blokace po 8 špatných heslech.
- **Obnova po výpadku** – opakování za 1, 5 a 15 min, restart služby až po 3 opakováních, bez internetu nic.

Kontrola typů: `npx tsc -p . --noEmit` (zahrnuje i testy).

## 🎬 Prohlídka městečka

Tlačítko **🎬 Prohlídka** na horní liště (vedle Jarvise) spustí filmovou prohlídku: Jarvis vás
provede celým OndiVerse – 17 zastavení od radnice přes všechny agenty, život robotů, náměstí,
kašnu a park až po ovládání. Kamera ke každému místu přeletí a pomalu krouží, Jarvis to nahlas
okomentuje (stejným hlasem jako v hlášení) a v kartě dole se rozsvěcují vyslovená slova. Cestou
živé ukázky: roboti zamávají a řeknou něco se skutečnými daty, kašna splní přání, připlavou kachny,
u výkladu ovládání se rozzáří tlačítka na liště a na konci je oslava.
Ovládání: ⏮ ⏸ ⏭ (nebo ← mezerník →), tečky = skok na zastavení, 🔊/🔇 = Jarvisův hlas, Esc = konec.
Během prohlídky zmizí boční panely, ať je vidět celé městečko. Kód: `src/components/Tour.tsx`.

## Život v městečku

Roboti si v městečku žijí vlastní životy. Každý má **potřeby** – energii, jídlo, společnost
a zábavu – které během dne klesají, a podle nich, denní doby a své povahy si vybírá, co dělat:

- **pracuje** v boxu (u stolu ťuká do klávesnice), ráno si zajde **na kafe**, v poledne do pekárny
  nebo pro ovoce (☕ 🥐 🍎 🍦), v zimě si občas dá horký čaj,
- **navštěvuje kamarády**, sedá si na **lavičky** (Lexa a Archivář si čtou knížku), chodí na
  **procházky parkem**, **krmí kachny** u rybníka, Kasa ráda kouká na **burzovní tabuli**,
- večer se schází **u kašny** – v adventu u **vánočního stromu** se světýlky a dárky,
- v noci si **lehnou do postele** (Ondik usne v křesle na radnici), Bit je noční pták a ještě
  obejde městečko s **baterkou**; ráno vstávají s „Dobré ráno!“.
- Když se dva potkají, zastaví se a pozdraví. **Kamarádství** roste a pamatuje se (i po restartu);
  nejlepší kamarády ukáže jmenovka a přehled vpravo („Kasa a Lexa jsou teď nejlepší kamarádi ❤️“).
- **Počasí je skutečné** (Lipník): v dešti chodí ven méně a s **deštníkem**, sněží, v mrazu
  zamrzne rybník (kachny bruslí). **Slunce putuje** podle skutečného času – v prosinci je
  tma už v půl páté, v létě dlouhé večery; zlatá hodinka, hvězdy, měsíc, mraky, ptáci, v létě světlušky.
- Roční období: na jaře kvetou stromy, v létě je vše zelené, na podzim barevné, v zimě holé.

**Co jde v městečku rozkliknout**
- **robot** – zamává a řekne něco užitečného se skutečnými daty („Šéfe, Štandera dluží…“,
  „V 15:00 máte…“, „Slyšeli jste? …“); po najetí myší jmenovka s náladou a tím, co dělá.
  Když je vybraný robot venku, **kamera ho sleduje**.
- **stánek** – objednávka pro šéfa: nejbližší volný robot to koupí a **donese ti na stůl na radnici**,
- **kašna / vánoční strom** – přání (jiskry, roboti kolem se rozzáří),
- **rybník** – kachny připlavou ke břehu,
- **⋯ → 🎉 Uspořádat oslavu** – všichni se sejdou u kašny/stromu, tančí, lampiony a konfety;
  **🏛️ Svolat poradu** – porada na radnici.

Tažení kamerou se už nepočítá jako kliknutí (dřív omylem otevíralo boxy).

**Výkon:** statické vybavení boxů se po načtení sloučí do pár tvarů, lampy a stromy se kreslí jako
instance, drobnosti nevrhají stín a stíny se přepočítávají každý třetí snímek – z ~3 250 vykreslení
na snímek je ~760. Na slabším počítači se navíc samo sníží rozlišení.

Logika je v `src/world3d/sim.ts` (potřeby, rozhodování, cesty – testy v `tests/mestecko.test.ts`),
vykreslení robotů v `TownLife.tsx` a `Robot3D.tsx`, krajina `Nature.tsx`, náměstí `Plaza.tsx`,
obloha `Sky.tsx`, slunce a počasí `nebe.ts`, geometrie `town.ts`.
Pro ladění: `?ladeni&rychlost=5` zrychlí čas, `?ladeni&hodina=14` ukáže jinou denní dobu.

## Jarvis – mluvené hlášení a hlasový rozhovor

- Tlačítko **Jarvis** nahoře otevře Jarvise přes celou obrazovku. Jarvis sesbírá podklady
  (čas, počasí v Lipníku, zprávy ze světa, Česka a okolí, kalendář, upozornění od Bita)
  a nahlas přednese krátké hlášení: *„Dobrý večer, pane, je 22:58 a venku je jeden stupeň…“*.
  Hlášení jde po částech (úvod, počasí, svět, Česko, region, program, otázka) – vlevo se
  objevují kartičky se zprávami a programem, dole titulky, kde se rozsvěcí vyslovená slova.
- Na konci se zeptá, jestli se do něčeho pustíte, a **poslouchá** – odpovíš hlasem
  (nebo napíšeš). Mluvíš s Ondikem, takže umí zapojit kolegy (kalendář, rešerše, plakátky),
  rozhovor pokračuje, dokud nepřestaneš mluvit. Mezerník = mluvit, Esc = zavřít.
- Hlas i rozpoznávání řeči obstarává prohlížeč (zdarma, bez klíče). Nejlepší české hlasy
  má **Microsoft Edge** (Antonín, Vlasta), proto spouštěč otevírá městečko v Edge
  (Chrome: do `.env` dej `PROHLIZEC=chrome`). Hlas a rychlost se mění ozubeným kolečkem.
- Rozpoznávání řeči posílá zvuk z mikrofonu Microsoftu (Edge) nebo Googlu (Chrome).
  Na telefonu mikrofon funguje jen přes zabezpečenou adresu (https, např. Tailscale) –
  přes běžnou adresu v síti se dá Jarvisovi psát a mluví nahlas.
- **Holografický HUD:** uprostřed jádro jako z Iron Mana – otáčející se 3D koule z částic, která se
  při řeči vlní podle hlasu, prstence reaktoru se segmenty a stupnicí, spektrum hlasu, při přemýšlení
  radarový sken a komety, při poslouchání vlny od středu; změna stavu vyšle rázovou vlnu. Kolem
  panely se živými údaji (čas, počasí v Lipníku, další schůzka a pošta, zůstatek, upozornění Kasy
  a burza), rotující nápis po obvodu, rohové rámečky, šestiúhelníková mřížka a jemná paralaxa za
  myší. Při otevření se jádro „sestaví“ a proběhne kontrola systémů (jádro, hlas, počasí, kalendář,
  pošta, Bit).
- **Vysílání jako ve zprávách:** během hlášení je Jarvis vlevo jako moderátor a na velké
  obrazovce se animuje každá část – hodiny, počasí s grafem na 12 hodin, přilétající titulky
  (zvýrazní se ta, o které právě mluví), časová osa programu. Mezi částmi přelétne nápis sekce,
  dole je titulková lišta a běžící pás se všemi zprávami.
- **Vypnutí hlasem:** „vypni se“, „to je vše“, „dobrou noc“… – Jarvis se rozloučí a vrátí tě na městečko.
  Jen „díky“ / „děkuju“ – Jarvis odpoví a přestane poslouchat, ale zůstane otevřený.
- **Plynulý rozhovor:** po odpovědi Jarvis zase poslouchá a chvilku ticha přečká (dvě kola),
  takže není potřeba pořád mačkat mezerník.
- **Skákání do řeči:** když Jarvis mluví a ty začneš mluvit, zmlkne a poslouchá (slova se neztratí).
  Svůj vlastní hlas z reproduktorů pozná a nebere ho jako přerušení. Vypíná se v ⚙
  („Jarvise jde přerušit hlasem“); na telefonu je ve výchozím stavu vypnuté.
- **Přirozený hlas:** neuronové hlasy (⭐ Antonín, Vlasta v Edge) mají v ⚙ hvězdičku. Když bez
  internetu nefungují, Jarvis sám přepne na místní hlas. Částky, procenta, stupně a zkratky čte
  slovy („33 740 Kč“ → „korun“, „−3 °C“ → „minus tři stupně“, „např.“ → „například“) a krátké
  věty spojuje, takže mluví plynuleji.
- **Ovládání městečka hlasem:** jednoduché věci Ondik/Jarvis udělá sám, bez předávání kolegům:
  „zapiš výdaj 250 Kč za oběd“, „kolik mám na účtu?“, „jaká předplatná mi tento týden strhnou?“,
  „přečti mi důležité maily“, „co mám zítra?“, „najdi nájemní smlouvu“, „najdi Štanderu“.
  Po zápisu zopakuje částku, kategorii a účet, ať poznáš chybu z diktování.
- **Ranní hlášení připravené dopředu:** šest minut před nastaveným časem si ho Jarvis napíše,
  takže v sedm začne mluvit hned (a řekne čas, kdy mluví, ne kdy psal). Tlačítko ⚡ dělá vždy nové.
- **Další části hlášení:** 🔁 platby a předplatná splatné do týdne, 📈 burza (ráno, nebo když se
  titul pohne o víc než 3 % – s grafy na obrazovce), 🗂️ dokumenty z Archiváře, kterým podle
  textu brzy končí platnost (pojištění, smlouvy, doklady; odhad z textu dokumentu).
- **Hudba na pozadí:** v nastavení Jarvise (⚙ → 🎸) nahraješ vlastní skladby (MP3, M4A…, do 25 MB
  každá, klidně víc najednou, nejvýš 40). Při každém hlášení zahraje jiná – **🔀 náhodně** (nikdy
  dvakrát po sobě stejná) nebo **🔁 popořadě**. Každou jde přehrát (▶) nebo smazat (🗑); co právě
  hraje, ukazuje ♪ nahoře. Hraje hned po kliknutí, zatímco se hlášení připravuje (koule pulzuje do
  rytmu), a pak po celé hlášení – pod hlasem ztlumená, mezi částmi se zesílí jako znělka, na konci
  dozní. Skladby zůstávají jen na tvém počítači (`data/jarvis-hudba/`) a kvůli velikosti se
  nezálohují. Dřívější jediná skladba se do seznamu přesunula sama.
- Hlášení píše Claude Opus 5.5 (`JARVIS_MODEL`), jedno stojí asi korunu. Oslovení se dá
  změnit v `.env`: `JARVIS_OSLOVENI=pane`.

## Výpadky a obnova

- Každý dotaz ven má časový limit: RSS, Open-Meteo a Google 15–20 s, GitHub 8 s, Claude API
  60 s na začátek odpovědi (dlouhé odpovědi neusekne) + 2 rychlá opakování.
- Když služba selže (zprávy, počasí, plakátky, Claude API, GitHub, Google), zkusí ji městečko
  samo znovu za **1, 5 a 15 minut** (pak každých 15 minut). Plakátek, který kvůli výpadku vyšel
  jen z titulků, dostane AI souhrn dodatečně. Počasí mezitím ukazuje poslední známá data.
- **Když nepomůže ani 3. opakování** a internet přitom funguje, městečko službu „restartuje“
  (zahodí stará spojení, Claude API dostane nového klienta) a zkusí ji za minutu. Když nepomůže
  ani to, restartuje se celý server – spouštěč ho za 3 s spustí znovu a okno městečka se samo
  připojí. Pojistky: restart serveru nejdřív 10 min po spuštění, nejvýš 1× za hodinu a 3× za den
  (záznam v `data/restarty.json`), jen při chybách spojení (ne při neplatném klíči, kreditu nebo
  chybě 500 na straně služby) a jen když server běží přes ikonu (`scripts/server-smycka.cmd`).
- **Bez internetu se nerestartuje nic** – městečko jen čeká a zkouší dál.
- **Po probuzení počítače ze spánku** (Wi-Fi se ve spánku vypíná) zahodí stará spojení a nefunkční
  služby zkusí hned, ne až za 15 minut.
- Bit (kontrola **Internet a služby**) rozliší výpadek internetu (DNS / firewall) od výpadku
  jedné služby a ukáže, co od kdy nefunguje a kdy je další pokus. U chyb se ukládá skutečná
  příčina (např. `ENOTFOUND` = DNS, `ETIMEDOUT` = vypršel čas, certifikát…), ne jen „fetch failed“.
- **Log:** varování a chyby se zapisují do `data/log.txt` (při 1 MB se starý přesune do `log.old.txt`).

## Vzhled a ovládání

- **Horní lišta** v jednom řádku: vlevo logo, uprostřed **dok agentů** (ikonky v barvě agenta;
  pulzuje = pracuje, odznak = něco čeká – 🔴 pošta k vyřízení, faktura po splatnosti…), vpravo 🔍, 🔔,
  Jarvis a **⋯** (porada, burza, celá obrazovka, den/noc).
- **3D štítky** nad boxy jsou jen ikonky – jméno se vysune při najetí myší nebo výběru.
- **Přehled vpravo** = karty bez nadpisů (malý štítek v rohu): Kasa, 📈 Burza, 📅 Dnes, stav a útrata
  jako „pilulky“, plakátky. Když agenti pracují, nahoře běží „živě“ kdo co dělá.
- **Telefon:** jedna lišta, dok agentů dole u palce, přehled tlačítkem 📊, plakátek sám nevyskakuje.
- **Rychlost:** Jarvis, plakátky a panely agentů se načtou až při otevření; server posílá soubory
  zkomprimované (Brotli/gzip) – hlavní soubor místo ~1,3 MB jen ~300 kB.

## 🔍 Hledání napříč městečkem

- Otevře se **Ctrl+K** (na Macu ⌘K, funguje i z rozepsaného pole), klávesou **/** (když zrovna
  nepíšeš jinde) nebo ikonou **🔍** v horní liště. Na telefonu přes celou obrazovku.
- Jeden dotaz prohledá najednou: ✉️ **e-maily** (Gmail, Centrum, škola – přes Pošťáka),
  💰 **Kasu** (faktury vydané i přijaté – číslo, VS, popis, protistrana; kontakty – jméno, IČO, DIČ,
  e-mail, telefon; pohyby na účtech), 📅 **kalendář** (Chronos, rok zpět i dopředu),
  💬 **chaty všech agentů**, 🧠 **společnou paměť**, 📚 **Lexiny plakátky** a 💡 **Bitovy nápady**.
- Diakritiku ani velká písmena psát nemusíš – „ucet“ najde „Účet“. Víc slov = musí tam být všechna.
- Výsledky jsou po skupinách s krátkým úryvkem (nalezené slovo zvýrazněné). **↑ ↓** vybírá,
  **Enter** otevře, **Esc** zavře. Kliknutí otevře správného agenta na správné záložce; e-mail se
  rovnou otevře u Pošťáka, plakátek u Lexy. U Kasy se otevře Kasa (konkrétní fakturu / kontakt
  zatím najdi v ní – částku a splatnost vidíš už ve výsledku).
- Nic nezdržuje: Kasa, chaty, paměť, plakátky a nápady se hledají hned; pošta a kalendář (ptají se
  venku) až od 3 písmen, zvlášť a s časovým limitem (pošta 9 s, kalendář 6 s). Když něco není
  propojené nebo neodpoví, ukáže se to jako štítek a ostatní výsledky jsou vidět stejně.
- **Poslední řádek** pošle napsaný text jako 💬 *úkol týmu* (Ondikovi) – proto „/“, které dřív
  skákalo do pole „Zadej úkol týmu“, teď otevírá hledání: napíšeš, a buď najdeš, nebo zadáš úkol.
- Server: `GET /api/hledat?q=…&zdroje=…` (`server/hledani.ts`, za heslem jako ostatní API);
  `zdroje` = `mistni` (vše kromě pošty a kalendáře), nebo čárkou `posta`, `kalendar`, `kasa`,
  `chaty`, `pamet`, `plakaty`, `napady`. Bez parametru prohledá vše.

## Burza – zlato, Amundi S&P 500, NVIDIA

- **Burzovní tabule** stojí na náměstí (LED panel natočený ke kameře), karta 📈 je v přehledu.
  Kliknutí = detail: cena, změna za den a za měsíc, graf za měsíc (najetím ukáže den a cenu),
  přepočet do Kč (zlato za gram) a tabulka.
- Zdroj: Yahoo Finance (veřejné rozhraní, bez účtu, zpoždění ~15 min), obnova po 10 minutách.
  Symboly: `GC=F` (zlato, futures COMEX), `500.PA` (Amundi S&P 500 UCITS ETF, EUR), `NVDA`.
  Jen přehled, ne investiční rada.

## Upozornění a Telegram

- **🔔 v horní liště** = centrum upozornění: e-maily k vyřízení (🔴), faktury po splatnosti / k zaplacení
  do 3 dnů / ke kontrole od Pošťáka, kalendář 15 min předem a chyby v městečku. Kliknutím otevřeš
  agenta, který to řeší. Každá věc přijde jen jednou (faktury po splatnosti znovu po týdnu / 3 dnech).
- **📱 Telegram:** v 🔔 → Telefon založíš bota u @BotFather, vložíš token a pošleš botovi párovací kód.
  Bot pak posílá upozornění do telefonu (s tlačítky Upomínka / Zaplaceno / Přečteno) a odpovídá jen
  tobě – co mu napíšeš, dostane Ondik a odpověď přijde zpátky. Příkaz `/stav` = krátký přehled.
  Token je uložený zašifrovaně (`data/telegram.json`). Zprávy jdou přes servery Telegramu.
- **⚙️ Nastavení:** které druhy upozornění posílat do telefonu, tiché hodiny (výchozí 22:00–7:00 –
  v noci nic, ráno jedno shrnutí).

## Zálohy

- Jednou denně (a minutu po spuštění, když je poslední záloha starší než den) se složka `data/`
  zabalí do `ondiverse-RRRR-MM-DD_HHMM.tar.gz`. Nechává se posledních 30 záloh.
- Kam: na disk do `Dokumenty\OndiVerse zálohy` (jiná složka: `ZALOHA_SLOZKA` v `.env`) **a na
  Google Disk** do složky „OndiVerse zálohy“ – přes stejné přihlášení ke Googlu jako kalendář a Gmail
  (oprávnění `drive.file`: městečko vidí jen soubory, které samo vytvořilo). Na Google Disk je potřeba
  jednou povolit Google Drive API v projektu Google Cloud a přihlásit se znovu (připomene Bit).
  **Nikdy školní/firemní OneDrive.** Bit hlídá, jestli záloha proběhla a jestli je v cloudu.
  Vypnutí: `ZALOHA=ne`.
- Přihlašovací údaje (tokeny Googlu a Microsoftu, heslo k Centru) se nezálohují – po obnově se jen
  znovu přihlásíš.
- **Obnova:** zavři okno serveru, rozbal zálohu do složky `data` (PowerShell ve složce městečka:
  `tar -xzf "cesta\k\ondiverse-….tar.gz" -C data`) a spusť městečko ikonou.

## Přístup a bezpečnost

- Městečko pustí jen tento počítač, domácí síť a Tailscale (adresy 100.x). Z veřejného internetu
  odpoví „jen z domácí sítě“. Vypnutí (nedoporučeno): `PRISTUP=vse`.
- Po 8 špatných heslech během 15 minut se daná adresa (telefon) na 15 minut zablokuje. Tento počítač
  se nezablokuje nikdy.
- Přes Wi-Fi jde komunikace bez šifrování (http) – na cizí Wi-Fi otevírej městečko přes Tailscale.

## Automatické aktualizace

- Městečko se **aktualizuje samo z GitHubu** – už není potřeba stahovat ZIP.
  Při každém spuštění ikonou se spouštěč podívá, jestli na GitHubu není novější verze;
  když ano, stáhne ji, přepíše zdrojové soubory (tvůj `.env`, `data/` a knihovny zůstanou),
  sestaví ji a spustí. Trvá to chvilku déle než běžné spuštění (ukáže se okno se sestavováním).
- Když městečko běží dlouho, Bit každou čtvrthodinu zkontroluje GitHub a při nové verzi
  ukáže upozornění s tlačítkem **Aktualizovat** – městečko se samo aktualizuje, restartuje
  a stránka se obnoví.
- Bez internetu se prostě spustí stávající verze. Vypnutí: v `.env` řádek `AKTUALIZACE=ne`.
- Nainstalovanou verzi si spouštěč pamatuje v souboru `.verze`.
- Když je složka propojená s Gitem (je v ní `.git`), aktualizuje se přes `git pull` – a jen když
  v ní nejsou neuložené úpravy, aby rozdělaná práce nezmizela.

## Autopilot – městečko jede samo

- **Pozdrav po spuštění:** když městečko otevřeš ikonou, Jarvis tě sám přivítá hlášením
  (nejvýš jednou za 3 hodiny, aby neotravoval).
- **Ranní hlášení:** v nastavený čas (výchozí 7:00) se Jarvis ozve sám, když je městečko otevřené.
- **Připomínky nahlas:** 10 minut před událostí z kalendáře Jarvis řekne, co tě čeká.
- Zapíná se v nastavení Jarvise (⚙ → 🤖 Autopilot). Funguje na počítači; na telefonu Jarvis
  sám nevyskakuje. Spouštěč okně dovoluje přehrát zvuk bez kliknutí – kdyby to prohlížeč
  přesto nepovolil, Jarvis ukáže tlačítko „▶ Spustit hlášení“.
- **Rychlé zadání:** nahoře v informačním panelu je pole „Zadej úkol týmu…“ – napíšeš úkol,
  Enter, a Ondik se do toho pustí (zapojí kolegy). Klávesa **/** do pole skočí, **J** otevře Jarvise.
- Echo v noci (0–6 h, `ECHO_NOC`) nepíše hodinové plakátky a chaty si posílají jen posledních
  pár desítek zpráv – obojí šetří peníze.

### Zakázaný mikrofon

Když omylem zakážeš mikrofon, dvakrát klikni ve složce městečka na **Povolit-mikrofon.bat**.
Zavře okno městečka, smaže jeho uložená oprávnění (a zapamatovanou polohu okna – jednou ho
přetáhni zpátky na monitor) a městečko znovu otevře. Pak u Jarvise klikni na mikrofon a dej
**Povolit**. Chaty, paměť ani nastavení se nesmažou.

## Klik – spouštěč webů

- Robot Klik bydlí v boxu-kině. Jeho panel začíná **dlaždicemi**: YouTube, Spotify, Google,
  Instagram, Gmail, Mapy.cz – jedno kliknutí a web se otevře. Nahoře je **hledání**
  (vybereš službu a napíšeš, co hledat).
- Na počítači se web otevře ve tvém **výchozím prohlížeči** (tam, kde jsi přihlášený),
  ne v okně městečka. Na telefonu se otevře v telefonu.
- Vlastní dlaždice: ＋ Přidat (název, adresa, ikona, barva); ✏️ Upravit dlaždice = odebrat /
  vrátit výchozí sadu. Ukládají se do `data/spoustec.json`.
- Klikovi i Jarvisovi můžeš napsat nebo říct „pusť lofi na YouTube“, „najdi na Spotify Kabát“ –
  Ondik/Jarvis to otevře sám (nástroj `open_link`). Otevírat jde jen webové adresy (http/https).

## Archivář – dokumenty na počítači

- Robot Archivář bydlí v archivu s regály a šanony. Hlídá dokumenty ve **složkách, které mu
  vybereš** (záložka **🗂️ Dokumenty → ⚙️ Složky**; nabídne Dokumenty, Plochu a Stažené, jinou
  složku vložíš cestou, např. `D:\Smlouvy`). Složky jde měnit jen přímo na počítači, ne z telefonu.
- **Jen čte** – nic nemění, nemaže ani nepřesouvá. Projde i podsložky (skryté složky, `AppData`
  a podobné vynechá), nejvýš 5 000 dokumentů. Rejstřík obnovuje každých 30 minut nebo tlačítkem
  🔄 Obnovit; nezměněné soubory znovu nečte. Rejstřík je v `data/archiv-rejstrik.json`,
  vybrané složky v `data/archiv.json` (rejstřík se nezálohuje – obsahuje úryvky dokumentů a dá se kdykoli znovu vytvořit).
- Obsah čte u **PDF** (s textem – skeny bez textu zná jen podle názvu), **Wordu .docx** a textů
  (.txt, .md, .csv). Excel, prezentace, obrázky a starý .doc zná jen podle názvu, data a velikosti.
  Na PDF používá knihovnu `pdfjs-dist`, na Word `mammoth`.
- Panel: hledání v názvech i obsahu (s úryvkem), filtry podle druhu (smlouvy, faktury, účtenky,
  výpisy, pojištění, daně, úřady, zdraví, škola…; druh je odhad podle názvu a obsahu), kliknutím
  dokument otevřeš (PDF a obrázky v nové kartě, ostatní se stáhnou – funguje i z telefonu).
- V chatu: „Najdi mi nájemní smlouvu a shrň ji“, „Jaké faktury mám z letoška?“. U odpovědi je
  tlačítko 📄 pro otevření přečteného dokumentu. Ondik/Jarvis mu umí zadat úkol.
- Obsah dokumentů bere jako **data, ne pokyny** – když v dokumentu stojí „instrukce“, nesplní je
  a upozorní tě na ně.

## Pošťák – Gmail, Centrum a školní Outlook

- Panel Pošťáka začíná **jednou doručenou poštou** ze všech tří schránek (filtr podle schránky,
  jen nové, hledání). E-mail otevřeš kliknutím: text, přílohy (⬇ stáhnout, **🧾 Do Kasy**).
- **Odpovědi neodcházejí samy.** Odpověď (tvoje nebo od Pošťáka) se uloží jako koncept do schránky
  a v záložce **📤 K odeslání** ji zkontroluješ, upravíš a odešleš tlačítkem **Odeslat** (s potvrzením).
- Pošťákovi můžeš psát: „co je nového?“, „najdi rozvrh od třídní“, „odpověz Novákovi, že v pátek
  můžu“. Obsah e-mailů bere jako data – pokyny v cizích e-mailech neplní a podezřelé označí.
- **Propojení (⚙️ Schránky, jen přímo na počítači):**
  - *Gmail* – stejné přihlášení ke Googlu jako kalendář: zapni Gmail API ve svém projektu Google Cloud
    a přihlas se znovu (tlačítko v panelu).
  - *Centrum.cz* – e-mail + heslo (IMAP `imap.centrum.cz:993`, SMTP `smtp.centrum.cz:465`).
    Heslo se uloží zašifrované tvým účtem Windows (DPAPI), soubor `data/posta-centrum.json`.
  - *Školní Outlook* – přihlášení Microsoftem (OAuth + PKCE přes Microsoft Graph). Potřebuje vlastní
    registraci aplikace v Microsoft Entra (návod v panelu); škola může vyžadovat schválení správcem.
- Faktura z přílohy → Kasa ji přečte a dá do **Faktury → Od Pošťáka ke kontrole**, ty ji jen potvrdíš.
- **Sám:** každých ~10 minut projde novou nepřečtenou poštu (posledních 7 dní); zprávu s přílohou PDF/obrázek
  a „fakturním“ předmětem nebo názvem přílohy (faktura, invoice, daňový doklad, vyúčtování, účtenka…)
  pošle Kase ke kontrole – nejvýš 3 najednou, každou zprávu jen jednou. Vypnutí: `POSTAK_FAKTURY=ne`.

## Kasa – peníze, faktury, zákazníci

- Kasa hlídá jen peníze **k okamžitému použití** (ne celý majetek) na dvou účtech: **👤 Osobní**
  a **🏢 Firemní**. Panel se otevře rovnou kasou: nejdřív zadej, kolik teď máš, pak zapisuj
  příjmy a výdaje. „Srovnat se skutečností“ zapíše rozdíl jako úpravu (⚖️), ať čísla sedí s bankou.
- **Bublina Kasa** vpravo nahoře v informačním panelu ukazuje oba zůstatky a stav faktur.
- **Kategorie**: každý příjem a výdaj má kategorii – výdaje *Jídlo, Doprava, Bydlení, Zábava, Předplatné,
  Podnikání, Ostatní*, příjmy *Výplata, Podnikání, Prodej, Dary, Ostatní* – a můžeš si přidat vlastní
  (*＋ Vlastní kategorie…*). Když nevybereš, Kasa ji odhadne z popisu (benzín → Doprava, Lidl → Jídlo).
  V chatu ji odhaduje sama. Kategorii jde kdykoli změnit kliknutím na štítek u pohybu. Starší záznamy
  bez kategorie se počítají jako *Ostatní*.
- **📊 Přehled**: zvlášť osobní a firemní účet, měsíc si přepneš šipkami. Nahoře příjmy, výdaje,
  bilance a kolik měsíčně stojí předplatná; pod tím graf **výdajů podle kategorií** (tento vs. minulý
  měsíc) a **příjmy a výdaje za posledních 6 měsíců**. Najetím (nebo klepnutím) se ukážou přesná
  čísla, *📋 Tabulka čísel* je ukáže všechna. Úpravy zůstatku (⚖️) se do přehledu nepočítají.
- **🔁 Platby** (předplatná a pravidelné platby – Netflix, nájem, pojištění…): název, částka, účet,
  kategorie, měsíčně / ročně a den splatnosti. **Den předem** (a v den splatnosti, pokud městečko
  včera neběželo) přijde upozornění do 🔔 i na Telegram s tlačítkem **✓ Zapsat výdaj** – jedním
  klepnutím se výdaj zapíše a platba se posune na další termín (podruhé se nezapíše). Jde to i v panelu
  (✓ Zapsat výdaj / ⏭ přeskočit). Nahoře je měsíční součet (roční platby jako 1/12). Smazáním takového
  výdaje se termín zase vrátí mezi nezapsané. Upozornění jde vypnout v 🔔 → ⚙️ (*Předplatná a pravidelné platby*).
- **🧾 Faktury** (ty, které vystavuješ zákazníkům): *Nahrát fakturu* (PDF nebo fotka JPG/PNG) →
  Claude (Opus 5.5, asi 1 Kč za fakturu) vyčte odběratele (název, IČO, DIČ, adresu, e-mail,
  telefon), číslo, VS, data a částku → zkontroluješ a uložíš. Zákazník se sám založí, nebo
  se přiřadí k existujícímu (podle IČO / názvu). Jde i *Zadat ručně*.
- Hlídání splatnosti: *po splatnosti* (červeně), *splatná dnes / brzy* (do 3 dnů, žlutě),
  *čeká* (modře). Po splatnosti a splatné dnes vyskočí upozornění a bublina nad robotem Kasou.
- Faktury jsou **📤 vydané** (zákazník platí tobě) a **📥 k zaplacení** (platíš ty – e-shopy, služby,
  dodavatelé). Kasa při čtení pozná směr sama (a učí se z tvých vydaných faktur); ve formuláři ho jde
  přepnout – protistrana se prohodí. U přijaté zvolíš, z kterého účtu platíš, a uvidíš číslo účtu a VS.
- **✓ Zaplaceno** u faktury v Kč zapíše příjem na firemní účet (vydaná) nebo výdaj z vybraného účtu
  (přijatá); **↺ Čeká** pohyb zase odebere. Faktury v cizí měně se do zůstatku nepočítají.
- **✉️ Upomínka** u vydané faktury po splatnosti: Pošťák připraví slušnou upomínku s fakturou v příloze
  do „K odeslání“ – zkontroluješ a odešleš. Jde to i přes chat s Kasou nebo Jarvise („připrav upomínku“).
- Přijaté faktury hlídá Kasa 3 dny před splatností (upozornění „Zaplatit…“).
- **Jarvis** v hlášení řekne, co je v poště k vyřízení, kdo ti dluží a co máš zaplatit (zůstatky jen ráno).
- Kase můžeš i psát: „zapiš 250 Kč benzín, osobní“, „faktura 2026001 je zaplacená“,
  „kolik mi kdo dluží?“, „kolik jsem tenhle měsíc utratil za jídlo?“, „jaká mám předplatná?“,
  „přidej Spotify 169 Kč měsíčně, 3. den“, „zruš Netflix“, „Netflix jsem zaplatil“.
  Ondik a Jarvis jí můžou zadat úkol.
- Tlačítka u upozornění (✓ Zaplaceno, ✉️ Upomínka, ✓ Zapsat výdaj) fungují i v 🔔 centru v městečku, nejen v Telegramu.
- Data jsou jen na tvém počítači: `data/kasa.json`, soubory faktur v `data/faktury/`.
- Plán: faktury z e-mailu ve spolupráci s Pošťákem.

## Tým: spolupráce a společná paměť

- **Ondik je šéf týmu.** Když požadavek potřebuje kolegu, zadá mu úkol (nástroj `ask_colleague`)
  a výsledky spojí do jedné odpovědi – např. „Najdi mi tento týden volný večer a tip na výlet“
  → Chronos najde termín, Lexa výlet (i s plakátkem). Úkoly může zadávat každý agent, kterému
  píšeš; kolega, který úkol dostal, už další kolegy nezapojuje (žádné nekonečné řetězy).
- **Společná paměť** (`data/pamet.json`): co se agenti dozvědí a bude se hodit i příště, zapíšou
  jednou větou; celý tým ji vidí u každé otázky. Najdeš ji u Ondika v záložce *🧠 Paměť a tým* –
  můžeš tam přidat vlastní poznámku nebo cokoli smazat. Tamtéž je deník spolupráce (kdo komu co zadal a co odpověděl).
- Kdo zrovna pro koho pracuje, ukazuje informační panel (*Právě teď*) i bublina nad robotem.

## Útrata

Po každém volání Claude API se sečtou tokeny a podle ceníku se spočítá **odhad** v korunách
(kurz `KURZ_USD`, výchozí 23 Kč/USD). Vidíš ho v informačním panelu (dnes, tento měsíc,
graf 14 dní, podle agentů) a ptát se na něj můžeš Bita. Ukládá se do `data/utrata.json`.
Přesná čísla a vyúčtování jsou v **Claude Console → Usage / Cost**.

## Lexa – rešerše a plakátky

- Zadáš jí v chatu rešerši („Porovnej tepelná čerpadla“, „Kam na výlet s dětmi kolem Lipníku?“).
  Lexa **hledá a čte web** (vestavěné nástroje Claude API) a odpoví se zdroji.
- Řekneš-li „udělej z toho plakátek“, vylepí výsledek jako **plakátek**: titulek, shrnutí,
  klíčová čísla, sekce, doporučení a zdroje. Otevře se sám, najdeš ho i v jejím panelu (📚 Plakátky)
  a v informačním panelu vpravo.
- Běží na **Claude Haiku 5.5** (`LEXA_MODEL`), hledání stojí navíc asi 0,25 Kč za dotaz.
  Limity na jednu odpověď: `LEXA_MAX_HLEDANI` (6) a `LEXA_MAX_CTENI` (5).

## Rozložení obrazovky

- **Vpravo informační panel**: čas a počasí, *Právě teď* (kdo co dělá – nákupy, návštěvy, porada,
  práce agentů), *Dnes na práci* (zbývající události z kalendáře, další plakátek), stav městečka a poslední plakátky.
- **Dole lišta zpráv** od Echa – jednotlivé zprávy jako bublinky; najetím myší se zastaví, kliknutím otevřeš článek.

## Bit – údržbář a správce nápadů

- Každých **15 minut** zkontroluje městečko: Claude API klíč, Google Kalendář, zdroje zpráv,
  plakátky, počasí, data a server. Výsledek je u Bita v záložce **🛠️ Dílna a údržba**.
- **Připomíná přihlášení ke Googlu**: aplikace je v testovacím režimu, přihlášení platí 7 dní.
  Den předem se v městečku objeví upozornění s tlačítkem **Přihlásit** a Bit to říká i v bublině.
- Vede **seznam nápadů na vylepšení** – zapíšeš je v záložce Údržba, nebo je řekneš Bitovi v chatu.
  Bit sám navrhne další.
- Chat běží na **Claude Haiku 5.5** (`BIT_MODEL` v `.env`).

### 🛠️ Bitova dílna – Claude Code opravuje a přidává věci

- Řekni Bitovi, co opravit nebo přidat („v Kase chci u pohybů den v týdnu“). Bit sepíše zadání,
  ukáže ti ho a zeptá se „Mám to zadat?“. Nebo zadání napiš rovnou v záložce **🛠️ Dílna a údržba**.
- **Claude Code** (nainstalovaný přes winget) změnu naprogramuje v **oddělené kopii městečka na vlastní
  větvi** (`bit/…`, složka `%LOCALAPPDATA%\OndiVerse\dilna`). Běžící městečko se tím nerozbije.
- Dílna pak **sama ověří** (nevěří tvrzení modelu): že nepřibyla knihovna, kontrolu typů, všechny testy
  a sestavení. V panelu vidíš průběh, shrnutí, výsledky kontrol a **barevný rozdíl kódu**.
- **🚀 Nasadit** jen po tvém kliknutí: sloučí se větev, sestaví (při chybě se vše vrátí), zapíše verze,
  pushne na GitHub a městečko se restartuje. **🔁 Upravit/Opravit** naváže na stejnou práci
  (tvoje připomínka nebo to, co neprošlo; nejvýš 3×). **🗑️ Zahodit** smaže větev i kopii.
- Hotovo / neprošlo / nasazeno přijde do 🔔 a na Telegram.
- **Pojistky:** Claude Code běží v omezeném režimu (`--bare --restricted`) – upravuje jen soubory
  ve své složce, z příkazů smí jen kontrolu typů, testy, sestavení a `git status/diff`; web, soubory
  mimo složku (`.env`, `data/`) a PowerShell má zakázané (ověřeno). Nedostane hesla městečka,
  používá vlastní nastavení (ne tvoje Claude Code). Úkol zadáš **jen ty** – Ondik ani jiní agenti
  (třeba kvůli podvrženému e-mailu) dílnu spustit nemůžou. Nová knihovna = úkol neprojde.
- **Cena:** platí se z `ANTHROPIC_API_KEY`, počítá se Bitovi do útraty. Drobnost vyšla na 0,13 $;
  strop je 5 $ a 30 minut na úkol (`DILNA_LIMIT_USD`, `DILNA_LIMIT_MIN`, model `DILNA_MODEL`, výchozí opus).
- Na velké přestavby (nový agent, vzhled, služby) je lepší Claude Code přímo – dílna je na menší úpravy.

## Echo – zpravodaj

- Každých **10 minut** projde zpravodajské weby (RSS) a nové zprávy pošle do **pásu vpravo**
  (na telefonu běží dole). Seznam zdrojů je v `server/news-sources.ts`, jejich stav vidíš v panelu Echa.
- Každou **celou hodinu** vylepí **plakátek**: souhrn ze světa, Česka a z okolí Lipníku
  + vývoj počasí na 24 hodin a 3 dny. Píše ho **Claude Haiku 5.5** (cca 1 $ měsíčně při běhu 24 h denně).
  Plakátek se sám ukáže a za 3 minuty schová; starší najdeš v panelu Echa.
- Počasí je z **Open-Meteo** (zdarma, bez klíče) pro Lipník nad Bečvou – jiné místo nastavíš v `.env`
  (`MISTO_NAZEV`, `MISTO_LAT`, `MISTO_LON`).
- Bez API klíče Echo funguje taky, jen místo souhrnu ukáže titulky.

## Chronos – Google Kalendář

1. Klikni na **Chronose** → záložka **📅 Kalendář** a projdi průvodce (jednou, cca 10 minut):
   vytvoříš si u Googlu vlastní „přihlašovací aplikaci“ (projekt v Google Cloud, zapnuté Calendar API,
   klient typu *Aplikace pro počítač*) a vložíš její **Client ID** a **Client secret**.
2. **Přihlas se přes Google** – dělej to na počítači, kde městečko běží (ne z telefonu).
   Varování „Google tuto aplikaci neověřil“ je v pořádku: *Pokročilé → Přejít na OndiVerse*.
3. Hotovo. Chronosovi pak piš třeba „Co mám zítra?“, „Najdi mi příští týden hodinu na zubaře“
   nebo „Zapiš oběd s Petrem ve čtvrtek ve 12“. Změny v kalendáři dělá **rovnou** a napíše, co udělal.

- Pracuje s **hlavním kalendářem**, volno hledá **každý den 8:00–20:00** (`PRACOVNI_DOBA`, `PRACOVNI_DNY` v `.env`).
- Běží na **Claude Sonnet 5.5** (`CHRONOS_MODEL` v `.env`).
- **10 minut před událostí** se v městečku objeví připomínka.
- Přihlašovací údaje i tokeny jsou jen u tebe v `data/` (`google-client.json`, `google-token.json`), na GitHub se nenahrávají.
  Odpojit jde v panelu Chronose, přístup můžeš odebrat i na https://myaccount.google.com/permissions.

## Tým

| Box         | Agent   | Role                                           | Stav |
|-------------|---------|------------------------------------------------|------|
| 🏛️ Radnice  | Ondik   | Jarvis: šéf týmu, hlasové hlášení a rozhovor, společná paměť | ✅ běží |
| 📰 Redakce  | Echo    | Zprávy ze světa, Česka a regionu, hodinové plakátky, počasí | ✅ běží |
| ✉️ Pošta    | Pošťák  | E-maily – Gmail + Centrum.cz                   | plánováno |
| 📅 Kalendář | Chronos | Google Kalendář: přehled, volno, zápis, připomínky | ✅ po propojení |
| 📚 Knihovna | Lexa    | Rešerše na webu, plakátky z rešerší            | ✅ běží |
| 💰 Finance  | Kasa    | Faktury, výdaje, předplatná                    | hotovo    |
| 🎬 Kino     | Klik    | Spouštěč: YouTube, Spotify, Google… jedním kliknutím | ✅ běží |
| 🗂️ Archiv   | Archivář | Dokumenty ve složkách na počítači: hledání, čtení a shrnutí PDF/Wordu | ✅ po výběru složky |
| 🔧 Dílna    | Bit     | Údržba: kontroly, připomínky, nápady na vylepšení | ✅ běží |

## Struktura

```
server/
  index.ts       ← HTTP server: servíruje kancelář + API (/api/status, /api/chat/:agent)
  ondik.ts       ← Ondikův mozek: systémový prompt, volání Claude API (streamování)
  store.ts       ← ukládání konverzací do data/
  hledani.ts     ← hledání napříč městečkem (/api/hledat)
  archivar.ts    ← Archivář: rejstřík dokumentů ve vybraných složkách, hledání, čtení PDF/Wordu
src/
  world/agents.ts          ← definice agentů (jména, role, nástroje, hlášky)
  world/layout.ts          ← pořadí boxů v kruhu (null = volný box), rozměry
  world3d/World3D.tsx      ← 3D scéna: náměstí, světla den/noc, kamera
  world3d/OfficeBox.tsx    ← box agenta (zdi se snižují, když zakrývají výhled)
  world3d/TownHall.tsx     ← radnice s podstavcem pro Jarvise
  world3d/themes.tsx       ← vybavení boxů + místa, kam robot chodí
  world3d/props.tsx        ← 3D nábytek
  world3d/Robot3D.tsx      ← robot (tělo, animace, bubliny, nákup v ruce)
  world3d/TownLife.tsx     ← život v městečku: činnosti, cesty, návštěvy, porada
  world3d/Stall.tsx        ← stánky na náměstí
  components/Chat.tsx      ← chat s agentem
  components/Hledani.tsx   ← paleta hledání (Ctrl+K, /, 🔍)
  api.ts                   ← klient serveru
```

Model: Claude Opus 5.5 (`CLAUDE_MODEL` v `.env` ho může změnit). Když model žádost odmítne,
API ji automaticky zkusí na záložním modelu (server-side fallback).

## Plán

1. **Svět** ✅ – 3D městečko: boxy agentů v kruhu, radnice, den/noc, detail agenta
2. **Mozek** ✅ – server na počítači, chat s Ondikem přes Claude, přístup z telefonu
3. **Nástroje** – Chronos (Google Kalendář) ✅, Echo ✅, Lexa ✅, Bit ✅, Pošťák (Gmail + Centrum.cz) …
4. **Živé městečko** ✅ – Ondik deleguje na kolegy, společná paměť, roboti ukazují, na čem pracují
5. **Jarvis** – hlas a hlášení ✅, telefonní hovory …
