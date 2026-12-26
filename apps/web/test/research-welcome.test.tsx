import { expect, test } from "bun:test";
import { ResearchWelcome } from "../src/components/ResearchWelcome";
import type { Preferences } from "../src/client/contract";
import { renderToStaticMarkup } from "./fixtures/render";

function welcome(preferences: Partial<Preferences> = {}, offline = false, marketUnavailable = false) {
  return renderToStaticMarkup(<ResearchWelcome preferences={{ model: "saved", source: "none", portfolio: "", ...preferences }}
    offline={offline} marketUnavailable={marketUnavailable} hasDraft onChoose={() => {}} onReconnect={() => {}} onSettings={() => {}} />);
}

test("a retained empty session offers reconnect instead of suggesting that a cached model is connected", () => {
  const html = welcome({ modelCredentialsConfigured: true }, true);
  expect(html).toContain("研究服务已断开");
  expect(html).toContain("重试连接");
  expect(html).not.toContain("已连接");
  expect(html).not.toContain("starter-questions");
});

test("first-question guidance distinguishes model setup, selected source credentials and the independent quote feed", () => {
  expect(welcome({ model: "" })).toContain("检查模型设置");
  expect(welcome({ modelCredentialsConfigured: false })).toContain("检查模型设置");
  const researchSources = [
    { id: "tushare", label: "Tushare", requiresCredential: true, credentialConfigured: false },
    { id: "akshare", label: "AKShare", requiresCredential: false, credentialConfigured: false },
  ] as const;
  expect(welcome({ researchSources, researchSource: "tushare" })).toContain("检查数据源");
  const publicFeed = welcome({ researchSources, researchSource: "akshare" }, false, true);
  expect(publicFeed).toContain("行情概览暂不可用");
  expect(publicFeed).not.toContain("检查数据源");
  expect(welcome()).toContain("starter-questions");
  expect(welcome()).not.toContain("已连接");
});
