import { chromium, Browser, BrowserContext, Page } from 'playwright';
import fs from 'fs';
import path from 'path';
import {
  extractTestDataFields,
  splitTestSteps,
  isNegativeTestCase,
  TestDataField
} from './testDataExtractor';
import {
  SCREENSHOTS_DIR,
  SESSION_FILE,
  validatePlaywrightTargetUrl,
  resolveSafeAttachmentPath,
  sanitizeFileId,
  sanitizeUrlForLog,
  cleanupRuntimeArtifacts
} from './securityConfig';

export interface AutomationResult {
  testId: string;
  status: 'Pass' | 'Fail';
  durationMs: number;
  durationFormatted: string;
  logs: string[];
  screenshotUrl?: string;
  error?: string;
  script: string;
  targetUrl: string;
  missingFields?: string[];
}

export interface AutomationOptions {
  targetUrl?: string;
  headless?: boolean;
  keepSession?: boolean;
  script?: string;
  testData?: Record<string, string>;
  validCredentials?: { username?: string; password?: string };
  provider?: string;
  apiKey?: string;
  model?: string;
  endpoint?: string;
}

function ensureDir(dirPath: string) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  }
}

export function clearPlaywrightSession() {
  try {
    if (fs.existsSync(SESSION_FILE)) {
      fs.unlinkSync(SESSION_FILE);
    }
  } catch (e) {
    console.warn('[Playwright] Could not clear session file:', e);
  }
}

/** Validate explicit user-supplied target URL (never executes file:// or AI-scraped URLs) */
export function extractTargetUrl(_testCase: any, explicitUrl?: string): string {
  if (!explicitUrl || !explicitUrl.trim()) {
    throw new Error('Target App URL is required. Please enter the target web application URL before running tests.');
  }
  return validatePlaywrightTargetUrl(explicitUrl);
}

/** Check if the current page URL/content indicates a login / authentication / challenge wall */
function isAuthWallUrl(url: string): boolean {
  const lower = (url || '').toLowerCase();
  return (
    lower.includes('accounts.google.com') ||
    lower.includes('/signin') ||
    lower.includes('/login') ||
    lower.includes('/sign-in') ||
    lower.includes('/log-in') ||
    lower.includes('/auth/') ||
    lower.includes('/challenge/') ||
    lower.includes('login.microsoftonline.com') ||
    lower.includes('login.live.com')
  );
}

/** Scan page for visible validation errors, alert banners, or auth blocks */
async function detectVisiblePageErrors(page: Page): Promise<string[]> {
  try {
    const errors = await page.evaluate(() => {
      const doc = (globalThis as any).document;
      const win = (globalThis as any).window;
      const found: string[] = [];
      const selectors = [
        '[role="alert"]',
        '[aria-live="assertive"]',
        '[jsname="B34EJ"]',
        '[data-test="error"]',
        '.error-message-container',
        '.error',
        '.error-message',
        '.errormsg',
        '.alert-danger',
        '.alert-error',
        '.invalid-feedback',
        '.field-error',
        '.validation-error',
        '[data-error="true"]'
      ];

      for (const sel of selectors) {
        const nodes = doc.querySelectorAll(sel);
        for (const node of Array.from(nodes)) {
          const el = node as any;
          const style = win.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          const text = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
          if (text.length >= 3 && text.length <= 300) {
            found.push(text);
          }
        }
      }

      // Also scan visible body text for common known error / security block phrases
      const bodyText = (doc.body?.innerText || '').replace(/\s+/g, ' ');
      const knownPhrases = [
        /couldn['’]t find your google account/i,
        /wrong password[^.!\n]{0,80}/i,
        /couldn['’]t sign you in[^.!\n]{0,120}/i,
        /this browser or app may not be secure[^.!\n]{0,120}/i,
        /invalid (email|username|password|credentials)[^.!\n]{0,80}/i,
        /incorrect (email|username|password|credentials)[^.!\n]{0,80}/i,
        /please specify at least one recipient[^.!\n]{0,80}/i,
        /address .+ wasn['’]t recognized[^.!\n]{0,80}/i,
        /exceeds the (maximum )?(size|attachment) limit[^.!\n]{0,80}/i,
        /file (size )?(is too large|exceeds)[^.!\n]{0,80}/i,
        /verify it['’]s you/i,
        /2-step verification/i,
        /unusual traffic from your computer/i,
        /i['’]m not a robot/i,
        /captcha/i
      ];

      for (const rx of knownPhrases) {
        const m = bodyText.match(rx);
        if (m && m[0]) {
          found.push(m[0].trim());
        }
      }

      return Array.from(new Set(found));
    });
    return errors;
  } catch {
    return [];
  }
}

/** Build helper context string when an element cannot be found */
async function buildPageContextDiagnostic(page: Page): Promise<string> {
  try {
    const title = await page.title().catch(() => 'Unknown');
    const url = page.url();
    const errors = await detectVisiblePageErrors(page);
    const parts: string[] = [`Current page: "${title}" (${url})`];
    if (errors.length > 0) {
      parts.push(`Page message: "${errors[0]}"`);
    } else if (isAuthWallUrl(url)) {
      parts.push('Page is on a sign-in / authentication screen');
    }
    return parts.join(' — ');
  } catch {
    return 'Unable to read current page state';
  }
}

/** Safely escape a string for embedding inside generated JS code */
function jsStr(val: string): string {
  return JSON.stringify(val ?? '');
}

/** Find a visible locator from a list of candidate selectors/locators */
async function findFirstVisible(page: Page, selectors: string[], timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const sel of selectors) {
      try {
        const loc = page.locator(sel).first();
        if (await loc.isVisible({ timeout: 250 }).catch(() => false)) {
          return loc;
        }
      } catch {
        // try next selector
      }
    }
    await page.waitForTimeout(250);
  }
  return null;
}

/** Find a clickable button/link by visible label or aria-label, including smart aliases */
async function findClickableByText(page: Page, rawTarget: string, timeoutMs = 5000) {
  const target = rawTarget.trim();
  const lower = target.toLowerCase();

  // Build candidate names (e.g., Google uses "Next" for Sign in on password screen)
  const names: string[] = [target];
  if (lower === 'sign in' || lower === 'signin' || lower === 'log in' || lower === 'login') {
    names.push('Sign in', 'Log in', 'Login', 'Next', 'Continue', 'Submit');
  } else if (lower.includes('attach') || lower.includes('paperclip')) {
    names.push('Attach files', 'Attach file', 'Attach', 'Add attachment');
  } else if (lower === 'send') {
    names.push('Send', 'Submit');
  } else if (lower === 'compose') {
    names.push('Compose', 'New mail', 'New message', 'Write');
  } else if (lower === 'next') {
    names.push('Next', 'Continue');
  }

  const uniqueNames = Array.from(new Set(names));
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    for (const name of uniqueNames) {
      const escaped = name.replace(/"/g, '\\"');
      const candidates = [
        () => page.getByRole('button', { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }).first(),
        () => page.getByRole('button', { name: new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }).first(),
        () => page.getByRole('link', { name: new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }).first(),
        () => page.locator(`[aria-label*="${escaped}" i], [data-tooltip*="${escaped}" i], [title*="${escaped}" i]`).first(),
        () => page.locator(`input[type="submit"][value*="${escaped}" i], button:has-text("${escaped}"), [role="button"]:has-text("${escaped}")`).first()
      ];

      for (const getLoc of candidates) {
        try {
          const loc = getLoc();
          if (await loc.isVisible({ timeout: 200 }).catch(() => false)) {
            return { locator: loc, matchedName: name };
          }
        } catch {
          // ignore and try next
        }
      }
    }
    await page.waitForTimeout(250);
  }
  return null;
}

/**
 * Generates a readable, standalone Playwright script preview reflecting the actual testData & strict assertions.
 */
export function generatePlaywrightScript(
  testCase: any,
  targetUrl: string,
  testData: Record<string, string> = {}
): string {
  const steps = splitTestSteps(testCase.testSteps || '');
  const fields = extractTestDataFields(testCase);
  const negative = isNegativeTestCase(testCase);

  const lines: string[] = [];
  lines.push(`// Target URL: ${targetUrl}`);
  lines.push(`// Test Type: ${negative ? 'Negative / Validation Test' : 'Positive Functional Test'}`);
  if (fields.length > 0) {
    lines.push(`// Required Test Data Fields: ${fields.map(f => `${f.label}${f.required ? ' (required)' : ' (blank/optional)'}`).join(', ')}`);
  }
  lines.push('');
  lines.push(`await page.goto(${jsStr(targetUrl)}, { waitUntil: 'domcontentloaded', timeout: 20000 });`);

  for (let i = 0; i < steps.length; i++) {
    const cleanStep = steps[i].replace(/^\d+[\.\)]\s*/, '').trim();
    const lower = cleanStep.toLowerCase();
    lines.push('');
    lines.push(`// Step ${i + 1}: ${cleanStep}`);

    if (lower.startsWith('navigate to') || lower.startsWith('go to') || lower.startsWith('open ')) {
      lines.push(`// Already navigated to ${targetUrl}`);
      continue;
    }

    if (lower.includes('password') && !lower.includes('click')) {
      const val = testData.password ? '********' : '<PASSWORD_REQUIRED>';
      lines.push(`const passwordInput = page.locator('input[type="password"], input[name="Passwd"]').first();`);
      lines.push(`await expect(passwordInput).toBeVisible({ timeout: 6000 });`);
      lines.push(`await passwordInput.fill(${jsStr(val)});`);
    } else if (
      (lower.includes('email') || lower.includes('username') || lower.includes('credentials')) &&
      !lower.includes('to') &&
      !lower.includes('send') &&
      !lower.includes('compose')
    ) {
      const val = testData.username || '<EMAIL_OR_USERNAME_REQUIRED>';
      lines.push(`const userInput = page.locator('input[type="email"], input[name="identifier"], input[name*="user" i]').first();`);
      lines.push(`await expect(userInput).toBeVisible({ timeout: 6000 });`);
      lines.push(`await userInput.fill(${jsStr(val)});`);
    } else if (lower.includes('"to"') || lower.includes("'to'") || lower.includes('to field') || lower.includes('fill to') || lower.includes('recipient')) {
      const leaveBlank = /\b(leave|blank|empty)\b/.test(lower);
      lines.push(`const toInput = page.locator('input[aria-label*="To" i], input[peoplekit-id], textarea[name="to"], input[name="to"]').first();`);
      lines.push(`await expect(toInput).toBeVisible({ timeout: 6000 });`);
      if (leaveBlank) {
        lines.push(`await toInput.fill(''); // Explicitly left blank per test case`);
      } else {
        lines.push(`await toInput.fill(${jsStr(testData.to || '<TO_EMAIL_REQUIRED>')});`);
      }
      if (lower.includes('subject')) {
        lines.push(`await page.locator('input[name="subjectbox"], input[placeholder*="Subject" i]').first().fill(${jsStr(testData.subject || '<SUBJECT>')});`);
      }
      if (lower.includes('body')) {
        lines.push(`await page.locator('div[aria-label*="Message Body" i], div[role="textbox"]').first().fill(${jsStr(testData.body || '<BODY>')});`);
      }
    } else if (lower.includes('subject') || lower.includes('body')) {
      if (lower.includes('subject')) {
        lines.push(`const subjectInput = page.locator('input[name="subjectbox"], input[placeholder*="Subject" i]').first();`);
        lines.push(`await expect(subjectInput).toBeVisible({ timeout: 6000 });`);
        lines.push(`await subjectInput.fill(${jsStr(testData.subject || '<SUBJECT_REQUIRED>')});`);
      }
      if (lower.includes('body')) {
        lines.push(`const bodyInput = page.locator('div[aria-label*="Message Body" i], div[role="textbox"]').first();`);
        lines.push(`await expect(bodyInput).toBeVisible({ timeout: 6000 });`);
        lines.push(`await bodyInput.fill(${jsStr(testData.body || '<BODY_REQUIRED>')});`);
      }
    } else if (lower.includes('attach') || lower.includes('paperclip') || lower.includes('select the file') || lower.includes('select a file')) {
      lines.push(`const fileInput = page.locator('input[type="file"]').first();`);
      lines.push(`await fileInput.setInputFiles(${jsStr(testData.attachment || '<ATTACHMENT_FILE_REQUIRED>')});`);
    } else if (lower.includes('search') && (lower.includes('enter') || lower.includes('type') || lower.includes('query') || lower.includes('keyword'))) {
      lines.push(`const searchBox = page.locator('textarea[name="q"], input[name="q"], input[type="search"]').first();`);
      lines.push(`await expect(searchBox).toBeVisible({ timeout: 6000 });`);
      lines.push(`await searchBox.fill(${jsStr(testData.searchQuery ?? '')});`);
      lines.push(`await page.keyboard.press('Enter');`);
    } else if (lower.includes('click')) {
      const m = cleanStep.match(/click\s+(?:on\s+)?(?:the\s+)?["']?([A-Za-z0-9_\-\s/()]+?)["']?\s*(?:button|link|icon|tab|$)/i);
      const target = (m && m[1]?.trim()) || 'button';
      lines.push(`const btn = page.getByRole('button', { name: /${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/i }).first();`);
      lines.push(`await expect(btn).toBeVisible({ timeout: 5000 });`);
      lines.push(`await btn.click();`);
    } else {
      lines.push(`// Observe / verify expected page state`);
      lines.push(`await page.waitForTimeout(1000);`);
    }
  }

  lines.push('');
  if (negative) {
    lines.push(`// Negative Test Assertion: Verify error / validation feedback is displayed`);
    lines.push(`await expect(page.locator('[role="alert"], .error, .invalid-feedback').first()).toBeVisible();`);
  } else {
    lines.push(`// Positive Test Assertion: Verify no error alerts and expected result achieved`);
    lines.push(`await expect(page.locator('[role="alert"]').first()).not.toBeVisible();`);
  }

  return lines.join('\n');
}

/** Formats script for standalone export into a Playwright test file (.spec.ts) */
export function formatFullSpecFile(
  testCase: any,
  scriptBody: string,
  targetUrl: string
): string {
  const safeId = (testCase.id || 'TC_001').replace(/[^a-zA-Z0-9_]/g, '_');
  const safeSummary = (testCase.summary || 'Automated Test').replace(/["'\\]/g, '');

  return `import { test, expect } from '@playwright/test';

/**
 * Test ID: ${testCase.id}
 * Summary: ${testCase.summary}
 * Expected Result: ${testCase.expectedResult || 'N/A'}
 * Generated by AI Powered Test Orchestrator
 */
test('${safeId}: ${safeSummary}', async ({ page }) => {
${scriptBody
  .split('\n')
  .map(l => (l ? '  ' + l : ''))
  .join('\n')}
});
`;
}

/** Execute a Playwright test case strictly using user-supplied Test Data and real assertions */
export async function runPlaywrightTest(
  testCase: any,
  options: AutomationOptions = {}
): Promise<AutomationResult> {
  ensureDir(SCREENSHOTS_DIR);
  ensureDir(path.dirname(SESSION_FILE));

  const targetUrl = extractTargetUrl(testCase, options.targetUrl);
  const testData: Record<string, string> = options.testData || {};
  const requiredFields: TestDataField[] = extractTestDataFields(testCase);
  const negativeTest = isNegativeTestCase(testCase);
  const scriptPreview = generatePlaywrightScript(testCase, targetUrl, testData);

  const logs: string[] = [];
  const log = async (msg: string) => {
    const entry = `[${new Date().toLocaleTimeString()}] ${msg}`;
    logs.push(entry);
    console.log(`[Playwright:${testCase.id}] ${msg}`);
  };

  const startTime = Date.now();

  // ── 1. Strict Pre-Flight Test Data Check ────────────────────────────────
  const missingFields = requiredFields.filter(
    f => f.required && (!testData[f.key] || !String(testData[f.key]).trim())
  );

  if (missingFields.length > 0) {
    const missingNames = missingFields.map(f => f.label);
    const errMsg = `Missing required test data: ${missingNames.join(', ')}. Please fill in the Test Data column before running.`;
    await log(`PRE-CHECK FAILED: ${errMsg}`);
    return {
      testId: testCase.id,
      status: 'Fail',
      durationMs: Date.now() - startTime,
      durationFormatted: '0.00s',
      logs,
      error: errMsg,
      missingFields: missingNames,
      script: scriptPreview,
      targetUrl
    };
  }

  let browser: Browser | null = null;
  let context: BrowserContext | null = null;
  let page: Page | null = null;
  let status: 'Pass' | 'Fail' = 'Fail';
  let errorMessage: string | undefined;
  let screenshotFileName: string | undefined;

  try {
    await log(`Initializing Playwright (Chromium, headless: ${options.headless !== false})...`);
    if (requiredFields.length > 0) {
      const providedSummary = requiredFields
        .map(f => {
          const val = testData[f.key] || '';
          const display = f.type === 'password' && val ? '••••••••' : val || '(blank)';
          return `${f.label}=${display}`;
        })
        .join(', ');
      await log(`Test Data Loaded: ${providedSummary}`);
    }

    const isHeadless = options.headless !== false;
    browser = await chromium.launch({
      headless: isHeadless,
      slowMo: isHeadless ? 0 : 400,
      args: isHeadless
        ? []
        : ['--window-position=60,50', '--window-size=1280,820', '--new-window']
    });

    const contextOptions: any = {
      viewport: isHeadless ? { width: 1280, height: 800 } : null,
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
    };

    if (options.keepSession && fs.existsSync(SESSION_FILE)) {
      contextOptions.storageState = SESSION_FILE;
      await log('Loaded saved browser session cookies.');
    }

    context = await browser.newContext(contextOptions);
    page = await context.newPage();

    // Ensure visible Chromium window is restored and brought to front when Headless Mode is unchecked
    if (!isHeadless) {
      try {
        const cdp = await context.newCDPSession(page);
        const { windowId } = await cdp.send('Browser.getWindowForTarget');
        await cdp.send('Browser.setWindowBounds', {
          windowId,
          bounds: { windowState: 'normal', left: 60, top: 50, width: 1280, height: 820 }
        });
        await page.bringToFront();
        await page.evaluate(() => {
          try { (globalThis as any).window.focus(); } catch {}
        }).catch(() => {});
      } catch {
        await page.bringToFront().catch(() => {});
      }
    }

    const browserErrors: string[] = [];
    page.on('console', msg => {
      if (msg.type() === 'error') {
        logs.push(`[Browser Console Error] ${msg.text()}`);
      }
    });
    page.on('pageerror', err => {
      browserErrors.push(err.message);
      logs.push(`[Browser Page Error] ${err.message}`);
    });

    // ── 2. Step 1: Navigate to Target URL ─────────────────────────────────
    await log(`Step 1: Navigating to ${targetUrl}...`);
    const response = await page.goto(targetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 25000
    });
    await page.waitForTimeout(1200);

    if (response && response.status() >= 400) {
      throw new Error(`Navigation failed: Server returned HTTP ${response.status()} for ${targetUrl}`);
    }

    const initialTitle = await page.title().catch(() => '');
    const initialUrl = page.url();
    await log(`Loaded page: "${initialTitle}" (${initialUrl})`);

    // ── 3. Execute Every Parsed Test Step Strictly ────────────────────────
    const steps = splitTestSteps(testCase.testSteps || '');
    const summaryAndSteps = `${testCase.summary || ''} ${testCase.testSteps || ''}`.toLowerCase();
    const isLoginScenario = /\b(log\s*in|sign\s*in|authenticate|credentials|password)\b/.test(summaryAndSteps);
    const isComposeScenario = /\b(compose|send\s+(an\s+)?email|recipient|"to"\s+field|fill\s+to)\b/.test(summaryAndSteps);

    // Auto-authenticate for post-login test cases (e.g., SauceDemo inventory/cart/checkout)
    // when targetUrl redirected to a login form and remembered validCredentials are available
    const validCreds = options.validCredentials;
    let sameOriginForAutoLogin = false;
    try {
      sameOriginForAutoLogin = new URL(page.url()).origin === new URL(targetUrl).origin;
    } catch {
      sameOriginForAutoLogin = false;
    }

    if (!isLoginScenario && validCreds?.username && validCreds?.password && sameOriginForAutoLogin) {
      const loginUserField = await findFirstVisible(page, [
        'input[data-test="username"]',
        'input[id="user-name"]',
        'input[type="email"]',
        'input[name="identifier"]',
        'input[autocomplete="username"]',
        'input[name*="user" i]',
        'input[placeholder*="username" i]'
      ], 1500);
      const loginPwdField = await findFirstVisible(page, [
        'input[data-test="password"]',
        'input[type="password"]',
        'input[name*="pass" i]'
      ], 1500);

      if (loginUserField && loginPwdField) {
        await log(`Detected login screen on ${sanitizeUrlForLog(page.url())} — auto-authenticating with remembered valid credentials...`);
        await loginUserField.fill(validCreds.username);
        await loginPwdField.fill(validCreds.password);
        const submitBtn = await findClickableByText(page, 'Login', 3000);
        if (submitBtn) {
          await submitBtn.locator.click();
          await page.waitForTimeout(1500);
          await log(`Auto-login submitted. Current URL: ${page.url()}`);
          const autoLoginErrors = await detectVisiblePageErrors(page);
          if (autoLoginErrors.length > 0) {
            throw new Error(`Auto-login with remembered valid credentials failed: "${autoLoginErrors[0]}"`);
          }
        }
      }
    }

    let stepNum = 2;
    let fileChooserPromise: Promise<any> | null = null;
    let attachmentHandled = false;
    let executedInteractiveSteps = 0;

    for (const rawStep of steps) {
      const cleanStep = rawStep.replace(/^\d+[\.\)]\s*/, '').trim();
      if (!cleanStep) continue;
      const lower = cleanStep.toLowerCase();

      // Skip redundant initial navigation step
      if (
        (lower.startsWith('navigate to') || lower.startsWith('go to') || lower.startsWith('open ')) &&
        !lower.includes('compose') &&
        !lower.includes('inbox')
      ) {
        continue;
      }

      await log(`Step ${stepNum}: ${cleanStep}`);

      // A. Leave field blank step (e.g., "Leave the 'To' field blank")
      const isExplicitLeaveBlank = /\b(leave\s+.{0,30}(blank|empty)|without\s+entering\s+any\s+text)\b/.test(lower);

      // B. Compose Email multi-field or single-field entry (To / Subject / Body)
      if (
        isComposeScenario &&
        (lower.includes('"to"') ||
          lower.includes("'to'") ||
          lower.includes('to field') ||
          lower.includes('fill to') ||
          lower.includes('recipient') ||
          lower.includes('subject') ||
          lower.includes('body'))
      ) {
        // Fill "To" if mentioned
        if (lower.includes('"to"') || lower.includes("'to'") || lower.includes('to field') || lower.includes('fill to') || lower.includes('recipient')) {
          const toLoc = await findFirstVisible(page, [
            'input[aria-label*="To" i]',
            'input[peoplekit-id]',
            'textarea[name="to"]',
            'input[name="to"]',
            '[aria-label*="Recipients" i] input',
            'input[placeholder*="To" i]',
            'input[placeholder*="Recipient" i]'
          ], 6000);

          if (!toLoc) {
            const diag = await buildPageContextDiagnostic(page);
            throw new Error(`Could not find the "To" (Recipient) field on the page. ${diag}`);
          }

          if (isExplicitLeaveBlank || !testData.to) {
            await toLoc.fill('');
            await log('Verified "To" field is left blank per test case.');
          } else {
            await toLoc.fill(testData.to);
            await page.keyboard.press('Enter');
            await log(`Entered "To" recipient: ${testData.to}`);
          }
          executedInteractiveSteps++;
        }

        // Fill "Subject" if mentioned
        if (lower.includes('subject')) {
          const subjLoc = await findFirstVisible(page, [
            'input[name="subjectbox"]',
            'input[name*="subject" i]',
            'input[placeholder*="Subject" i]',
            'input[aria-label*="Subject" i]'
          ], 5000);

          if (!subjLoc) {
            const diag = await buildPageContextDiagnostic(page);
            throw new Error(`Could not find the "Subject" field on the page. ${diag}`);
          }

          const subjVal = testData.subject || '';
          await subjLoc.fill(subjVal);
          await log(`Entered "Subject": ${subjVal || '(blank)'}`);
          executedInteractiveSteps++;
        }

        // Fill "Body" if mentioned
        if (lower.includes('body') || lower.includes('message')) {
          const bodyLoc = await findFirstVisible(page, [
            'div[aria-label*="Message Body" i]',
            'div[role="textbox"][contenteditable="true"]',
            'textarea[name*="body" i]',
            'textarea[placeholder*="Message" i]',
            'textarea[aria-label*="Message" i]',
            '[contenteditable="true"]'
          ], 5000);

          if (!bodyLoc) {
            const diag = await buildPageContextDiagnostic(page);
            throw new Error(`Could not find the "Message Body" field on the page. ${diag}`);
          }

          const bodyVal = testData.body || '';
          await bodyLoc.click();
          await bodyLoc.fill(bodyVal);
          await log(`Entered "Message Body": ${bodyVal || '(blank)'}`);
          executedInteractiveSteps++;
        }

        stepNum++;
        continue;
      }

      // C & D. Username / Email and/or Password entry (supports both 1-step and 2-step login forms)
      const stepMentionsUser =
        (lower.includes('email') || lower.includes('username') || lower.includes('user id') || lower.includes('credentials')) &&
        !lower.startsWith('click');
      const stepMentionsPassword =
        (lower.includes('password') || lower.includes('credentials')) && !lower.startsWith('click');

      if (stepMentionsUser || stepMentionsPassword) {
        if (stepMentionsUser) {
          const userLoc = await findFirstVisible(page, [
            'input[data-test="username"]',
            'input[id="user-name"]',
            'input[type="email"]',
            'input[name="identifier"]',
            'input[id="identifierId"]',
            'input[autocomplete="username"]',
            'input[name*="email" i]',
            'input[name*="user" i]',
            'input[id*="email" i]',
            'input[id*="user" i]',
            'input[placeholder*="email" i]',
            'input[placeholder*="username" i]'
          ], 7000);

          if (!userLoc) {
            const diag = await buildPageContextDiagnostic(page);
            throw new Error(`Username / Email input field was not found on the page. ${diag}`);
          }

          const userVal = isExplicitLeaveBlank ? '' : (testData.username || '');
          await userLoc.fill(userVal);
          await log(`Entered Username / Email: ${userVal || '(blank)'}`);
          executedInteractiveSteps++;
        }

        if (stepMentionsPassword) {
          const pwdLoc = await findFirstVisible(page, [
            'input[data-test="password"]',
            'input[type="password"]',
            'input[name="Passwd"]',
            'input[name*="pass" i]',
            'input[id*="pass" i]',
            'input[autocomplete="current-password"]'
          ], 7000);

          if (!pwdLoc) {
            const diag = await buildPageContextDiagnostic(page);
            throw new Error(`Password input field did not appear on the page. ${diag}`);
          }

          const passVal = isExplicitLeaveBlank ? '' : (testData.password || '');
          await pwdLoc.fill(passVal);
          await log(passVal ? 'Entered Password (masked).' : 'Left Password blank per test case.');
          executedInteractiveSteps++;
        }

        // If step explicitly says "Log in with credentials ..." on a single step, also click Login if no separate click step follows
        if (/\b(log\s*in|sign\s*in)\b/.test(lower) && !steps.some(s => /\bclick\b.*\b(log\s*in|sign\s*in|submit)\b/i.test(s))) {
          const submitBtn = await findClickableByText(page, 'Login', 3000);
          if (submitBtn) {
            await submitBtn.locator.click();
            await page.waitForTimeout(1500);
            await log(`Clicked "${submitBtn.matchedName}". Current URL: ${page.url()}`);
            executedInteractiveSteps++;
          }
        }

        stepNum++;
        continue;
      }

      // E. File attachment / Upload (strictly confined to uploaded automation attachments directory)
      if (
        (lower.includes('attach') || lower.includes('paperclip') || lower.includes('upload') || lower.includes('select the file') || lower.includes('select a file')) &&
        !attachmentHandled
      ) {
        const filePath = resolveSafeAttachmentPath(testData.attachment);

        // Strategy 1: direct hidden/visible input[type="file"]
        const fileInput = page.locator('input[type="file"]').first();
        if ((await fileInput.count()) > 0) {
          await fileInput.setInputFiles(filePath);
          await page.waitForTimeout(1500);
          await log(`Attached file via file input: ${path.basename(filePath)}`);
          attachmentHandled = true;
          executedInteractiveSteps++;
          stepNum++;
          continue;
        }

        // Strategy 2: click Attach button and handle fileChooser
        const attachBtn = await findClickableByText(page, 'Attach files', 5000);
        if (!attachBtn) {
          const diag = await buildPageContextDiagnostic(page);
          throw new Error(`Could not find "Attach files" button or file input on the page. ${diag}`);
        }

        fileChooserPromise = page.waitForEvent('filechooser', { timeout: 6000 }).catch(() => null);
        await attachBtn.locator.click();
        const chooser = await fileChooserPromise;
        if (chooser) {
          await chooser.setFiles(filePath);
          await page.waitForTimeout(1500);
          await log(`Attached file via file chooser: ${path.basename(filePath)}`);
          attachmentHandled = true;
          executedInteractiveSteps++;
          stepNum++;
          continue;
        }

        // Re-check if clicking revealed an input[type="file"]
        const revealedInput = page.locator('input[type="file"]').first();
        if ((await revealedInput.count()) > 0) {
          await revealedInput.setInputFiles(filePath);
          await page.waitForTimeout(1500);
          await log(`Attached file via revealed file input: ${path.basename(filePath)}`);
          attachmentHandled = true;
          executedInteractiveSteps++;
          stepNum++;
          continue;
        }

        throw new Error('Clicked Attach button, but no file chooser or file input appeared.');
      }

      // F. Search query entry
      if (lower.includes('search') && (lower.includes('enter') || lower.includes('type') || lower.includes('query') || lower.includes('keyword'))) {
        const searchLoc = await findFirstVisible(page, [
          'textarea[name="q"]',
          'input[name="q"]',
          'input[type="search"]',
          'input[placeholder*="Search" i]',
          'input[aria-label*="Search" i]'
        ], 6000);

        if (!searchLoc) {
          const diag = await buildPageContextDiagnostic(page);
          throw new Error(`Could not find Search input box on the page. ${diag}`);
        }

        const qVal = isExplicitLeaveBlank ? '' : (testData.searchQuery || '');
        await searchLoc.fill(qVal);
        if (qVal) {
          await page.keyboard.press('Enter');
          await page.waitForLoadState('domcontentloaded').catch(() => {});
          await page.waitForTimeout(1000);
          await log(`Submitted search query: "${qVal}"`);
        } else {
          await log('Left search query blank per test case.');
        }
        executedInteractiveSteps++;
        stepNum++;
        continue;
      }

      // G. Click actions
      if (lower.includes('click') || lower.includes('press')) {
        if (lower.includes('press enter')) {
          await page.keyboard.press('Enter');
          await page.waitForTimeout(1500);
          await log('Pressed Enter key.');
          executedInteractiveSteps++;
          stepNum++;
          continue;
        }

        const targetMatch = cleanStep.match(
          /(?:click|press)\s+(?:on\s+)?(?:the\s+)?["']?([A-Za-z0-9_\-\s/]+?)["']?\s*(?:button|link|icon|tab|option|$)/i
        );
        const targetName = (targetMatch && targetMatch[1]?.trim()) || '';

        if (!targetName) {
          throw new Error(`Could not determine which button/element to click in step: "${cleanStep}"`);
        }

        const found = await findClickableByText(page, targetName, 6000);
        if (!found) {
          // If single-page login already shows password field, "Click Next" is not needed
          if (targetName.toLowerCase() === 'next' && isLoginScenario) {
            const pwdAlreadyVisible = await page.locator('input[type="password"]').first().isVisible({ timeout: 500 }).catch(() => false);
            if (pwdAlreadyVisible) {
              await log('Password field is already visible on the same screen; proceeding without Next button.');
              stepNum++;
              continue;
            }
          }
          const diag = await buildPageContextDiagnostic(page);
          throw new Error(`Could not find "${targetName}" button/element on the page. ${diag}`);
        }

        await found.locator.click();
        await page.waitForTimeout(2000);
        await log(`Clicked "${found.matchedName}". Current URL: ${page.url()}`);
        executedInteractiveSteps++;
        stepNum++;
        continue;
      }

      // H. Generic custom Test Data fields mentioned in step
      let handledGeneric = false;
      for (const field of requiredFields) {
        if (['username', 'password', 'to', 'cc', 'bcc', 'subject', 'body', 'attachment', 'searchQuery'].includes(field.key)) {
          continue;
        }
        if (lower.includes(field.label.toLowerCase())) {
          const esc = field.label.replace(/"/g, '\\"');
          const loc = await findFirstVisible(page, [
            `input[placeholder*="${esc}" i]`,
            `input[aria-label*="${esc}" i]`,
            `input[name*="${esc.replace(/\s+/g, '')}" i]`,
            `textarea[placeholder*="${esc}" i]`,
            `textarea[aria-label*="${esc}" i]`
          ], 5000);

          if (!loc) {
            const diag = await buildPageContextDiagnostic(page);
            throw new Error(`Could not find "${field.label}" input field on the page. ${diag}`);
          }

          const val = testData[field.key] || '';
          await loc.fill(val);
          await log(`Entered "${field.label}": ${field.type === 'password' ? '••••••••' : val || '(blank)'}`);
          handledGeneric = true;
          executedInteractiveSteps++;
        }
      }

      if (handledGeneric) {
        stepNum++;
        continue;
      }

      // I. Observe / Verify step
      if (lower.includes('observe') || lower.includes('verify') || lower.includes('assert') || lower.includes('check') || lower.includes('confirm')) {
        await page.waitForTimeout(1000);
        await log(`Observed page: "${await page.title().catch(() => '')}" (${page.url()})`);
        stepNum++;
        continue;
      }

      await log(`Note: No automated browser action mapped for step "${cleanStep}" — continuing to outcome verification.`);
      stepNum++;
    }

    // ── 4. STRICT Post-Execution Outcome Verification ─────────────────────
    await page.waitForTimeout(1500);
    const finalUrl = page.url();
    const finalTitle = await page.title().catch(() => '');
    const pageErrors = await detectVisiblePageErrors(page);

    await log(`Post-Execution State -> Title: "${finalTitle}" | URL: ${finalUrl}`);
    if (pageErrors.length > 0) {
      await log(`Detected Page Messages/Alerts: ${pageErrors.join(' | ')}`);
    }

    if (page.isClosed()) {
      throw new Error('Browser page closed unexpectedly during execution.');
    }

    if (negativeTest) {
      // Negative test MUST verify that the application rejected the invalid action / displayed an error!
      const onAuth = isAuthWallUrl(finalUrl);
      if (pageErrors.length > 0) {
        await log(`PASS (Negative Test Verified): Application properly displayed validation/error message: "${pageErrors[0]}"`);
        status = 'Pass';
      } else if (isLoginScenario && onAuth && executedInteractiveSteps >= 2) {
        // Stayed on login page without signing in, check if any hint appeared
        throw new Error(
          `Negative login test could not verify an explicit error message on the page (still on ${finalUrl}). Check the screenshot to see why validation feedback was not shown.`
        );
      } else {
        throw new Error(
          `Negative test failed: Expected an error or validation rejection (${testCase.expectedResult || 'error message'}), but no error/validation message was detected on the page.`
        );
      }
    } else {
      // Positive test assertions
      if (pageErrors.length > 0) {
        throw new Error(`Application displayed an error on screen: "${pageErrors[0]}"`);
      }

      if (isLoginScenario) {
        if (isAuthWallUrl(finalUrl)) {
          throw new Error(
            `Login did not succeed — browser remained on authentication/sign-in page (${finalUrl}) instead of reaching the logged-in application.`
          );
        }
        await log(`PASS (Login Verified): Successfully navigated past authentication to ${finalUrl}.`);
      } else if (isAuthWallUrl(finalUrl) && !isAuthWallUrl(targetUrl)) {
        throw new Error(
          `Blocked by authentication — target URL redirected to sign-in page (${finalUrl}). Please log in first or run against an authenticated session.`
        );
      }

      if (browserErrors.length > 0) {
        await log(`Warning: Browser reported uncaught page error(s): ${browserErrors[0]}`);
      }

      status = 'Pass';
      await log('All steps and outcome assertions PASSED.');
    }

    // Save session cookies if enabled and test passed
    if (options.keepSession && status === 'Pass' && context) {
      await context.storageState({ path: SESSION_FILE }).catch(() => {});
      await log('Saved browser session cookies for subsequent tests.');
    }

    // Capture final screenshot (sanitized testCase.id to prevent path traversal)
    const safeTestId = sanitizeFileId(testCase.id);
    const filename = `${safeTestId}_${Date.now()}.png`;
    const screenshotPath = path.join(SCREENSHOTS_DIR, filename);
    await page.screenshot({ path: screenshotPath, fullPage: false });
    screenshotFileName = filename;
    await log(`Captured execution screenshot: ${filename}`);
    cleanupRuntimeArtifacts();

    // When visible browser mode is enabled, pause briefly so user can observe the final state
    if (!isHeadless) {
      await page.waitForTimeout(2500);
    }
  } catch (err: any) {
    status = 'Fail';
    errorMessage = err?.message || String(err);
    await log(`FAILED: ${errorMessage}`);

    if (page && !page.isClosed()) {
      try {
        const safeTestId = sanitizeFileId(testCase.id);
        const filename = `${safeTestId}_failed_${Date.now()}.png`;
        const screenshotPath = path.join(SCREENSHOTS_DIR, filename);
        await page.screenshot({ path: screenshotPath, fullPage: false });
        screenshotFileName = filename;
        await log(`Captured failure screenshot: ${filename}`);
        cleanupRuntimeArtifacts();
      } catch (e: any) {
        await log(`Could not capture screenshot on failure: ${e?.message}`);
      }
    }
  } finally {
    if (context) await context.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
  }

  const durationMs = Date.now() - startTime;
  const durationFormatted = `${(durationMs / 1000).toFixed(2)}s`;

  return {
    testId: testCase.id,
    status,
    durationMs,
    durationFormatted,
    logs,
    screenshotUrl: screenshotFileName ? `/api/automation/screenshots/${screenshotFileName}` : undefined,
    error: errorMessage,
    script: scriptPreview,
    targetUrl
  };
}
