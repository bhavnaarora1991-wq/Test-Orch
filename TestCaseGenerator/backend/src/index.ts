import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import multer from 'multer';
import generateRouter from './routes/generate';
import modelsRouter from './routes/models';
import acceptanceCriteriaRouter from './routes/acceptanceCriteria';
import ragRouter from './routes/rag';
import { testGroqConnection } from './services/groqService';
import { testCopilotConnection } from './services/copilotService';
import { testAdoConnection, fetchAdoWorkItem, createAdoBug } from './services/adoService';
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

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '10mb' }));

app.use('/api/generate', generateRouter);
app.use('/api/models', modelsRouter);
app.use('/api/acceptance-criteria', acceptanceCriteriaRouter);
app.use('/api/rag', ragRouter);

app.post('/api/test-groq', async (req, res) => {
  const { apiKey } = req.body;
  if (!apiKey) {
    return res.status(400).json({ error: 'API key is required' });
  }
  const success = await testGroqConnection(apiKey);
  res.json({ success });
});

app.post('/api/test-copilot', async (req, res) => {
  const { apiKey, endpoint, model } = req.body;
  if (!apiKey) {
    return res.status(400).json({ success: false, message: 'API key / token is required' });
  }
  const result = await testCopilotConnection(apiKey, endpoint, model);
  res.json(result);
});

app.post('/api/test-ado', async (req, res) => {
  const { orgUrl, project, pat } = req.body;
  if (!orgUrl || !pat) {
    return res.status(400).json({ success: false, message: 'Org URL and PAT are required' });
  }
  const result = await testAdoConnection({ orgUrl, project: project || '', pat });
  res.json(result);
});

app.post('/api/ado-workitem', async (req, res) => {
  try {
    const { id, orgUrl, project, pat } = req.body;
    if (!id) {
      return res.status(400).json({ error: 'Work Item ID is required' });
    }
    const result = await fetchAdoWorkItem(id, { orgUrl, project, pat });
    res.json({ success: true, workItem: result });
  } catch (error: any) {
    console.error('[ADO] Error fetching work item:', error);
    res.status(500).json({ error: error.message || 'Failed to fetch ADO Work Item' });
  }
});

app.post('/api/log-ado-bug', async (req, res) => {
  try {
    const { summary, description, priority, orgUrl, project, pat } = req.body;
    const result = await createAdoBug({
      summary,
      description,
      priority,
      config: { orgUrl, project, pat }
    });
    res.json(result);
  } catch (error: any) {
    console.error('[ADO] Bug creation error:', error);
    res.status(500).json({ error: error.message || 'Failed to create ADO Bug' });
  }
});

app.post(['/api/log-jira-bug', '/api/log-bug'], async (req, res) => {
  try {
    const { summary, description, priority, projectKey, url, username, token } = req.body;
    const { createJiraBug } = await import('./services/mcpClient');
    const result = await createJiraBug(
      { summary, description, priority, projectKey },
      url && username && token ? { url, username, token } : undefined
    );
    res.json({ success: true, ...(result && typeof result === 'object' ? result : {}) });
  } catch (error: any) {
    console.error('[Jira] Bug creation error:', error);
    res.status(500).json({ error: error.message || 'Failed to create Jira Bug' });
  }
});

app.post('/api/upload-jira', async (req, res) => {
  try {
    const { testCases, storyId } = req.body;
    // We will dynamically import the mcpClient module to avoid top-level issues
    const { uploadTestCaseToJira } = await import('./services/mcpClient');
    
    // Process test cases concurrently or sequentially
    const results = [];
    for (const testCase of testCases) {
      const result = await uploadTestCaseToJira(testCase, storyId);
      results.push(result);
    }
    
    res.json({ success: true, results });
  } catch (error: any) {
    console.error('Error uploading to Jira:', error);
    res.status(500).json({ error: error.message || 'Failed to upload to Jira' });
  }
});

app.post('/api/test-jira', async (req, res) => {
  const { url, username, token } = req.body;
  if (!url || !username || !token) {
    return res.status(400).json({ success: false, message: 'Jira URL, Email, and API Token are required' });
  }
  const { testJiraConnection } = await import('./services/mcpClient');
  const result = await testJiraConnection({ url, username, token });
  res.json(result);
});

app.post('/api/jira-story-details', async (req, res) => {
  try {
    const { issueKey, url, username, token } = req.body;
    if (!issueKey) {
      return res.status(400).json({ error: 'Issue key is required' });
    }
    const { fetchJiraStory } = await import('./services/mcpClient');
    const details = await fetchJiraStory(
      issueKey.toUpperCase(),
      url && username && token ? { url, username, token } : undefined
    );
    res.json({ success: true, issueKey: issueKey.toUpperCase(), details });
  } catch (error: any) {
    console.error('[Jira] Error fetching story:', error);
    res.status(500).json({ error: error.message || 'Failed to fetch Jira story' });
  }
});

app.get('/api/jira-story/:issueKey', async (req, res) => {
  try {
    const { issueKey } = req.params;
    if (!issueKey || !/^[A-Za-z]+-\d+$/.test(issueKey)) {
      return res.status(400).json({ error: 'Invalid Jira issue key format (e.g., PROJ-123)' });
    }
    const { fetchJiraStory } = await import('./services/mcpClient');
    const details = await fetchJiraStory(issueKey.toUpperCase());
    res.json({ success: true, issueKey: issueKey.toUpperCase(), details });
  } catch (error: any) {
    console.error('[Jira] Error fetching story:', error);
    res.status(500).json({ error: error.message || 'Failed to fetch Jira story' });
  }
});

// Serve automation screenshots statically
const SCREENSHOTS_DIR = path.join(__dirname, '..', 'public', 'screenshots');
app.use('/api/automation/screenshots', express.static(SCREENSHOTS_DIR));

// Storage for uploaded test data attachment files
const AUTOMATION_UPLOADS_DIR = path.join(__dirname, '..', 'uploads', 'automation');
if (!fs.existsSync(AUTOMATION_UPLOADS_DIR)) {
  fs.mkdirSync(AUTOMATION_UPLOADS_DIR, { recursive: true });
}
const attachmentUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, AUTOMATION_UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `${Date.now()}_${safeName}`);
    }
  }),
  limits: { fileSize: 50 * 1024 * 1024 } // 50MB max so users can also test oversized attachment cases
});

// Upload a test attachment file for Playwright setInputFiles
app.post('/api/automation/upload-attachment', attachmentUpload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded' });
  }
  res.json({
    success: true,
    filePath: req.file.path,
    fileName: req.file.originalname,
    size: req.file.size
  });
});

// Extract required test data fields from a test case
app.post('/api/automation/extract-test-data', (req, res) => {
  const { testCase } = req.body;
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
app.post('/api/automation/run', async (req, res) => {
  try {
    const { testCase, targetUrl, headless, keepSession, script, testData, validCredentials } = req.body;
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
    console.error('[Playwright] Run error:', error);
    res.status(500).json({ error: error.message || 'Playwright execution failed' });
  }
});

// Generate or view Playwright script for a test case
app.post('/api/automation/generate-script', async (req, res) => {
  try {
    const { testCase, targetUrl, testData } = req.body;
    if (!testCase) {
      return res.status(400).json({ error: 'testCase is required' });
    }
    const effectiveUrl = extractTargetUrl(testCase, targetUrl);
    const scriptBody = generatePlaywrightScript(testCase, effectiveUrl, testData || {});
    const fullSpec = formatFullSpecFile(testCase, scriptBody, effectiveUrl);
    res.json({ success: true, scriptBody, fullSpec, targetUrl: effectiveUrl });
  } catch (error: any) {
    console.error('[Playwright] Script generation error:', error);
    res.status(500).json({ error: error.message || 'Failed to generate script' });
  }
});

// Fetch all Stories / PBIs / Work Items appearing under an ADO or Jira URL
app.post('/api/board-items', async (req, res) => {
  try {
    const { url, adoOrgUrl, adoProject, adoPat, jiraUrl, jiraUsername, jiraToken } = req.body;
    if (!url || !String(url).trim()) {
      return res.status(400).json({ error: 'Please enter a valid ADO or Jira URL.' });
    }

    const platform = detectUrlPlatform(url);
    if (!platform) {
      return res.status(400).json({
        error: 'Could not recognize URL as Azure DevOps or Jira. Please paste a full ADO (dev.azure.com) or Jira (.atlassian.net) Board, Sprint, Backlog, Query, Filter, or Epic URL.'
      });
    }

    console.log(`[BoardURL] Fetching items for ${platform.toUpperCase()} URL: ${url}`);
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
    console.error('[BoardURL] Fetch error:', error);
    res.status(500).json({ error: error.message || 'Failed to fetch items from URL.' });
  }
});

// Memory multer for multi-file text extraction
const memoryFilesUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }
});

// Extract text from one or more uploaded files in one request
app.post('/api/files/extract-upload', memoryFilesUpload.array('files', 50), async (req, res) => {
  try {
    const uploaded = (req.files as Express.Multer.File[]) || [];
    if (uploaded.length === 0) {
      return res.status(400).json({ error: 'No files were uploaded.' });
    }
    const results = [];
    for (const file of uploaded) {
      try {
        const extracted = await extractTextFromBuffer(file.buffer, file.originalname);
        results.push({ success: true, ...extracted });
      } catch (err: any) {
        results.push({
          success: false,
          name: file.originalname,
          ext: path.extname(file.originalname).toLowerCase(),
          sizeBytes: file.size,
          text: '',
          charCount: 0,
          truncated: false,
          error: err?.message || 'Failed to extract text'
        });
      }
    }
    res.json({ success: true, files: results });
  } catch (error: any) {
    console.error('[Files] Extract upload error:', error);
    res.status(500).json({ error: error.message || 'Failed to extract uploaded files.' });
  }
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

const server = app.listen(PORT, () => {
  console.log(`🚀 TestCase Generator backend running on http://localhost:${PORT}`);
  console.log(`   Ollama endpoint: http://localhost:11434`);
});

server.timeout = 300000;
