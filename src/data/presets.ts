import type {
  AccentOption,
  ActorProfile,
  AgeCategory,
  EmotionId,
  ScenePreset,
  VocalizationTagDef,
} from "../types/studio";

export const GEMINI_VOICES: readonly string[] = [
  "Zephyr",
  "Puck",
  "Charon",
  "Kore",
  "Fenrir",
  "Leda",
  "Orus",
  "Aoede",
  "Callirrhoe",
  "Autonoe",
  "Enceladus",
  "Iapetus",
  "Umbriel",
  "Algieba",
  "Despina",
  "Erinome",
  "Algenib",
  "Rasalgethi",
  "Laomedeia",
  "Achernar",
  "Alnilam",
  "Schedar",
  "Gacrux",
  "Pulcherrima",
  "Achird",
  "Zubenelgenubi",
  "Vindemiatrix",
  "Sadachbia",
  "Sadaltager",
  "Sulafat",
] as const;

export const AGE_OPTIONS: { value: AgeCategory; label: string }[] = [
  { value: "anak", label: "Anak-anak" },
  { value: "remaja", label: "Remaja" },
  { value: "anak muda", label: "Anak Muda" },
  { value: "dewasa", label: "Dewasa" },
  { value: "paruh baya", label: "Paruh Baya" },
  { value: "lansia", label: "Lansia" },
];

export const ACCENT_OPTIONS: { value: AccentOption; label: string }[] = [
  { value: "Indonesia baku", label: "Indonesia Baku" },
  { value: "Jawa", label: "Logat Jawa" },
  { value: "Sunda", label: "Logat Sunda" },
  { value: "Betawi", label: "Logat Betawi" },
  { value: "Batak", label: "Logat Batak" },
  { value: "Minang", label: "Logat Minang" },
  { value: "Bugis", label: "Logat Bugis" },
  { value: "Medan", label: "Logat Medan" },
];

export const DEFAULT_ACTOR_PRESETS: ActorProfile[] = [
  {
    id: "preset-bapak-warung",
    presetKey: "bapak-warung",
    name: "Bapak Warung",
    baseVoice: "Orus",
    age: "paruh baya",
    accent: "Jawa",
    traits: { weight: 32, rasp: 38, pace: 58, emotionRange: 60 },
    personalNotes: "Ramah, santai, cocok buat obrolan warung atau tetangga.",
    isPreset: true,
  },
  {
    id: "preset-ibu-kos",
    presetKey: "ibu-kos",
    name: "Ibu Kos Cerewet",
    baseVoice: "Kore",
    age: "paruh baya",
    accent: "Betawi",
    traits: { weight: 65, rasp: 42, pace: 25, emotionRange: 85 },
    personalNotes: "Vokal tajam, cepat, suka nyerocos nagih uang kos.",
    isPreset: true,
  },
  {
    id: "preset-abang-ojol",
    presetKey: "abang-ojol",
    name: "Abang Ojol",
    baseVoice: "Puck",
    age: "anak muda",
    accent: "Betawi",
    traits: { weight: 48, rasp: 55, pace: 35, emotionRange: 72 },
    personalNotes: "Akrab, ceplas-ceplos, penuh semangat di jalanan.",
    isPreset: true,
  },
  {
    id: "preset-kakek-bijak",
    presetKey: "kakek-bijak",
    name: "Kakek Bijak",
    baseVoice: "Charon",
    age: "lansia",
    accent: "Jawa",
    traits: { weight: 20, rasp: 25, pace: 78, emotionRange: 35 },
    personalNotes: "Berwibawa, pelan, penuh pertimbangan dan teduh.",
    isPreset: true,
  },
  {
    id: "preset-penyiar-radio",
    presetKey: "penyiar-radio",
    name: "Penyiar Radio",
    baseVoice: "Zephyr",
    age: "dewasa",
    accent: "Indonesia baku",
    traits: { weight: 45, rasp: 82, pace: 42, emotionRange: 65 },
    personalNotes: "Artikulasi bersih, hangat, akrab di telinga pendengar.",
    isPreset: true,
  },
  {
    id: "preset-mc-acara",
    presetKey: "mc-acara",
    name: "MC Acara",
    baseVoice: "Fenrir",
    age: "dewasa",
    accent: "Indonesia baku",
    traits: { weight: 52, rasp: 78, pace: 28, emotionRange: 88 },
    personalNotes: "Lantang, hidup, pandai memancing antusiasme audiens.",
    isPreset: true,
  },
  {
    id: "preset-tokoh-antagonis",
    presetKey: "tokoh-antagonis",
    name: "Tokoh Antagonis",
    baseVoice: "Algenib",
    age: "dewasa",
    accent: "Indonesia baku",
    traits: { weight: 22, rasp: 30, pace: 64, emotionRange: 55 },
    personalNotes: "Dingin, penuh tekanan tersembunyi, mengintimidasi.",
    isPreset: true,
  },
];

export const SCENE_PRESETS: ScenePreset[] = [
  {
    id: "natural-dialogue",
    title: "Obrolan Natural",
    subtitleId: "Percakapan sehari-hari yang wajar tanpa dramatisasi berlebih",
    scenePrompt:
      "Ruang percakapan intim dan dekat dengan mikrofon, suasana santai sehari-hari di Indonesia dengan akustik ruangan yang hangat dan minim gema.",
    directorNotes:
      "Bicara dengan intonasi alami seperti obrolan tatap muka biasa. Jaga kejelasan artikulasi suku kata Bahasa Indonesia tanpa dibuat-buat atau terlalu teatrikal.",
  },
  {
    id: "command-the-room",
    title: "Command the Room",
    subtitleId: "Berwibawa, tegas, tempo mantap dan menguasai ruangan",
    scenePrompt:
      "Sebuah ruang rapat atau panggung luas yang mendadak hening karena semua mata tertuju pada pembicara yang mengambil alih kendali penuh.",
    directorNotes:
      "Gunakan proyeksi suara yang solid dari diafragma, penekanan kuat pada kata kunci, dan tempo mantap yang tidak terburu-buru. Beri jeda singkat sebelum pernyataan inti agar bobot otoritas terasa mutlak.",
  },
  {
    id: "laugh-uncontrollably",
    title: "Laugh Uncontrollably",
    subtitleId: "Tawa pecah, makin tak tertahan, kalimat terputus tawa",
    scenePrompt:
      "Suasana kumpul akrab yang pecah oleh lelucon spontan hingga pembicara kesulitan menyelesaikan kalimat karena terus tertawa.",
    directorNotes:
      "Awali dengan senyum terdengar dalam suara, lalu biarkan tawa meledak secara bertahap makin tak terkendali. Napas sedikit terengah di sela kata, ritme kalimat patah-patah oleh kekehan dan ledakan tawa.",
  },
  {
    id: "direct-a-predicament",
    title: "Direct a Predicament",
    subtitleId: "Panik, kepepet, salah tingkah dan berusaha cari alasan",
    scenePrompt:
      "Situasi genting penuh tekanan waktu atau tertangkap basah melakukan kesalahan sehingga pembicara kelabakan mencari jalan keluar.",
    directorNotes:
      "Tempo bicara cepat dan agak gelisah dengan tarikan napas pendek di tengah kalimat. Nada suara sedikit naik pada akhir frasa, menunjukkan rasa panik, kepepet, dan salah tingkah yang nyata.",
  },
  {
    id: "narrate-a-mystery",
    title: "Narrate a Mystery",
    subtitleId: "Pelan, misterius, banyak jeda membangun ketegangan",
    scenePrompt:
      "Ruangan temaram tengah malam dengan atmosfer sunyi mencekam, seolah pembicara membisikkan rahasia besar ke telinga pendengar.",
    directorNotes:
      "Turunkan volume sedikit mendekati bisikan yang jernih, perlambat tempo secara sadar, dan manfaatkan jeda hening yang panjang antarfrasa untuk membangun rasa penasaran dan ketegangan.",
  },
  {
    id: "feel-the-betrayal",
    title: "Feel the Betrayal",
    subtitleId: "Suara bergetar, kecewa mendalam, marah yang ditahan",
    scenePrompt:
      "Momen konfrontasi sunyi setelah kebenaran pahit terungkap; hubungan kepercayaan baru saja hancur di depan mata.",
    directorNotes:
      "Tahan amarah di tenggorokan sehingga suara terdengar berat, bergetar halus, dan rapuh namun tajam. Hindari berteriak lepas—fokus pada kekecewaan dingin yang menyayat dan jeda napas yang tertahan.",
  },
  {
    id: "overlap-speech",
    title: "Overlap Speech",
    subtitleId: "Obrolan cepat saling menyela dan berebut bicara",
    scenePrompt:
      "Meja makan atau warung kopi yang ramai saat beberapa orang berdebat antusias dan langsung menyambar omongan sebelum lawan bicara selesai.",
    directorNotes:
      "Mulai kalimat dengan serangan vokal yang langsung sigap tanpa jeda pembuka yang panjang. Tempo lincah, responsif, dan terasa memotong pembicaraan orang lain secara spontan.",
  },
];

export const EMOTION_OPTIONS: { id: EmotionId; label: string; promptDesc: string }[] = [
  { id: "netral", label: "Netral", promptDesc: "wajar dan seimbang" },
  { id: "senang", label: "Senang", promptDesc: "cerah, antusias, dan bersemangat" },
  { id: "sedih", label: "Sedih", promptDesc: "murung, lirih, dan berat hati" },
  { id: "marah", label: "Marah", promptDesc: "tegas, panas, dan penuh tekanan" },
  { id: "takut", label: "Takut", promptDesc: "gemetar, waspada, dan cemas" },
  { id: "jijik", label: "Jijik", promptDesc: "enggan, muak, dan mengernyit" },
  { id: "kaget", label: "Kaget", promptDesc: "terperanjat, spontan, dan tiba-tiba" },
  { id: "sinis", label: "Sinis", promptDesc: "menyindir, dingin, dan sarkastis" },
  { id: "lembut", label: "Lembut", promptDesc: "hangat, halus, dan menenangkan" },
];

export const VOCALIZATION_TAGS: VocalizationTagDef[] = [
  {
    id: "laughing",
    labelId: "Tertawa",
    editorToken: "[Tertawa]",
    modelToken: "[laughing]",
  },
  {
    id: "chuckles",
    labelId: "Terkekeh",
    editorToken: "[Terkekeh]",
    modelToken: "[chuckles]",
  },
  {
    id: "sighs",
    labelId: "Menghela napas",
    editorToken: "[Menghela napas]",
    modelToken: "[sighs]",
  },
  {
    id: "crying",
    labelId: "Terisak",
    editorToken: "[Terisak]",
    modelToken: "[crying]",
  },
  {
    id: "whispering",
    labelId: "Berbisik",
    editorToken: "[Berbisik]",
    modelToken: "[whispering]",
  },
  {
    id: "shouting",
    labelId: "Berteriak",
    editorToken: "[Berteriak]",
    modelToken: "[shouting]",
  },
  {
    id: "clears-throat",
    labelId: "Batuk kecil",
    editorToken: "[Batuk kecil]",
    modelToken: "[clears throat]",
  },
  {
    id: "short-pause",
    labelId: "Jeda pendek",
    editorToken: "[Jeda pendek]",
    modelToken: "[short pause]",
  },
  {
    id: "long-pause",
    labelId: "Jeda panjang",
    editorToken: "[Jeda panjang]",
    modelToken: "[long pause]",
  },
];

export const SAMPLE_DIALOGUE_SCRIPT = `Pak Budi: Eh, kopi susu gula aren satu lagi dong, Bang! Dari tadi ditungguin nih.
Bu Ratna: Sebentar Pak Budi, [Menghela napas] ini gorengan baru aja masuk wajan, jangan buru-buru.
Raka: [Terkekeh] Sabar, Pak! Ibu kos aja kalau nagih bulanan nggak segitunya.
Bu Ratna: Eh Raka, [Berteriak] ngomongin saya barusan ya?! Bayar listrik bulan ini belum lunas lho!`;
