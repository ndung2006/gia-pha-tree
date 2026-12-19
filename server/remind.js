// Cron nhắc giỗ qua email — chuyển từ api/remind-gio.ts (Vercel function)
// vào server tự host. Đọc cài đặt + danh sách giỗ từ PostgreSQL, gửi qua
// Resend nếu đã cấu hình RESEND_API_KEY; chưa cấu hình thì bỏ qua êm,
// app vẫn nhắc giỗ trong giao diện.
import { upcomingAnniversaries } from './lunar.js';

export async function runGioReminder(pool, env = process.env, now = new Date()) {
  const resendKey = env.RESEND_API_KEY || '';
  if (!resendKey) return { skipped: 'chua-cau-hinh-resend' };

  const { rows: settingsRows } = await pool.query(
    "select reminder_email, reminder_days_before from public.app_settings where id = 'default'",
  );
  const reminderEmail = String(settingsRows[0]?.reminder_email || '').trim();
  const rawDays = Number(settingsRows[0]?.reminder_days_before);
  const daysBefore = Number.isFinite(rawDays)
    ? Math.min(30, Math.max(0, Math.round(rawDays)))
    : 3;
  if (!reminderEmail) return { skipped: 'chua-co-email-nhan' };

  const { rows: members } = await pool.query(
    "select id, ho_ten, doi, ngay_gio_am from public.members where ngay_gio_am <> '' limit 5000",
  );

  // Hôm nay theo giờ Việt Nam (container thường chạy UTC).
  const nowVn = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const todayVn = new Date(nowVn.getUTCFullYear(), nowVn.getUTCMonth(), nowVn.getUTCDate());
  const due = upcomingAnniversaries(members, daysBefore, todayVn).filter(
    (item) => item.daysLeft === daysBefore,
  );
  if (due.length === 0) return { ok: true, sent: 0, daysBefore };

  const lines = due.map((item) => {
    const solar = `${item.solarDate.getDate()}/${item.solarDate.getMonth() + 1}/${item.solarDate.getFullYear()}`;
    const when =
      item.daysLeft === 0 ? 'hôm nay' : item.daysLeft === 1 ? 'ngày mai' : `còn ${item.daysLeft} ngày`;
    return `- ${item.member.ho_ten} (Đời ${item.member.doi}): giỗ ${item.lunarText} Âm lịch, tức ${solar} Dương lịch (${when}).`;
  });
  const from = env.REMINDER_FROM_EMAIL || 'Gia phả dòng tộc <onboarding@resend.dev>';
  const sendRes = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [reminderEmail],
      subject: `Nhắc giỗ dòng tộc: ${due.length} ngày giỗ sắp tới`,
      text: ['Kính gửi trưởng họ,', '', 'Gia phả dòng tộc xin nhắc các ngày giỗ sắp tới:', '', ...lines].join('\n'),
    }),
  });
  if (!sendRes.ok) {
    const detail = await sendRes.text().catch(() => '');
    throw new Error(`Gửi email nhắc giỗ thất bại (${sendRes.status}): ${detail.slice(0, 300)}`);
  }
  return { ok: true, sent: due.length, daysBefore };
}

/** Lên lịch chạy mỗi ngày lúc 08:00 giờ Việt Nam (01:00 UTC). */
export function scheduleGioReminder(pool, env = process.env) {
  let timer = null;
  const arm = () => {
    const now = new Date();
    const next = new Date(Date.UTC(
      now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 1, 0, 0,
    ));
    if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
    timer = setTimeout(async () => {
      try {
        const result = await runGioReminder(pool, env);
        if (result.sent) console.log(`Nhắc giỗ: đã gửi email ${result.sent} ngày giỗ.`);
      } catch (err) {
        console.error('Nhắc giỗ lỗi:', err.message);
      }
      arm();
    }, next.getTime() - now.getTime());
    timer.unref?.();
  };
  arm();
  return () => { if (timer) clearTimeout(timer); };
}
