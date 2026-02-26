function endsWithWordChar(value: string): boolean {
  return /[A-Za-z0-9_]$/.test(value);
}

function startsWithWordChar(value: string): boolean {
  return /^[A-Za-z0-9_]/.test(value);
}

export function normalizeFeishuWebTriggerPrefixes(entries: unknown): string[] {
  if (!Array.isArray(entries)) {
    return [];
  }
  const deduped = new Map<string, string>();
  for (const entry of entries) {
    const prefix = String(entry).trim();
    if (!prefix) {
      continue;
    }
    const key = prefix.toLowerCase();
    if (!deduped.has(key)) {
      deduped.set(key, prefix);
    }
  }
  return Array.from(deduped.values()).toSorted((a, b) => {
    if (a.length !== b.length) {
      return b.length - a.length;
    }
    return a.localeCompare(b);
  });
}

export function resolveFeishuWebTriggeredBody(params: {
  rawBody: string;
  triggerPrefixes: string[];
}): string | null {
  const rawBody = params.rawBody.trim();
  if (!rawBody) {
    return null;
  }
  if (params.triggerPrefixes.length === 0) {
    return rawBody;
  }
  const loweredBody = rawBody.toLowerCase();
  for (const prefix of params.triggerPrefixes) {
    const loweredPrefix = prefix.toLowerCase();
    if (!loweredBody.startsWith(loweredPrefix)) {
      continue;
    }
    const remainder = rawBody.slice(prefix.length);
    if (endsWithWordChar(prefix) && remainder && startsWithWordChar(remainder)) {
      continue;
    }
    const body = remainder.trimStart();
    return body.length > 0 ? body : null;
  }
  return null;
}
