// TinyASR language packs and the languages they support (75 languages, 38 packs).

export const PACKS: Record<string, { size: number; languages: string[] }> = {
  "am": {
    "size": 36730123,
    "languages": [
      "am"
    ]
  },
  "ar": {
    "size": 31288207,
    "languages": [
      "ar"
    ]
  },
  "be": {
    "size": 36771925,
    "languages": [
      "be"
    ]
  },
  "bg-sr-hr-bs-sl-mk": {
    "size": 36792926,
    "languages": [
      "bg",
      "sr",
      "hr",
      "bs",
      "sl",
      "mk"
    ]
  },
  "bn": {
    "size": 35834382,
    "languages": [
      "bn"
    ]
  },
  "el": {
    "size": 35845004,
    "languages": [
      "el"
    ]
  },
  "en-es-it-pt": {
    "size": 32201841,
    "languages": [
      "es",
      "it",
      "pt"
    ]
  },
  "en-fa": {
    "size": 30111631
  },
  "en-km": {
    "size": 30127841,
    "languages": [
      "km"
    ]
  },
  "en-ru-uk": {
    "size": 33400935,
    "languages": [
      "en",
      "ru",
      "uk"
    ]
  },
  "fa": {
    "size": 35815700,
    "languages": [
      "fa"
    ]
  },
  "fr-de": {
    "size": 32274593,
    "languages": [
      "fr",
      "de"
    ]
  },
  "gu-bn-pa-si-or-as": {
    "size": 38290793,
    "languages": [
      "gu",
      "pa",
      "si",
      "or",
      "as"
    ]
  },
  "he": {
    "size": 37799563,
    "languages": [
      "he"
    ]
  },
  "hi-mr-ur": {
    "size": 31845599,
    "languages": [
      "hi",
      "mr",
      "ur"
    ]
  },
  "hu-fi-et": {
    "size": 37774766,
    "languages": [
      "hu",
      "fi",
      "et"
    ]
  },
  "id-ms": {
    "size": 31307751,
    "languages": [
      "id",
      "ms"
    ]
  },
  "ja": {
    "size": 38764152,
    "languages": [
      "ja"
    ]
  },
  "ka-hy": {
    "size": 36813389,
    "languages": [
      "ka",
      "hy"
    ]
  },
  "kk-ky": {
    "size": 37766871,
    "languages": [
      "kk",
      "ky"
    ]
  },
  "ko": {
    "size": 37771646,
    "languages": [
      "ko"
    ]
  },
  "ku": {
    "size": 36787172,
    "languages": [
      "ku"
    ]
  },
  "lt-lv": {
    "size": 36807639,
    "languages": [
      "lt",
      "lv"
    ]
  },
  "mn": {
    "size": 36715471,
    "languages": [
      "mn"
    ]
  },
  "my": {
    "size": 35838550,
    "languages": [
      "my"
    ]
  },
  "nl-sv-no-da-is-af": {
    "size": 38278216,
    "languages": [
      "nl",
      "sv",
      "no",
      "da",
      "is",
      "af"
    ]
  },
  "pl-cs-sk": {
    "size": 31813790,
    "languages": [
      "pl",
      "cs",
      "sk"
    ]
  },
  "ro-sq": {
    "size": 36809390,
    "languages": [
      "ro",
      "sq"
    ]
  },
  "ta-te-kn-ml": {
    "size": 38749394,
    "languages": [
      "ta",
      "te",
      "kn",
      "ml"
    ]
  },
  "tg": {
    "size": 36742404,
    "languages": [
      "tg"
    ]
  },
  "th-lo": {
    "size": 36804890,
    "languages": [
      "th",
      "lo"
    ]
  },
  "tk": {
    "size": 36778359,
    "languages": [
      "tk"
    ]
  },
  "tr-az": {
    "size": 31313514,
    "languages": [
      "tr",
      "az"
    ]
  },
  "tt-ba": {
    "size": 37754690,
    "languages": [
      "tt",
      "ba"
    ]
  },
  "uz": {
    "size": 34192850,
    "languages": [
      "uz"
    ]
  },
  "vi": {
    "size": 36794081,
    "languages": [
      "vi"
    ]
  },
  "yue": {
    "size": 39728127,
    "languages": [
      "yue"
    ]
  },
  "zh": {
    "size": 37248441,
    "languages": [
      "zh"
    ]
  }
};

export interface LanguageInfo { code: string; label: string; pack: string; }

export const LANGUAGES: LanguageInfo[] = [
  {
    "code": "en",
    "label": "English",
    "pack": "en-ru-uk"
  },
  {
    "code": "ru",
    "label": "Russian",
    "pack": "en-ru-uk"
  },
  {
    "code": "uk",
    "label": "Ukrainian",
    "pack": "en-ru-uk"
  },
  {
    "code": "es",
    "label": "Spanish",
    "pack": "en-es-it-pt"
  },
  {
    "code": "it",
    "label": "Italian",
    "pack": "en-es-it-pt"
  },
  {
    "code": "pt",
    "label": "Portuguese",
    "pack": "en-es-it-pt"
  },
  {
    "code": "fr",
    "label": "French",
    "pack": "fr-de"
  },
  {
    "code": "de",
    "label": "German",
    "pack": "fr-de"
  },
  {
    "code": "bg",
    "label": "Bulgarian",
    "pack": "bg-sr-hr-bs-sl-mk"
  },
  {
    "code": "sr",
    "label": "Serbian",
    "pack": "bg-sr-hr-bs-sl-mk"
  },
  {
    "code": "hr",
    "label": "Croatian",
    "pack": "bg-sr-hr-bs-sl-mk"
  },
  {
    "code": "bs",
    "label": "Bosnian",
    "pack": "bg-sr-hr-bs-sl-mk"
  },
  {
    "code": "sl",
    "label": "Slovenian",
    "pack": "bg-sr-hr-bs-sl-mk"
  },
  {
    "code": "mk",
    "label": "Macedonian",
    "pack": "bg-sr-hr-bs-sl-mk"
  },
  {
    "code": "bn",
    "label": "Bengali",
    "pack": "bn"
  },
  {
    "code": "gu",
    "label": "Gujarati",
    "pack": "gu-bn-pa-si-or-as"
  },
  {
    "code": "pa",
    "label": "Punjabi",
    "pack": "gu-bn-pa-si-or-as"
  },
  {
    "code": "si",
    "label": "Sinhala",
    "pack": "gu-bn-pa-si-or-as"
  },
  {
    "code": "or",
    "label": "Odia",
    "pack": "gu-bn-pa-si-or-as"
  },
  {
    "code": "as",
    "label": "Assamese",
    "pack": "gu-bn-pa-si-or-as"
  },
  {
    "code": "hi",
    "label": "Hindi",
    "pack": "hi-mr-ur"
  },
  {
    "code": "mr",
    "label": "Marathi",
    "pack": "hi-mr-ur"
  },
  {
    "code": "ur",
    "label": "Urdu",
    "pack": "hi-mr-ur"
  },
  {
    "code": "hu",
    "label": "Hungarian",
    "pack": "hu-fi-et"
  },
  {
    "code": "fi",
    "label": "Finnish",
    "pack": "hu-fi-et"
  },
  {
    "code": "et",
    "label": "Estonian",
    "pack": "hu-fi-et"
  },
  {
    "code": "id",
    "label": "Indonesian",
    "pack": "id-ms"
  },
  {
    "code": "ms",
    "label": "Malay",
    "pack": "id-ms"
  },
  {
    "code": "ka",
    "label": "Georgian",
    "pack": "ka-hy"
  },
  {
    "code": "hy",
    "label": "Armenian",
    "pack": "ka-hy"
  },
  {
    "code": "kk",
    "label": "Kazakh",
    "pack": "kk-ky"
  },
  {
    "code": "ky",
    "label": "Kyrgyz",
    "pack": "kk-ky"
  },
  {
    "code": "lt",
    "label": "Lithuanian",
    "pack": "lt-lv"
  },
  {
    "code": "lv",
    "label": "Latvian",
    "pack": "lt-lv"
  },
  {
    "code": "nl",
    "label": "Dutch",
    "pack": "nl-sv-no-da-is-af"
  },
  {
    "code": "sv",
    "label": "Swedish",
    "pack": "nl-sv-no-da-is-af"
  },
  {
    "code": "no",
    "label": "Norwegian",
    "pack": "nl-sv-no-da-is-af"
  },
  {
    "code": "da",
    "label": "Danish",
    "pack": "nl-sv-no-da-is-af"
  },
  {
    "code": "is",
    "label": "Icelandic",
    "pack": "nl-sv-no-da-is-af"
  },
  {
    "code": "af",
    "label": "Afrikaans",
    "pack": "nl-sv-no-da-is-af"
  },
  {
    "code": "pl",
    "label": "Polish",
    "pack": "pl-cs-sk"
  },
  {
    "code": "cs",
    "label": "Czech",
    "pack": "pl-cs-sk"
  },
  {
    "code": "sk",
    "label": "Slovak",
    "pack": "pl-cs-sk"
  },
  {
    "code": "ro",
    "label": "Romanian",
    "pack": "ro-sq"
  },
  {
    "code": "sq",
    "label": "Albanian",
    "pack": "ro-sq"
  },
  {
    "code": "ta",
    "label": "Tamil",
    "pack": "ta-te-kn-ml"
  },
  {
    "code": "te",
    "label": "Telugu",
    "pack": "ta-te-kn-ml"
  },
  {
    "code": "kn",
    "label": "Kannada",
    "pack": "ta-te-kn-ml"
  },
  {
    "code": "ml",
    "label": "Malayalam",
    "pack": "ta-te-kn-ml"
  },
  {
    "code": "tr",
    "label": "Turkish",
    "pack": "tr-az"
  },
  {
    "code": "az",
    "label": "Azerbaijani",
    "pack": "tr-az"
  },
  {
    "code": "tt",
    "label": "Tatar",
    "pack": "tt-ba"
  },
  {
    "code": "ba",
    "label": "Bashkir",
    "pack": "tt-ba"
  },
  {
    "code": "am",
    "label": "Amharic",
    "pack": "am"
  },
  {
    "code": "ar",
    "label": "Arabic",
    "pack": "ar"
  },
  {
    "code": "be",
    "label": "Belarusian",
    "pack": "be"
  },
  {
    "code": "el",
    "label": "Greek",
    "pack": "el"
  },
  {
    "code": "fa",
    "label": "Persian",
    "pack": "fa"
  },
  {
    "code": "he",
    "label": "Hebrew",
    "pack": "he"
  },
  {
    "code": "ja",
    "label": "Japanese",
    "pack": "ja"
  },
  {
    "code": "ko",
    "label": "Korean",
    "pack": "ko"
  },
  {
    "code": "km",
    "label": "Khmer",
    "pack": "en-km"
  },
  {
    "code": "ku",
    "label": "Kurdish",
    "pack": "ku"
  },
  {
    "code": "mn",
    "label": "Mongolian",
    "pack": "mn"
  },
  {
    "code": "my",
    "label": "Burmese",
    "pack": "my"
  },
  {
    "code": "tg",
    "label": "Tajik",
    "pack": "tg"
  },
  {
    "code": "tk",
    "label": "Turkmen",
    "pack": "tk"
  },
  {
    "code": "uz",
    "label": "Uzbek",
    "pack": "uz"
  },
  {
    "code": "vi",
    "label": "Vietnamese",
    "pack": "vi"
  },
  {
    "code": "zh",
    "label": "Chinese",
    "pack": "zh"
  },
  {
    "code": "yue",
    "label": "Cantonese",
    "pack": "yue"
  },
  {
    "code": "th",
    "label": "Thai",
    "pack": "th-lo"
  },
  {
    "code": "lo",
    "label": "Lao",
    "pack": "th-lo"
  }
];

export const LANGUAGE_BY_CODE = new Map<string, LanguageInfo>(LANGUAGES.map((l) => [l.code, l]));

export function languageByCode(code: string): LanguageInfo | undefined {
  return LANGUAGE_BY_CODE.get(String(code || "").toLowerCase());
}

export function packsForLanguages(codes: string[]): string[] {
  const set = new Set<string>();
  for (const code of codes || []) {
    const lang = languageByCode(code);
    if (lang) set.add(lang.pack);
  }
  return Array.from(set);
}

export function formatBytes(bytes: number): string {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024 * 1024) return (n / (1024 * 1024 * 1024)).toFixed(2) + " GB";
  if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + " MB";
  if (n >= 1024) return Math.round(n / 1024) + " KB";
  return Math.round(n) + " B";
}
