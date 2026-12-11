// 公開設定檔（100% 零金鑰，安全放上 GitHub；實體卡讀取 Public Bucket 永久有效）
export const CONFIG = {
  BASE_URL: 'https://chwong-lnss.github.io/openday2026/',
  SUPABASE_URL: 'https://dplydvtyldexajfteknp.supabase.co',
  BUCKET_NAME: 'models',
  MODEL_BASE_URL: 'https://dplydvtyldexajfteknp.supabase.co/storage/v1/object/public/models',
  DIAG_FOV_DEG: 72,
  WATERMARK_TEXT: '嶺南中學 2026 開放日 ｜ STEAM AI × AR 創科造物站'
};

const safeIdRegex = new RegExp('^[a-zA-Z0-9_-]+$');
const cleanIdRegex = new RegExp('[^a-zA-Z0-9_-]', 'g');

export function sanitizeId(raw) {
  const cleaned = (raw || '').trim().replace(cleanIdRegex, '');
  return safeIdRegex.test(cleaned) && cleaned !== '' ? cleaned : '001';
}