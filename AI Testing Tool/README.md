# AI Powered Test Orchestrator (AI Testing Tool)

An enterprise-grade, AI-driven Quality Assurance platform designed to automate the entire testing lifecycle: from requirements ingestion and RAG-augmented test planning, to test case generation, execution tracking, and automated defect logging in **Atlassian Jira** and **Azure DevOps (ADO)**.

---

## 📊 Comprehensive Software & Technology Grid

The following tables detail all software, runtimes, frameworks, libraries, LLM models, databases, memory architectures, and external integration tools used across the application, along with their exact versions.

### 1. Core Runtime & Environment

| Component | Software / Technology | Version | Purpose & Description |
| :--- | :--- | :--- | :--- |
| **Runtime Environment** | Node.js | `v24.13.1` (v20+ LTS supported) | Server-side JavaScript/TypeScript runtime engine |
| **Package Manager** | npm | `11.8.0` | Dependency and package management |
| **Operating System** | Microsoft Windows | `Windows 11` (x64) | Host development and execution environment |
| **Execution Shell** | Windows PowerShell | `5.1 / 7.x` | Command-line execution, build orchestration, and daemon process management |

---

### 2. Large Language Models (LLMs) & AI Providers

| Category | Provider / Engine | Model / Identifier | Version / Specs | Role & Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **Cloud LLM (Primary)** | Groq Cloud API | `llama-3.3-70b-versatile` | 70B Params (Meta LLaMA 3.3) | High-speed, high-reasoning engine for test case generation & test planning |
| **Cloud LLM (Fast)** | Groq Cloud API | `llama-3.1-8b-instant` | 8B Params (Meta LLaMA 3.1) | Low-latency instant test scenario and summary generation |
| **Open Source LLMs** | Groq Cloud API | `qwen/qwen3.8-27b` | 27B Params | Multilingual & complex scenario edge-case generation |
| **AI Safety & Guardrails**| Groq Cloud API | `meta-llama/llama-prompt-guard-2-22m` | 22M Params | Prompt injection defense and input safety validation |
| **Enterprise LLM Proxy** | GitHub Copilot / Azure AI | Custom Endpoint (`gpt-4o`, `gpt-4-turbo`) | OpenAI REST API Specification | Custom enterprise corporate proxy & GitHub Copilot model support |
| **Direct AI Provider** | OpenAI API | `gpt-4o`, `gpt-4-turbo`, `o1`, `o3-mini` | Official OpenAI API | High-accuracy test generation using OpenAI models |
| **Direct AI Provider** | Anthropic API | `claude-3-5-sonnet`, `claude-3-opus` | Anthropic Messages API | High-reasoning test scenarios using Claude models |

---

### 3. Database, Storage & Memory Architecture

| Layer | Technology / Implementation | Version / Storage Type | Purpose & Architecture |
| :--- | :--- | :--- | :--- |
| **Vector & Document Store** | Custom JSON Document Database | File: `backend/data/rag_store.json` | Persistent local knowledge store holding segmented document chunks & historical defects |
| **In-Memory RAG Engine** | BM25 & TF-IDF Vector Space Indexer | Custom TypeScript Engine (`ragService.ts`) | Real-time tokenization, inverted indexing, stop-word filtering, and relevance ranking (Top-k retrieval) |
| **Client State Persistence**| HTML5 Web Storage (`localStorage`) | W3C Standard Storage API | Persists user credentials, API keys, Jira/ADO connections, execution results, and active UI preferences |
| **File Storage Handler** | Multer Storage Engine | `^2.1.1` | In-memory and disk buffer handling for incoming SRS/Requirement documents (`.pdf`, `.docx`, `.txt`) |

---

### 4. Backend Server Stack & Libraries

| Library / Tool | Package Name | Version | Role in AI Test Orchestrator |
| :--- | :--- | :--- | :--- |
| **Web Server Framework** | `express` | `^4.18.2` | Core REST API web framework serving endpoints for generation, RAG, and integrations |
| **Language Compiler** | `typescript` | `^5.3.3` | Strongly-typed JavaScript language and static type checker |
| **Development Server** | `ts-node-dev` | `^2.0.0` | Zero-configuration TypeScript execution engine with auto-reload/respawn |
| **CORS Middleware** | `cors` | `^2.8.5` | Cross-Origin Resource Sharing middleware for frontend-to-backend communication |
| **Multipart Parser** | `multer` | `^2.1.1` | Multipart/form-data middleware handling uploaded requirement documents |
| **PDF Extraction Engine** | `pdf-parse` | `^2.4.5` | Extracts textual requirements, tables, and specifications from PDF documents |
| **Word Extraction Engine**| `mammoth` | `^1.12.0` | Converts raw `.docx` Word documents into clean text for chunking and ingestion |
| **Context Protocol SDK** | `@modelcontextprotocol/sdk` | `^1.29.0` | Anthropic Model Context Protocol client for standardized tool calls |
| **Browser Automation Engine** | `playwright` | `^1.65.1` | Programmatic browser automation engine with Chromium for automated test execution |
| **Automation Browser** | Playwright Chromium | `v1255` (Chrome 159) | Browser binary used for headless and visible automated test runs |
| **Type Definitions** | `@types/node` | `^20.11.0` | TypeScript definitions for Node.js standard runtime |
| **Type Definitions** | `@types/express` | `^4.17.21` | TypeScript definitions for Express.js |
| **Type Definitions** | `@types/cors` | `^2.8.17` | TypeScript definitions for CORS middleware |
| **Type Definitions** | `@types/multer` | `^2.1.0` | TypeScript definitions for Multer file upload handler |

---

### 5. Frontend UI Framework & Client Libraries

| Library / Tool | Package Name | Version | Role in AI Test Orchestrator |
| :--- | :--- | :--- | :--- |
| **Frontend Framework** | `react` | `^18.2.0` | Component-based reactive UI library |
| **DOM Renderer** | `react-dom` | `^18.2.0` | Entry point to the DOM and server renderers for React |
| **Build & Bundler Tool** | `vite` | `^5.0.8` (Runtime `v5.4.21`) | Next-generation frontend tooling with lightning-fast Hot Module Replacement (HMR) |
| **Vite React Plugin** | `@vitejs/plugin-react` | `^4.2.1` | Fast Refresh using Babel/Babel-React for Vite |
| **Language** | `typescript` | `^5.3.3` | Type-safety for React components and state management |
| **Iconography** | `lucide-react` | `^1.7.0` | Comprehensive SVG icon library used across dashboard, sidebar, and status pills |
| **Markdown Renderer** | `react-markdown` | `^10.1.0` | Renders rich Markdown outputs for AI-generated Test Plans |
| **Spreadsheet Exporter** | `xlsx` (SheetJS) | `^0.18.5` | Exports test suites into downloadable Microsoft Excel (`.xlsx`) workbooks |
| **Type Definitions** | `@types/react` | `^18.2.0` | TypeScript typings for React core |
| **Type Definitions** | `@types/react-dom` | `^18.2.0` | TypeScript typings for React DOM |

---

### 6. External Tools & Enterprise Integrations

| Platform | Integration Protocol | API Version | Features Supported |
| :--- | :--- | :--- | :--- |
| **Atlassian Jira** | REST API + ADF (Atlassian Document Format) | `v3` (`/rest/api/3`) | • User Story & Acceptance Criteria retrieval by Issue Key (e.g. `KAN-1`)<br>• Direct authentication test (`/rest/api/3/myself`)<br>• Defect/Bug logging with reproduction steps and priority mapping |
| **Azure DevOps (ADO)** | REST API + JSON Patch | `v7.1` (`/_apis/wit`) | • Work Item ingestion (User Stories, Tasks, PBIs) by ID (e.g. `#1830`)<br>• Connection validation with Organization & Project verification<br>• Defect/Bug work item creation with severity and HTML formatting |
| **Model Context Protocol**| Stdio / Process Transport | Spec `2024-11-05` | Standardized agent-to-tool client transport communication |

---

### 7. Application Modules & Functional Grid

| Module | Location | Primary Functions | Technologies Used |
| :--- | :--- | :--- | :--- |
| **Interactive Dashboard** | `frontend/src/App.tsx` | Visual charts of Test Plans created in 2026, test execution metrics, and quick action cards | React, Lucide Icons, SVG dynamic charts |
| **Test Case Generator** | `frontend/src/App.tsx`<br>`backend/src/index.ts` | Generates exhaustive test scenarios from Jira Story IDs, ADO Work Item IDs, SRS uploads, or free-text instructions | Groq LLM, Ollama, Jira API, ADO API, Multer |
| **Test Plan Generator** | `frontend/src/App.tsx`<br>`backend/src/index.ts` | Drafts end-to-end QA Test Plans covering Objectives, Scope, Test Strategy, and Entry/Exit Criteria | React Markdown, Groq LLaMA-3.3, Ollama |
| **Test Execution Runner** | `frontend/src/components/ExecutionPanel.tsx` | Executes tests interactively with status toggling (`Pass`, `Fail`, `Blocked`, `Not Run`), search, and filter | React State, LocalStorage, Lucide Icons |
| **Defect / Bug Logger** | `frontend/src/components/BugPanel.tsx` | Automatically captures failed test scenarios and logs them as structured bugs in Jira or Azure DevOps | Express REST, Jira API v3, ADO API v7.1 |
| **RAG Knowledge Base** | `frontend/src/components/KnowledgeBasePanel.tsx`<br>`backend/src/services/ragService.ts` | Ingests company QA standards, PDF guidelines, and historical defects; previews retrieval ranking | PDF-Parse, Mammoth, TF-IDF / BM25 ranking algorithm |
| **Integration Settings** | `frontend/src/App.tsx` | Configures and tests connections for Groq, Ollama, Jira, and Azure DevOps with live status checks | Fetch API, LocalStorage, Basic Auth, PAT |

---

## 🚀 Getting Started

### 1. Prerequisites
- **Node.js**: `v20.x` or `v24.x` installed
- **npm**: `v10.x` or `v11.x` installed
- (Optional) **Ollama**: running locally on `http://localhost:11434` for offline inference

### 2. Backend Setup
```powershell
cd "TestCaseGenerator\backend"
npm install
npm run dev
# Backend server runs on http://localhost:3001
```

### 3. Frontend Setup
```powershell
cd "TestCaseGenerator\frontend"
npm install
npm run dev
# Frontend application accessible at http://localhost:5173
```

---

## 🔒 Security & Privacy
- **API Keys & Credentials**: All Atlassian API tokens, Azure DevOps PATs, and Groq API keys remain strictly stored inside the user's browser `localStorage` and local environment; they are never persisted remotely.
- **Air-Gapped Option**: Fully supports local inference via Ollama (`llama3`) for organizations requiring complete on-premise data privacy.
