import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import de from "./locales/de.json";
import en from "./locales/en.json";

/**
 * i18n (i18next + react-i18next, MIT).
 *
 * - Englisch ist die Fallback-Sprache: fehlende Keys fallen auf EN zurück.
 * - Detector: erst Browser-Sprache, sonst EN. Eine explizite Wahl wird in
 *   localStorage gespeichert und hat Vorrang vor der Browser-Erkennung.
 * - Neue Sprachen: JSON-Resource hier registrieren und in LOCALES ergänzen.
 */
export const STORAGE_KEY = "grasp.lang";
export const FALLBACK_LNG = "en";
export const LOCALES = [
  { code: "en", label: "English", flag: "🇬🇧" },
  { code: "de", label: "Deutsch", flag: "🇩🇪" },
] as const;
export type LocaleCode = (typeof LOCALES)[number]["code"];

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
      de: { translation: de },
    },
    fallbackLng: FALLBACK_LNG,
    supportedLngs: LOCALES.map((l) => l.code),
    // Nur-supported-Sprachen aus der Browser-Erkennung übernehmen; der
    // Rest (z.B. Browser auf Französisch) fällt automatisch auf EN zurück.
    nonExplicitSupportedLngs: true,
    load: "languageOnly",
    interpolation: { escapeValue: false }, // React escaped bereits
    detection: {
      order: ["localStorage", "navigator", "htmlTag"],
      caches: ["localStorage"],
      lookupLocalStorage: STORAGE_KEY,
    },
  });

/** Sprache setzen und in localStorage persistieren. */
export function setLanguage(code: string) {
  void i18n.changeLanguage(code);
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // Storage blockiert (Privatmodus) — Sitzungssprache gilt trotzdem.
  }
}

export default i18n;