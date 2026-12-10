import { ChatSource, ChatUsage } from '../state';

export type ChatStreamEvent =
  | { type: 'thinking'; text?: string }
  | { type: 'tool'; name?: string; summary?: string; text?: string }
  | { type: 'tool_result'; name?: string; summary?: string }
  | { type: 'text'; text?: string }
  | { type: 'error'; message?: string }
  | { type: 'done'; sources?: ChatSource[]; usage?: ChatUsage; stop_reason?: string };

export function parseSseChunk(buffer: string): { events: ChatStreamEvent[]; rest: string } {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const rest = blocks.pop() ?? '';
  const events: ChatStreamEvent[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    const dataLines: string[] = [];
    for (const rawLine of block.split('\n')) {
      if (rawLine.startsWith('data:')) {
        const val = rawLine.slice(5);
        dataLines.push(val.startsWith(' ') ? val.slice(1) : val);
      }
    }
    if (!dataLines.length) continue;
    const payload = dataLines.join('\n').trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const parsed = JSON.parse(payload) as unknown;
      if (parsed && typeof parsed === 'object' && 'type' in parsed) {
        events.push(parsed as ChatStreamEvent);
      }
    } catch {
      // Skip malformed JSON frames cleanly without aborting the stream.
    }
  }

  return { events, rest };
}
