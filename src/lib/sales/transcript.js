// Providers may return individual words or full utterances. Keep actual source
// timing and speaker boundaries while presenting readable speech passages.
export function groupTranscriptSegments(segments = []) {
  const result = [];
  for (const source of segments) {
    const text = String(source.text || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const previous = result.at(-1);
    const speaker = String(source.speaker || source.speakerName || '');
    const sameSpeaker = previous && String(previous.speaker || previous.speakerName || '') === speaker;
    const completeSentence = previous && /[.!?]["'”’)]*$/.test(previous.text) && previous.text.split(/\s+/).length >= 8;
    const canJoin = sameSpeaker && !completeSentence && Number.isFinite(source.startSeconds) && Number.isFinite(source.endSeconds)
      && source.startSeconds >= previous.startSeconds && source.startSeconds - previous.endSeconds <= 1.5
      && source.endSeconds - previous.startSeconds <= 30 && previous.text.length + text.length <= 700;
    if (canJoin) {
      const separator = /^[,.;:!?%)}\]’]/.test(text) || /^'(?:s|t|re|ve|ll|d|m)\b/.test(text) || /[([{“]$/.test(previous.text) ? '' : ' ';
      previous.text += separator + text;
      previous.endSeconds = Math.max(previous.endSeconds, source.endSeconds);
    } else result.push({ ...source, text });
  }
  return result;
}

export function transcriptFromSegments(segments) {
  return segments.map(segment => `${segment.speakerName || 'Speaker'}: ${segment.text}`).join('\n\n');
}
