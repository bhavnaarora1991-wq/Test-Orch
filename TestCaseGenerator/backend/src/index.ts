import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import fs from 'fs';
import multer from 'multer';
import generateRouter from './routes/generate';
import ragRouter from './routes/rag';
import { testGroqConnection } from './services/groqService';
import { testCopilotConnection } from './services/copilotService';
import {
  testAdoConnection,
  fetchAdoWorkItem,
  createAdoBug,
  createAdoTestPlan,
  createAdoTestCase,
  addTestCasesToAdoSuite
} from './services/adoService';
import {
  runPlaywrightTest,
  generatePlaywrightScript,
  formatFullSpecFile,
  extractTargetUrl,
  clearPlaywrightSession
} from './services/playwrightRunner';
import { extractTestDataFields } from './services/testDataExtractor';
import {
  detectUrlPlatform,
  fetchAdoItemsFromUrl,
  fetchJiraItemsFromUrl
} from './services/boardUrlService';
import { extractTextFromBuffer } from './services/fileIntakeService';
import {
  SCREENSHOTS_DIR,
  AUTOMATION_UPLOADS_DIR,
  SESSION_TOKEN,
  ALLOWED_ORIGINS,
  isAllowedOrigin,
  isValidSessionToken,
  initRuntimeStorage,
  cleanupRuntimeArtifacts,
  getStoredSecrets,
  saveStoredSecrets,
  getPublicSecretStatus,
  resolveProviderKey,
  isSafeAttachmentExtension,
  sanitizeUrlForLog
} from './services/securityConfig';

// Initialize non-OneDrive local runtime storage & purge stale artifacts
initRuntimeStorage();
setInterval(cleanupRuntimeArtifacts, 60 * 60 * 1000).unref();

const app = express();
const PORT = Number(process.env.PORT || 3001);
const BIND_HOST = '127.0.0.1';

// Security headers (CSP, X-Content-Type-Options, X-Frame-Options, etc.)
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'same-site' }
  })
);

// Strict CORS — only allow the local Vite frontend origin
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Origin not allowed by CORS policy'));
      }
    },
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-App-Token', 'X-Requested-With']
  })
);

app.use(express.json({ limit: '5mb' }));

// Rate limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please slow down and try again shortly.' }
});

const heavyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Generation/automation rate limit reached. Please wait a few minutes.' }
});

app.use('/api', apiLimiter);

// Health check (minimal non-sensitive response)
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// Session token bootstrap — strictly requires an allowed frontend Origin
app.get('/api/auth/session', (req, res) => {
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  const refererOrigin = referer ? (() => { try { return new URL(referer).origin; } catch { return ''; } })() : '';

  if (!isAllowedOrigin(origin) && !isAllowedOrigin(refererOrigin)) {
    return res.status(403).json({ error: 'Forbidden origin' });
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ token: SESSION_TOKEN });
});

// Require valid per-session X-App-Token on all other /api/* endpoints
function requireSessionAuth(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'OPTIONS') return next();

  const headerToken = req.headers['x-app-token'] as string | undefined;
  // Allow query token strictly for authenticated <img> screenshot fetches
  const isScreenshotGet = req.method === 'GET' && req.path.startsWith('/automation/screenshots/');
  const queryToken = isScreenshotGet && typeof req.query.token === 'string' ? req.query.token : undefined;

  if (!isValidSessionToken(headerToken || queryToken)) {
    return res.status(401).json({ error: 'Unauthorized: missing or invalid session token.' });
  }
  next();
}

app.use('/api', requireSessionAuth);

// ─── Encrypted Backend Secrets Management ───────────────────────────────────

app.get('/api/secrets/status', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, ...getPublicSecretStatus() });
});

app.post('/api/secrets', (req, res) => {
  try {
    saveStoredSecrets(req.body || {});
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, ...getPublicSecretStatus() });
  } catch (error: any) {
    res.status(400).json({ error: error?.message || 'Failed to save configuration securely.' });
  }
});

app.delete('/api/secrets/:key', (req, res) => {
  try {
    const key = req.params.key as any;
    saveStoredSecrets({ [key]: null });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, ...getPublicSecretStatus() });
  } catch (error: any) {
    res.status(400).json({ error: error?.message || 'Failed to remove secret.' });
  }
});

// ─── Core Routes ────────────────────────────────────────────────────────────

app.use('/api/generate', heavyLimiter, generateRouter);
app.use('/api/rag', ragRouter);

app.post('/api/test-groq', async (req, res) => {
  const apiKey = resolveProviderKey('groq', req.body?.apiKey);
  if (!apiKey) {
    return res.status(400).json({ error: 'API key is required' });
  }
  const success = await testGroqConnection(apiKey);
  res.json({ success });
});

app.post('/api/test-copilot', async (req, res) => {
  const apiKey = resolveProviderKey('copilot', req.body?.apiKey);
  const endpoint = req.body?.endpoint || getStoredSecrets().copilotEndpoint || '';
  const model = req.body?.model;
  if (!apiKey) {
    return res.status(400).json({ success: false, message: 'API key / token is required' });
  }
  const result = await testCopilotConnection(apiKey, endpoint, model);
  res.json(result);
});

app.post('/api/test-ado', async (req, res) => {
  const { orgUrl, project, pat } = req.body || {};
  const result = await testAdoConnection({ orgUrl, project: project || '', pat });
  res.json(result);
});

app.post('/api/ado-workitem', async (req, res) => {
  try {
    const { id, orgUrl, project, pat } = req.body || {};
    if (!id) {
      return res.status(400).json({ error: 'Work Item ID is required' });
    }
    const result = await fetchAdoWorkItem(id, { orgUrl, project, pat });
    res.json({ success: true, workItem: result });
  } catch (error: any) {
    console.error('[ADO] Error fetching work item:', error?.message);
    res.status(500).json({ error: error.message || 'Failed to fetch ADO Work Item' });
  }
});

app.post('/api/log-ado-bug', async (req, res) => {
  try {
    const { summary, description, priority, orgUrl, project, pat } = req.body || {};
    const result = await createAdoBug({
      summary,
      description,
      priority,
      config: { orgUrl, project, pat }
    });
    res.json(result);
  } catch (error: any) {
    console.error('[ADO] Bug creation error:', error?.message);
    res.status(500).json({ error: error.message || 'Failed to create ADO Bug' });
  }
});

app.post(['/api/log-jira-bug', '/api/log-bug'], async (req, res) => {
  try {
    const { summary, description, priority, projectKey, url, username, token } = req.body || {};
    const { createJiraBug } = await import('./services/mcpClient');
    const result = await createJiraBug(
      { summary, description, priority, projectKey },
      { url, username, token }
    );
    res.json({ success: true, ...(result && typeof result === 'object' ? result : {}) });
  } catch (error: any) {
    console.error('[Jira] Bug creation error:', error?.message);
    res.status(500).json({ error: error.message || 'Failed to create Jira Bug' });
  }
});

app.post('/api/upload-ado', async (req, res) => {
  try {
    const { testPlan, testCases, parentWorkItemId, orgUrl, project, pat } = req.body || {};
    const hasPlan = Boolean(testPlan && String(testPlan.content || '').trim());
    const caseList = Array.isArray(testCases) ? testCases : [];

    if (!hasPlan && caseList.length === 0) {
      return res.status(400).json({ error: 'Provide at least one Test Plan or Test Case to upload to ADO.' });
    }

    const config = { orgUrl, project, pat };
    let planResult: any = null;
    const caseResults: Array<{
      localId: string;
      title: string;
      success: boolean;
      id?: number;
      url?: string;
      error?: string;
    }> = [];

    if (hasPlan) {
      try {
        planResult = await createAdoTestPlan({
          title: testPlan.title || 'AI Generated Test Plan',
          content: testPlan.content,
          config
        });
      } catch (planErr: any) {
        planResult = { success: false, error: planErr?.message || 'Failed to upload Test Plan to ADO.' };
      }
    }

    const createdCaseIds: number[] = [];
    for (const tc of caseList) {
      try {
        const created = await createAdoTestCase({
          testCase: tc,
          parentWorkItemId,
          config
        });
        if (created.id) createdCaseIds.push(created.id);
        caseResults.push({
          localId: tc.id || 'TC',
          title: created.title,
          success: true,
          id: created.id,
          url: created.url
        });
      } catch (tcErr: any) {
        caseResults.push({
          localId: tc.id || 'TC',
          title: tc.summary || tc.id || 'Test Case',
          success: false,
          error: tcErr?.message || 'Failed to create Test Case in ADO.'
        });
      }
    }

    let suiteLinked = false;
    if (planResult?.success && planResult.id && planResult.rootSuiteId && createdCaseIds.length > 0) {
      suiteLinked = await addTestCasesToAdoSuite({
        planId: planResult.id,
        suiteId: planResult.rootSuiteId,
        testCaseIds: createdCaseIds,
        config
      });
    }

    const uploadedCasesCount = caseResults.filter(r => r.success).length;
    const failedCasesCount = caseResults.length - uploadedCasesCount;
    const overallSuccess = (hasPlan ? Boolean(planResult?.success) : true) && (caseList.length > 0 ? uploadedCasesCount > 0 : true);

    if (!overallSuccess) {
      const firstErr = planResult?.error || caseResults.find(r => !r.success)?.error || 'ADO upload failed.';
      return res.status(500).json({
        success: false,
        error: firstErr,
        planResult,
        caseResults,
        suiteLinked
      });
    }

    res.json({
      success: true,
      planResult,
      caseResults,
      uploadedCasesCount,
      failedCasesCount,
      suiteLinked
    });
  } catch (error: any) {
    console.error('[ADO] Upload error:', error?.message);
    res.status(500).json({ error: error.message || 'Failed to upload to Azure DevOps' });
  }
});

app.post('/api/upload-jira', async (req, res) => {
  try {
    const { testPlan, testCases, jiraUrl, projectKey, storyId, username, token } = req.body || {};
    const hasPlan = Boolean(testPlan && String(testPlan.content || '').trim());
    const caseList = Array.isArray(testCases) ? testCases : [];

    if (!hasPlan && caseList.length === 0) {
      return res.status(400).json({ error: 'Provide at least one Test Plan or Test Case to upload to Jira.' });
    }

    const { uploadTestCaseToJira, uploadTestPlanToJira } = await import('./services/mcpClient');
    const overrideConfig = { url: jiraUrl, username, token, projectKey };

    let planResult: any = null;
    if (hasPlan) {
      try {
        const createdPlan = await uploadTestPlanToJira(
          { title: testPlan.title || 'AI Generated Test Plan', content: testPlan.content },
          overrideConfig
        );
        planResult = { success: true, key: createdPlan.key, url: createdPlan.url };
      } catch (planErr: any) {
        planResult = { success: false, error: planErr?.message || 'Failed to upload Test Plan to Jira.' };
      }
    }

    const caseResults: Array<{
      localId: string;
      title: string;
      success: boolean;
      key?: string;
      url?: string;
      error?: string;
    }> = [];

    for (const testCase of caseList) {
      try {
        const created = await uploadTestCaseToJira(testCase, storyId, overrideConfig);
        caseResults.push({
          localId: testCase.id || 'TC',
          title: testCase.summary || testCase.id || 'Test Case',
          success: true,
          key: created.key,
          url: created.url
        });
      } catch (tcErr: any) {
        caseResults.push({
          localId: testCase.id || 'TC',
          title: testCase.summary || testCase.id || 'Test Case',
          success: false,
          error: tcErr?.message || 'Failed to create issue in Jira.'
        });
      }
    }

    const uploadedCasesCount = caseResults.filter(r => r.success).length;
    const failedCasesCount = caseResults.length - uploadedCasesCount;
    const overallSuccess = (hasPlan ? Boolean(planResult?.success) : true) && (caseList.length > 0 ? uploadedCasesCount > 0 : true);

    if (!overallSuccess) {
      const firstErr = planResult?.error || caseResults.find(r => !r.success)?.error || 'Jira upload failed.';
      return res.status(500).json({
        success: false,
        error: firstErr,
        planResult,
        caseResults
      });
    }

    res.json({
      success: true,
      planResult,
      caseResults,
      results: caseResults,
      uploadedCasesCount,
      failedCasesCount
    });
  } catch (error: any) {
    console.error('[Jira] Error uploading:', error?.message);
    res.status(500).json({ error: error.message || 'Failed to upload to Jira' });
  }
});

app.post('/api/test-jira', async (req, res) => {
  const { url, username, token } = req.body || {};
  const { testJiraConnection } = await import('./services/mcpClient');
  const result = await testJiraConnection({ url, username, token });
  res.json(result);
});

app.post('/api/jira-story-details', async (req, res) => {
  try {
    const { issueKey, url, username, token } = req.body || {};
    if (!issueKey) {
      return res.status(400).json({ error: 'Issue key is required' });
    }
    const { fetchJiraStory } = await import('./services/mcpClient');
    const details = await fetchJiraStory(issueKey, { url, username, token });
    res.json({ success: true, issueKey: String(issueKey).trim().toUpperCase(), details });
  } catch (error: any) {
    console.error('[Jira] Error fetching story:', error?.message);
    res.status(500).json({ error: error.message || 'Failed to fetch Jira story' });
  }
});

app.get('/api/jira-story/:issueKey', async (req, res) => {
  try {
    const { issueKey } = req.params;
    const { fetchJiraStory } = await import('./services/mcpClient');
    const details = await fetchJiraStory(issueKey);
    res.json({ success: true, issueKey: issueKey.toUpperCase(), details });
  } catch (error: any) {
    console.error('[Jira] Error fetching story:', error?.message);
    res.status(500).json({ error: error.message || 'Failed to fetch Jira story' });
  }
});

// Serve automation screenshots with session auth & strict filename containment
app.get('/api/automation/screenshots/:filename', (req, res) => {
  const rawName = req.params.filename || '';
  const safeName = path.basename(rawName);
  if (!safeName || safeName !== rawName || !/^[a-zA-Z0-9._-]+\.png$/i.test(safeName)) {
    return res.status(400).json({ error: 'Invalid screenshot filename.' });
  }
  const rootDir = path.resolve(SCREENSHOTS_DIR);
  const fullPath = path.resolve(rootDir, safeName);
  if (!fullPath.startsWith(rootDir + path.sep) || !fs.existsSync(fullPath)) {
    return res.status(404).json({ error: 'Screenshot not found.' });
  }
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(fullPath);
});

// Storage for uploaded test data attachment files (outside OneDrive, safe extensions only)
const attachmentUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, AUTOMATION_UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const safeName = path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `${Date.now()}_${safeName}`);
    }
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!isSafeAttachmentExtension(file.originalname)) {
      return cb(new Error('Executable or script file types are blocked for security.'));
    }
    cb(null, true);
  }
});

// Upload a test attachment file for Playwright setInputFiles (returns opaque uploadId, never server path)
app.post('/api/automation/upload-attachment', (req, res) => {
  attachmentUpload.single('file')(req, res, (err: any) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'Upload rejected.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }
    res.json({
      success: true,
      uploadId: req.file.filename,
      filePath: req.file.filename, // opaque filename only; backend resolves inside AUTOMATION_UPLOADS_DIR
      fileName: path.basename(req.file.originalname),
      size: req.file.size
    });
  });
});

// Extract required test data fields from a test case
app.post('/api/automation/extract-test-data', (req, res) => {
  const { testCase } = req.body || {};
  if (!testCase) {
    return res.status(400).json({ error: 'testCase is required' });
  }
  const fields = extractTestDataFields(testCase);
  res.json({ success: true, fields });
});

// Clear saved Playwright browser session cookies
app.post('/api/automation/clear-session', (_req, res) => {
  clearPlaywrightSession();
  res.json({ success: true });
});

// Run a single Playwright test case
app.post('/api/automation/run', heavyLimiter, async (req, res) => {
  try {
    const { testCase, targetUrl, headless, keepSession, script, testData, validCredentials } = req.body || {};
    if (!testCase) {
      return res.status(400).json({ error: 'testCase object is required' });
    }
    console.log(`[Playwright] Running test case: ${testCase.id} (headless: ${headless !== false}, keepSession: ${Boolean(keepSession)})`);
    const result = await runPlaywrightTest(testCase, {
      targetUrl,
      headless,
      keepSession,
      script,
      testData: testData || {},
      validCredentials
    });
    res.json({ success: true, ...(result && typeof result === 'object' ? result : {}) });
  } catch (error: any) {
    console.error('[Playwright] Run error:', error?.message);
    res.status(500).json({ error: error.message || 'Playwright execution failed' });
  }
});

// Generate or view Playwright script for a test case
app.post('/api/automation/generate-script', async (req, res) => {
  try {
    const { testCase, targetUrl, testData } = req.body || {};
    if (!testCase) {
      return res.status(400).json({ error: 'testCase is required' });
    }
    const effectiveUrl = targetUrl && String(targetUrl).trim()
      ? extractTargetUrl(testCase, targetUrl)
      : 'https://your-target-app-url';
    const scriptBody = generatePlaywrightScript(testCase, effectiveUrl, testData || {});
    const fullSpec = formatFullSpecFile(testCase, scriptBody, effectiveUrl);
    res.json({ success: true, scriptBody, fullSpec, targetUrl: effectiveUrl });
  } catch (error: any) {
    console.error('[Playwright] Script generation error:', error?.message);
    res.status(500).json({ error: error.message || 'Failed to generate script' });
  }
});

// Fetch all Stories / PBIs / Work Items appearing under an ADO or Jira URL
app.post('/api/board-items', async (req, res) => {
  try {
    const { url, adoOrgUrl, adoProject, adoPat, jiraUrl, jiraUsername, jiraToken } = req.body || {};
    if (!url || !String(url).trim()) {
      return res.status(400).json({ error: 'Please enter a valid ADO or Jira URL.' });
    }

    const platform = detectUrlPlatform(url, jiraUrl);
    if (!platform) {
      return res.status(400).json({
        error: 'Untrusted or unrecognized URL. Only HTTPS Azure DevOps (dev.azure.com, *.visualstudio.com) and Jira (*.atlassian.net or your configured Jira host in Settings) URLs are allowed.'
      });
    }

    console.log(`[BoardURL] Fetching items for ${platform.toUpperCase()} URL: ${sanitizeUrlForLog(url)}`);
    if (platform === 'ado') {
      const result = await fetchAdoItemsFromUrl(url, {
        orgUrl: adoOrgUrl || url,
        project: adoProject || '',
        pat: adoPat || ''
      });
      return res.json({ success: true, ...result });
    } else {
      const result = await fetchJiraItemsFromUrl(url, {
        url: jiraUrl || url,
        username: jiraUsername || '',
        token: jiraToken || ''
      });
      return res.json({ success: true, ...result });
    }
  } catch (error: any) {
    console.error('[BoardURL] Fetch error:', error?.message);
    res.status(500).json({ error: error.message || 'Failed to fetch items from URL.' });
  }
});

// Memory multer for multi-file text extraction (strictly capped to prevent OOM)
const memoryFilesUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    files: 20,
    fileSize: 10 * 1024 * 1024 // 10 MB per file
  }
});
const MAX_TOTAL_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB total across all files in one batch

app.post('/api/files/extract-upload', (req, res) => {
  memoryFilesUpload.array('files', 20)(req, res, async (err: any) => {
    if (err) {
      return res.status(400).json({ error: err.message || 'File upload limit exceeded (max 20 files, 10 MB each).' });
    }
    try {
      const uploaded = (req.files as Express.Multer.File[]) || [];
      if (uploaded.length === 0) {
        return res.status(400).json({ error: 'No files were uploaded.' });
      }
      const totalBytes = uploaded.reduce((acc, f) => acc + f.size, 0);
      if (totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
        return res.status(400).json({ error: 'Total batch size exceeds 50 MB limit. Upload fewer files at a time.' });
      }

      const results = [];
      for (const file of uploaded) {
        try {
          const extracted = await extractTextFromBuffer(file.buffer, file.originalname);
          results.push({ success: true, ...extracted });
        } catch (fileErr: any) {
          results.push({
            success: false,
            name: path.basename(file.originalname),
            ext: path.extname(file.originalname).toLowerCase(),
            sizeBytes: file.size,
            text: '',
            charCount: 0,
            truncated: false,
            error: fileErr?.message || 'Failed to extract text'
          });
        }
      }
      res.json({ success: true, files: results });
    } catch (error: any) {
      console.error('[Files] Extract upload error:', error?.message);
      res.status(500).json({ error: error.message || 'Failed to extract uploaded files.' });
    }
  });
});

// Global error handler (avoid leaking stack traces or CORS internals)
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err?.message === 'Origin not allowed by CORS policy') {
    return res.status(403).json({ error: 'Forbidden origin' });
  }
  console.error('[Server] Unhandled error:', err?.message);
  res.status(500).json({ error: 'Internal server error' });
});

const server = app.listen(PORT, BIND_HOST, () => {
  console.log(`🚀 TestCase Generator backend running securely on http://${BIND_HOST}:${PORT}`);
  console.log(`   Runtime storage (outside OneDrive): ${path.dirname(SCREENSHOTS_DIR)}`);
});

server.timeout = 300000;
