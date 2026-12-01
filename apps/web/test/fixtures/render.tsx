import type { ReactNode } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { TextContext, textFor, type Language } from "../../src/i18n";

export function renderToStaticMarkup(element: ReactNode, language: Language = "zh-CN"): string {
  return render(<TextContext.Provider value={textFor(language)}>{element}</TextContext.Provider>);
}
