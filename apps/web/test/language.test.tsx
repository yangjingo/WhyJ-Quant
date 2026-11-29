import { expect, test } from "bun:test";
import { Header } from "../src/components/Chrome";
import { textFor } from "../src/i18n";
import { defaultClientSettings, readClientSettings, writeClientSettings } from "../src/state/client-settings";
import { renderToStaticMarkup } from "./fixtures/render";

test("legacy and invalid language settings default to English without resetting other settings", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  let value: string | null = null;
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    localStorage: { getItem: () => value, setItem: (_key: string, text: string) => { value = text; } },
  } });
  try {
    expect(readClientSettings()).toEqual(defaultClientSettings);
    value = JSON.stringify({ fontSize: 18, sendKey: "ctrl-enter", language: "fr" });
    expect(readClientSettings()).toEqual({ fontSize: 18, sendKey: "ctrl-enter", language: "en" });
    value = JSON.stringify({ fontSize: 16, sendKey: "ctrl-enter" });
    expect(readClientSettings()).toEqual({ fontSize: 16, sendKey: "ctrl-enter", language: "en" });
    expect(writeClientSettings({ ...defaultClientSettings, language: "zh-CN" })).toBe(true);
    expect(readClientSettings().language).toBe("zh-CN");
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("the toolbar changes its accessible labels and keeps the session name as written", () => {
  const noop = () => {};
  const header = <Header title="我的研究" code="" desktop={false} sidebar={false} overview={false}
    onSidebar={noop} onNew={noop} onSettings={noop} onOverview={noop} />;
  expect(renderToStaticMarkup(header, "en")).toContain('aria-label="Market Overview"');
  expect(renderToStaticMarkup(header, "en")).toContain("我的研究");
  expect(renderToStaticMarkup(header)).toContain('aria-label="行情概览"');
  expect(textFor("en")("{0} 秒", [10])).toBe("10 s");
});
