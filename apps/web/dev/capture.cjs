// Called by the Web evidence runner with the Host fixture and the disconnected preview.
async (page, fixture, disconnected) => {
  const errors = [];
  const onError = error => errors.push(error.message());
  const onConsole = message => { if (message.type() === 'error') errors.push(message.text()); };
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const captures = [];
  page.on('pageerror', onError); page.on('console', onConsole);
  const capture = async name => {
    await page.evaluate(() => document.fonts.ready);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ': horizontal overflow');
    await page.screenshot({ path: 'output/web-react/' + name + '.png', scale: 'css' });
    captures.push(name);
  };
  const button = name => page.getByRole('button', { name, exact: true });
  const input = page.locator('#input');
  const sessions = page.locator('#projectSwitch');
  const settings = page.locator('dialog.settings-dialog');
  const overview = page.locator('#overview');
  const canvasLayout = () => overview.evaluate(panel => {
    const box = node => node.getBoundingClientRect();
    const title = box(panel.querySelector('.overview-heading-title h2'));
    const market = box(panel.querySelector('.overview-market'));
    const workspace = box(panel.parentElement);
    return {
      width: box(panel).width, workspaceWidth: workspace.width, right: box(panel).right, workspaceRight: workspace.right,
      aligned: Math.abs(title.left - market.left) < 1, fullWidth: Math.abs(market.right - (box(panel).right - (market.left - box(panel).left))) < 2,
      overflow: panel.scrollWidth - panel.clientWidth,
    };
  });
  const canvasIcons = () => overview.locator('.overview-heading-actions .icon-button').evaluateAll(buttons => buttons.length === 3 && buttons.every(button => {
    const icon = button.querySelector('.ui-icon');
    return button.title === button.getAttribute('aria-label')
      && button.offsetWidth === 44 && button.offsetHeight === 44
      && icon.clientWidth === 14 && icon.clientHeight === 14
      && getComputedStyle(icon).strokeWidth === '1px';
  }));
  const drafts = ['Draft in first session', 'Draft in second session'];
  try {
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.goto(fixture.origin);
    await page.locator('#input:enabled').waitFor();
    await page.locator('#overview .quote-row').first().waitFor();
    const split = await canvasLayout();
    check(split.width >= 400 && split.width <= 420 && split.right === split.workspaceRight && split.aligned && split.fullWidth && split.overflow === 0, 'Canvas split sizing and alignment');
    check(await canvasIcons(), 'Canvas icon size, stroke and accessible tooltips');
    await capture('01-desktop');
    await page.keyboard.press('Tab');
    check(!await overview.locator('.thesis-dashboard, .overview-evidence').count(), 'Manual reviews only appear in Session');
    await button('展开概览').focus();
    check(await button('展开概览').evaluate(el => getComputedStyle(el, '::after').content.includes(el.getAttribute('aria-label'))), 'Canvas expand keyboard tooltip');
    await capture('canvas-expand-keyboard-zh');

    await button('界面设置').click();
    await settings.waitFor();
    const nav = settings.getByRole('navigation', { name: '设置分区' });
    const sections = ['界面', '会话', '模型', '数据'];
    check(JSON.stringify(await nav.getByRole('button').allTextContents()) === JSON.stringify(sections), 'Settings order');
    for (const [index, section] of sections.entries()) {
      await nav.getByRole('button', { name: section, exact: true }).click();
      check(await nav.getByRole('button', { name: section, exact: true }).getAttribute('aria-current') === 'page', 'Setting selection: ' + section);
      await capture('01-settings-' + (index + 1));
    }
    await nav.getByRole('button', { name: '模型', exact: true }).focus();
    await page.keyboard.press('ArrowDown');
    check(await nav.getByRole('button', { name: '数据', exact: true }).evaluate(el => el === document.activeElement), 'Settings keyboard navigation');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    check(await button('界面设置').evaluate(el => el === document.activeElement), 'Settings did not restore focus');

    check(await button('发送问题').isDisabled(), 'Empty input can submit');
    await input.fill('/');
    await page.getByRole('option', { name: /\/config/ }).waitFor();
    await capture('02-commands');
    await input.press('ArrowDown'); await input.press('Tab');
    check(await input.inputValue() === '/resume ', 'Keyboard completion');
    await input.press('Enter');
    await page.locator('#projects').waitFor();
    await button('收起会话').click();
    await input.fill(drafts[0]);
    await button('新建会话').click();
    await page.waitForFunction(() => document.querySelector('#input')?.value === '');
    await input.fill(drafts[1]);
    await sessions.click();
    const otherSession = page.locator('#projects .session-select:not([aria-current=true])').first();
    await otherSession.click();
    await page.waitForFunction(draft => document.querySelector('#input')?.value === draft, drafts[0]);
    await otherSession.click();
    await page.waitForFunction(draft => document.querySelector('#input')?.value === draft, drafts[1]);
    await button('收起会话').click();

    await page.keyboard.press('Tab');
    await button('展开概览').focus();
    const canvasFocus = await button('展开概览').evaluate(element => ({
      glyph: getComputedStyle(element.querySelector('.ui-icon')).color,
      tooltip: getComputedStyle(element, '::after').content,
    }));
    check(canvasFocus.glyph === 'rgb(201, 154, 46)' && canvasFocus.tooltip.includes('展开概览'), 'Canvas keyboard focus and tooltip');
    await page.keyboard.press('Enter');
    check(await button('返回对话').evaluate(el => el === document.activeElement), 'Overview expansion lost focus');
    const expanded = await canvasLayout();
    check(expanded.width === expanded.workspaceWidth && expanded.aligned && expanded.fullWidth && expanded.overflow === 0, 'Canvas expanded sizing and market width');
    await capture('03-expanded-overview');
    await page.setViewportSize({ width: 390, height: 480 });
    const narrow = await canvasLayout();
    check(narrow.width === narrow.workspaceWidth && narrow.aligned && narrow.fullWidth && narrow.overflow === 0, 'Canvas narrow sizing and alignment');
    await capture('04-expanded-overview-narrow');
    await button('返回对话').press('Enter');
    check(await input.inputValue() === drafts[1], 'Returning from Overview lost the draft');
    await overview.waitFor({ state: 'hidden' });
    await button('行情概览').click();
    await overview.waitFor({ state: 'visible' });
    await overview.locator('.quote-row').last().scrollIntoViewIfNeeded();
    await capture('05-narrow-overview');
    await button('行情概览').click();
    await input.press('Enter');
    const stop = button('停止生成').and(page.locator('#send:enabled'));
    await stop.waitFor();
    await input.fill('Keep this draft while running');
    await input.press('Enter');
    check(await stop.isVisible(), 'Enter cancelled the active run');
    await stop.hover();
    const stopStyle = await stop.evaluate(element => {
      const icon = element.querySelector('svg');
      const style = getComputedStyle(element);
      return {
        target: [element.offsetWidth, element.offsetHeight],
        glyph: icon && [icon.clientWidth, icon.clientHeight],
        stroke: icon && getComputedStyle(icon).stroke,
        background: style.backgroundColor,
        border: style.borderTopWidth === '0px' ? 'none' : style.borderTopColor,
      };
    });
    check(stopStyle.target.join() === '44,44' && stopStyle.glyph?.join() === '14,14'
      && stopStyle.stroke === 'rgb(201, 154, 46)' && stopStyle.background === 'rgba(0, 0, 0, 0)'
      && ['none', 'rgba(0, 0, 0, 0)'].includes(stopStyle.border),
    'Stop hover must highlight only the 14px glyph inside its 44px target: ' + JSON.stringify(stopStyle));
    await capture('05-narrow-stop-hover');
    await stop.click();
    await button('发送问题').waitFor();
    check(await input.inputValue() === 'Keep this draft while running', 'Stopping lost the next draft');
    await capture('06-narrow-cancelled');
    await button('界面设置').click();
    await capture('07-narrow-settings');

    await page.setViewportSize({ width: 1440, height: 960 });
    await page.goto(disconnected);
    await page.getByRole('alert').waitFor();
    check(await input.isDisabled(), 'Disconnected preview allows submission');
    check(await overview.locator('.quote-row').count() === 0, 'Disconnected preview includes fixture quotes');
    await capture('08-disconnected');
    await button('模型未连接').click();
    const model = page.getByRole('textbox', { name: '模型 ID', exact: true });
    await model.fill('not-saved-model');
    await button('保存偏好').click();
    await page.locator('.error-feedback').waitFor();
    check(await model.inputValue() === 'not-saved-model', 'Rejected save lost input');
    check(await page.locator('.operation-feedback:not(.error-feedback)').count() === 0, 'Rejected save reported success');
    await capture('09-rejected-preference');
    check(errors.length === 0, errors.join('\n'));
    return { captures, viewports: ['1440x960', '390x480'], result: 'passed' };
  } finally { page.off('pageerror', onError); page.off('console', onConsole); }
}
