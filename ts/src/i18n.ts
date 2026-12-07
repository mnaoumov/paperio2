/* eslint-disable perfectionist/sort-modules -- engine declarations are kept in the original bundle's dependency order: an alphabetical module sort would reorder `extends` subclasses before their base classes (breaking class init at runtime) and split `no-magic-numbers` disable blocks. Per-line disables cannot be kept stable since perfectionist 5.12 pins each disabled node and re-sorts the rest around it. */
export const LANGUAGE_CODE_LENGTH = 2;

export interface LanguageStrings {
  readonly bestScore: string;
  readonly bestTxt: string;
  readonly btnContinue: string;
  readonly btnPlay: string;
  readonly btnSelect: string;
  readonly defaultPlayerName: string;
  readonly extraLife: string;
  readonly killText: string;
  readonly menu: string;
  readonly messages: string[];
  readonly newText: string;
  readonly nosupport: string;
  readonly placeholderText: string;
  readonly playAgain: string;
  readonly playersKilled: string;
  readonly timePlayed: string;
  readonly yourScore: string;
}
export interface Language {
  readonly lng: LanguageStrings;
  readonly name: string;
}
export const russianLanguage: Language = {
  lng: {
    bestScore: 'ЛУЧШИЙ РЕЗУЛЬТАТ',
    bestTxt: 'ЛУЧШИЙ',
    btnContinue: 'ПРОДОЛЖИТЬ',
    btnPlay: 'ИГРАТЬ',
    btnSelect: 'ВЫБРАТЬ',
    defaultPlayerName: 'Игрок',
    extraLife: 'ДОПОЛНИТЕЛЬНАЯ ЖИЗНЬ!',
    killText: 'Убит',
    menu: 'МЕНЮ',
    messages: ['Не знаете как играть?', 'Коснитесь экрана для управления', 'Пересекайте хвосты противников и не позволяйте им пересечь свой!', 'Захватите всю карту'],
    newText: 'НОВЫЙ',
    nosupport: 'Игра не поддерживается на вашем браузере',
    placeholderText: 'Ваше имя',
    playAgain: 'ИГРАТЬ СНОВА',
    playersKilled: 'УБИТО',
    timePlayed: 'ДЛИТЕЛЬНОСТЬ',
    yourScore: 'ВАШ РЕЗУЛЬТАТ'
  },
  name: 'ru'
};

export type LanguagesData = Record<string, Partial<LanguageStrings>>;
export const list3: Language[] = [];
export function buildLanguageList(languagesData: LanguagesData): void {
  const {
    en
  } = languagesData;
  Object.keys(languagesData).forEach((languageName) => {
    const languageStrings = languagesData[languageName];
    list3.push({
      lng: ({ ...(en ?? {}), ...(languageStrings ?? {}) }) as LanguageStrings,
      name: languageName
    });
  });
}
// eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing, @typescript-eslint/no-unnecessary-condition, @typescript-eslint/prefer-optional-chain -- defensive navigator.languages feature-detection for old browsers (lib.dom types it as always-present), and an empty-string language code must fall through to the next candidate, so `||` (falsy fallback) is intentional.
export const browserLanguageCode = ((navigator.languages && navigator.languages.length && navigator.languages[0]) || navigator.userLanguage || navigator.language || navigator.browserLanguage || 'en').slice(0, LANGUAGE_CODE_LENGTH).toLowerCase();
export function findDefaultLanguage(): Language | undefined {
  return list3.find((language: Language) => language.name === browserLanguageCode) ?? list3.find((language: Language) => language.name === 'en');
}
/* eslint-enable perfectionist/sort-modules -- end of the dependency-ordered engine declarations. */
