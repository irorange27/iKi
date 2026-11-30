/**
 * Fence-safe Markdown message chunker.
 * Splits long replies to respect platform `maxMessageLength` without leaving
 * unclosed ``` code blocks across chunk boundaries.
 */

const FENCE_RE = /^(`{3,})([^\n]*)$/;

const updateFenceState = (
  lines: ReadonlyArray<string>,
  initialFence: { marker: string; info: string } | null
): { marker: string; info: string } | null => {
  let active = initialFence;
  for (const line of lines) {
    const match = FENCE_RE.exec(line.trimStart());
    if (!match) continue;
    const [, marker, info] = match;
    if (!active) {
      active = { marker, info };
    } else if (marker.length >= active.marker.length && info.trim() === '') {
      active = null;
    }
  }
  return active;
};

export const splitMarkdownChunks = (text: string, maxLength: number): string[] => {
  if (!text) return [];
  const limit = Math.max(32, Math.floor(maxLength));
  if (text.length <= limit) return [text];

  const chunks: string[] = [];
  const lines = text.split('\n');
  let buffer: string[] = [];
  let bufferLen = 0;
  let activeFence: { marker: string; info: string } | null = null;

  const flush = (): void => {
    if (buffer.length === 0) return;
    let body = buffer.join('\n');
    if (activeFence) {
      body = `${body}\n${activeFence.marker}`;
    }
    chunks.push(body);
    buffer = activeFence ? [`${activeFence.marker}${activeFence.info}`] : [];
    bufferLen = buffer.length > 0 ? buffer[0].length : 0;
  };

  for (const rawLine of lines) {
    // Reserve space for a closing fence if we might end a chunk inside a code block.
    const reserve = activeFence ? activeFence.marker.length + 1 : 8;
    const effectiveLimit = Math.max(16, limit - reserve);

    if (rawLine.length > effectiveLimit) {
      flush();
      let offset = 0;
      while (offset < rawLine.length) {
        const piece = rawLine.slice(offset, offset + effectiveLimit);
        buffer.push(piece);
        bufferLen += (buffer.length > 1 ? 1 : 0) + piece.length;
        offset += effectiveLimit;
        if (offset < rawLine.length) {
          flush();
        }
      }
      activeFence = updateFenceState([rawLine], activeFence);
      continue;
    }

    const addition = (buffer.length > 0 ? 1 : 0) + rawLine.length;
    if (buffer.length > 0 && bufferLen + addition > effectiveLimit) {
      flush();
    }

    buffer.push(rawLine);
    bufferLen += (buffer.length > 1 ? 1 : 0) + rawLine.length;
    activeFence = updateFenceState([rawLine], activeFence);
  }

  if (buffer.length > 0) {
    const finalBody = buffer.join('\n');
    // Avoid emitting an empty reopened fence-only trailing chunk.
    if (!activeFence || finalBody !== `${activeFence.marker}${activeFence.info}`) {
      chunks.push(finalBody);
    }
  }

  return chunks;
};
