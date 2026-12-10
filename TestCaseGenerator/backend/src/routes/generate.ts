import { Router, Request, Response } from 'express';
import { generateWithGroq, testGroqConnection } from '../services/groqService';
import { generateWithOpenAI, testOpenAIConnection } from '../services/openaiService';
import { generateWithAnthropic, testAnthropicConnection } from '../services/anthropicService';
import { generateWithCopilot } from '../services/copilotService';
import multer from 'multer';
import { fetchJiraStory, uploadTestCaseToJira, createJiraBug } from '../services/mcpClient';
import { retrieveRagContext, buildRagPromptBlock } from '../services/ragService';
import { extractTextFromBuffer } from '../services/fileIntakeService';
import { getStoredSecrets, resolveProviderKey } from '../services/securityConfig';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 } // 10 MB max per upload
});

router.post('/', upload.single('file'), async (req: Request, res: Response): Promise<void> => {
  try {
    let reqRequirement = req.body.requirement;
    const model = req.body.model;
    const provider = String(req.body.provider || 'groq').toLowerCase();
    const apiKey = resolveProviderKey(provider, req.body.apiKey);
    const storedSecrets = getStoredSecrets();
    const endpoint = req.body.endpoint || storedSecrets.copilotEndpoint || '';
    const type = req.body.type;

    if (req.file) {
      const extracted = await extractTextFromBuffer(req.file.buffer, req.file.originalname);
      const fileText = extracted.text;
      if (extracted.truncated) {
        console.warn(`[generate] File "${extracted.name}" too large (${extracted.charCount} chars), truncated to stay within LLM limits.`);
      }

      reqRequirement = reqRequirement
        ? `${reqRequirement}\n\nFile Content (${extracted.name}):\n${fileText}`
        : `File: ${extracted.name}\n\n${fileText}`;
    }

    if (!reqRequirement?.trim()) {
      res.status(400).json({ error: 'Requirement text or file is required.' });
      return;
    }

    const prefetchedJiraDetails = req.body.jiraDetails;

    if (typeof reqRequirement === 'string' && reqRequirement.startsWith('JIRA:')) {
      const issueKey = reqRequirement.replace('JIRA:', '').trim();

      if (prefetchedJiraDetails) {
        console.log(`[Jira] Using pre-fetched details for issue: ${issueKey}`);
        reqRequirement = prefetchedJiraDetails;
      } else {
        try {
          console.log(`[Jira] Fetching details for issue: ${issueKey}`);
          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Jira fetch timeout (10s)')), 10000)
          );
          const jiraDetails = await Promise.race([fetchJiraStory(issueKey), timeoutPromise]);
          reqRequirement = jiraDetails;
        } catch (e) {
          console.error('[Jira] Error or timeout fetching story details:', e);
          reqRequirement = `Jira Story: ${issueKey}\n(Story details could not be fetched — generate test cases for a story with this ID.)`;
        }
      }
    }

    const strictMode = req.body.strictMode === true || req.body.strictMode === 'true';
    const useRag = req.body.useRag === undefined
      ? !strictMode
      : req.body.useRag === true || req.body.useRag === 'true';
    const storyCategory: string | undefined = req.body.storyCategory
      ? String(req.body.storyCategory).trim()
      : undefined;

    let augmentedRequirement = reqRequirement;
    if (useRag) {
      try {
        const ragContext = retrieveRagContext(reqRequirement);
        if (ragContext.hasContext) {
          console.log(`[RAG] Retrieved ${ragContext.docChunks.length} doc chunks & ${ragContext.relevantBugs.length} related past bugs.`);
          const ragBlock = buildRagPromptBlock(ragContext);
          augmentedRequirement = `${reqRequirement}${ragBlock}`;
        }
      } catch (e) {
        console.warn('[RAG] Retrieval failed, proceeding with original requirement:', e);
      }
    }

    const MAX_REQ_CHARS = 14000;
    if (augmentedRequirement.length > MAX_REQ_CHARS) {
      augmentedRequirement = augmentedRequirement.slice(0, MAX_REQ_CHARS) + '\n\n[...truncated]';
    }
    console.log(`[generate] Provider=${provider}, strictMode=${strictMode}, useRag=${useRag}, chars=${augmentedRequirement.length}`);

    let result;
    if (provider === 'copilot') {
      if (!apiKey) {
        res.status(400).json({ error: 'Copilot API Key / Token is required. Save it in Settings.' });
        return;
      }
      result = await generateWithCopilot(augmentedRequirement, model, apiKey, endpoint, type || 'cases', strictMode, storyCategory);
    } else if (provider === 'groq') {
      if (!apiKey) {
        res.status(400).json({ error: 'Groq API Key is required. Save it in Settings.' });
        return;
      }
      result = await generateWithGroq(augmentedRequirement, model, apiKey, type || 'cases', strictMode, storyCategory);
    } else if (provider === 'openai') {
      if (!apiKey) {
        res.status(400).json({ error: 'OpenAI API Key is required. Save it in Settings.' });
        return;
      }
      result = await generateWithOpenAI(augmentedRequirement, model, apiKey, type || 'cases', strictMode, storyCategory);
    } else if (provider === 'anthropic') {
      if (!apiKey) {
        res.status(400).json({ error: 'Anthropic API Key is required. Save it in Settings.' });
        return;
      }
      result = await generateWithAnthropic(augmentedRequirement, model, apiKey, type || 'cases', strictMode, storyCategory);
    } else {
      res.status(400).json({ error: `Unsupported AI provider "${provider}". Allowed: groq, copilot, openai, anthropic.` });
      return;
    }

    if (type === 'plan') {
      res.json({ testPlan: result });
    } else {
      const normalizedCases = Array.isArray(result) && storyCategory
        ? result.map((tc: any) => ({ ...tc, category: storyCategory }))
        : result;
      res.json({ testCases: normalizedCases, count: normalizedCases.length });
    }
  } catch (error: unknown) {
    console.error('[generate] Error:', error instanceof Error ? error.message : 'Unknown error');
    const message = error instanceof Error ? error.message : 'Unknown error during generation.';
    res.status(500).json({ error: message });
  }
});

router.post('/test-groq', async (req: Request, res: Response) => {
  const apiKey = resolveProviderKey('groq', req.body?.apiKey);
  if (!apiKey) return res.status(400).json({ success: false, error: 'Groq API key is required.' });
  const success = await testGroqConnection(apiKey);
  res.json({ success });
});

router.post('/test-openai', async (req: Request, res: Response) => {
  const apiKey = resolveProviderKey('openai', req.body?.apiKey);
  if (!apiKey) return res.status(400).json({ success: false, error: 'OpenAI API key is required.' });
  const success = await testOpenAIConnection(apiKey);
  res.json({ success });
});

router.post('/test-anthropic', async (req: Request, res: Response) => {
  const apiKey = resolveProviderKey('anthropic', req.body?.apiKey);
  if (!apiKey) return res.status(400).json({ success: false, error: 'Anthropic API key is required.' });
  const success = await testAnthropicConnection(apiKey);
  res.json({ success });
});

router.post('/log-bug', async (req: Request, res: Response) => {
  try {
    const result = await createJiraBug(req.body);
    res.json(result);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/upload-cases', async (req: Request, res: Response) => {
  try {
    const { testCases, storyId } = req.body;
    if (!Array.isArray(testCases) || testCases.length === 0) {
      res.status(400).json({ error: 'testCases array is required.' });
      return;
    }
    const results = [];
    for (const tc of testCases) {
      const r = await uploadTestCaseToJira(tc, storyId);
      results.push(r);
    }
    res.json({ success: true, count: results.length });
  } catch (error: any) {
    console.error('[Jira] Bulk upload failed:', error?.message);
    res.status(500).json({ error: error.message });
  }
});

export default router;
