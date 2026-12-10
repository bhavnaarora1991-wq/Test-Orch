import {
  getStoredSecrets,
  validateJiraUrl,
  sanitizeUrlForLog
} from './securityConfig';

export interface JiraConfig {
  url: string;
  username: string;
  token: string;
}

const JIRA_KEY_REGEX = /^[A-Za-z][A-Za-z0-9_]+-\d+$/;

/** Sanitize and strictly validate Jira Base URL to trusted HTTPS origin only */
export function sanitizeJiraUrl(rawUrl: string, configuredUrl?: string): string {
  if (!rawUrl) return '';
  return validateJiraUrl(rawUrl, configuredUrl);
}

/**
 * Resolve Jira credentials from explicit request override, backend encrypted vault, or env vars.
 * Never reads ~/.gemini/antigravity/mcp_config.json or spawns unpinned external CLI processes.
 */
export function getJiraConfig(override?: Partial<JiraConfig>): JiraConfig | null {
  const stored = getStoredSecrets();
  const rawUrl = (override?.url || stored.jiraUrl || process.env.JIRA_URL || '').trim();
  const username = (override?.username || stored.jiraUsername || process.env.JIRA_USERNAME || '').trim();
  const token = (override?.token || stored.jiraToken || process.env.JIRA_API_TOKEN || '').trim();

  if (!rawUrl || !username || !token) {
    return null;
  }

  const validatedUrl = validateJiraUrl(rawUrl, stored.jiraUrl || override?.url);
  return {
    url: validatedUrl,
    username,
    token
  };
}

/** Test Jira Connection via REST API */
export async function testJiraConnection(config: Partial<JiraConfig>): Promise<{ success: boolean; message?: string }> {
  try {
    const jira = getJiraConfig(config);
    if (!jira) {
      return { success: false, message: 'Jira Base URL, Email, and API Token are required' };
    }

    const auth = Buffer.from(`${jira.username}:${jira.token}`).toString('base64');
    const endpoint = `${jira.url}/rest/api/3/myself`;

    console.log(`[Jira] Testing connection to: ${sanitizeUrlForLog(endpoint)}`);
    const response = await fetch(endpoint, {
      headers: {
        'Authorization': `Basic ${auth}`,
        'Accept': 'application/json'
      }
    });

    const text = await response.text();
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      if (text.toLowerCase().includes('<!doctype') || text.toLowerCase().includes('<html')) {
        return {
          success: false,
          message: `Received an HTML page instead of API response from ${jira.url}. Ensure Jira Base URL is just the domain (e.g. https://yourorg.atlassian.net)`
        };
      }
      return { success: false, message: `Invalid response from Jira (status ${response.status})` };
    }

    if (!response.ok) {
      if (response.status === 401) {
        return {
          success: false,
          message: 'Authentication failed (401 Unauthorized). Please check your Email/Username and API Token.'
        };
      }
      return {
        success: false,
        message: data?.errorMessages?.[0] || data?.message || `Jira error (${response.status})`
      };
    }

    return {
      success: true,
      message: `Connected as ${data.displayName || data.emailAddress || jira.username}!`
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'Connection failed' };
  }
}

/** Recursively extract plain text from Atlassian Document Format (ADF) nodes */
function extractAdfText(node: any): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';

  let text = '';
  if (node.content && Array.isArray(node.content)) {
    text = node.content.map(extractAdfText).join('');
  }

  if (node.type === 'paragraph' || node.type === 'hardBreak') {
    return text + '\n';
  }
  if (node.type === 'bulletList' || node.type === 'orderedList') {
    return text + '\n';
  }
  if (node.type === 'listItem') {
    return '• ' + text + '\n';
  }

  return text;
}

/** Fetch Jira story details directly via REST API */
export async function fetchJiraStory(issueKey: string, overrideConfig?: Partial<JiraConfig>): Promise<string> {
  const cleanKey = String(issueKey || '').trim().toUpperCase();
  if (!JIRA_KEY_REGEX.test(cleanKey)) {
    throw new Error('Invalid Jira issue key format (expected e.g. PROJ-123).');
  }

  const jira = getJiraConfig(overrideConfig);
  if (!jira) {
    throw new Error('Jira credentials not configured. Please enter your Jira URL, Email, and API Token in Settings.');
  }

  const auth = Buffer.from(`${jira.username}:${jira.token}`).toString('base64');
  const url = `${jira.url}/rest/api/3/issue/${encodeURIComponent(cleanKey)}`;

  console.log(`[Jira] Fetching via REST API: ${sanitizeUrlForLog(url)}`);

  const response = await fetch(url, {
    headers: {
      'Authorization': `Basic ${auth}`,
      'Accept': 'application/json'
    }
  });

  const text = await response.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    if (text.toLowerCase().includes('<!doctype') || text.toLowerCase().includes('<html')) {
      throw new Error(`Jira returned an HTML page. Please verify your Jira Base URL is just your domain (e.g. https://yourorg.atlassian.net)`);
    }
    throw new Error(`Invalid response from Jira (status ${response.status})`);
  }

  if (!response.ok) {
    if (response.status === 401) {
      throw new Error('Jira authentication failed (401 Unauthorized). Please check your Email and API Token in Settings.');
    }
    if (response.status === 404) {
      throw new Error(`Issue ${cleanKey} not found in Jira.`);
    }
    const errMsg = data?.errorMessages?.[0] || data?.message || `Jira API error ${response.status}`;
    throw new Error(errMsg);
  }

  const fields = data.fields || {};
  const summary = fields.summary || 'Not specified';

  let descriptionText = '';
  if (fields.description) {
    const d = fields.description;
    if (typeof d === 'string') {
      descriptionText = d.trim();
    } else if (d.type === 'doc' || d.content) {
      descriptionText = extractAdfText(d);
    }
  }

  const acCandidates = [
    fields.customfield_10016,
    fields.customfield_10014,
    fields.customfield_10015,
    fields.customfield_10020,
    fields.acceptanceCriteria
  ].filter(Boolean);

  let acText = '';
  for (const ac of acCandidates) {
    if (typeof ac === 'string' && ac.trim()) {
      acText = ac.trim();
      break;
    }
    if (ac?.type === 'doc' || ac?.content) {
      acText = extractAdfText(ac);
      break;
    }
  }

  let details = `Jira Story ID: ${cleanKey}\nSummary: ${summary}\n`;
  if (descriptionText) {
    details += `\nDESCRIPTION AND REQUIREMENTS:\n${descriptionText.trim()}\n`;
  }
  if (acText) {
    details += `\nACCEPTANCE CRITERIA:\n${acText.trim()}\n`;
  }

  if (!descriptionText && !acText) {
    details += '\n(No detailed description or acceptance criteria found. Using summary as the primary requirement.)';
  }

  return details.slice(0, 10000);
}

/** Upload a generated Test Case to Jira via direct REST API (no external MCP subprocess) */
export async function uploadTestCaseToJira(
  testCase: any,
  storyId?: string,
  overrideConfig?: Partial<JiraConfig> & { projectKey?: string }
) {
  const jira = getJiraConfig(overrideConfig);
  if (!jira) {
    throw new Error('Jira credentials not configured. Please enter your Jira URL, Email, and API Token in Settings.');
  }

  const stored = getStoredSecrets();
  const cleanStoryId = storyId ? String(storyId).trim().toUpperCase() : '';
  const projectKey =
    (overrideConfig?.projectKey ? String(overrideConfig.projectKey).trim().toUpperCase() : '') ||
    (cleanStoryId && JIRA_KEY_REGEX.test(cleanStoryId) ? cleanStoryId.split('-')[0] : '') ||
    stored.jiraProjectKey ||
    'PROJ';

  const auth = Buffer.from(`${jira.username}:${jira.token}`).toString('base64');
  const url = `${jira.url}/rest/api/3/issue`;

  const descriptionText = [
    `Test Case ID: ${testCase.id || testCase.testCaseId || 'TC'}`,
    testCase.category ? `Category / Story: ${testCase.category}` : '',
    testCase.testType ? `Test Type: ${testCase.testType}` : '',
    `Preconditions: ${testCase.preconditions || 'N/A'}`,
    `Steps:\n${testCase.testSteps || testCase.steps || ''}`,
    `Expected Result: ${testCase.expectedResult || ''}`
  ]
    .filter(Boolean)
    .join('\n\n');

  const issueData: any = {
    fields: {
      project: { key: projectKey },
      summary: String(testCase.summary || `Test Case: ${testCase.id || testCase.testCaseId}`).slice(0, 250),
      issuetype: { name: 'Task' },
      description: {
        type: 'doc',
        version: 1,
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: descriptionText }]
          }
        ]
      }
    }
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${auth}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    },
    signal: AbortSignal.timeout(25000),
    body: JSON.stringify(issueData)
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Jira API error ${response.status}: ${errText.slice(0, 200)}`);
  }

  const created: any = await response.json();
  return {
    ...created,
    url: created?.key ? `${jira.url}/browse/${created.key}` : undefined
  };
}

/** Upload a generated Test Plan to Jira as a Task issue via direct REST API */
export async function uploadTestPlanToJira(
  testPlan: { title: string; content: string },
  overrideConfig?: Partial<JiraConfig> & { projectKey?: string }
) {
  const jira = getJiraConfig(overrideConfig);
  if (!jira) {
    throw new Error('Jira credentials not configured. Please enter your Jira URL, Email, and API Token in Settings.');
  }

  const stored = getStoredSecrets();
  const projectKey =
    (overrideConfig?.projectKey ? String(overrideConfig.projectKey).trim().toUpperCase() : '') ||
    stored.jiraProjectKey ||
    'PROJ';

  const auth = Buffer.from(`${jira.username}:${jira.token}`).toString('base64');
  const url = `${jira.url}/rest/api/3/issue`;
  const title = String(testPlan.title || 'AI Generated Test Plan').trim().slice(0, 250);
  const content = String(testPlan.content || '').trim().slice(0, 30000);

  const paragraphs = content
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(Boolean)
    .slice(0, 80)
    .map(text => ({
      type: 'paragraph',
      content: [{ type: 'text', text }]
    }));

  const issueData = {
    fields: {
      project: { key: projectKey },
      summary: title,
      issuetype: { name: 'Task' },
      description: {
        type: 'doc',
        version: 1,
        content: paragraphs.length > 0 ? paragraphs : [{ type: 'paragraph', content: [{ type: 'text', text: title }] }]
      }
    }
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${auth}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    },
    signal: AbortSignal.timeout(25000),
    body: JSON.stringify(issueData)
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Jira API error ${response.status}: ${errText.slice(0, 200)}`);
  }

  const created: any = await response.json();
  return {
    ...created,
    url: created?.key ? `${jira.url}/browse/${created.key}` : undefined
  };
}

export async function createJiraBug(params: any, overrideConfig?: Partial<JiraConfig>) {
  const jira = getJiraConfig(overrideConfig);
  if (!jira) {
    throw new Error('Jira credentials not configured. Please enter your Jira URL, Email, and API Token in Settings.');
  }

  const stored = getStoredSecrets();
  const projectKey = (params.projectKey || stored.jiraProjectKey || 'PROJ').trim().toUpperCase();
  const auth = Buffer.from(`${jira.username}:${jira.token}`).toString('base64');
  const url = `${jira.url}/rest/api/3/issue`;

  console.log(`[Jira] Creating bug in project: ${projectKey} at ${sanitizeUrlForLog(url)}`);

  const issueData = {
    fields: {
      project: { key: projectKey },
      summary: params.summary || 'Bug found during testing',
      issuetype: { name: 'Bug' },
      description: {
        type: 'doc',
        version: 1,
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: params.description || ''
              }
            ]
          }
        ]
      },
      priority: { name: params.priority || 'Medium' }
    }
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${auth}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    },
    body: JSON.stringify(issueData)
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Jira API error ${response.status}: ${errText.slice(0, 200)}`);
  }

  return await response.json();
}
