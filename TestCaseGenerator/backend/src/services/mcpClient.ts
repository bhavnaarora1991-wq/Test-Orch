import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import fs from 'fs';
import path from 'path';
import os from 'os';

// ─── Read Jira credentials from parameters, environment, or mcp_config.json ────
export interface JiraConfig {
  url: string;
  username: string;
  token: string;
}

/** Sanitize Jira Base URL to origin only (e.g. https://domain.atlassian.net) */
export function sanitizeJiraUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  try {
    let clean = rawUrl.trim();
    if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
      clean = 'https://' + clean;
    }
    const parsed = new URL(clean);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return rawUrl.trim().replace(/\/+$/, '');
  }
}

export function getJiraConfig(override?: Partial<JiraConfig>): JiraConfig | null {
  if (override?.url && override?.username && override?.token) {
    return {
      url: sanitizeJiraUrl(override.url),
      username: override.username.trim(),
      token: override.token.trim()
    };
  }

  // Check process.env
  if (process.env.JIRA_URL && process.env.JIRA_USERNAME && process.env.JIRA_API_TOKEN) {
    return {
      url: sanitizeJiraUrl(process.env.JIRA_URL),
      username: process.env.JIRA_USERNAME.trim(),
      token: process.env.JIRA_API_TOKEN.trim()
    };
  }

  // Check mcp_config.json
  try {
    const configPath = path.join(os.homedir(), '.gemini', 'antigravity', 'mcp_config.json');
    if (fs.existsSync(configPath)) {
      const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      const env = config?.mcpServers?.['mcp-atlassian']?.env;
      if (env?.JIRA_URL && env?.JIRA_USERNAME && env?.JIRA_API_TOKEN) {
        return {
          url: sanitizeJiraUrl(env.JIRA_URL),
          username: env.JIRA_USERNAME.trim(),
          token: env.JIRA_API_TOKEN.trim()
        };
      }
    }
  } catch (e) {
    console.error('[Jira] Failed to read mcp_config.json:', e);
  }
  return null;
}

/** Test Jira Connection via REST API */
export async function testJiraConnection(config: JiraConfig): Promise<{ success: boolean; message?: string }> {
  try {
    const url = sanitizeJiraUrl(config.url);
    if (!url) return { success: false, message: 'Jira Base URL is required' };
    if (!config.username) return { success: false, message: 'Jira Email is required' };
    if (!config.token) return { success: false, message: 'Jira API Token is required' };

    const username = config.username.trim();
    const token = config.token.trim();

    const auth = Buffer.from(`${username}:${token}`).toString('base64');
    const endpoint = `${url}/rest/api/3/myself`;

    console.log(`[Jira] Testing connection to: ${endpoint} for: ${username}`);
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
          message: `Received an HTML page instead of API response from ${url}. Ensure Jira Base URL is just the domain (e.g. https://aitestorch.atlassian.net)`
        };
      }
      return { success: false, message: `Invalid response from Jira: ${text.slice(0, 100)}` };
    }

    if (!response.ok) {
      if (response.status === 401) {
        return {
          success: false,
          message: 'Authentication failed (401 Unauthorized). Please check your Email/Username and API Token (Jira Cloud requires your full login email address, e.g. name@domain.com).'
        };
      }
      return {
        success: false,
        message: data?.errorMessages?.[0] || data?.message || `Jira error (${response.status})`
      };
    }

    return {
      success: true,
      message: `Connected as ${data.displayName || data.emailAddress || username}!`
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

/** Fetch Jira story details directly via REST API (no MCP subprocess) */
export async function fetchJiraStory(issueKey: string, overrideConfig?: Partial<JiraConfig>): Promise<string> {
  const jira = getJiraConfig(overrideConfig);
  if (!jira) throw new Error('Jira credentials not configured. Please enter your Jira URL, Email, and API Token in Settings.');

  const auth = Buffer.from(`${jira.username}:${jira.token}`).toString('base64');
  const url = `${jira.url}/rest/api/3/issue/${issueKey}`;

  console.log(`[Jira] Fetching via REST API: ${url}`);

  const response = await fetch(url, {
    headers: {
      'Authorization': `Basic ${auth}`,
      'Accept': 'application/json',
    },
  });

  const text = await response.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    if (text.toLowerCase().includes('<!doctype') || text.toLowerCase().includes('<html')) {
      throw new Error(`Jira returned an HTML page. Please verify your Jira Base URL is just your domain (e.g. https://aitestorch.atlassian.net)`);
    }
    throw new Error(`Invalid response from Jira: ${text.slice(0, 120)}`);
  }

  if (!response.ok) {
    if (response.status === 401) {
      throw new Error('Jira authentication failed (401 Unauthorized). Please check your Email and API Token in Settings.');
    }
    if (response.status === 404) {
      throw new Error(`Issue ${issueKey} not found in Jira.`);
    }
    const errMsg = data?.errorMessages?.[0] || data?.message || `Jira API error ${response.status}`;
    throw new Error(errMsg);
  }

  const fields = data.fields || {};
  const summary = fields.summary || 'Not specified';

  // Extract description (ADF or plain)
  let descriptionText = '';
  if (fields.description) {
    const d = fields.description;
    if (typeof d === 'string') {
      descriptionText = d.trim();
    } else if (d.type === 'doc' || d.content) {
      descriptionText = extractAdfText(d);
    }
  }

  // Try multiple acceptance criteria custom fields
  const acCandidates = [
    fields.customfield_10016, fields.customfield_10014,
    fields.customfield_10015, fields.customfield_10020,
    fields.acceptanceCriteria
  ].filter(Boolean);

  let acText = '';
  for (const ac of acCandidates) {
    if (typeof ac === 'string' && ac.trim()) { acText = ac.trim(); break; }
    if (ac?.type === 'doc' || ac?.content) { acText = extractAdfText(ac); break; }
  }

  let details = `Jira Story ID: ${issueKey}\nSummary: ${summary}\n`;
  if (descriptionText) {
    details += `\nDESCRIPTION AND REQUIREMENTS:\n${descriptionText.trim()}\n`;
  }
  if (acText) {
    details += `\nACCEPTANCE CRITERIA:\n${acText.trim()}\n`;
  }
  
  if (!descriptionText && !acText) {
    details += '\n(No detailed description or acceptance criteria found. Using summary as the primary requirement.)';
  }

  return details.slice(0, 10000); // Allow much more context
}

let mcpClient: Client | null = null;
let mcpTransport: StdioClientTransport | null = null;

let mcpConfig: any = null;

export async function getMcpClient() {
  if (mcpClient) return mcpClient;

  let injectedEnv = { ...(process.env as Record<string, string>) };
  let command = 'uvx';
  let args = ['mcp-atlassian'];

  try {
    const configPath = path.join(os.homedir(), '.gemini', 'antigravity', 'mcp_config.json');
    if (fs.existsSync(configPath)) {
      const configStr = fs.readFileSync(configPath, 'utf8');
      mcpConfig = JSON.parse(configStr);
      const atlassianConfig = mcpConfig?.mcpServers?.['mcp-atlassian'];
      if (atlassianConfig) {
        if (atlassianConfig.env) {
           injectedEnv = { ...injectedEnv, ...atlassianConfig.env };
        }
        if (atlassianConfig.command) {
           command = atlassianConfig.command;
        }
        if (atlassianConfig.args) {
           args = atlassianConfig.args;
        }
      }
    }
  } catch (e) {
    console.error('[MCP] Failed to load mcp_config.json:', e);
  }

  console.log(`[MCP] Connecting to Atlassian MCP using command: ${command} ${args.join(' ')}`);

  // Initialize the MCP client
  mcpTransport = new StdioClientTransport({
    command: command,
    args: args,
    env: injectedEnv
  });

  mcpClient = new Client(
    { name: 'test-case-generator', version: '1.0.0' },
    { capabilities: {} }
  );

  try {
    await mcpClient.connect(mcpTransport);
    console.log('[MCP] Successfully connected to Atlassian MCP');
  } catch (err) {
    console.error('[MCP] Connection failed:', err);
    // Fallback attempt with npx if uvx fails
    if (command === 'uvx') {
      console.log('[MCP] Retrying with npx fallback...');
      mcpTransport = new StdioClientTransport({
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-atlassian'],
        env: injectedEnv
      });
      await mcpClient.connect(mcpTransport);
      console.log('[MCP] Successfully connected via npx fallback');
    } else {
      throw err;
    }
  }
  
  return mcpClient;
}

export async function uploadTestCaseToJira(testCase: any, storyId?: string) {
  const client = await getMcpClient();
  
  // Create a Jira issue via MCP
  const result = await client.callTool({
    name: "jira_create_issue",
    arguments: {
      project_key: storyId ? storyId.split('-')[0] : "PROJ",
      summary: testCase.summary || `Test Case: ${testCase.testCaseId}`,
      issue_type: "Test",
      description: `*Description:* ${testCase.description}\n\n*Preconditions:*\n${testCase.preconditions}\n\n*Steps:*\n${testCase.steps}\n\n*Expected Result:*\n${testCase.expectedResult}`,
      additional_fields: storyId ? JSON.stringify({ parent: storyId }) : undefined
    }
  });

  return result;
}

export async function createJiraBug(params: any, overrideConfig?: Partial<JiraConfig>) {
  const jira = getJiraConfig(overrideConfig);
  if (!jira) throw new Error('Jira credentials not configured. Please enter your Jira URL, Email, and API Token in Settings.');

  const auth = Buffer.from(`${jira.username}:${jira.token}`).toString('base64');
  const url = `${jira.url}/rest/api/3/issue`;

  console.log(`[Jira] Attempting to create bug in project: ${params.projectKey} at ${url}`);

  const issueData = {
    fields: {
      project: { key: params.projectKey || "PROJ" },
      summary: params.summary || "Bug found during testing",
      issuetype: { name: "Bug" },
      description: {
        type: "doc",
        version: 1,
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: params.description || ""
              }
            ]
          }
        ]
      },
      priority: { name: params.priority || "Medium" }
    }
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${auth}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    body: JSON.stringify(issueData)
  });

  if (!response.ok) {
    const errText = await response.text();
    console.error('[Jira] Bug creation failed:', response.status, errText);
    throw new Error(`Jira API error ${response.status}: ${errText.slice(0, 200)}`);
  }

  const result = await response.json();
  console.log('[Jira] Bug created successfully:', result);
  return result;
}


