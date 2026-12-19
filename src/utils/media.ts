import { mediaFileUrl, mediaPathFromUrl } from '../lib/api';

/**
 * Bản Nâng cấp: nén ảnh phía trình duyệt + tải file lên kho media của
 * server tự host (thư mục MEDIA_DIR, phục vụ qua endpoint có đăng nhập).
 * Mọi hàm ném lỗi có thông điệp tiếng Việt khi server từ chối — nơi gọi
 * phải bắt lỗi và suy giảm nhẹ nhàng, không làm crash app.
 */

/**
 * Thu nhỏ ảnh xuống tối đa `maxSize` px (cạnh dài nhất) và nén JPEG.
 * Ảnh đại diện dùng 512px, ảnh tư liệu dùng 1600px.
 */
export async function compressImage(file: File, maxSize: number, quality = 0.85): Promise<Blob> {
  const bitmap = await loadBitmap(file);
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Trình duyệt không hỗ trợ xử lý ảnh.');
  // Nền trắng cho ảnh PNG trong suốt (JPEG không có kênh alpha).
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  if ('close' in bitmap) bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', quality),
  );
  if (!blob) throw new Error('Không nén được ảnh. Vui lòng thử ảnh khác.');
  return blob;
}

async function loadBitmap(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file);
    } catch {
      // Một số định dạng (HEIC trên vài trình duyệt) createImageBitmap không đọc
      // được — thử qua thẻ <img> trước khi báo lỗi.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không đọc được file ảnh này.'));
      el.src = url;
    });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Tải 1 file (ảnh đã nén / audio) lên server, trả về đường dẫn trong kho.
 * Server tự đặt tên file: ảnh đại diện `avatars/<memberId>/...` (Thành viên
 * được tải), ảnh tư liệu/audio `<memberId>/...` (chỉ Admin).
 */
export async function uploadMediaFile(
  memberId: string,
  kind: 'avatar' | 'photo' | 'audio',
  blob: Blob,
): Promise<string> {
  const contentType = blob.type || (kind === 'audio' ? 'audio/webm' : 'image/jpeg');
  let res: Response;
  try {
    res = await fetch(
      `/api/media/upload?memberId=${encodeURIComponent(memberId)}&kind=${kind}`,
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': contentType },
        body: blob,
      },
    );
  } catch {
    throw new Error('Không kết nối được máy chủ để tải file.');
  }
  const data = (await res.json().catch(() => null)) as { path?: string; error?: string } | null;
  if (!res.ok || !data?.path) {
    throw new Error(data?.error || `Không tải được file lên kho lưu trữ (lỗi ${res.status}).`);
  }
  return data.path;
}

/** Lấy đường dẫn trong kho từ URL hiển thị/đường dẫn thuần. */
export function storagePathFromUrl(url: string): string | null {
  return mediaPathFromUrl(url);
}

/** URL hiển thị 1 file trong kho (endpoint kiểm tra đăng nhập). */
export async function signedMediaUrl(pathOrUrl: string): Promise<string> {
  return mediaFileUrl(pathOrUrl);
}

/** Đổi url của nhiều hàng media thành URL hiển thị. */
export async function resolveMediaUrls<T extends { url: string }>(rows: T[]): Promise<T[]> {
  return rows.map((r) => ({ ...r, url: mediaFileUrl(r.url) }));
}

/** Xóa file trong kho theo đường dẫn/URL. Lỗi được bỏ qua (best effort). */
export async function deleteMediaFile(url: string): Promise<void> {
  const path = mediaPathFromUrl(url);
  if (!path) return;
  try {
    await fetch('/api/media/file', {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path }),
    });
  } catch {
    // File mồ côi trong kho không ảnh hưởng app — bỏ qua.
  }
}

