(function () {
  const LOCALE_DEFINITIONS = [
    { key: 'zh', endonym: '简体中文', englishName: 'Chinese (Simplified)', region: 'asia' },
    { key: 'zh-TW', endonym: '繁體中文', englishName: 'Chinese (Traditional)', region: 'asia' },
    { key: 'ja', endonym: '日本語', englishName: 'Japanese', region: 'asia' },
    { key: 'ko', endonym: '한국어', englishName: 'Korean', region: 'asia' },
    { key: 'hi', endonym: 'हिन्दी', englishName: 'Hindi', region: 'asia' },
    { key: 'th', endonym: 'ไทย', englishName: 'Thai', region: 'asia' },
    { key: 'vi', endonym: 'Tiếng Việt', englishName: 'Vietnamese', region: 'asia' },
    { key: 'id', endonym: 'Bahasa Indonesia', englishName: 'Indonesian', region: 'asia' },
    { key: 'ms', endonym: 'Bahasa Melayu', englishName: 'Malay', region: 'asia' },
    { key: 'si', endonym: 'සිංහල', englishName: 'Sinhala', region: 'asia' },
    { key: 'my', endonym: 'မြန်မာဘာသာ', englishName: 'Burmese', region: 'asia' },
    { key: 'km', endonym: 'ខ្មែរ', englishName: 'Khmer', region: 'asia' },
    { key: 'lo', endonym: 'ລາວ', englishName: 'Lao', region: 'asia' },
    { key: 'fil', endonym: 'Filipino', englishName: 'Filipino', region: 'asia' },
    { key: 'en', endonym: 'English', englishName: 'English', region: 'europe' },
    { key: 'fr', endonym: 'Français', englishName: 'French', region: 'europe' },
    { key: 'de', endonym: 'Deutsch', englishName: 'German', region: 'europe' },
    { key: 'es', endonym: 'Español', englishName: 'Spanish', region: 'europe' },
    { key: 'ru', endonym: 'Русский', englishName: 'Russian', region: 'europe' },
    { key: 'it', endonym: 'Italiano', englishName: 'Italian', region: 'europe' },
    { key: 'pt', endonym: 'Português (Portugal)', englishName: 'Portuguese (Portugal)', region: 'europe' },
    { key: 'pt-BR', endonym: 'Português (Brasil)', englishName: 'Portuguese (Brazil)', region: 'europe' },
    { key: 'nl', endonym: 'Nederlands', englishName: 'Dutch', region: 'europe' },
    { key: 'pl', endonym: 'Polski', englishName: 'Polish', region: 'europe' },
    { key: 'cs', endonym: 'Čeština', englishName: 'Czech', region: 'europe' },
    { key: 'hu', endonym: 'Magyar', englishName: 'Hungarian', region: 'europe' },
    { key: 'ro', endonym: 'Română', englishName: 'Romanian', region: 'europe' },
    { key: 'bg', endonym: 'Български', englishName: 'Bulgarian', region: 'europe' },
    { key: 'hr', endonym: 'Hrvatski', englishName: 'Croatian', region: 'europe' },
    { key: 'sr', endonym: 'Српски', englishName: 'Serbian', region: 'europe' },
    { key: 'sk', endonym: 'Slovenčina', englishName: 'Slovak', region: 'europe' },
    { key: 'sl', endonym: 'Slovenščina', englishName: 'Slovenian', region: 'europe' },
    { key: 'da', endonym: 'Dansk', englishName: 'Danish', region: 'europe' },
    { key: 'sv', endonym: 'Svenska', englishName: 'Swedish', region: 'europe' },
    { key: 'nb', endonym: 'Norsk bokmål', englishName: 'Norwegian Bokmål', region: 'europe' },
    { key: 'fi', endonym: 'Suomi', englishName: 'Finnish', region: 'europe' },
    { key: 'el', endonym: 'Ελληνικά', englishName: 'Greek', region: 'europe' },
    { key: 'et', endonym: 'Eesti', englishName: 'Estonian', region: 'europe' },
    { key: 'lv', endonym: 'Latviešu', englishName: 'Latvian', region: 'europe' },
    { key: 'lt', endonym: 'Lietuvių', englishName: 'Lithuanian', region: 'europe' },
    { key: 'ca', endonym: 'Català', englishName: 'Catalan', region: 'europe' },
    { key: 'eu', endonym: 'Euskara', englishName: 'Basque', region: 'europe' },
    { key: 'gl', endonym: 'Galego', englishName: 'Galician', region: 'europe' },
    { key: 'ga', endonym: 'Gaeilge', englishName: 'Irish', region: 'europe' },
    { key: 'is', endonym: 'Íslenska', englishName: 'Icelandic', region: 'europe' },
    { key: 'mt', endonym: 'Malti', englishName: 'Maltese', region: 'europe' },
    { key: 'cy', endonym: 'Cymraeg', englishName: 'Welsh', region: 'europe' },
    { key: 'lb', endonym: 'Lëtzebuergesch', englishName: 'Luxembourgish', region: 'europe' },
    { key: 'mk', endonym: 'Македонски', englishName: 'Macedonian', region: 'europe' },
    { key: 'sq', endonym: 'Shqip', englishName: 'Albanian', region: 'europe' },
    { key: 'be', endonym: 'Беларуская', englishName: 'Belarusian', region: 'europe' },
    { key: 'ar', endonym: 'العربية', englishName: 'Arabic', region: 'mena', rtl: true },
    { key: 'he', endonym: 'עברית', englishName: 'Hebrew', region: 'mena', rtl: true },
    { key: 'fa', endonym: 'فارسی', englishName: 'Persian', region: 'mena', rtl: true },
    { key: 'ur', endonym: 'اردو', englishName: 'Urdu', region: 'mena', rtl: true },
    { key: 'ku', endonym: 'Kurdî', englishName: 'Kurdish', region: 'mena' },
    { key: 'sw', endonym: 'Kiswahili', englishName: 'Swahili', region: 'other' },
    { key: 'ha', endonym: 'Hausa', englishName: 'Hausa', region: 'other' },
    { key: 'zu', endonym: 'isiZulu', englishName: 'Zulu', region: 'other' },
    { key: 'af', endonym: 'Afrikaans', englishName: 'Afrikaans', region: 'other' },
  ];

  const RTL_LOCALES = new Set(
    LOCALE_DEFINITIONS.filter((def) => def.rtl).map((def) => def.key),
  );

  const EXACT_KEY_MAP = new Map();
  for (const def of LOCALE_DEFINITIONS) {
    EXACT_KEY_MAP.set(def.key.toLowerCase(), def.key);
    for (const alias of def.aliases || []) {
      EXACT_KEY_MAP.set(alias.toLowerCase(), def.key);
    }
  }

  function resolveLocaleKey(locale) {
    if (!locale || typeof locale !== 'string') return 'en';
    const raw = locale.trim().replace(/_/g, '-').toLowerCase();
    if (!raw) return 'en';
    if (raw.startsWith('zh')) {
      return /hant|tw|hk|mo/.test(raw) ? 'zh-TW' : 'zh';
    }
    if (EXACT_KEY_MAP.has(raw)) return EXACT_KEY_MAP.get(raw);
    const language = raw.split('-')[0];
    if (language === 'nb' || language === 'nn' || language === 'no') return 'nb';
    if (EXACT_KEY_MAP.has(language)) return EXACT_KEY_MAP.get(language);
    return 'en';
  }

  function isRtlLocale(key) {
    return RTL_LOCALES.has(key);
  }

  if (typeof window !== 'undefined') {
    window.JarvisLocaleMap = { LOCALE_DEFINITIONS, RTL_LOCALES, resolveLocaleKey, isRtlLocale };
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { LOCALE_DEFINITIONS, RTL_LOCALES, resolveLocaleKey, isRtlLocale };
  }
})();
