/**
 * Board / Sprint / Query / Epic URL Story Fetcher for Azure DevOps (ADO) and Atlassian Jira.
 * Uses official REST APIs (no fragile DOM scraping) and extracts full structured details:
 * Title + Description + Acceptance Criteria + Comments.
 */

import { AdoConfig, cleanOrgUrl, getAuthHeaders, resolveAdoConfig } from './adoService';
import { JiraConfig, getJiraConfig, sanitizeJiraUrl } from './mcpClient';
import { getStoredSecrets, validateAdoUrl, validateJiraUrl } from './securityConfig';

export interface WorkItemSummary {
  id: string;
  source: 'ado' | 'jira';
  title: string;
  type: string;
  state: string;
  assignedTo: string;
  url?: string;
  details: string;
  hasDetails: boolean;
  commentCount: number;
}

export interface UrlFetchResult {
  source: 'ado' | 'jira';
  detectedType: string;
  sourceDescription: string;
  items: WorkItemSummary[];
}

// ─── HTML & ADF Plain-Text Helpers ──────────────────────────────────────────

function stripHtml(html: string): string {
  if (!html) return '';
  return html
    .replace(/<\/?(p|div|br|h[1-6]|tr)[^>]*>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/li>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractAdfText(node: any): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';

  let text = '';
  if (node.content && Array.isArray(node.content)) {
    text = node.content.map(extractAdfText).join('');
  }

  if (node.type === 'paragraph' || node.type === 'hardBreak' || node.type === 'heading') {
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

/** Strictly detect whether a pasted HTTPS URL belongs to a trusted Azure DevOps or Jira host */
export function detectUrlPlatform(rawUrl: string, configuredJiraUrl?: string): 'ado' | 'jira' | null {
  let parsed: URL;
  try {
    parsed = new URL((rawUrl || '').trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'dev.azure.com' || host.endsWith('.visualstudio.com')) {
    return 'ado';
  }
  if (host.endsWith('.atlassian.net')) {
    return 'jira';
  }
  const storedJira = configuredJiraUrl || getStoredSecrets().jiraUrl || '';
  if (storedJira) {
    try {
      const cfgHost = new URL(storedJira.startsWith('http') ? storedJira : `https://${storedJira}`).hostname.toLowerCase();
      if (cfgHost && host === cfgHost) {
        return 'jira';
      }
    } catch {
      // ignore invalid stored config
    }
  }
  return null;
}

// ─── Azure DevOps (ADO) Multi-Item URL Fetcher ──────────────────────────────

async function fetchAdoJson(url: string, pat: string, init?: RequestInit): Promise<any> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...getAuthHeaders(pat),
      ...(init?.headers || {})
    }
  });
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();
  if (!res.ok || !contentType.includes('json')) {
    if (text.includes('<!DOCTYPE') || text.includes('<html') || res.status === 203) {
      throw new Error(
        `Azure DevOps authentication failed (${res.status}). Please verify your ADO PAT in Settings is valid, not expired, and has 'Work Items: Read' access.`
      );
    }
    let parsedMessage = '';
    try {
      const errJson = JSON.parse(text);
      parsedMessage = errJson?.message || errJson?.value?.Message || '';
    } catch {
      // not JSON
    }
    if (res.status === 401) {
      throw new Error(
        `Azure DevOps authentication failed (401 Unauthorized)${parsedMessage ? `: ${parsedMessage}` : '.'} Your ADO PAT in Settings may be expired, revoked, scoped to a different organization, or missing 'Work Items: Read' permission. Please update your PAT and click 'Test & Save' in Settings.`
      );
    }
    if (res.status === 403) {
      throw new Error(
        `Azure DevOps permission denied (403 Forbidden)${parsedMessage ? `: ${parsedMessage}` : '.'} Ensure your PAT has 'Work Items: Read' access to this project/query.`
      );
    }
    throw new Error(`ADO API error (${res.status}): ${parsedMessage || text.slice(0, 200)}`);
  }
  return JSON.parse(text);
}

async function fetchAdoComments(org: string, project: string, id: number, pat: string): Promise<string[]> {
  try {
    const projectSegment = project ? `${encodeURIComponent(project)}/` : '';
    const url = `${org}/${projectSegment}_apis/wit/workItems/${id}/comments?$top=15&api-version=7.1-preview.4`;
    const res = await fetch(url, { headers: getAuthHeaders(pat) });
    if (!res.ok) return [];
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('json')) return [];
    const data: any = await res.json();
    const comments: any[] = data.comments || [];
    return comments
      .map(c => {
        const author = c.createdBy?.displayName || 'User';
        const body = stripHtml(c.text || '');
        return body ? `[${author}]: ${body}` : '';
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function hydrateAdoWorkItems(
  ids: number[],
  org: string,
  project: string,
  pat: string
): Promise<WorkItemSummary[]> {
  const uniqueIds = Array.from(new Set(ids.filter(n => Number.isFinite(n) && n > 0))).slice(0, 50);
  if (uniqueIds.length === 0) return [];

  const fields = [
    'System.Id',
    'System.Title',
    'System.WorkItemType',
    'System.State',
    'System.AssignedTo',
    'System.Description',
    'Microsoft.VSTS.Common.AcceptanceCriteria',
    'System.TeamProject'
  ].join(',');

  const batchUrl = `${org}/_apis/wit/workitems?ids=${uniqueIds.join(',')}&fields=${encodeURIComponent(fields)}&api-version=7.1`;
  const data = await fetchAdoJson(batchUrl, pat);
  const rawItems: any[] = data.value || [];

  // Preserve original order
  const byId = new Map<number, any>();
  for (const item of rawItems) {
    byId.set(item.id, item);
  }

  const ordered = uniqueIds.map(id => byId.get(id)).filter(Boolean);

  // Hydrate comments in small concurrent batches (5 at a time)
  const results: WorkItemSummary[] = [];
  for (let i = 0; i < ordered.length; i += 5) {
    const slice = ordered.slice(i, i + 5);
    const hydratedSlice = await Promise.all(
      slice.map(async item => {
        const f = item.fields || {};
        const itemProject = f['System.TeamProject'] || project;
        const title = f['System.Title'] || `Work Item #${item.id}`;
        const type = f['System.WorkItemType'] || 'Work Item';
        const state = f['System.State'] || 'Unknown';
        const assignedTo = f['System.AssignedTo']?.displayName || 'Unassigned';
        const description = stripHtml(f['System.Description'] || '');
        const ac = stripHtml(f['Microsoft.VSTS.Common.AcceptanceCriteria'] || '');
        const comments = await fetchAdoComments(org, itemProject, item.id, pat);

        let details = `ADO Work Item: #${item.id}\nType: ${type}\nTitle: ${title}\nState: ${state}\nAssigned To: ${assignedTo}\n`;
        if (description) details += `\nDESCRIPTION:\n${description}\n`;
        if (ac) details += `\nACCEPTANCE CRITERIA:\n${ac}\n`;
        if (comments.length > 0) details += `\nCOMMENTS (${comments.length}):\n${comments.join('\n')}\n`;

        const hasDetails = Boolean(description || ac || comments.length > 0);
        if (!hasDetails) {
          details += `\n(No Description, Acceptance Criteria, or Comments found in this work item.)`;
        }

        const webUrl = itemProject
          ? `${org}/${encodeURIComponent(itemProject)}/_workitems/edit/${item.id}`
          : `${org}/_workitems/edit/${item.id}`;

        return {
          id: String(item.id),
          source: 'ado' as const,
          title,
          type,
          state,
          assignedTo,
          url: webUrl,
          details: details.slice(0, 12000),
          hasDetails,
          commentCount: comments.length
        };
      })
    );
    results.push(...hydratedSlice);
  }

  return results;
}

export async function fetchAdoItemsFromUrl(rawUrl: string, inputConfig: Partial<AdoConfig>): Promise<UrlFetchResult> {
  const cleanUrl = validateAdoUrl(rawUrl);
  const resolved = resolveAdoConfig(inputConfig);
  const org = cleanOrgUrl(cleanUrl);
  const pat = resolved.pat;

  if (!org || !pat) {
    throw new Error('Azure DevOps Organization URL and Personal Access Token (PAT) must be configured in Settings.');
  }

  const parsed = new URL(cleanUrl);

  // Extract project name from URL path
  const segments = parsed.pathname.split('/').filter(Boolean).map(s => decodeURIComponent(s));
  let project = resolved.project || '';
  if (parsed.hostname.toLowerCase() === 'dev.azure.com' && segments.length >= 2 && !segments[1].startsWith('_')) {
    project = segments[1];
  } else if (parsed.hostname.toLowerCase().includes('.visualstudio.com') && segments.length >= 1 && !segments[0].startsWith('_')) {
    project = segments[0];
  }

  // 1. Saved Query URL: /_queries/query/{queryId}
  const queryMatch = parsed.pathname.match(/\/_queries\/query\/([0-9a-f-]{36})/i);
  if (queryMatch) {
    const queryId = queryMatch[1];
    const projectSeg = project ? `${encodeURIComponent(project)}/` : '';
    const wiqlData = await fetchAdoJson(`${org}/${projectSeg}_apis/wit/wiql/${queryId}?api-version=7.1`, pat);
    const ids: number[] = [];
    if (Array.isArray(wiqlData.workItems)) {
      ids.push(...wiqlData.workItems.map((w: any) => w.id));
    }
    if (Array.isArray(wiqlData.workItemRelations)) {
      for (const rel of wiqlData.workItemRelations) {
        if (rel.target?.id) ids.push(rel.target.id);
      }
    }
    const items = await hydrateAdoWorkItems(ids, org, project, pat);
    return {
      source: 'ado',
      detectedType: 'Saved Query',
      sourceDescription: `ADO Query (${project || 'Organization'})`,
      items
    };
  }

  // 2. Parent Epic / Feature / Work Item URL: /_workitems/edit/{id} or ?workitem={id}
  const editMatch = parsed.pathname.match(/\/_workitems\/edit\/(\d+)/i);
  const queryItemId = parsed.searchParams.get('workitem') || parsed.searchParams.get('id');
  const workItemId = editMatch?.[1] || (queryItemId && /^\d+$/.test(queryItemId) ? queryItemId : null);

  if (workItemId) {
    const parentData = await fetchAdoJson(
      `${org}/_apis/wit/workitems/${workItemId}?$expand=relations&api-version=7.1`,
      pat
    );
    const childIds: number[] = [];
    for (const rel of parentData.relations || []) {
      if (rel.rel === 'System.LinkTypes.Hierarchy-Forward' && typeof rel.url === 'string') {
        const m = rel.url.match(/\/workItems\/(\d+)$/i);
        if (m) childIds.push(Number(m[1]));
      }
    }

    const parentTitle = parentData.fields?.['System.Title'] || `#${workItemId}`;
    const parentType = parentData.fields?.['System.WorkItemType'] || 'Work Item';
    const idsToFetch = childIds.length > 0 ? childIds : [Number(workItemId)];
    const items = await hydrateAdoWorkItems(idsToFetch, org, project, pat);

    return {
      source: 'ado',
      detectedType: childIds.length > 0 ? `${parentType} Children` : 'Single Work Item',
      sourceDescription:
        childIds.length > 0
          ? `Children of ADO ${parentType} #${workItemId}: ${parentTitle}`
          : `ADO ${parentType} #${workItemId}: ${parentTitle}`,
      items
    };
  }

  // 3. Sprint / Iteration URL: /_sprints/taskboard/{team}/{project}/{sprint} or /_sprints/backlog/...
  const sprintMatch = parsed.pathname.match(/\/_sprints\/(?:taskboard|backlog|capacity|directory)\/([^/]+)(?:\/(.+))?/i);
  if (sprintMatch && project) {
    const team = decodeURIComponent(sprintMatch[1]);
    const restPath = sprintMatch[2] ? decodeURIComponent(sprintMatch[2]) : '';
    try {
      const iterData = await fetchAdoJson(
        `${org}/${encodeURIComponent(project)}/${encodeURIComponent(team)}/_apis/work/teamsettings/iterations?api-version=7.1`,
        pat
      );
      const iterations: any[] = iterData.value || [];
      let matchedIter: any = null;
      if (restPath) {
        const normalizedRest = restPath.replace(/\//g, '\\').toLowerCase();
        matchedIter = iterations.find(
          it =>
            (it.path || '').toLowerCase() === normalizedRest ||
            (it.path || '').toLowerCase().endsWith(normalizedRest) ||
            (it.name || '').toLowerCase() === restPath.split('/').pop()?.toLowerCase()
        );
      }
      if (!matchedIter) {
        matchedIter = iterations.find(it => it.attributes?.timeFrame === 'current') || iterations[iterations.length - 1];
      }

      if (matchedIter?.id) {
        const sprintItemsData = await fetchAdoJson(
          `${org}/${encodeURIComponent(project)}/${encodeURIComponent(team)}/_apis/work/teamsettings/iterations/${matchedIter.id}/workitems?api-version=7.1`,
          pat
        );
        const ids: number[] = [];
        for (const rel of sprintItemsData.workItemRelations || []) {
          if (rel.target?.id) ids.push(rel.target.id);
        }
        const items = await hydrateAdoWorkItems(ids, org, project, pat);
        return {
          source: 'ado',
          detectedType: 'Sprint',
          sourceDescription: `ADO Sprint "${matchedIter.name}" (${project} / ${team})`,
          items
        };
      }
    } catch (e) {
      console.warn('[ADO] Sprint iteration API fallback to WIQL:', e);
    }
  }

  // 4. Board / Backlog / Project Work Items URL (WIQL query on project)
  if (!project) {
    throw new Error('Could not determine ADO Project name from the URL. Please include the project in the URL or configure ADO Project Name in Settings.');
  }

  const lowerPath = parsed.pathname.toLowerCase();
  const isStoriesOnly = lowerPath.includes('/stories') || lowerPath.includes('/backlog items');
  const typeClause = isStoriesOnly
    ? `('User Story', 'Product Backlog Item', 'Requirement')`
    : `('User Story', 'Product Backlog Item', 'Requirement', 'Feature', 'Bug', 'Task')`;

  const wiqlQuery = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] IN ${typeClause} AND [System.State] <> 'Removed' ORDER BY [System.ChangedDate] DESC`;

  const wiqlRes = await fetchAdoJson(
    `${org}/${encodeURIComponent(project)}/_apis/wit/wiql?$top=50&api-version=7.1`,
    pat,
    {
      method: 'POST',
      body: JSON.stringify({ query: wiqlQuery })
    }
  );

  const ids: number[] = (wiqlRes.workItems || []).map((w: any) => w.id);
  const items = await hydrateAdoWorkItems(ids, org, project, pat);

  return {
    source: 'ado',
    detectedType: lowerPath.includes('/_boards/') ? 'Board' : lowerPath.includes('/_backlogs/') ? 'Backlog' : 'Project Work Items',
    sourceDescription: `ADO Project "${project}"`,
    items
  };
}

// ─── Atlassian Jira Multi-Item URL Fetcher ──────────────────────────────────

function formatJiraIssue(issue: any, baseUrl: string): WorkItemSummary {
  const fields = issue.fields || {};
  const key = issue.key || issue.id;
  const title = fields.summary || key;
  const type = fields.issuetype?.name || 'Issue';
  const state = fields.status?.name || 'Unknown';
  const assignedTo = fields.assignee?.displayName || 'Unassigned';

  // Description
  let description = '';
  if (fields.description) {
    const d = fields.description;
    description = typeof d === 'string' ? d.trim() : extractAdfText(d).trim();
  }

  // Acceptance Criteria custom fields
  const acCandidates = [
    fields.customfield_10016,
    fields.customfield_10014,
    fields.customfield_10015,
    fields.customfield_10020,
    fields.acceptanceCriteria
  ].filter(Boolean);

  let ac = '';
  for (const cand of acCandidates) {
    if (typeof cand === 'string' && cand.trim()) {
      ac = cand.trim();
      break;
    }
    if (cand?.type === 'doc' || cand?.content) {
      ac = extractAdfText(cand).trim();
      break;
    }
  }

  // Comments
  const rawComments: any[] = fields.comment?.comments || [];
  const comments = rawComments
    .slice(-15)
    .map(c => {
      const author = c.author?.displayName || 'User';
      const body = typeof c.body === 'string' ? c.body.trim() : extractAdfText(c.body).trim();
      return body ? `[${author}]: ${body}` : '';
    })
    .filter(Boolean);

  let details = `Jira Story ID: ${key}\nType: ${type}\nSummary: ${title}\nStatus: ${state}\nAssigned To: ${assignedTo}\n`;
  if (description) details += `\nDESCRIPTION:\n${description}\n`;
  if (ac) details += `\nACCEPTANCE CRITERIA:\n${ac}\n`;
  if (comments.length > 0) details += `\nCOMMENTS (${comments.length}):\n${comments.join('\n')}\n`;

  const hasDetails = Boolean(description || ac || comments.length > 0);
  if (!hasDetails) {
    details += `\n(No Description, Acceptance Criteria, or Comments found in this Jira issue.)`;
  }

  return {
    id: key,
    source: 'jira',
    title,
    type,
    state,
    assignedTo,
    url: `${baseUrl}/browse/${key}`,
    details: details.slice(0, 12000),
    hasDetails,
    commentCount: comments.length
  };
}

async function fetchJiraJson(url: string, authHeader: string, init?: RequestInit): Promise<any> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Authorization': `Basic ${authHeader}`,
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      ...(init?.headers || {})
    }
  });
  const text = await res.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    if (text.toLowerCase().includes('<!doctype') || text.toLowerCase().includes('<html')) {
      throw new Error(`Jira returned an HTML page instead of JSON. Please verify your Jira Email and API Token in Settings.`);
    }
    throw new Error(`Invalid Jira response (${res.status}): ${text.slice(0, 120)}`);
  }
  if (!res.ok) {
    if (res.status === 401) {
      throw new Error('Jira authentication failed (401 Unauthorized). Please check your Jira Email and API Token in Settings.');
    }
    throw new Error(data?.errorMessages?.[0] || data?.message || `Jira API error (${res.status})`);
  }
  return data;
}

async function searchJiraByJql(baseUrl: string, authHeader: string, jql: string): Promise<any[]> {
  const fieldsList = [
    'summary',
    'description',
    'issuetype',
    'status',
    'assignee',
    'comment',
    'customfield_10016',
    'customfield_10014',
    'customfield_10015',
    'customfield_10020'
  ];

  // Try modern Jira Cloud /rest/api/3/search/jql first, fallback to /rest/api/3/search
  try {
    const data = await fetchJiraJson(`${baseUrl}/rest/api/3/search/jql`, authHeader, {
      method: 'POST',
      body: JSON.stringify({
        jql,
        maxResults: 50,
        fields: fieldsList
      })
    });
    return data.issues || [];
  } catch (err: any) {
    console.warn('[Jira] /search/jql fallback to /search:', err?.message);
    const data = await fetchJiraJson(
      `${baseUrl}/rest/api/3/search?jql=${encodeURIComponent(jql)}&maxResults=50&fields=${encodeURIComponent(fieldsList.join(','))}`,
      authHeader
    );
    return data.issues || [];
  }
}

export async function fetchJiraItemsFromUrl(
  rawUrl: string,
  overrideConfig?: Partial<JiraConfig>
): Promise<UrlFetchResult> {
  const cleanUrl = rawUrl.trim();
  const configuredJiraUrl = overrideConfig?.url || getStoredSecrets().jiraUrl;
  const baseFromUrl = validateJiraUrl(cleanUrl, configuredJiraUrl);
  const jira = getJiraConfig({
    url: baseFromUrl,
    username: overrideConfig?.username,
    token: overrideConfig?.token
  });

  if (!jira) {
    throw new Error('Jira credentials not configured. Please enter your Jira Email and API Token in Settings.');
  }

  const baseUrl = sanitizeJiraUrl(baseFromUrl, configuredJiraUrl);
  const authHeader = Buffer.from(`${jira.username}:${jira.token}`).toString('base64');

  let parsed: URL;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    throw new Error('Invalid Jira URL format.');
  }

  // 1. JQL or Filter URL: ?jql=... or ?filter={id}
  const jqlParam = parsed.searchParams.get('jql');
  const filterParam = parsed.searchParams.get('filter');

  if (jqlParam) {
    const issues = await searchJiraByJql(baseUrl, authHeader, jqlParam);
    return {
      source: 'jira',
      detectedType: 'JQL Search',
      sourceDescription: `Jira JQL Query`,
      items: issues.map(i => formatJiraIssue(i, baseUrl))
    };
  }

  if (filterParam && /^\d+$/.test(filterParam)) {
    const filterObj = await fetchJiraJson(`${baseUrl}/rest/api/3/filter/${filterParam}`, authHeader);
    const jql = filterObj.jql || '';
    if (!jql) throw new Error(`Jira filter #${filterParam} has no JQL query.`);
    const issues = await searchJiraByJql(baseUrl, authHeader, jql);
    return {
      source: 'jira',
      detectedType: 'Saved Filter',
      sourceDescription: `Jira Filter: ${filterObj.name || `#${filterParam}`}`,
      items: issues.map(i => formatJiraIssue(i, baseUrl))
    };
  }

  // 2. Epic or Single Issue URL: /browse/{KEY-123} or ?selectedIssue={KEY-123}
  const browseMatch = parsed.pathname.match(/\/browse\/([A-Za-z][A-Za-z0-9_]+-\d+)/i);
  const selectedIssue = parsed.searchParams.get('selectedIssue');
  const issueKey = browseMatch?.[1]?.toUpperCase() || (selectedIssue && /^[A-Za-z][A-Za-z0-9_]+-\d+$/.test(selectedIssue) ? selectedIssue.toUpperCase() : null);

  if (issueKey) {
    // Check if there are child stories/tasks under this issue (e.g., Epic)
    let childIssues: any[] = [];
    try {
      childIssues = await searchJiraByJql(
        baseUrl,
        authHeader,
        `parent = "${issueKey}" OR "Epic Link" = "${issueKey}" ORDER BY created ASC`
      );
    } catch {
      try {
        childIssues = await searchJiraByJql(baseUrl, authHeader, `parent = "${issueKey}" ORDER BY created ASC`);
      } catch {
        childIssues = [];
      }
    }

    if (childIssues.length > 0) {
      return {
        source: 'jira',
        detectedType: 'Epic / Parent Children',
        sourceDescription: `Child items under Jira ${issueKey}`,
        items: childIssues.map(i => formatJiraIssue(i, baseUrl))
      };
    }

    // No children: fetch the single issue itself
    const single = await fetchJiraJson(`${baseUrl}/rest/api/3/issue/${issueKey}`, authHeader);
    return {
      source: 'jira',
      detectedType: 'Single Issue',
      sourceDescription: `Jira ${issueKey}`,
      items: [formatJiraIssue(single, baseUrl)]
    };
  }

  // 3. Board / Backlog URL: /boards/{boardId}
  const boardMatch = parsed.pathname.match(/\/boards\/(\d+)/i);
  const projectMatch = parsed.pathname.match(/\/projects\/([A-Za-z][A-Za-z0-9_]+)/i);
  const projectKey = projectMatch?.[1]?.toUpperCase() || '';

  if (boardMatch) {
    const boardId = boardMatch[1];
    const isBacklog = parsed.pathname.toLowerCase().includes('/backlog');
    const agilePath = isBacklog
      ? `/rest/agile/1.0/board/${boardId}/backlog?maxResults=50`
      : `/rest/agile/1.0/board/${boardId}/issue?maxResults=50`;

    try {
      const boardData = await fetchJiraJson(`${baseUrl}${agilePath}`, authHeader);
      const issues: any[] = boardData.issues || [];
      return {
        source: 'jira',
        detectedType: isBacklog ? 'Jira Backlog' : 'Jira Board',
        sourceDescription: `Jira ${isBacklog ? 'Backlog' : 'Board'} #${boardId}${projectKey ? ` (${projectKey})` : ''}`,
        items: issues.map(i => formatJiraIssue(i, baseUrl))
      };
    } catch (e) {
      console.warn('[Jira] Agile board API failed, falling back to project JQL:', e);
    }
  }

  // 4. Project URL fallback: /projects/{KEY}/...
  if (projectKey) {
    const issues = await searchJiraByJql(baseUrl, authHeader, `project = "${projectKey}" ORDER BY updated DESC`);
    return {
      source: 'jira',
      detectedType: 'Jira Project',
      sourceDescription: `Jira Project ${projectKey}`,
      items: issues.map(i => formatJiraIssue(i, baseUrl))
    };
  }

  throw new Error(
    'Could not identify a Jira Board, Project, Filter, JQL, or Issue from this URL. Paste a Jira Board, Backlog, Filter, Project, or Epic URL.'
  );
}
