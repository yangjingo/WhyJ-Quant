import { createContext, useContext } from "react";
import type { WorkspaceSummary } from "./client/contract";
import english from "./messages.en.json";

export type Language = "en" | "zh-CN";
export type Translate = (message: string, values?: readonly unknown[]) => string;

function translator(messages?: Readonly<Record<string, string>>): Translate {
  return (message, values) => {
    const key = message.trim();
    const translated = messages && Object.hasOwn(messages, key)
      ? message.replace(key, () => messages[key]!)
      : message;
    return values ? translated.replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)] ?? "")) : translated;
  };
}

export const chineseText = translator();
const englishText = translator(english);
export function textFor(language: Language): Translate {
  return language === "zh-CN" ? chineseText : englishText;
}

export const TextContext = createContext(englishText);
export function useText(): Translate { return useContext(TextContext); }

export function displaySessionName(session: WorkspaceSummary, t: Translate): string {
  return session.runCount === 0 && session.name === "新研究" ? t("新研究") : session.name;
}
