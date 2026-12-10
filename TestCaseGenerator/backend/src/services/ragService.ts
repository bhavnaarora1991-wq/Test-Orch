import fs from 'fs';
import path from 'path';
import { DATA_DIR, RAG_STORE_FILE } from './securityConfig';

export interface KnowledgeDocument {
  id: string;
  name: string;
  size: number;
  uploadedAt: string;
  chunkCount: number;
  category: 'guidelines' | 'architecture' | 'api' | 'general';
}

export interface DocumentChunk {
  docId: string;
  docName: string;
  chunkIndex: number;
  text: string;
}

export interface HistoricalBug {
  id: string;           // e.g. "BUG-101" or "ADO-402"
  title: string;
  source: 'jira' | 'ado' | 'manual';
  area?: string;
  severity?: string;
  description: string;
  syncedAt: string;
}

interface StorageData {
  documents: KnowledgeDocument[];
  chunks: DocumentChunk[];
  bugs: HistoricalBug[];
}

const STORAGE_DIR = DATA_DIR;
const STORAGE_FILE = RAG_STORE_FILE;

function ensureStorage(): StorageData {
  if (!fs.existsSync(STORAGE_DIR)) {
    fs.mkdirSync(STORAGE_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORAGE_FILE)) {
    const initial: StorageData = { documents: [], chunks: [], bugs: [] };
    fs.writeFileSync(STORAGE_FILE, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  try {
    return JSON.parse(fs.readFileSync(STORAGE_FILE, 'utf8'));
  } catch {
    return { documents: [], chunks: [], bugs: [] };
  }
}

function saveStorage(data: StorageData) {
  if (!fs.existsSync(STORAGE_DIR)) {
    fs.mkdirSync(STORAGE_DIR, { recursive: true });
  }
  fs.writeFileSync(STORAGE_FILE, JSON.stringify(data, null, 2), 'utf8');
}

/** Simple text chunking by paragraph and sentence boundaries with overlap */
export function chunkText(text: string, chunkSize = 500, overlap = 100): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  if (cleaned.length <= chunkSize) return [cleaned];

  const chunks: string[] = [];
  let start = 0;
  while (start < cleaned.length) {
    let end = start + chunkSize;
    if (end < cleaned.length) {
      // Find nearest punctuation or newline to break gracefully
      const nextBreak = cleaned.slice(start, end + 100).search(/(\n\n|\.\s|\?\s|!\s)/);
      if (nextBreak !== -1) {
        end = start + nextBreak + 1;
      }
    }
    const chunk = cleaned.slice(start, end).trim();
    if (chunk.length > 20) {
      chunks.push(chunk);
    }
    start += (chunkSize - overlap);
  }
  return chunks;
}

/**
 * Enhanced similarity scoring:
 * - Exact full phrase matching (high priority boost)
 * - Exact sub-phrase / token sequence matching
 * - Token overlap with length and frequency weighting
 * - Density & closeness bonus
 */
function scoreSimilarity(query: string, text: string): number {
  if (!query || !text) return 0;
  
  const cleanQ = query.trim().toLowerCase();
  const cleanT = text.toLowerCase();

  let score = 0;

  // 1. Exact full phrase match gets massive boost
  if (cleanT.includes(cleanQ)) {
    score += 50.0;
  }

  // 2. Tokenize keeping numbers and alphanumeric terms like '25-dec-26', '25', 'dec', '26'
  const tokenize = (s: string) => {
    const rawTokens = s.toLowerCase()
      .replace(/[^a-z0-9\-\/]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length >= 2);
    
    // Also decompose hyphenated / slashed dates like '25-dec-26' into individual components
    const expanded = new Set<string>();
    for (const t of rawTokens) {
      expanded.add(t);
      if (t.includes('-') || t.includes('/')) {
        t.split(/[\-\/]/).forEach(part => {
          if (part.length >= 1) expanded.add(part);
        });
      }
    }
    return Array.from(expanded);
  };

  const queryTokens = tokenize(cleanQ);
  if (!queryTokens.length) return score;

  const textTokens = tokenize(cleanT);
  const textFreq: Record<string, number> = {};
  for (const t of textTokens) {
    textFreq[t] = (textFreq[t] || 0) + 1;
  }

  let matchedTokens = 0;
  for (const q of queryTokens) {
    if (textFreq[q]) {
      matchedTokens++;
      // Weight longer / more specific terms higher (e.g. 'christmas', '25-dec-26' > '26')
      const tokenWeight = q.length >= 5 ? 4.0 : q.length >= 3 ? 2.5 : 1.5;
      score += tokenWeight * (1 + Math.log(textFreq[q]));
    }
  }

  // Completeness ratio: if 100% of query tokens appear in this chunk, give huge boost
  const matchRatio = matchedTokens / queryTokens.length;
  score += matchRatio * 15.0;

  // Bonus for density: shorter chunks with high keyword matches are more targeted
  if (score > 0 && text.length > 0) {
    const densityBonus = (matchedTokens / Math.max(textTokens.length, 10)) * 10.0;
    score += densityBonus;
  }

  return score;
}

// ─── Public API: Document Management ─────────────────────────────────────────

export function getKnowledgeDocuments(): KnowledgeDocument[] {
  return ensureStorage().documents;
}

export function addKnowledgeDocument(
  name: string,
  fullText: string,
  category: KnowledgeDocument['category'] = 'general'
): KnowledgeDocument {
  const store = ensureStorage();
  const id = `doc_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const textChunks = chunkText(fullText);

  const doc: KnowledgeDocument = {
    id,
    name,
    size: fullText.length,
    uploadedAt: new Date().toISOString(),
    chunkCount: textChunks.length,
    category
  };

  const newChunks: DocumentChunk[] = textChunks.map((c, i) => ({
    docId: id,
    docName: name,
    chunkIndex: i,
    text: c
  }));

  store.documents.push(doc);
  store.chunks.push(...newChunks);
  saveStorage(store);

  return doc;
}

export function deleteKnowledgeDocument(id: string): boolean {
  const store = ensureStorage();
  store.documents = store.documents.filter(d => d.id !== id);
  store.chunks = store.chunks.filter(c => c.docId !== id);
  saveStorage(store);
  return true;
}

// ─── Public API: Historical Bug Management ──────────────────────────────────

export function getHistoricalBugs(): HistoricalBug[] {
  return ensureStorage().bugs;
}

export function addHistoricalBugs(bugs: HistoricalBug[]): number {
  const store = ensureStorage();
  const existingIds = new Set(store.bugs.map(b => b.id));
  let addedCount = 0;

  for (const bug of bugs) {
    if (!existingIds.has(bug.id)) {
      store.bugs.push(bug);
      existingIds.add(bug.id);
      addedCount++;
    }
  }

  saveStorage(store);
  return addedCount;
}

export function clearHistoricalBugs(): void {
  const store = ensureStorage();
  store.bugs = [];
  saveStorage(store);
}

// ─── Public API: RAG Retrieval ──────────────────────────────────────────────

export interface RagContextResult {
  docChunks: Array<{ docName: string; text: string; score: number }>;
  relevantBugs: Array<HistoricalBug & { score: number }>;
  hasContext: boolean;
}

export function retrieveRagContext(query: string, topKDocs = 3, topKBugs = 3): RagContextResult {
  const store = ensureStorage();
  if (!query || !query.trim()) {
    return { docChunks: [], relevantBugs: [], hasContext: false };
  }

  // 1. Retrieve most relevant document chunks
  const scoredChunks = store.chunks.map(chunk => ({
    docName: chunk.docName,
    text: chunk.text,
    score: scoreSimilarity(query, chunk.text)
  }))
  .filter(c => c.score > 0.5)
  .sort((a, b) => b.score - a.score)
  .slice(0, topKDocs);

  // 2. Retrieve most relevant historical bugs
  const scoredBugs = store.bugs.map(bug => ({
    ...bug,
    score: scoreSimilarity(query, `${bug.title} ${bug.description} ${bug.area || ''}`)
  }))
  .filter(b => b.score > 0.5)
  .sort((a, b) => b.score - a.score)
  .slice(0, topKBugs);

  return {
    docChunks: scoredChunks,
    relevantBugs: scoredBugs,
    hasContext: scoredChunks.length > 0 || scoredBugs.length > 0
  };
}

/** Format retrieved RAG context into an LLM prompt block */
export function buildRagPromptBlock(rag: RagContextResult): string {
  if (!rag.hasContext) return '';

  let block = '\n\n=== RETRIEVED INSTITUTIONAL KNOWLEDGE (RAG CONTEXT) ===\n';

  if (rag.docChunks.length > 0) {
    block += '\n[COMPANY QA GUIDELINES & SPECIFICATION REFERENCES]:\n';
    rag.docChunks.forEach((chunk, i) => {
      block += `--- Source: ${chunk.docName} (Snippet ${i + 1}) ---\n${chunk.text}\n\n`;
    });
  }

  if (rag.relevantBugs.length > 0) {
    block += '\n[SIMILAR HISTORICAL DEFECTS (REGRESSION FOCUS)]:';
    block += '\n*CRITICAL*: Ensure you generate specific test cases to prevent recurrence of these past bugs:\n';
    rag.relevantBugs.forEach((bug, i) => {
      block += `${i + 1}. [${bug.id}] ${bug.title}\n   Details: ${bug.description.slice(0, 200)}\n`;
    });
  }

  block += '=== END OF RAG CONTEXT ===\n';
  return block;
}
