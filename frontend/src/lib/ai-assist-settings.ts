// Settings › AI Assist (WORK-581). The backend owns these settings
// (src-tauri/src/live_assist/settings.rs, store `live_assist.json`): DO NOT
// rename a field here alone; `keys_are_camel_case_for_the_frontend` checks.

export type CardKindFlags = { answer: boolean; ask: boolean; fact: boolean; todo: boolean };

export interface ModelOverride {
  provider: string;
  model: string;
}

export interface KnowledgeItem {
  id: string;
  name: string;
  text: string;
  enabled: boolean;
}

export type McpTransport = 'stdio' | 'http' | 'sse';

export interface McpServer {
  id: string;
  name: string;
  enabled: boolean;
  transport: McpTransport;
  command: string;
  args: string[];
  env: Record<string, string>;
  url: string;
  headers: Record<string, string>;
  allowedTools: string[];
}

export interface AssistSettings {
  model: ModelOverride | null;
  aboutMe: string;
  knowledge: KnowledgeItem[];
  instructions: string;
  cardKinds: CardKindFlags;
  research: { enabled: boolean; servers: McpServer[] };
  /** Knowledge and research that ship with the app (settings.rs `Builtin`). */
  builtin: { deepgramOverview: boolean; deepgramDocs: boolean; pipecatDailyDocs: boolean };
  /** The Compass strip (settings.rs `CompassSetting`); on by default. */
  compass: { enabled: boolean };
}

export interface PromptPreview {
  built_in: string;
  full: string;
  research: string | null;
  /** The backend's own count against MAX_CONTEXT_CHARS, brief included. */
  context_chars: number;
  /** Whether the built-in overview fits and goes into the prompt. */
  overview_included: boolean;
  brief_chars: number;
}

/** What `ai_assist_save_settings` reports back. */
export interface SavedSettings {
  overview_included: boolean;
}

export interface EarlierMeeting {
  id: string;
  title: string;
  created_at: string;
  summary: string;
}

export interface McpToolInfo {
  name: string;
  description: string;
}

/** Same limits as settings.rs. */
export const MAX_CONTEXT_CHARS = 120_000;
export const MAX_INSTRUCTIONS_CHARS = 4_000;

/** File types read as text for Knowledge. */
export const KNOWLEDGE_FILE_ACCEPT = '.txt,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.html,.xml';

export const DEFAULT_SETTINGS: AssistSettings = {
  model: null,
  aboutMe: '',
  knowledge: [],
  instructions: '',
  cardKinds: { answer: true, ask: true, fact: true, todo: true },
  research: { enabled: true, servers: [] },
  builtin: { deepgramOverview: true, deepgramDocs: true, pipecatDailyDocs: true },
  compass: { enabled: true },
};

/** Same as settings.rs BUILTIN_DOCS_NAME: user servers cannot take it. */
export const BUILTIN_DOCS_NAME = 'Deepgram docs';

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * "KEY=value" lines to a map and back (stdio env, HTTP headers). Lines
 * without the separator are dropped; the first separator splits.
 */
export function parsePairs(text: string, sep: '=' | ':'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf(sep);
    if (i <= 0) continue;
    const key = line.slice(0, i).trim();
    if (key) out[key] = line.slice(i + 1).trim();
  }
  return out;
}

export function formatPairs(pairs: Record<string, string>, sep: '=' | ':'): string {
  return Object.entries(pairs)
    .map(([k, v]) => (sep === ':' ? `${k}: ${v}` : `${k}=${v}`))
    .join('\n');
}

/**
 * A command line to program + arguments: whitespace splits, single or double
 * quotes group, no other shell syntax (the command is not run through a shell).
 */
export function splitCommand(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let has = false;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (has || cur) out.push(cur);
      cur = '';
      has = false;
    } else {
      cur += ch;
    }
  }
  if (has || cur) out.push(cur);
  return out;
}

export function joinCommand(command: string, args: string[]): string {
  const q = (s: string) => (s === '' || /[\s"']/.test(s) ? (s.includes("'") ? `"${s}"` : `'${s}'`) : s);
  return [command, ...args].filter((_, i) => i > 0 || command).map(q).join(' ');
}

/**
 * The mcp-connector stdio relay on Jake's work machines, serving
 * `connector` (it reads the shared credential itself; nothing secret here).
 */
export function connectorServer(home: string, name: string, connector: string, allowedTools: string[]): McpServer {
  return {
    id: newId('mcp'),
    name,
    enabled: true,
    transport: 'stdio',
    command: `${home.replace(/\/$/, '')}/.claude/skills/mcp-connector/scripts/mcp-connector`,
    args: ['serve', connector],
    env: {},
    url: '',
    headers: {},
    allowedTools,
  };
}

/** The DeepHive MCP server on Jake's machines (mcp-connector stdio relay). */
export function deepHiveServer(home: string): McpServer {
  return connectorServer(home, 'DeepHive', 'deephive', ['search_knowledge']);
}

/** Text appended to the brief for one earlier meeting. */
export function briefEntry(m: EarlierMeeting): string {
  const date = m.created_at.slice(0, 10);
  return `Earlier meeting "${m.title}" (${date}):\n${m.summary || '(no summary yet)'}`;
}
