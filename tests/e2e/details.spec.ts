import { expect, test } from '@playwright/test';

test.describe('Raw Device Inspector & 64/128-bit ID Converter E2E', () => {
  test('inspects all raw groups, enforces sensitive masking & redacted export, converts IDs, and triggers BT settings on desktop', async ({
    page,
  }) => {
    const shotsDir = process.env.LYXII_NEW_SHOTS_DIR;
    await page.setViewportSize({ width: 1280, height: 840 });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    await page.getByTestId('connect-mock-btn').click();
    await page.getByTestId('overview-drop-zone').waitFor();

    // 1. Desktop has 6th Navigation Rail destination for Device Details
    const nav = page.getByRole('navigation', { name: 'Primary navigation' });
    await expect(nav.locator('.nav-rail__items > button:visible')).toHaveCount(6);
    await nav.getByRole('button', { name: /Details|设备详情/ }).click();
    await expect(page.getByTestId('details-page')).toBeVisible();

    // 2. Identifiers tab: sensitive values masked by default, Google Uncertified link has NO ID query param
    const aidField = page.getByTestId('inspector-field-android_id');
    await expect(aidField).toBeVisible();
    await expect(aidField).not.toContainText('9a8b7c6d5e4f3021');
    await expect(aidField).toContainText('3021');
    if (shotsDir) {
      await page.waitForTimeout(350);
      await page.screenshot({ path: `${shotsDir}/qa-details-identifiers-desktop.png` });
    }

    const gsfLink = page.getByTestId('ext-link-gsf_id_decimal');
    await expect(gsfLink).toHaveAttribute('href', 'https://www.google.com/android/uncertified/');

    // Inspecting a command must not silently reveal its output.
    await page.getByTestId('raw-android_id').click();
    const maskedDialog = page.getByRole('dialog');
    await expect(maskedDialog).not.toContainText('9a8b7c6d5e4f3021');
    await maskedDialog.getByTestId('raw-reveal').click();
    await expect(maskedDialog).toContainText('9a8b7c6d5e4f3021');
    await page.keyboard.press('Escape');
    await page.getByTestId('reveal-android_id').click();

    // Reveal sensitive IDs
    await page.getByTestId('details-toggle-sensitive').click();
    await expect(aidField).toContainText('9a8b7c6d5e4f3021');
    await expect(page.getByTestId('inspector-field-gsf_id_decimal')).toContainText('3849275019283746519');
    await expect(page.getByTestId('inspector-field-gsf_id_hex')).toContainText('356b5f3c57314ed7');

    await page.getByTestId('reveal-android_id').click();
    await expect(aidField).not.toContainText('9a8b7c6d5e4f3021');
    await page.getByTestId('details-toggle-sensitive').click();
    await expect(aidField).not.toContainText('9a8b7c6d5e4f3021');
    await page.getByTestId('details-toggle-sensitive').click();

    // Inspect raw provenance output dialog
    await page.getByTestId('raw-android_id').click();
    const rawDialog = page.getByRole('dialog');
    await expect(rawDialog).toBeVisible();
    await expect(rawDialog).toContainText('settings --user 0 get secure android_id');
    await expect(rawDialog).toContainText('9a8b7c6d5e4f3021');
    await page.keyboard.press('Escape');
    await expect(rawDialog).toBeHidden();

    // 3. Send GSF ID to 64/128-bit Converter & test UUID 128-bit conversion
    await page.getByTestId('send-converter-gsf_id_decimal').click();
    await expect(page.getByTestId('id-converter-card')).toBeVisible();
    await expect(page.getByTestId('conv-hex_lo')).toHaveText('356b5f3c57314ed7');

    await page.getByTestId('id-converter-input').fill('38400000-8cf0-11bd-b23e-10b96e4ef00d');
    await expect(page.getByTestId('conv-hex32_lo')).toHaveText('384000008cf011bdb23e10b96e4ef00d');
    if (shotsDir) {
      await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${shotsDir}/qa-details-converter-dark.png` });
      await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    }

    // 4. Lazy-load remaining groups and verify raw / derived / restricted states
    await page.getByTestId('details-tab-system').click();
    await expect(page.getByTestId('inspector-field-soc_model')).toContainText('SM8550');
    await expect(page.getByTestId('inspector-field-selinux')).toContainText('Enforcing');

    await page.getByTestId('details-tab-chip_screen').click();
    await expect(page.getByTestId('inspector-field-gpu_renderer')).toContainText('Adreno (TM) 740');
    await expect(page.getByTestId('details-page')).toContainText('Permission denied');

    await page.getByTestId('details-tab-memory_mounts').click();
    await expect(page.getByTestId('details-page')).toContainText('/data');
    await expect(page.getByTestId('details-page')).toContainText('f2fs');

    await page.getByTestId('details-tab-battery_thermal').click();
    await expect(page.getByTestId('details-page')).toContainText('soc_thermal');
    await expect(page.getByTestId('details-page')).toContainText('36.4 °C');

    await page.getByTestId('details-tab-network').click();
    const btActionBtn = page.getByTestId('open-bt-settings-btn');
    await expect(btActionBtn).toBeVisible();
    await btActionBtn.click();
    await expect(page.locator('.md-snackbar')).toBeVisible();

    await page.getByTestId('details-tab-camera_sensors').click();
    await expect(page.getByTestId('details-page')).toContainText('Camera #0');
    await expect(page.getByTestId('details-page')).toContainText('invensense-icm42607');

    // 5. Export snapshot redacts sensitive IDs by default; opt-in toggle reveals them
    await page.getByTestId('details-export-btn').click();
    const exportPreview = page.getByTestId('export-preview');
    await expect(exportPreview).toContainText('[REDACTED]');
    await expect(exportPreview).not.toContainText('9a8b7c6d5e4f3021');
    await page.getByTestId('export-include-sensitive').check();
    await expect(exportPreview).toContainText('9a8b7c6d5e4f3021');
    await page.keyboard.press('Escape');
  });

  test('keeps mobile bottom bar at 5 slots and enters Device Details cleanly via Overview', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByTestId('connect-mock-btn').click();
    await page.getByTestId('overview-drop-zone').waitFor();

    // Mobile bottom bar must stay strictly 5 visible items (desktop-only 6th item hidden, no More popover)
    const nav = page.getByRole('navigation', { name: 'Primary navigation' });
    await expect(nav.locator('.nav-rail__items > button:visible')).toHaveCount(5);

    // Enter Device Details from Overview Hero
    const shotsDir = process.env.LYXII_NEW_SHOTS_DIR;
    if (shotsDir) {
      await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${shotsDir}/qa-mobile-overview-entry-dark.png` });
    }
    await page.getByTestId('overview-open-details-btn').click();
    await expect(page.getByTestId('details-page')).toBeVisible();
    await expect(page.getByTestId('inspector-field-android_id')).toBeVisible();
    if (shotsDir) {
      await page.waitForTimeout(350);
      await page.screenshot({ path: `${shotsDir}/qa-mobile-details-dark.png` });
    }

    // Zero horizontal overflow on 390px mobile
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    // Tab strip must be horizontally scrollable so right-most tabs (Converter) are reachable on narrow/portrait screens
    const tabScroll = page.locator('.details-tabs-scroll');
    const metrics = await tabScroll.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
    await tabScroll.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });
    const scrolledLeft = await tabScroll.evaluate((el) => el.scrollLeft);
    expect(scrolledLeft).toBeGreaterThan(50);
    await page.getByTestId('details-tab-converter').click();
    await expect(page.getByTestId('id-converter-card')).toBeVisible();

    // Return to Overview via mobile back button
    await page.getByTestId('details-mobile-back-btn').click();
    await expect(page.getByTestId('overview-page')).toBeVisible();
  });
});
