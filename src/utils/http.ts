export interface FetchResult {
  ok: boolean;
  status: number;
  url: string;
  contentType: string;
  text?: string;
  buffer?: Buffer;
  error?: string;
}

const DEFAULT_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 TuyendungITBot/1.0',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
};

export async function fetchWithTimeout(
  url: string,
  options: {
    timeoutMs?: number;
    binary?: boolean;
    maxBytes?: number;
    headers?: Record<string, string>;
  } = {}
): Promise<FetchResult> {
  const timeoutMs = options.timeoutMs ?? 8000;
  const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { ...DEFAULT_HEADERS, ...(options.headers ?? {}) },
      redirect: 'follow',
      signal: controller.signal,
    });

    const contentType = res.headers.get('content-type') ?? '';
    const contentLength = Number(res.headers.get('content-length') ?? '0');
    if (contentLength > maxBytes) {
      return {
        ok: false,
        status: res.status,
        url: res.url,
        contentType,
        error: `Kích thước phản hồi vượt giới hạn (${contentLength} bytes)`,
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        url: res.url,
        contentType,
        error: `HTTP ${res.status}`,
      };
    }

    if (options.binary) {
      const arrayBuf = await res.arrayBuffer();
      if (arrayBuf.byteLength > maxBytes) {
        return {
          ok: false,
          status: res.status,
          url: res.url,
          contentType,
          error: `Tệp nhị phân vượt giới hạn (${arrayBuf.byteLength} bytes)`,
        };
      }
      return {
        ok: true,
        status: res.status,
        url: res.url,
        contentType,
        buffer: Buffer.from(arrayBuf),
      };
    }

    const text = await res.text();
    return {
      ok: true,
      status: res.status,
      url: res.url,
      contentType,
      text: text.slice(0, maxBytes),
    };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.name === 'AbortError'
          ? `Timeout sau ${timeoutMs}ms`
          : err.message
        : String(err);
    return {
      ok: false,
      status: 0,
      url,
      contentType: '',
      error: message,
    };
  } finally {
    clearTimeout(timer);
  }
}
