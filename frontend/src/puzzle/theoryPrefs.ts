export type TheoryMode = 'opponent' | 'lines';

export interface TheoryPrefs {
  openingId: string;
  mode: TheoryMode;
  lineId: string;
}

export const THEORY_KEYS = {
  opening: 'trainer.theoryOpening',
  mode: 'trainer.theoryMode',
  line: 'trainer.theoryLine',
} as const;

export const DEFAULT_THEORY_PREFS: TheoryPrefs = {
  openingId: 'french',
  mode: 'opponent',
  lineId: 'main',
};

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // localStorage может быть недоступен — не критично
  }
}

export function loadTheoryPrefs(): TheoryPrefs {
  const opening = read(THEORY_KEYS.opening);
  const mode = read(THEORY_KEYS.mode);
  const line = read(THEORY_KEYS.line);
  return {
    openingId: opening === 'french' || opening === 'london' ? opening : DEFAULT_THEORY_PREFS.openingId,
    mode: mode === 'lines' || mode === 'opponent' ? mode : DEFAULT_THEORY_PREFS.mode,
    lineId: line || DEFAULT_THEORY_PREFS.lineId,
  };
}

export function saveTheoryPref<K extends keyof TheoryPrefs>(key: K, value: TheoryPrefs[K]): void {
  const storageKey =
    key === 'openingId' ? THEORY_KEYS.opening : key === 'mode' ? THEORY_KEYS.mode : THEORY_KEYS.line;
  write(storageKey, String(value));
}

export function resetTheoryPrefs(): void {
  try {
    window.localStorage.removeItem(THEORY_KEYS.opening);
    window.localStorage.removeItem(THEORY_KEYS.mode);
    window.localStorage.removeItem(THEORY_KEYS.line);
  } catch {
    // ignore
  }
}
