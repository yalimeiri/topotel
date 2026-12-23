import { Logging } from '@google-cloud/logging';

const LOG_NAME = 'topotel-chat';

let _logging = null;
let _log = null;

function log() {
  if (!_log) {
    _logging = new Logging({
      projectId: process.env.GCP_PROJECT_ID,
      keyFilename: process.env.GCP_KEY_FILE,
    });
    _log = _logging.log(LOG_NAME);
  }
  return _log;
}

function writeEntry(severity, payload) {
  const entry = log().entry(
    { resource: { type: 'global' }, severity },
    { ...payload, service: 'topotel-chat', timestamp: new Date().toISOString() },
  );
  log().write(entry).catch(err => {
    console.error('[Monitor] Failed to write log:', err.message);
  });
}

/**
 * Log a complete chat request/response cycle.
 *
 * @param {{
 *   question: string,
 *   answer: string,
 *   latencyMs: number,
 *   toolCalls: Array<{ name: string, args: object }>,
 *   planNumbersFound: number,
 *   mapAction: string | null,
 *   historyLength: number,
 *   tokenUsage: { promptTokens: number, responseTokens: number, totalTokens: number } | null,
 * }} data
 */
export function logChatRequest(data) {
  writeEntry('INFO', {
    type: 'chat_request',
    question: data.question?.slice(0, 500),
    answer: data.answer?.slice(0, 500),
    latency_ms: data.latencyMs,
    tool_calls: data.toolCalls,
    tool_call_count: data.toolCalls?.length ?? 0,
    plan_numbers_found: data.planNumbersFound,
    map_action: data.mapAction,
    history_length: data.historyLength,
    token_usage: data.tokenUsage,
  });
}

/**
 * Log a chat error.
 *
 * @param {{ question: string, error: string, latencyMs: number, historyLength: number }} data
 */
export function logChatError(data) {
  writeEntry('ERROR', {
    type: 'chat_error',
    question: data.question?.slice(0, 500),
    error: data.error,
    latency_ms: data.latencyMs,
    history_length: data.historyLength,
  });
}

/**
 * Log an individual tool-call failure inside a chat turn.
 */
export function logToolError(toolName, args, errorMessage) {
  writeEntry('WARNING', {
    type: 'chat_tool_error',
    tool_name: toolName,
    tool_args: JSON.stringify(args).slice(0, 300),
    error: errorMessage,
  });
}
