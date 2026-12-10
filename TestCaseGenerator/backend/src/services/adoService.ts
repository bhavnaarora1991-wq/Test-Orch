/**
 * Azure DevOps (ADO) REST API Service
 * Handles Work Item retrieval (User Stories / Requirements) and Bug creation.
 */

import { getStoredSecrets, validateAdoUrl, sanitizeUrlForLog } from './securityConfig';

export interface AdoConfig {
  orgUrl: string;       // e.g. https://dev.azure.com/myorg
  project: string;      // e.g. MyProject
  pat: string;          // Personal Access Token
}

export function resolveAdoConfig(override?: Partial<AdoConfig>): AdoConfig {
  const stored = getStoredSecrets();
  return {
    orgUrl: (override?.orgUrl || stored.adoOrgUrl || '').trim(),
    project: (override?.project || stored.adoProject || '').trim(),
    pat: (override?.pat || stored.adoPat || '').trim()
  };
}

export function cleanOrgUrl(url: string): string {
  const validated = validateAdoUrl(url);
  const cleaned = validated.trim().replace(/\/+$/, '');
  const devAzureMatch = cleaned.match(/^(https:\/\/dev\.azure\.com\/[^\/]+)/i);
  if (devAzureMatch) {
    return devAzureMatch[1];
  }
  const vsMatch = cleaned.match(/^(https:\/\/[^\/]+\.visualstudio\.com)/i);
  if (vsMatch) {
    return vsMatch[1];
  }
  throw new Error('Invalid Azure DevOps Organization URL. Expected https://dev.azure.com/<org> or https://<org>.visualstudio.com');
}

export function getAuthHeaders(pat: string): Record<string, string> {
  const cleanPat = (pat || '').trim();
  // ADO Basic Auth uses `:{PAT}` base64 encoded.
  // We also send standard Basic auth and Bearer fallback
  const basicAuth = `Basic ${Buffer.from(`:${cleanPat}`).toString('base64')}`;
  return {
    'Authorization': basicAuth,
    'X-TFS-FedAuthRedirect': 'Suppress', // Crucial: Prevents Azure DevOps from redirecting to Microsoft login HTML
    'Content-Type': 'application/json',
    'Accept': 'application/json'
  };
}

/** Extract clean, human-readable message from Azure DevOps JSON/HTML error responses */
function extractAdoErrorMessage(rawText: string, status: number): string {
  const trimmed = (rawText || '').trim();
  if (trimmed.includes('<!DOCTYPE') || trimmed.includes('<html') || status === 203) {
    return `Authentication error (${status}). Verify your ADO PAT in Settings is valid and has the required permissions.`;
  }
  try {
    const parsed = JSON.parse(trimmed);
    const msg = parsed?.message || parsed?.value?.Message || parsed?.error?.message || '';
    if (msg) {
      if (status === 403 && /tag/i.test(msg)) {
        return `${msg} (Ask an ADO Project Admin to grant 'Create tag definition' permission or pre-create the 'TO-Test' tag once in the project.)`;
      }
      if (status === 403) {
        return `${msg} (Verify your ADO PAT has 'Work Items: Read & write' scope and your account has Contributor access in this project.)`;
      }
      return msg;
    }
  } catch {
    // not JSON
  }
  return trimmed.slice(0, 260) || `HTTP ${status}`;
}

/** Test ADO connection by querying project info */
export async function testAdoConnection(inputConfig: Partial<AdoConfig>): Promise<{ success: boolean; message?: string }> {
  try {
    const config = resolveAdoConfig(inputConfig);
    if (!config.orgUrl) return { success: false, message: 'Organization URL is required' };
    if (!config.pat) return { success: false, message: 'Personal Access Token is required' };
    const org = cleanOrgUrl(config.orgUrl);

    const url = config.project
      ? `${org}/_apis/projects/${encodeURIComponent(config.project)}?api-version=7.1`
      : `${org}/_apis/projects?api-version=7.1`;

    console.log(`[ADO] Testing connection to: ${sanitizeUrlForLog(url)}`);
    const res = await fetch(url, {
      headers: getAuthHeaders(config.pat)
    });

    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('json')) {
      const err = await res.text();
      if (err.includes('<!DOCTYPE') || err.includes('<html') || res.status === 203) {
        return { success: false, message: `ADO returned authentication error (${res.status}). Please ensure your PAT has 'Work Items: Read' access for this organization.` };
      }
      return { success: false, message: `ADO Error (${res.status}): ${err.slice(0, 150)}` };
    }

    return { success: true };
  } catch (error: any) {
    return { success: false, message: error?.message || 'Connection failed' };
  }
}

/** Fetch an ADO Work Item by numeric ID (e.g. 12345) */
export async function fetchAdoWorkItem(id: string | number, inputConfig: Partial<AdoConfig>): Promise<{
  id: number;
  title: string;
  type: string;
  details: string;
}> {
  const config = resolveAdoConfig(inputConfig);
  if (!config.orgUrl || !config.pat) {
    throw new Error('ADO credentials (Organization URL and PAT) are required.');
  }
  const org = cleanOrgUrl(config.orgUrl);

  const numericId = String(id).replace(/[^0-9]/g, '');
  if (!numericId) {
    throw new Error(`Invalid ADO Work Item ID: ${id}`);
  }

  const url = `${org}/_apis/wit/workitems/${numericId}?$expand=all&api-version=7.1`;

  console.log(`[ADO] Fetching Work Item ${numericId} from: ${sanitizeUrlForLog(url)}`);
  const res = await fetch(url, {
    headers: getAuthHeaders(config.pat)
  });

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok || !contentType.includes('json')) {
    const rawText = await res.text();
    if (rawText.includes('<!DOCTYPE') || rawText.includes('<html') || res.status === 203) {
      throw new Error(`Azure DevOps authentication failed (Status: ${res.status}). Please verify that your PAT is valid, not expired, and has 'Work Items: Read' permissions.`);
    }
    throw new Error(`Failed to fetch ADO Work Item ${numericId} (Status: ${res.status}): ${rawText.slice(0, 200)}`);
  }

  const data: any = await res.json();
  const fields = data.fields || {};

  const title = fields['System.Title'] || `Work Item #${numericId}`;
  const type = fields['System.WorkItemType'] || 'Work Item';
  const rawDescription = fields['System.Description'] || '';
  const acceptanceCriteria = fields['Microsoft.VSTS.Common.AcceptanceCriteria'] || '';
  const state = fields['System.State'] || 'Unknown';
  const assignedTo = fields['System.AssignedTo']?.displayName || 'Unassigned';

  // Comprehensive HTML to plain-text converter for ADO rich-text (preserves lists, bullets, line breaks)
  const formatAdoHtml = (html: string) => {
    if (!html) return '';
    return html
      .replace(/<li[^>]*>/gi, '\n• ')
      .replace(/<\/li>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<p[^>]*>/gi, '')
      .replace(/<div[^>]*>/gi, '\n')
      .replace(/<\/div>/gi, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/<[^>]*>/g, '') // remove remaining tags
      .replace(/\n{3,}/g, '\n\n') // collapse multiple blank lines
      .trim();
  };

  const cleanDesc = formatAdoHtml(rawDescription);
  const cleanAc = formatAdoHtml(acceptanceCriteria);

  let details = `Jira Story: ADO-${numericId}\n`;
  details += `Summary: ${title}\n`;
  details += `Work Item Type: ${type}\n`;
  details += `Status: ${state} | Assigned: ${assignedTo}\n`;
  if (cleanDesc) {
    details += `\nDescription:\n${cleanDesc}\n`;
  }
  if (cleanAc) {
    details += `\nAcceptance Criteria:\n${cleanAc}\n`;
  }

  return {
    id: data.id,
    title,
    type,
    details
  };
}

/** Create a Bug work item in ADO */
export async function createAdoBug(params: {
  summary: string;
  description: string;
  priority?: string;
  config?: Partial<AdoConfig>;
}): Promise<{ success: boolean; id?: number; url?: string }> {
  const { summary, description, priority } = params;
  const config = resolveAdoConfig(params.config);
  if (!config.orgUrl || !config.pat || !config.project) {
    throw new Error('ADO Organization URL, Project, and PAT are required to create a bug.');
  }
  const org = cleanOrgUrl(config.orgUrl);

  const url = `${org}/${encodeURIComponent(config.project)}/_apis/wit/workitems/$Bug?api-version=7.1`;

  // ADO uses JSON Patch format: [ { op: 'add', path: '/fields/...', value: '...' } ]
  const patchOperations = [
    {
      op: 'add',
      path: '/fields/System.Title',
      value: summary
    },
    {
      op: 'add',
      path: '/fields/Microsoft.VSTS.TCM.ReproSteps',
      value: `<pre>${description.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</pre>`
    },
    {
      op: 'add',
      path: '/fields/Microsoft.VSTS.Common.Priority',
      value: priority === 'Highest' || priority === 'High' ? 1 : priority === 'Low' ? 3 : 2
    },
    {
      op: 'add',
      path: '/fields/System.Tags',
      value: 'TO-Test'
    }
  ];

  console.log(`[ADO] Creating Bug in project ${config.project}: ${summary}`);
  const authHeaders = getAuthHeaders(config.pat);
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      ...authHeaders,
      'Content-Type': 'application/json-patch+json'
    },
    body: JSON.stringify(patchOperations)
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Failed to create ADO Bug (${res.status}): ${extractAdoErrorMessage(err, res.status)}`);
  }

  const data: any = await res.json();
  const webUrl = `${org}/${encodeURIComponent(config.project)}/_workitems/edit/${data.id}`;
  return {
    success: true,
    id: data.id,
    url: webUrl
  };
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Convert plain-text / numbered test steps into Azure DevOps native Microsoft.VSTS.TCM.Steps XML */
function buildAdoStepsXml(testSteps: string, expectedResult?: string): string {
  const rawLines = String(testSteps || '')
    .split(/\r?\n/)
    .map(l => l.replace(/^\s*(?:step\s*)?\d+[\.\):\-]?\s*/i, '').trim())
    .filter(Boolean);

  const steps = rawLines.length > 0 ? rawLines : ['Execute test scenario as described in summary.'];
  const expected = String(expectedResult || '').trim();

  const stepXml = steps
    .map((action, idx) => {
      const stepId = idx + 2; // ADO step IDs start at 2
      const stepExpected = idx === steps.length - 1 ? expected : '';
      return (
        `<step id="${stepId}" type="ActionStep">` +
        `<parameterizedString isformatted="true">${escapeXml(action)}</parameterizedString>` +
        `<parameterizedString isformatted="true">${escapeXml(stepExpected)}</parameterizedString>` +
        `<description/>` +
        `</step>`
      );
    })
    .join('');

  const lastId = steps.length + 1;
  return `<steps id="0" last="${lastId}">${stepXml}</steps>`;
}

/** Create a Test Plan in Azure DevOps (uses Test Plans API first, falls back to Test Plan work item if PAT lacks Test Management scope) */
export async function createAdoTestPlan(params: {
  title: string;
  content: string;
  config?: Partial<AdoConfig>;
}): Promise<{
  success: boolean;
  id?: number;
  rootSuiteId?: number;
  url?: string;
  createdAs?: 'testplan' | 'workitem';
  note?: string;
}> {
  const config = resolveAdoConfig(params.config);
  if (!config.orgUrl || !config.pat || !config.project) {
    throw new Error('ADO Organization URL, Project, and PAT are required to upload a Test Plan.');
  }
  const org = cleanOrgUrl(config.orgUrl);
  const title = (params.title || 'AI Generated Test Plan').trim().slice(0, 250);
  const content = String(params.content || '').trim();
  const authHeaders = getAuthHeaders(config.pat);

  // 1. Try native Azure Test Plans API
  const testPlanApiUrl = `${org}/${encodeURIComponent(config.project)}/_apis/testplan/plans?api-version=7.1`;
  console.log(`[ADO] Creating Test Plan in ${config.project}: ${title}`);

  const planRes = await fetch(testPlanApiUrl, {
    method: 'POST',
    headers: authHeaders,
    signal: AbortSignal.timeout(25000),
    body: JSON.stringify({
      name: title,
      description: content.slice(0, 30000)
    })
  });

  if (planRes.ok) {
    const planData: any = await planRes.json();
    const planId = planData.id;
    const rootSuiteId = planData.rootSuite?.id;
    const webUrl = `${org}/${encodeURIComponent(config.project)}/_testPlans/define?planId=${planId}${rootSuiteId ? `&suiteId=${rootSuiteId}` : ''}`;

    // Also store the full Markdown content in the Test Plan work item's Description field for easy reading
    if (planId && content) {
      try {
        await fetch(`${org}/_apis/wit/workitems/${planId}?api-version=7.1`, {
          method: 'PATCH',
          headers: { ...authHeaders, 'Content-Type': 'application/json-patch+json' },
          signal: AbortSignal.timeout(15000),
          body: JSON.stringify([
            {
              op: 'add',
              path: '/fields/System.Description',
              value: `<pre style="white-space:pre-wrap;font-family:inherit;">${escapeHtml(content)}</pre>`
            }
          ])
        });
      } catch {
        // non-fatal; plan is already created
      }
    }

    return {
      success: true,
      id: planId,
      rootSuiteId,
      url: webUrl,
      createdAs: 'testplan'
    };
  }

  // 2. Fallback to Work Item API if PAT lacks Test Management scope or Test Plans license
  const planErrText = await planRes.text().catch(() => '');
  console.warn(`[ADO] Native Test Plans API returned ${planRes.status}; falling back to Test Plan Work Item API.`);

  const wiUrl = `${org}/${encodeURIComponent(config.project)}/_apis/wit/workitems/$Test%20Plan?api-version=7.1`;
  const patchOps = [
    { op: 'add', path: '/fields/System.Title', value: title },
    {
      op: 'add',
      path: '/fields/System.Description',
      value: `<pre style="white-space:pre-wrap;font-family:inherit;">${escapeHtml(content)}</pre>`
    }
  ];

  const wiRes = await fetch(wiUrl, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json-patch+json' },
    signal: AbortSignal.timeout(25000),
    body: JSON.stringify(patchOps)
  });

  if (!wiRes.ok) {
    const wiErr = await wiRes.text().catch(() => '');
    throw new Error(
      `Failed to create ADO Test Plan (${wiRes.status}): ${extractAdoErrorMessage(wiErr, wiRes.status)}`
    );
  }

  const wiData: any = await wiRes.json();
  return {
    success: true,
    id: wiData.id,
    url: `${org}/${encodeURIComponent(config.project)}/_workitems/edit/${wiData.id}`,
    createdAs: 'workitem',
    note: 'Created as a Test Plan Work Item (add Test Management scope to your PAT to auto-create suites in Azure Test Plans).'
  };
}

/** Create a Test Case work item in Azure DevOps with native TCM steps and optional parent story link */
export async function createAdoTestCase(params: {
  testCase: any;
  parentWorkItemId?: string;
  config?: Partial<AdoConfig>;
}): Promise<{ success: boolean; id?: number; url?: string; title: string }> {
  const { testCase, parentWorkItemId } = params;
  const config = resolveAdoConfig(params.config);
  if (!config.orgUrl || !config.pat || !config.project) {
    throw new Error('ADO Organization URL, Project, and PAT are required to upload Test Cases.');
  }
  const org = cleanOrgUrl(config.orgUrl);

  const title = String(testCase.summary || testCase.id || 'Automated Test Case').trim().slice(0, 250);
  const descParts: string[] = [];
  if (testCase.id) descParts.push(`<strong>Local ID:</strong> ${escapeHtml(testCase.id)}`);
  if (testCase.category) descParts.push(`<strong>Category / Story:</strong> ${escapeHtml(testCase.category)}`);
  if (testCase.testType) descParts.push(`<strong>Test Type:</strong> ${escapeHtml(testCase.testType)}`);
  if (testCase.preconditions) descParts.push(`<strong>Preconditions:</strong><br/>${escapeHtml(testCase.preconditions).replace(/\n/g, '<br/>')}`);
  if (testCase.expectedResult) descParts.push(`<strong>Expected Result:</strong><br/>${escapeHtml(testCase.expectedResult).replace(/\n/g, '<br/>')}`);

  const priorityMap: Record<string, number> = { Highest: 1, High: 1, Medium: 2, Low: 3 };
  const priorityNum = priorityMap[String(testCase.priority || 'Medium')] || 2;

  const patchOperations: any[] = [
    { op: 'add', path: '/fields/System.Title', value: title },
    { op: 'add', path: '/fields/System.Description', value: descParts.join('<br/><br/>') },
    { op: 'add', path: '/fields/Microsoft.VSTS.Common.Priority', value: priorityNum },
    {
      op: 'add',
      path: '/fields/Microsoft.VSTS.TCM.Steps',
      value: buildAdoStepsXml(testCase.testSteps || '', testCase.expectedResult || '')
    }
  ];

  // Auto-link to explicit Parent Work Item ID or an ADO #ID embedded in testCase.category
  const explicitParent = String(parentWorkItemId || '').replace(/[^0-9]/g, '');
  const categoryAdoMatch = !explicitParent ? String(testCase.category || '').match(/ADO\s*#(\d{2,10})/i) : null;
  const linkTargetId = explicitParent || categoryAdoMatch?.[1] || '';

  if (linkTargetId) {
    patchOperations.push({
      op: 'add',
      path: '/relations/-',
      value: {
        rel: 'Microsoft.VSTS.Common.TestedBy-Reverse',
        url: `${org}/_apis/wit/workItems/${linkTargetId}`,
        attributes: { comment: 'Linked by AI Powered Test Orchestrator' }
      }
    });
  }

  const url = `${org}/${encodeURIComponent(config.project)}/_apis/wit/workitems/$Test%20Case?api-version=7.1`;
  const authHeaders = getAuthHeaders(config.pat);
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      ...authHeaders,
      'Content-Type': 'application/json-patch+json'
    },
    signal: AbortSignal.timeout(25000),
    body: JSON.stringify(patchOperations)
  });

  if (!res.ok) {
    const err = await res.text().catch(() => '');
    throw new Error(`Failed to create ADO Test Case (${res.status}): ${extractAdoErrorMessage(err, res.status)}`);
  }

  const data: any = await res.json();
  return {
    success: true,
    id: data.id,
    url: `${org}/${encodeURIComponent(config.project)}/_workitems/edit/${data.id}`,
    title
  };
}

/** Add newly created Test Case IDs to an ADO Test Plan Suite */
export async function addTestCasesToAdoSuite(params: {
  planId: number;
  suiteId: number;
  testCaseIds: number[];
  config?: Partial<AdoConfig>;
}): Promise<boolean> {
  const { planId, suiteId, testCaseIds } = params;
  if (!planId || !suiteId || testCaseIds.length === 0) return false;

  const config = resolveAdoConfig(params.config);
  const org = cleanOrgUrl(config.orgUrl);
  const url = `${org}/${encodeURIComponent(config.project)}/_apis/testplan/Plans/${planId}/Suites/${suiteId}/TestCase?api-version=7.1`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: getAuthHeaders(config.pat),
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify(testCaseIds.map(id => ({ workItem: { id } })))
    });
    return res.ok;
  } catch {
    return false;
  }
}
