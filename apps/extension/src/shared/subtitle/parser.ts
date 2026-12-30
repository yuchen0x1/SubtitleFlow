import type { SubtitleCue } from '../types';
import { normalizeSubtitleText } from './text';

type SubtitleFormat = 'srt' | 'vtt' | 'ass' | 'ssa' | 'auto';

export function parseTimestamp(value: string): number {
  const normalized = value.trim();
  const threePart = normalized.match(/^(\d+):([0-5]?\d):([0-5]?\d)(?:[.,](\d+))?$/);
  if (threePart) {
    const hours = Number(threePart[1]);
    const minutes = Number(threePart[2]);
    const seconds = Number(threePart[3]);
    const fraction = threePart[4] ? Number(`0.${threePart[4]}`) : 0;
    const result = hours * 3600 + minutes * 60 + seconds + fraction;
    if (Number.isSafeInteger(hours) && Number.isSafeInteger(Math.floor(result))) return result;
  }
  const twoPart = normalized.match(/^(\d+):([0-5]?\d)(?:[.,](\d+))?$/);
  if (twoPart) {
    const minutes = Number(twoPart[1]);
    const seconds = Number(twoPart[2]);
    const fraction = twoPart[3] ? Number(`0.${twoPart[3]}`) : 0;
    const result = minutes * 60 + seconds + fraction;
    if (Number.isSafeInteger(minutes) && Number.isSafeInteger(Math.floor(result))) return result;
  }
  throw new Error(`Invalid subtitle timestamp: ${value}`);
}

function parseCueLine(line: string): { startTime: number; endTime: number } | undefined {
  const match = line.match(/(.+?)\s+-->\s+(.+?)(?:\s+.*)?$/);
  if (!match) return undefined;
  return { startTime: parseTimestamp(match[1]), endTime: parseTimestamp(match[2]) };
}

function buildCue(index: number, startTime: number, endTime: number, text: string): SubtitleCue {
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime <= startTime) {
    throw new Error('Subtitle cue must have a positive duration');
  }
  return {
    id: `imported-${index}-${Math.round(startTime * 1000)}`,
    sessionId: 'imported',
    tabId: 0,
    startTime,
    endTime,
    originalText: normalizeSubtitleText(text.replace(/\r/g, '').split('\n').join(' ')),
    sourceLanguage: 'auto',
    targetLanguage: 'zh-CN',
    status: 'FINAL',
    sourceType: 'IMPORTED_SUBTITLE',
    createdAt: Date.now(),
  };
}

export function parseSubtitleFile(text: string, format: SubtitleFormat = 'auto'): SubtitleCue[] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const inferred = format === 'auto'
    ? (/^\s*WEBVTT/i.test(cleaned) ? 'vtt' : /\[Script Info\]/i.test(cleaned) ? 'ass' : 'srt')
    : format;
  if (inferred === 'ass' || inferred === 'ssa') return parseAss(cleaned);

  const lines = cleaned.replace(/\r/g, '').split('\n');
  const cues: SubtitleCue[] = [];
  for (let index = 0; index < lines.length;) {
    const line = lines[index].trim();
    if (!line || /^WEBVTT/i.test(line) || /^NOTE/i.test(line)) {
      index += 1;
      continue;
    }
    if (!line.includes('-->')) {
      index += 1;
      continue;
    }
    let timing: { startTime: number; endTime: number } | undefined;
    try {
      timing = parseCueLine(line);
    } catch {
      index += 1;
      continue;
    }
    if (!timing) {
      index += 1;
      continue;
    }
    index += 1;
    const textLines: string[] = [];
    while (index < lines.length && lines[index].trim() !== '') {
      textLines.push(lines[index]);
      index += 1;
    }
    if (textLines.length && timing.endTime > timing.startTime) {
      cues.push(buildCue(cues.length + 1, timing.startTime, timing.endTime, textLines.join('\n')));
    }
  }
  return cues.filter((cue) => cue.originalText).sort((a, b) => a.startTime - b.startTime);
}

function parseAss(text: string): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  const defaultFormat = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
  let inEvents = false;
  let eventFormat = defaultFormat;
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const section = line.trim().match(/^\[([^\]]+)\]$/);
    if (section) {
      inEvents = section[1].trim().toLowerCase() === 'events';
      continue;
    }
    if (!inEvents) continue;
    const declaredFormat = line.match(/^\s*Format\s*:\s*(.+)$/i);
    if (declaredFormat) {
      eventFormat = declaredFormat[1].split(',').map((field) => field.trim().toLowerCase());
      continue;
    }
    if (!/^Dialogue:/i.test(line)) continue;
    const startIndex = eventFormat.indexOf('start');
    const endIndex = eventFormat.indexOf('end');
    const textIndex = eventFormat.indexOf('text');
    if (startIndex < 0 || endIndex < 0 || textIndex < 0 ||
        new Set([startIndex, endIndex, textIndex]).size !== 3) continue;
    const values = line.slice(line.indexOf(':') + 1).split(',');
    const trailingFields = eventFormat.length - textIndex - 1;
    if (values.length < eventFormat.length - 1) continue;
    const fields = [
      ...values.slice(0, textIndex),
      values.slice(textIndex, values.length - trailingFields).join(','),
      ...(trailingFields ? values.slice(-trailingFields) : []),
    ];
    if (fields.length !== eventFormat.length) continue;
    if (fields.length !== eventFormat.length) continue;
    try {
      const start = parseTimestamp(fields[startIndex]);
      const end = parseTimestamp(fields[endIndex]);
      const dialogue = fields[textIndex].replace(/\{[^}]*\}/g, '').replace(/\\N/g, ' ');
      if (dialogue.trim() && end > start) cues.push(buildCue(cues.length + 1, start, end, dialogue));
    } catch {
      // Ignore malformed ASS rows while preserving valid cues.
    }
  }
  return cues.sort((a, b) => a.startTime - b.startTime);
}
