// Client gọi API của server tự host.
// Phiên đăng nhập nằm trong cookie HttpOnly do server đặt; trình duyệt tự
// gửi kèm khi fetch cùng origin.

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, message: string, code = 'error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
      ...init,
    });
  } catch {
    throw new ApiError(0, 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.', 'network');
  }
  const data = (await res.json().catch(() => null)) as
    | (T & { error?: string; code?: string })
    | null;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.error || `Máy chủ trả lỗi ${res.status}.`,
      data?.code || 'error',
    );
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PUT', body: JSON.stringify(body ?? {}) }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: JSON.stringify(body ?? {}) }),
  delete: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'DELETE', body: JSON.stringify(body ?? {}) }),
};

/** URL hiển thị file media: đường dẫn trong kho -> endpoint có đăng nhập. */
export function mediaFileUrl(pathOrUrl: string): string {
  if (!pathOrUrl) return pathOrUrl;
  if (pathOrUrl.startsWith('http') || pathOrUrl.startsWith('/api/')) return pathOrUrl;
  return `/api/media/file/${pathOrUrl.split('/').map(encodeURIComponent).join('/')}`;
}

/** Lấy đường dẫn trong kho từ URL hiển thị / đường dẫn thuần. */
export function mediaPathFromUrl(url: string): string | null {
  if (!url) return null;
  const marker = '/api/media/file/';
  const idx = url.indexOf(marker);
  if (idx !== -1) {
    return url
      .slice(idx + marker.length)
      .split('?')[0]
      .split('/')
      .map(decodeURIComponent)
      .join('/');
  }
  if (url.startsWith('http')) return null;
  return url;
}
