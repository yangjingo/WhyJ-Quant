import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Header } from "../src/components/Chrome";

test("the header exposes the three ordered actions and reports the open overview", () => {
  const noop = () => {};
  const props = { title: "A long research session", code: "300308.SZ", sidebar: true, overview: true,
    onSidebar: noop, onNew: noop, onSettings: noop, onOverview: noop };
  const web = renderToStaticMarkup(<Header {...props} desktop={false} />);
  expect(web).toContain('alt="WhyJ Quant"');
  expect(web).toContain('aria-label="收起会话侧栏 · A long research session"');
  expect(web).toContain('aria-label="行情概览" title="行情概览" aria-expanded="true" aria-controls="overview"');
  expect(web.indexOf('aria-label="新建会话"')).toBeLessThan(web.indexOf('aria-label="界面设置"'));
  expect(web.indexOf('aria-label="界面设置"')).toBeLessThan(web.indexOf('aria-label="行情概览"'));
  expect(web).toContain("lucide.svg#chart-no-axes-combined");
  expect(web).toContain("lucide.svg#messages-square");
  expect(web).not.toContain("工作区已连接");
  expect(renderToStaticMarkup(<Header {...props} desktop />)).not.toContain("logo-mark.svg");
});
