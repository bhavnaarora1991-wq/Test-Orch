export interface TestDataField {
  key: string;
  label: string;
  type: 'text' | 'email' | 'password' | 'file' | 'textarea';
  placeholder: string;
  required: boolean;
  defaultValue?: string;
  hint?: string;
}

/** Split test steps cleanly across both newlines and inline numbered steps (e.g. "1. ... 2. ...") */
export function splitTestSteps(testSteps: string): string[] {
  if (!testSteps || !testSteps.trim()) return [];
  return testSteps
    .split(/\r?\n/)
    .flatMap(line => line.split(/(?=(?:^|\s)\d+[\.\)]\s+)/))
    .map(l => l.trim())
    .filter(Boolean);
}

/** Detect if a test case is a negative / validation test expecting rejection or error */
export function isNegativeTestCase(testCase: {
  summary?: string;
  testSteps?: string;
  expectedResult?: string;
  category?: string;
}): boolean {
  const summaryAndExpected = `${testCase.summary || ''} ${testCase.expectedResult || ''} ${testCase.category || ''}`.toLowerCase();
  const negativePatterns = [
    /\binvalid\b/,
    /\bincorrect\b/,
    /\bwrong\b/,
    /\bempty\b/,
    /\bblank\b/,
    /\bmissing\b/,
    /\bexceed(s|ing)?\b/,
    /\bover\s+(the\s+)?limit\b/,
    /\breject(s|ed)?\b/,
    /\bprevent(s|ed)?\b/,
    /\bfail(s|ed|ure)?\b/,
    /\berror\s+message\b/,
    /\bvalidation\s+error\b/,
    /\bshould\s+not\s+(allow|be\s+able|login|sign\s*in|send|submit)\b/,
    /\bcannot\s+(login|sign\s*in|send|submit)\b/,
    /\bdenied\b/,
    /\bunauthorized\b/,
    /\bnegative\b/,
    /\bwithout\s+entering\b/,
    /\bleave\s+.{0,25}\s+(blank|empty)\b/
  ];
  return negativePatterns.some(rx => rx.test(summaryAndExpected));
}

function isFieldLeftBlank(text: string, fieldTerms: string[]): boolean {
  const lower = text.toLowerCase();
  for (const term of fieldTerms) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const patterns = [
      new RegExp(`leave\\s+(the\\s+)?["']?${escaped}["']?(\\s+field)?\\s+(blank|empty)`),
      new RegExp(`(empty|blank|missing)\\s+["']?${escaped}["']?(\\s+field)?`),
      new RegExp(`without\\s+(entering|filling|providing)\\s+(any\\s+)?["']?${escaped}["']?`),
      new RegExp(`["']?${escaped}["']?\\s+(field\\s+)?(is\\s+)?(blank|empty|missing)`)
    ];
    if (patterns.some(rx => rx.test(lower))) {
      return true;
    }
  }
  return false;
}

function extractQuotedValueForStep(step: string): string | undefined {
  const match = step.match(/(?:e\.g\.?,?\s*|such\s+as\s+|enter\s+|type\s+|with\s+)["']([^"']{1,80})["']/i);
  if (match && match[1]) {
    const before = step.slice(0, match.index || 0).toLowerCase();
    if (before.endsWith('in the ') || before.endsWith('the ')) return undefined;
    return match[1];
  }
  return undefined;
}

/**
 * Inspects a test case (summary, preconditions, testSteps, expectedResult)
 * and extracts the exact Test Data input fields required to execute it.
 */
export function extractTestDataFields(testCase: {
  summary?: string;
  preconditions?: string;
  testSteps?: string;
  expectedResult?: string;
}): TestDataField[] {
  const summary = testCase.summary || '';
  const stepsText = testCase.testSteps || '';
  const combined = `${summary}\n${stepsText}`;
  const steps = splitTestSteps(stepsText);

  const fields: TestDataField[] = [];
  const addedKeys = new Set<string>();

  const addField = (field: TestDataField) => {
    if (!addedKeys.has(field.key)) {
      addedKeys.add(field.key);
      fields.push(field);
    }
  };

  // 1. Detect Compose / Send Email context vs Login context
  const isComposeOrEmailSend =
    /\b(compose|send\s+(an\s+)?email|reply|forward\s+(an\s+)?email|draft\s+email|recipient)\b/i.test(combined) ||
    /\b["']to["']\s+field\b/i.test(combined) ||
    /\bfill\s+to\b/i.test(combined);

  const isLoginContext =
    /\b(log\s*in|sign\s*in|authenticate|authentication|credentials|password|username|user\s*id)\b/i.test(combined);

  // 2. Login / Credentials fields
  const mentionsEmailLogin =
    isLoginContext &&
    /\b(email|e-mail|username|user\s*name|user\s*id|login\s*id|credentials|account)\b/i.test(combined);

  if (mentionsEmailLogin) {
    const blank = isFieldLeftBlank(combined, ['email', 'email address', 'username', 'user name', 'credentials']);
    const isInvalidEmail = /\b(invalid|incorrect|non-?existent|malformed|maximum\s+length)\s+(email|username)/i.test(combined);
    addField({
      key: 'username',
      label: /\bemail\b/i.test(combined) ? 'Email / Username' : 'Username',
      type: 'text',
      placeholder: blank
        ? 'Leave blank (per test case)'
        : isInvalidEmail
        ? 'Enter test email (per scenario)'
        : 'e.g. user@example.com',
      required: !blank,
      hint: blank ? 'Leave blank per test step' : undefined
    });
  }

  const mentionsPassword = /\b(password|passcode|credentials)\b/i.test(combined);

  if (mentionsPassword) {
    const blank = isFieldLeftBlank(combined, ['password', 'passcode', 'credentials']);
    const isInvalidPass = /\b(invalid|incorrect|wrong|maximum\s+length)\s+password/i.test(combined);
    addField({
      key: 'password',
      label: 'Password',
      type: 'password',
      placeholder: blank
        ? 'Leave blank (per test case)'
        : isInvalidPass
        ? 'Enter incorrect/test password'
        : 'Enter password',
      required: !blank,
      hint: blank ? 'Leave blank per test step' : isInvalidPass ? 'Incorrect password test' : undefined
    });
  }

  // 3. Compose Email fields: To, CC, BCC, Subject, Body
  if (
    isComposeOrEmailSend &&
    /\b("to"|'to'|to\s+field|recipient|fill\s+to|to,\s*subject|send\s+(an\s+)?email\s+to|email\s+to\s+self|own\s+email)\b/i.test(combined)
  ) {
    const blank = isFieldLeftBlank(combined, ['to', 'recipient', 'recipient email']);
    addField({
      key: 'to',
      label: 'To (Recipient Email)',
      type: 'email',
      placeholder: blank ? 'Leave blank (per test case)' : 'e.g. recipient@example.com',
      required: !blank,
      hint: blank ? 'Leave blank per test step' : undefined
    });
  }

  if (isComposeOrEmailSend && /\b(["']?cc["']?\s+field|\bcc\b)/i.test(stepsText)) {
    const blank = isFieldLeftBlank(combined, ['cc']);
    addField({
      key: 'cc',
      label: 'CC',
      type: 'email',
      placeholder: blank ? 'Leave blank' : 'e.g. cc@example.com',
      required: !blank
    });
  }

  if (isComposeOrEmailSend && /\b(["']?bcc["']?\s+field|\bbcc\b)/i.test(stepsText)) {
    const blank = isFieldLeftBlank(combined, ['bcc']);
    addField({
      key: 'bcc',
      label: 'BCC',
      type: 'email',
      placeholder: blank ? 'Leave blank' : 'e.g. bcc@example.com',
      required: !blank
    });
  }

  if (/\bsubject\b/i.test(combined)) {
    const blank = isFieldLeftBlank(combined, ['subject']);
    addField({
      key: 'subject',
      label: 'Subject',
      type: 'text',
      placeholder: blank ? 'Leave blank (per test case)' : 'Enter email subject',
      required: !blank,
      hint: blank ? 'Leave blank per test step' : undefined
    });
  }

  if (
    (isComposeOrEmailSend && /\b(body|message\s*body|message\s*text|email\s*body|content)\b/i.test(combined)) ||
    /\b(subject\s+and\s+body|fill\s+.*body)\b/i.test(combined)
  ) {
    const blank = isFieldLeftBlank(combined, ['body', 'message', 'message body']);
    addField({
      key: 'body',
      label: 'Message Body',
      type: 'text',
      placeholder: blank ? 'Leave blank (per test case)' : 'Enter message body',
      required: !blank,
      hint: blank ? 'Leave blank per test step' : undefined
    });
  }

  // 4. File Attachment / Upload
  if (/\b(attach(ment|ed|ing|\s+a|\s+files?)?|paperclip|upload\s+(a\s+)?file|select\s+(a\s+|the\s+)?file)\b/i.test(combined)) {
    const isOversized = /\b(exceed(s|ing)?|large|over\s+size|size\s+limit|maximum\s+size)\b/i.test(combined);
    addField({
      key: 'attachment',
      label: isOversized ? 'Attachment File (Oversized)' : 'Attachment File',
      type: 'file',
      placeholder: 'Select or enter file path...',
      required: true,
      hint: isOversized ? 'Select a file exceeding size limit' : 'Select file to attach'
    });
  }

  // 5. Search Query
  const isSearchAction =
    /\b(search\s+(box|bar|field|input|query|keyword|term)|enter\s+.{0,30}(query|keyword)|search\s+(for|with|using))\b/i.test(combined);

  if (isSearchAction) {
    const blank =
      isFieldLeftBlank(combined, ['search', 'query', 'search box', 'search query', 'keyword', 'text']) ||
      /\bempty\s+query\b/i.test(combined) ||
      /\bwithout\s+entering\s+any\s+text\b/i.test(combined);
    let defaultVal: string | undefined;
    for (const s of steps) {
      if (/\b(enter|type|search|query|keyword)\b/i.test(s)) {
        const q = extractQuotedValueForStep(s);
        if (q) {
          defaultVal = q;
          break;
        }
      }
    }
    addField({
      key: 'searchQuery',
      label: 'Search Query',
      type: 'text',
      placeholder: blank ? 'Leave blank (empty query test)' : 'Enter search keyword',
      required: !blank,
      defaultValue: blank ? '' : defaultVal,
      hint: blank ? 'Leave blank per test step' : undefined
    });
  }

  // 6. Common Named Form Fields
  const knownFieldPatterns: Array<{
    key: string;
    label: string;
    regex: RegExp;
    type?: TestDataField['type'];
    placeholder: string;
  }> = [
    { key: 'connectionName', label: 'Connection Name', regex: /\bconnection\s+name\b/i, placeholder: 'Enter connection name' },
    { key: 'urlField', label: 'URL', regex: /\b(enter|fill|type|input|invalid|valid|formatted)\s+.{0,20}\burl(\s+field)?\b/i, placeholder: 'https://example.com' },
    { key: 'firstName', label: 'First Name', regex: /\bfirst\s+name\b/i, placeholder: 'Enter first name' },
    { key: 'lastName', label: 'Last Name', regex: /\blast\s+name\b/i, placeholder: 'Enter last name' },
    { key: 'postalCode', label: 'Postal / Zip Code', regex: /\b(postal|zip)\s*code\b/i, placeholder: 'e.g. 10001' },
    { key: 'phone', label: 'Phone Number', regex: /\b(phone|mobile)\s*(number)?\b/i, placeholder: 'Enter phone number' },
    { key: 'otp', label: 'OTP / Verification Code', regex: /\b(otp|verification\s+code|2fa\s+code|mfa\s+code)\b/i, placeholder: 'Enter verification code' },
    { key: 'address', label: 'Address', regex: /\b(street|billing|shipping|home|mailing|physical)\s+address\b/i, placeholder: 'Enter address' },
    { key: 'amount', label: 'Amount', regex: /\b(enter|input|fill)\s+.{0,15}\bamount\b/i, placeholder: 'Enter amount' },
    { key: 'comment', label: 'Comment', regex: /\b(enter|add|type|post)\s+.{0,15}\bcomment\b/i, placeholder: 'Enter comment' },
    { key: 'title', label: 'Title', regex: /\b(enter|fill|type)\s+.{0,15}\btitle\b/i, placeholder: 'Enter title' },
    { key: 'description', label: 'Description', regex: /\b(enter|fill|type)\s+.{0,15}\bdescription\b/i, placeholder: 'Enter description' },
    { key: 'apiKey', label: 'API Key / Token', regex: /\b(api\s*key|access\s*token|pat)\b/i, type: 'password', placeholder: 'Enter API key / token' }
  ];

  for (const kf of knownFieldPatterns) {
    if (kf.regex.test(combined)) {
      const blank = isFieldLeftBlank(combined, [kf.label.toLowerCase()]);
      addField({
        key: kf.key,
        label: kf.label,
        type: kf.type || 'text',
        placeholder: blank ? 'Leave blank (per test case)' : kf.placeholder,
        required: !blank,
        hint: blank ? 'Leave blank per test step' : undefined
      });
    }
  }

  // 7. Generic quoted field discovery: e.g., 'In the "Company Name" field, enter...'
  const genericFieldRegex = /in\s+the\s+["']([^"']{2,30})["']\s+(?:field|input|box)/gi;
  let match: RegExpExecArray | null;
  while ((match = genericFieldRegex.exec(combined)) !== null) {
    const rawLabel = match[1].trim();
    const norm = rawLabel.toLowerCase();
    if (['to', 'cc', 'bcc', 'subject', 'body', 'email', 'username', 'password', 'search'].includes(norm)) {
      continue;
    }
    const key = 'field_' + norm.replace(/[^a-z0-9]+/g, '_');
    const blank = isFieldLeftBlank(combined, [norm]);
    addField({
      key,
      label: rawLabel,
      type: norm.includes('password') ? 'password' : 'text',
      placeholder: blank ? 'Leave blank (per test case)' : `Enter ${rawLabel}`,
      required: !blank,
      hint: blank ? 'Leave blank per test step' : undefined
    });
  }

  return fields;
}

export interface ExtractedContextDefaults {
  targetUrl: string;
  username: string;
  password: string;
}

/**
 * Extracts Target App URL and Valid Credentials (username/email & password)
 * from the user's instructions/requirements text and generated test cases.
 */
export function extractContextDefaults(
  requirementText: string,
  testCases: Array<{ summary?: string; preconditions?: string; testSteps?: string; expectedResult?: string }> = []
): ExtractedContextDefaults {
  const sources = [
    requirementText || '',
    ...testCases.map(tc => `${tc.preconditions || ''} ${tc.testSteps || ''} ${tc.summary || ''}`)
  ];

  // 1. Target URL
  let targetUrl = '';
  for (const src of sources) {
    const urlMatch = src.match(/https?:\/\/[^\s"',;)\]]+/i);
    if (urlMatch && urlMatch[0]) {
      targetUrl = urlMatch[0].replace(/[.,;!?]+$/, '');
      break;
    }
  }

  // 2. Valid Credentials (username & password)
  let username = '';
  let password = '';

  const extractCredsFromText = (text: string) => {
    if (!text) return;

    // Pattern A: "credentials - error_user and secret_sauce" or "credentials: user / pass"
    if (!username || !password) {
      const pairMatch = text.match(
        /credentials?\s*(?:is|are|as|=|:|-|–|—)?\s*["'`]?([A-Za-z0-9._@+\-]+)["'`]?\s*(?:\band\b|\/|,|&|\|)\s*["'`]?([^\s"',;)\]]+)["'`]?/i
      );
      if (pairMatch && pairMatch[1] && pairMatch[2]) {
        const u = pairMatch[1].replace(/[.,;:]+$/, '');
        const p = pairMatch[2].replace(/[.,;:]+$/, '');
        if (!/^(valid|invalid|correct|incorrect|user|username|email)$/i.test(u)) {
          if (!username) username = u;
        }
        if (!/^(valid|invalid|correct|incorrect|pass|password)$/i.test(p)) {
          if (!password) password = p;
        }
      }
    }

    // Pattern B: explicit username / email label
    if (!username) {
      const userMatch = text.match(
        /(?:username|user\s*name|user\s*id|login\s*id|email(?:\s*address)?)\s*(?:is|=|:|-)\s*["'`]?([A-Za-z0-9._@+\-]+)["'`]?/i
      );
      if (userMatch && userMatch[1] && !/^(valid|invalid|correct|incorrect|and|or|field|input)$/i.test(userMatch[1])) {
        username = userMatch[1].replace(/[.,;:]+$/, '');
      }
    }

    // Pattern C: explicit password label
    if (!password) {
      const passMatch = text.match(
        /(?:password|passcode)\s*(?:is|=|:|-)\s*["'`]?([^\s"',;)\]]+)["'`]?/i
      );
      if (passMatch && passMatch[1] && !/^(valid|invalid|correct|incorrect|and|or|field|input)$/i.test(passMatch[1])) {
        password = passMatch[1].replace(/[.,;:]+$/, '');
      }
    }

    // Pattern D: "login as/with <user> and <pass>"
    if (!username || !password) {
      const loginPair = text.match(
        /(?:log\s*in|sign\s*in)\s+(?:as|with)\s+["'`]?([A-Za-z0-9._@+\-]+)["'`]?\s*(?:\band\b|\/|,)\s*["'`]?([^\s"',;)\]]+)["'`]?/i
      );
      if (loginPair && loginPair[1] && loginPair[2]) {
        const u = loginPair[1].replace(/[.,;:]+$/, '');
        const p = loginPair[2].replace(/[.,;:]+$/, '');
        if (!/^(valid|invalid|a|an|the)$/i.test(u) && !username) username = u;
        if (!/^(valid|invalid|password)$/i.test(p) && !password) password = p;
      }
    }
  };

  for (const src of sources) {
    extractCredsFromText(src);
    if (username && password) break;
  }

  return { targetUrl, username, password };
}

/**
 * Builds the initial per-test-case Test Data map using extracted fields
 * and remembered valid credentials (never overwriting intentionally blank or invalid-password fields).
 */
export function buildInitialTestDataMap(
  testCases: Array<{ id: string; summary?: string; preconditions?: string; testSteps?: string; expectedResult?: string }>,
  validCredentials: { username: string; password: string }
): Record<string, Record<string, string>> {
  const result: Record<string, Record<string, string>> = {};

  for (const tc of testCases) {
    const fields = extractTestDataFields(tc);
    const tcData: Record<string, string> = {};
    const combined = `${tc.summary || ''} ${tc.testSteps || ''}`.toLowerCase();

    const isInvalidUserTest = /\b(invalid|incorrect|wrong|non-?existent|locked|empty|blank)\s+(email|username|user)/i.test(combined);
    const isInvalidPassTest = /\b(invalid|incorrect|wrong|empty|blank)\s+password/i.test(combined);

    for (const f of fields) {
      if (f.defaultValue !== undefined) {
        tcData[f.key] = f.defaultValue;
      } else if (!f.required) {
        tcData[f.key] = '';
      } else if (f.key === 'username' && validCredentials.username && !isInvalidUserTest) {
        tcData[f.key] = validCredentials.username;
      } else if (f.key === 'password' && validCredentials.password && !isInvalidPassTest) {
        tcData[f.key] = validCredentials.password;
      } else if (f.key === 'to' && validCredentials.username && validCredentials.username.includes('@') && /\bto\s+self\b|\bown\s+email\b/.test(combined)) {
        tcData[f.key] = validCredentials.username;
      }
    }

    if (Object.keys(tcData).length > 0) {
      result[tc.id] = tcData;
    }
  }

  return result;
}

