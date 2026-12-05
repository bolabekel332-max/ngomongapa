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
    styleEn: "natural and conversational",
  },
  {
    id: "command-the-room",
    title: "Command the Room",
    subtitleId: "Berwibawa, tegas, tempo mantap dan menguasai ruangan",
    styleEn: "commanding and authoritative, steady pace",
  },
  {
    id: "laugh-uncontrollably",
    title: "Laugh Uncontrollably",
    subtitleId: "Tawa pecah, makin tak tertahan, kalimat terputus tawa",
    styleEn: "laughing between words, barely able to speak",
  },
  {
    id: "direct-a-predicament",
    title: "Direct a Predicament",
    subtitleId: "Panik, kepepet, salah tingkah dan berusaha cari alasan",
    styleEn: "panicked and flustered, speaking fast",
  },
  {
    id: "narrate-a-mystery",
    title: "Narrate a Mystery",
    subtitleId: "Pelan, misterius, banyak jeda membangun ketegangan",
    styleEn: "hushed, slow, suspenseful",
  },
  {
    id: "feel-the-betrayal",
    title: "Feel the Betrayal",
    subtitleId: "Suara bergetar, kecewa mendalam, marah yang ditahan",
    styleEn: "trembling voice, hurt, suppressed anger",
  },
  {
    id: "overlap-speech",
    title: "Overlap Speech",
    subtitleId: "Obrolan cepat saling menyela dan berebut bicara",
    styleEn: "casual, quick, interrupting each other",
  },
];

export const EMOTION_OPTIONS: {
  id: EmotionId;
  label: string;
  promptDesc: string;
  styleEn: string;
}[] = [
  { id: "netral", label: "Netral", promptDesc: "wajar dan seimbang", styleEn: "" },
  { id: "senang", label: "Senang", promptDesc: "cerah, antusias, dan bersemangat", styleEn: "cheerful" },
  { id: "sedih", label: "Sedih", promptDesc: "murung, lirih, dan berat hati", styleEn: "sad" },
  { id: "marah", label: "Marah", promptDesc: "tegas, panas, dan penuh tekanan", styleEn: "angry" },
  { id: "takut", label: "Takut", promptDesc: "gemetar, waspada, dan cemas", styleEn: "fearful" },
  { id: "jijik", label: "Jijik", promptDesc: "enggan, muak, dan mengernyit", styleEn: "disgusted" },
  { id: "kaget", label: "Kaget", promptDesc: "terperanjat, spontan, dan tiba-tiba", styleEn: "startled" },
  { id: "sinis", label: "Sinis", promptDesc: "menyindir, dingin, dan sarkastis", styleEn: "sarcastic" },
  { id: "lembut", label: "Lembut", promptDesc: "hangat, halus, dan menenangkan", styleEn: "gentle and soft" },
];

export const VOCALIZATION_TAGS: VocalizationTagDef[] = [
  {
    id: "laughing",
    labelId: "Tertawa",
    editorToken: "[Tertawa]",
    modelToken: "<laugh>",
  },
  {
    id: "chuckles",
    labelId: "Terkekeh",
    editorToken: "[Terkekeh]",
    modelToken: "<chuckle>",
  },
  {
    id: "sighs",
    labelId: "Menghela napas",
    editorToken: "[Menghela napas]",
    modelToken: "<sigh>",
  },
  {
    id: "crying",
    labelId: "Terisak",
    editorToken: "[Terisak]",
    modelToken: "<cry>",
  },
  {
    id: "whispering",
    labelId: "Berbisik",
    editorToken: "[Berbisik]",
    modelToken: "<whispers>",
  },
  {
    id: "shouting",
    labelId: "Berteriak",
    editorToken: "[Berteriak]",
    modelToken: "<shout>",
  },
  {
    id: "clears-throat",
    labelId: "Batuk kecil",
    editorToken: "[Batuk kecil]",
    modelToken: "<cough>",
  },
  {
    id: "short-pause",
    labelId: "Jeda pendek",
    editorToken: "[Jeda pendek]",
    modelToken: "<short pause>",
  },
  {
    id: "long-pause",
    labelId: "Jeda panjang",
    editorToken: "[Jeda panjang]",
    modelToken: "<long pause>",
  },
];

export const SAMPLE_DIALOGUE_SCRIPT = `Pak Budi: Eh, kopi susu gula aren satu lagi dong, Bang! Dari tadi ditungguin nih.
Bu Ratna: Sebentar Pak Budi, [Menghela napas] ini gorengan baru aja masuk wajan, jangan buru-buru.
Raka: [Terkekeh] Sabar, Pak! Ibu kos aja kalau nagih bulanan nggak segitunya.
Bu Ratna: Eh Raka, [Berteriak] ngomongin saya barusan ya?! Bayar listrik bulan ini belum lunas lho!`;
