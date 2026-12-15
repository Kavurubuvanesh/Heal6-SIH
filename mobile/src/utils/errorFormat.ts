export function extractApiErrorMessage(
  err: any,
  fallback = 'Something went wrong. Please try again.'
): string {
  if (!err) return fallback;

  if (err?.code === 'ECONNABORTED' || /timeout/i.test(String(err?.message || ''))) {
    return 'Request timed out. Please check your connection and try again.';
  }

  const rawDetail =
    err?.response?.data?.detail ??
    err?.response?.data?.message ??
    err?.response?.data;

  if (Array.isArray(rawDetail)) {
    const parts = rawDetail
      .map((item: any) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const msg = item.msg || item.message || '';
          const loc = Array.isArray(item.loc)
            ? item.loc.filter((seg: any) => seg !== 'body' && typeof seg === 'string').join('.')
            : '';
          if (msg && loc) return `${loc}: ${msg}`;
          if (msg) return String(msg);
        }
        return '';
      })
      .filter(Boolean);
    if (parts.length > 0) {
      return parts.join('; ').slice(0, 260);
    }
  }

  if (rawDetail && typeof rawDetail === 'object') {
    const candidate = rawDetail.message || rawDetail.msg || rawDetail.error;
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim().slice(0, 260);
    }
    try {
      return JSON.stringify(rawDetail).slice(0, 220);
    } catch {
      return fallback;
    }
  }

  const status = err?.response?.status;
  if (typeof rawDetail === 'string' && rawDetail.trim()) {
    const trimmed = rawDetail.trim();
    if (/<(!doctype|html|head|body)\b/i.test(trimmed)) {
      if (status === 502 || status === 503 || status === 504) {
        return 'Clinical server is temporarily busy. Please retry in a moment.';
      }
      return fallback;
    }
    return trimmed.slice(0, 260);
  }

  if (status === 429) {
    return 'Too many requests — please wait a moment and try again.';
  }
  if (status === 502 || status === 503 || status === 504) {
    return 'Clinical server is temporarily busy. Please retry in a moment.';
  }

  const msg = typeof err?.message === 'string' ? err.message.trim() : '';
  if (msg && !/^Request failed with status code \d+$/i.test(msg)) {
    if (/<(!doctype|html|head|body)\b/i.test(msg)) {
      return fallback;
    }
    return msg.slice(0, 260);
  }

  return fallback;
}
