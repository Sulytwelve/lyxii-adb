// Opt-in only. Never enable traces, screenshots or raw error logs for this test.
import { withBuild } from '../preview.mjs';

const shellOnly = process.argv.includes('--shell');
let step = 'local production preview';

async function checkTerminal(page) {
  step = 'start interactive PTY';
  await page.getByTestId('overview-open-terminal-btn').click();
  await page.getByTestId('terminal-start').click();
  const rows = page.locator('.xterm-rows');
  await rows.waitFor();
  await page.waitForFunction(() => /[$#]\s*$/.test(document.querySelector('.xterm-rows')?.textContent ?? ''));
  const input = page.locator('.xterm-helper-textarea');
  const send = async text => {
    await input.focus();
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  };
  const waitOutput = (text, timeout = 10000) => page.waitForFunction(
    marker => document.querySelector('.xterm-rows')?.textContent?.includes(marker), text, { timeout },
  );
  step = 'version command from library';
  await page.getByTestId('shell-library').click();
  await page.getByTestId('shell-cmd-version').click();
  await waitOutput('getprop ro.build.version.release');
  await input.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('.xterm-rows > div')]
    .some(row => /^\d[\w.-]*$/.test(row.textContent?.trim() ?? '')));
  console.log('PASS shell prompt and version query');

  // The echoed input includes quotes, so only actual output can match the marker.
  step = 'PTY interrupt';
  await send('sleep 10');
  await waitOutput('sleep 10');
  await page.waitForTimeout(450);
  await page.getByTestId('shell-interrupt').click();
  await send("echo lyxii-'interrupted'");
  await waitOutput('lyxii-interrupted', 5000);
  console.log('PASS Ctrl+C and next command');

  step = 'resume shell from compact overview';
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('terminal-mobile-back-btn').click();
  await page.getByTestId('overview-open-terminal-btn').click();
  await waitOutput('lyxii-interrupted');
  await send("echo lyxii-'resumed'");
  await waitOutput('lyxii-resumed');
  await page.setViewportSize({ width: 1280, height: 800 });
  await send('exit');
  await page.locator('[data-testid="terminal-page"][data-phase="ended"]').waitFor();
  if (await rows.count()) throw new Error();
  console.log('PASS resize, navigation, resume and shell exit');
}
try {
  await withBuild(async (browser, url) => {
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(30_000);
    let errors = 0;
    page.on('pageerror', () => errors++);
    await page.goto(url);
    step = 'WebUSB and RSA authorization';
    if (!await page.evaluate(() => !!navigator.usb) || await page.getByTestId('connect-mock-btn').count()) {
      throw new Error();
    }
    console.log('Select the test phone in Chrome and approve USB debugging on the phone if asked.');
    await page.getByTestId('connect-usb-btn').click();
    await page.getByTestId('overview-drop-zone').waitFor({ timeout: 240_000 });
    console.log('PASS overview');
    if (shellOnly) await checkTerminal(page);
    else for (const [label, button, result] of [
      ['shared storage', '文件管理', page.locator('.fm-row').first().or(page.getByText('此目录为空', { exact: true }))],
      ['rule scan', '遥测组件', page.getByTestId('scan-version')],
      ['Shizuku inspection', 'Shizuku 启动', page.getByTestId('shizuku-service-badge').or(page.getByText('设备上未检测到 Shizuku', { exact: true }))],
      ['user applications', '应用管理', page.getByTestId('apps-page').locator('.list-entry').first().or(page.getByText('没有匹配的条目', { exact: true }))],
      ['raw device details', '设备详情', page.getByTestId('inspector-field-android_id')],
    ]) {
      step = label;
      await page.getByRole('navigation').getByRole('button', { name: button, exact: true }).click();
      await result.waitFor();
      if (await page.locator('main [role=alert], .md-snackbar--error').count() || errors) throw new Error();
      if (label === 'raw device details') {
        // Only return a status to the runner. Never print or capture the identifier.
        const status = await result.evaluate(row => {
          const value = row.querySelector('.inspector-row__value')?.textContent;
          if (!value) return 'unavailable';
          return value.startsWith('••••') ? 'masked' : 'unexpected';
        });
        if (status === 'unexpected') throw new Error();
        console.log('Android ID:', status);
        await page.getByTestId('raw-android_id').click();
        await page.getByTestId('raw-reveal').waitFor();
        if (await page.getByRole('dialog').locator('.terminal-output').count()) throw new Error();
        await page.keyboard.press('Escape');
      }
      console.log('PASS', label);
    }
    step = 'disconnect';
    await page.getByRole('button', { name: '断开连接', exact: true }).click();
    await page.getByTestId('connection-gate').waitFor();
    await page.waitForFunction(async () => (await navigator.usb.getDevices()).every(d => !d.opened));
    if (errors) throw new Error();
    console.log('PASS disconnect and handle release');
  }, { interactive: true });
} catch {
  console.error('Read-only check incomplete at', step);
  process.exitCode = 1;
}
