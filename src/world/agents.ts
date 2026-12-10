import type { AgentDef } from './types';

/**
 * Seznam agentů v kanceláři.
 * Nástroje ve stavu `planned` teprve přijdou.
 */
export const AGENTS: AgentDef[] = [
  {
    id: 'ondik',
    name: 'Ondik',
    role: 'Hlavní asistent · Jarvis',
    roomName: 'Radnice',
    icon: '⭐',
    color: '#f5b83d',
    theme: 'townhall',
    status: 'setup',
    description:
      'Tvůj hlavní asistent a šéf týmu – Jarvis. Sídlí na radnici hned vedle tebe, přijímá požadavky a rozdělí je kolegům – Chronos zjistí termíny, Lexa udělá rešerši, Echo zprávy – a výsledky ti shrne dohromady. Umí ti nahlas přednést hlášení a mluvit s tebou hlasem; časem ti bude umět i zavolat.',
    duties: [
      'Přijímá tvoje požadavky a rozděluje je týmu',
      'Spojuje výsledky kolegů do jedné odpovědi',
      'Vede společnou paměť týmu (co o tobě všichni vědí)',
      'Každé ráno připraví přehled dne (brzy)',
    ],
    tools: [
      { name: 'Delegování', description: 'Zadává úkoly kolegům a čeká na jejich výsledky', status: 'connected' },
      { name: 'Společná paměť', description: 'Co si tým pamatuje o tobě, tvých zvyklostech a projektech', status: 'connected' },
      { name: 'Notifikace', description: 'Upozornění do telefonu', status: 'planned' },
      { name: 'Hlas (Jarvis)', description: 'Mluvené hlášení (počasí, zprávy, program) a hlasový rozhovor – tlačítko Jarvis nahoře', status: 'connected' },
      { name: 'Okna na počítači', description: 'Na tvůj pokyn přesune okno na první/druhý monitor, maximalizuje, dá na celou obrazovku, minimalizuje nebo zavře (Windows)', status: 'connected' },
      { name: 'Ovládání obrazovky', description: 'Na tvůj pokyn snímek zvoleného monitoru a jednoduché akce podle něj (klik, posun, hlasitost, pauza, zpět, hledání). Zapíná se přepínačem u Klika, „stop“ vše zastaví, citlivé akce se ptají', status: 'connected' },
      { name: 'Telefonní hovory (Jarvis)', description: 'Zavolá ti, když je něco důležitého', status: 'planned' },
    ],
    idleLines: ['Co dnes vyřešíme?', 'Všichni na místech!', 'Jarvis mód: brzy…', 'Kávu, šéfe?'],
  },
  {
    id: 'echo',
    name: 'Echo',
    role: 'Zpravodaj',
    roomName: 'Redakce',
    icon: '📰',
    color: '#e8505b',
    theme: 'newsroom',
    status: 'setup',
    description:
      'Hlídá, co se děje ve světě, v Česku i u nás v Lipníku a okolí. Novinky hned posílá do pásu zpráv vpravo a každou celou hodinu vylepí plakátek se souhrnem a vývojem počasí.',
    duties: [
      'Každých 10 minut projde zpravodajské weby',
      'Nové zprávy posílá do pásu vpravo',
      'Každou hodinu sepíše plakátek se souhrnem',
      'Hlásí počasí pro Lipník nad Bečvou',
    ],
    tools: [
      { name: 'Zprávy (RSS)', description: 'ČT24, iROZHLAS, Seznam Zprávy, Novinky, BBC, Guardian, regionální weby', status: 'connected' },
      { name: 'Počasí (Open-Meteo)', description: 'Aktuální stav, 24 hodin a 3 dny dopředu', status: 'connected' },
      { name: 'Souhrny (Claude Haiku 5.5)', description: 'Hodinový plakátek z nasbíraných zpráv', status: 'connected' },
    ],
    idleLines: ['Mimořádná zpráva!', 'Píšu titulek…', 'Co je nového?', 'Hlásím počasí!', 'Tiskneme!'],
  },
  {
    id: 'postak',
    name: 'Pošťák',
    role: 'E-mailový agent',
    roomName: 'Pošta',
    icon: '✉️',
    color: '#4f8ef7',
    theme: 'mail',
    status: 'setup',
    description:
      'Hlídá tvoje tři schránky – Gmail, Centrum a školní Outlook – v jedné doručené poště. Shrne, co je důležité, připraví odpovědi ke schválení (odešleš je ty jedním klikem) a faktury z příloh nosí Kase.',
    duties: ['Jedna doručená pošta pro Gmail, Centrum i školu', 'Shrnutí důležité pošty', 'Odpovědi ke schválení – sám nic neodesílá', 'Faktury z příloh rovnou do Kasy'],
    tools: [
      { name: 'Gmail', description: 'Čtení, hledání, koncepty a odeslání (přes přihlášení ke Googlu)', status: 'connected' },
      { name: 'Centrum.cz', description: 'Přes IMAP/SMTP (heslo uložené zašifrovaně)', status: 'connected' },
      { name: 'Školní Outlook', description: 'Přes přihlášení Microsoftem (Microsoft 365)', status: 'connected' },
    ],
    idleLines: ['Nová pošta!', 'Třídím, třídím…', 'Spam do koše.', 'Tohle chce odpověď.'],
  },
  {
    id: 'chronos',
    name: 'Chronos',
    role: 'Kalendářní agent',
    roomName: 'Kalendář',
    icon: '📅',
    color: '#ff8a3d',
    theme: 'calendar',
    status: 'setup',
    description:
      'Spravuje tvůj Google Kalendář: řekne ti, co tě čeká, najde volný termín, zapíše, přesune nebo smaže událost a 10 minut předem ti připomene, co začíná.',
    duties: ['Přehled, co tě čeká', 'Hledání volných termínů (8:00–20:00)', 'Zakládání, přesouvání a mazání událostí', 'Připomínky 10 minut předem'],
    tools: [{ name: 'Google Kalendář', description: 'Hlavní kalendář: čtení, volné termíny, zápis, úpravy, mazání', status: 'connected' }],
    idleLines: ['Hlídám čas.', 'Tik tak…', 'Co naplánujeme?', 'Kalendář je v cajku.'],
  },
  {
    id: 'lexa',
    name: 'Lexa',
    role: 'Rešeršní agent',
    roomName: 'Knihovna',
    icon: '📚',
    color: '#a874f7',
    theme: 'research',
    status: 'setup',
    description:
      'Hledá a čte informace na webu, porovnává možnosti a sepisuje přehledy. Výsledek rešerše ti umí vylepit jako přehledný plakátek se zdroji.',
    duties: ['Rešerše na webu (hledání i čtení stránek)', 'Porovnání produktů, služeb a nabídek', 'Plakátky z rešerší se zdroji', 'Tipy z okolí Lipníku nad Bečvou'],
    tools: [
      { name: 'Vyhledávání na webu', description: 'Hledání a čtení stránek přes Claude (Haiku 5.5)', status: 'connected' },
      { name: 'Plakátky z rešerší', description: 'Přehledný plakátek se shrnutím, body, doporučením a zdroji', status: 'connected' },
      { name: 'Google Disk', description: 'Hledání v tvých dokumentech – připojíme později', status: 'planned' },
    ],
    idleLines: ['Zajímavé čtení…', 'Našla jsem zdroj!', 'Hmm, ověřím to.', 'Pssst, knihovna.'],
  },
  {
    id: 'kasa',
    name: 'Kasa',
    role: 'Finanční agent',
    roomName: 'Finance',
    icon: '💰',
    color: '#34c47c',
    theme: 'finance',
    status: 'setup',
    description:
      'Hlídá peníze, které máš hned k dispozici – osobní i firemní účet. Zapisuje příjmy a výdaje po kategoriích, ukáže měsíční přehled s grafy, hlídá předplatná a pravidelné platby, eviduje faktury a hlídá splatnosti.',
    duties: [
      'Zůstatky osobního a firemního účtu',
      'Zápis příjmů a výdajů po kategoriích (i přes chat)',
      'Měsíční přehled: kam jdou peníze, srovnání s minulým měsícem',
      'Předplatná a pravidelné platby – připomínka den předem',
      'Faktury: zaplaceno / čeká / po splatnosti',
      'Zákazníci z hlaviček faktur',
    ],
    tools: [
      { name: 'Kasa', description: 'Osobní a firemní účet, příjmy a výdaje po kategoriích', status: 'connected' },
      { name: 'Měsíční přehled', description: 'Grafy výdajů podle kategorií a příjmů/výdajů za 6 měsíců', status: 'connected' },
      { name: 'Předplatná', description: 'Pravidelné platby, připomínka den předem, zápis jedním klepnutím', status: 'connected' },
      { name: 'Čtení faktur', description: 'Z PDF nebo fotky vyčte zákazníka, částku a splatnost (Claude)', status: 'connected' },
      { name: 'Faktury z e-mailu', description: 'Pošťák přinese fakturu z přílohy, ty ji jen potvrdíš', status: 'connected' },
    ],
    idleLines: ['Počítám drobné.', 'Faktura je splatná!', 'Rozpočet sedí.', 'Cink!'],
  },
  {
    id: 'bit',
    name: 'Bit',
    role: 'Technik a údržbář',
    roomName: 'Dílna',
    icon: '🔧',
    color: '#22c3c9',
    theme: 'workshop',
    status: 'setup',
    description:
      'Hlídá, že v městečku všechno běží – API klíč, zprávy, plakátky, počasí i Google Kalendář. Připomene ti přihlášení ke Googlu a vede seznam nápadů, co v městečku vylepšit.',
    duties: ['Kontrola městečka každých 15 minut', 'Připomínka přihlášení ke Googlu (jednou týdně)', 'Seznam nápadů na vylepšení', 'Rady, když něco nejde'],
    tools: [
      { name: 'Kontrola systému', description: 'API klíč, zdroje zpráv, plakátky, počasí, Google, data, server', status: 'connected' },
      { name: 'Seznam vylepšení', description: 'Tvoje nápady i jeho návrhy, s prioritou a stavem', status: 'connected' },
    ],
    idleLines: ['Servery běží. 🔧', 'Kontroluju městečko…', 'Máš nápad? Zapíšu ho!', '01001000 01101001', 'Všechno v cajku.'],
  },
  {
    id: 'klik',
    name: 'Klik',
    role: 'Spouštěč aplikací',
    roomName: 'Kino',
    icon: '▶️',
    color: '#ff4fa3',
    theme: 'media',
    status: 'setup',
    description:
      'Bydlí v malém kině s plátnem a repráky. Jedním kliknutím ti otevře YouTube, Spotify, Google, Instagram a další weby – na počítači v tvém normálním prohlížeči, kde jsi přihlášený. Umí i rovnou vyhledat („pusť lofi na YouTube“), a to i přes Jarvise hlasem.',
    duties: ['Dlaždice s oblíbenými weby', 'Hledání na YouTube, Spotify, Googlu…', 'Vlastní dlaždice (přidat/odebrat)', 'Otevírání na pokyn Jarvise'],
    tools: [
      { name: 'Spouštěč', description: 'YouTube, Spotify, Google, Instagram, Gmail, Mapy.cz + vlastní', status: 'connected' },
      { name: 'Hledání', description: 'Rovnou vyhledá na vybrané službě', status: 'connected' },
      { name: 'Ovládání obrazovky', description: 'Přepínač, tlačítka (snímek, posun, hlasitost, pauza…), STOP a log akcí – pod dlaždicemi ve Spouštěči', status: 'connected' },
    ],
    idleLines: ['Popcorn je hotový! 🍿', 'Co pustíme?', 'Spotify, nebo YouTube?', '▶️ Play!', 'Hlasitost na max!'],
  },
  {
    id: 'archivar',
    name: 'Archivář',
    role: 'Správce dokumentů',
    roomName: 'Archiv',
    icon: '🗂️',
    color: '#c98b4a',
    theme: 'archive',
    status: 'setup',
    description:
      'Bydlí v archivu mezi regály a šanony. Hlídá dokumenty ve složkách, které mu svěříš na počítači – smlouvy, faktury, PDF, Word i texty. Najde je podle názvu i obsahu, přečte a shrne a otevře ti je jedním kliknutím. Jen čte – nic nemění ani nemaže.',
    duties: ['Rejstřík dokumentů ve vybraných složkách', 'Hledání podle názvu i obsahu (PDF, Word, texty)', 'Shrnutí smluv, faktur a dalších dokumentů', 'Třídění podle druhu: smlouvy, faktury, pojištění…'],
    tools: [
      { name: 'Složky v počítači', description: 'Jen čtení vybraných složek (např. Dokumenty), rejstřík se obnovuje každých 30 minut', status: 'connected' },
      { name: 'Čtení PDF a Wordu', description: 'Text z PDF (ne ze skenů) a z Word dokumentů .docx', status: 'connected' },
      { name: 'Google Disk', description: 'Dokumenty z Google Disku – možná později', status: 'planned' },
    ],
    idleLines: ['Kde je ten šanon…', 'Všechno má své místo.', 'Založeno! 🗂️', 'Smlouvy vlevo, faktury vpravo.', 'Prach z regálů pryč.'],
  },
];

export const AGENT_BY_ID: Record<string, AgentDef> = Object.fromEntries(AGENTS.map((a) => [a.id, a]));
