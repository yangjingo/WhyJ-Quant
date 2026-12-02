import assert from "node:assert/strict";
import { join } from "node:path";
import { advanceFixture } from "./review-host-control.mjs";

export async function exerciseSessionActions(page, { control, output, prefix = "session-actions" }) {
  const exact = name => ({ name, exact: true });
  const button = name => page.getByRole("button", exact(name));
  const sidebar = page.locator("#projects");
  const toggle = page.locator("#projectSwitch");
  const input = page.locator("#input");
  const title = page.locator("#sessionTitle");
  const row = name => sidebar.locator(".session-row").filter({ has: page.getByText(name, { exact: true }) });
  const actions = name => row(name).getByRole("button", exact("Session actions · " + name));
  const shot = async name => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: join(output, prefix + "-" + name + ".png"), animations: "disabled" });
  };
  const hasTitle = name => page.waitForFunction(value => document.querySelector("#sessionTitle")?.textContent?.endsWith(value), name);
  const openSidebar = async () => { if (!await sidebar.isVisible()) await toggle.click(); };
  const clickAction = async (name, action) => {
    if (await actions(name).getAttribute("aria-expanded") !== "true") await actions(name).click();
    await row(name).getByRole("button", exact(action)).click();
  };
  const chooseRow = (name) => row(name).locator(".session-select").press("Enter");
  const rename = async name => {
    await title.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Session Name", { exact: true }).fill(name);
    await dialog.getByRole("button", exact("Save Name")).click();
    await hasTitle(name);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  };

  const target = "Archive this conversation";
  const current = "Keep this conversation";
  await page.locator("#input:enabled").waitFor();
  await rename(target);
  await input.fill("Check the synthetic calculation");
  await input.press("Enter");
  for (let step = 0; step < 5; step++) await advanceFixture(control);
  await page.locator(".turn-assistant[data-state=settled]").last().waitFor();
  await button("Send question").waitFor();
  await input.fill("Archived draft survives");
  await button("New session").click();
  await hasTitle("New research");
  await rename(current);
  await input.fill("Keep the selected draft");

  await openSidebar();
  await actions(target).press("Enter");
  const menu = row(target).getByRole("group", exact("Session actions · " + target));
  await menu.waitFor();
  await shot("menu-wide");
  await menu.getByRole("button", exact("Pin")).press("Escape");
  await menu.waitFor({ state: "hidden" });
  assert.equal(await actions(target).evaluate(button => button === document.activeElement), true);
  await clickAction(target, "Pin");
  assert.equal(await row(target).locator("use[href$='#pin']").count(), 1);
  await clickAction(target, "Unpin");
  assert.equal(await row(target).locator("use[href$='#pin']").count(), 0);
  await hasTitle(current);

  await clickAction(target, "Archive session");
  await row(target).waitFor({ state: "hidden" });
  await hasTitle(current);
  await page.reload();
  await hasTitle(current);
  assert.equal(await input.inputValue(), "Keep the selected draft");
  await page.setViewportSize({ width: 390, height: 844 });
  await openSidebar();
  await sidebar.getByRole("button", exact("Archived")).click();
  await sidebar.getByRole("button", exact("Search sessions")).click();
  await sidebar.getByRole("textbox", exact("Search sessions")).fill("archive this");
  await row(target).waitFor();
  assert.equal(await sidebar.locator(".session-row").count(), 1);
  await shot("search-archived-narrow");
  await chooseRow(target);
  await hasTitle(target);
  assert.equal(await input.inputValue(), "Archived draft survives");
  await page.locator(".turn-assistant[data-state=settled]").last().waitFor();
  await openSidebar();
  await sidebar.getByRole("button", exact("Archived")).click();
  await clickAction(target, "Restore session");
  await row(target).waitFor({ state: "hidden" });
  await sidebar.getByRole("button", exact("Sessions")).click();
  await chooseRow(target);
  await hasTitle(target);
  await input.fill("Run this follow-up in the background");
  await input.press("Enter");
  const stop = button("Stop response").and(page.locator("#send:enabled"));
  await stop.waitFor();
  await openSidebar();
  await chooseRow(current);
  await hasTitle(current);
  await openSidebar();
  await actions(target).click();
  const backgroundArchive = row(target).getByRole("button", exact("Archive session"));
  assert.equal(await backgroundArchive.isDisabled(), true);
  for (let step = 0; step < 5; step++) await advanceFixture(control);
  await backgroundArchive.and(page.locator("button:enabled")).waitFor();
  assert.equal(await row(target).getByRole("button", exact("Delete session…")).isEnabled(), true);
  await shot("background-settled-narrow");
  await backgroundArchive.press("Escape");

  await input.fill("Start a controlled run");
  await input.press("Enter");
  await stop.waitFor();
  await openSidebar();
  await actions(current).click();
  assert.equal(await row(current).getByRole("button", exact("Archive session")).isDisabled(), true);
  assert.equal(await row(current).getByRole("button", exact("Delete session…")).isDisabled(), true);
  await actions(current).click();
  await clickAction(target, "Delete session…");
  const confirm = page.getByRole("dialog", exact("Confirm session deletion"));
  await confirm.waitFor();
  await shot("confirm-delete-narrow");

  const rpc = "**/api/workbench/rpc";
  const staleDelete = async route => {
    const payload = route.request().postDataJSON();
    if (payload?.method !== "deleteSession") return route.continue();
    const [request] = payload.args;
    assert.ok(request.expectedRevision > 0);
    await route.continue({ postData: JSON.stringify({ ...payload, args: [{ ...request, expectedRevision: 0 }] }) });
  };
  const isWeb = page.url().startsWith("http");
  if (isWeb) {
    await page.route(rpc, staleDelete);
    try {
      await confirm.getByRole("button", exact("Delete session")).click();
      await confirm.getByRole("alert").waitFor();
    } finally { await page.unroute(rpc, staleDelete); }
    assert.equal(await confirm.getByRole("alert").innerText(), "The session changed. Reload and try again.");
    await confirm.getByRole("button", exact("Cancel")).click();
    await row(target).waitFor();
    await clickAction(target, "Delete session…");
  } else {
    await confirm.getByRole("button", exact("Cancel")).click();
    await row(target).waitFor();
    await clickAction(target, "Delete session…");
  }
  await confirm.getByRole("button", exact("Delete session")).click();
  await confirm.waitFor({ state: "hidden" });
  await row(target).waitFor({ state: "hidden" });
  await hasTitle(current);
  await stop.waitFor();
  await shot("after-delete-narrow");
  await toggle.click();
  await button("Stop response").click();
  await button("Send question").waitFor();
  return { pin: true, archiveAndRestore: true, archivedSearch: true, drafts: true, staleDelete: isWeb, activeRunGuard: true, backgroundCompletion: true, targetedDelete: true };
}

export async function captureSessionActions(browser, fixture, output) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 },
    recordVideo: { dir: join(output, "session-actions-video") } });
  try {
    const page = await context.newPage();
    await page.goto(fixture.origin);
    return await exerciseSessionActions(page, { control: fixture.control, output });
  } finally { await context.close(); }
}
