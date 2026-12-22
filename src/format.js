import { CATEGORIES, KINDS } from './config.js';
import { formatDate } from './dates.js';

export const esc = (s) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const money = (amount, currency) =>
  `${Number(amount).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`;

const DIVIDER = '━━━━━━━━━━━━━━';

const kindIcon = (kind, direction) => {
  if (direction === 'income') return kind === 'income' ? '💵' : '📥';
  return { payment: '💳', transfer: '📤', withdrawal: '🏧', refund: '↩️' }[kind] || '💳';
};

export const kindLabel = (t) => KINDS[t.kind] || (t.direction === 'income' ? 'دخل' : 'مصروف');

/* ---------- بطاقة العملية قبل التأكيد ---------- */

export function transactionCard(t, { title, footer } = {}) {
  const lines = [
    `${kindIcon(t.kind, t.direction)} <b>${esc(title || kindLabel(t))}</b>`,
    DIVIDER,
    `💰 المبلغ: <b>${esc(money(t.amount, t.currency))}</b>`,
    `🏬 الجهة: ${t.party ? esc(t.party) : '<i>غير محددة</i>'}`,
    `🏷 التصنيف: ${esc(t.category)}`,
    `📅 التاريخ: ${esc(formatDate(t.occurred_at))}`,
    `📊 النوع: ${t.direction === 'income' ? 'دخل ⬆️' : 'مصروف ⬇️'}`,
  ];
  if (t.note) lines.push(`📝 ملاحظة: ${esc(t.note)}`);
  if (t.confidence != null && t.confidence < 0.6) {
    lines.push('', '⚠️ <i>بعض البيانات مستنتجة — راجعها قبل التسجيل.</i>');
  }
  if (footer) lines.push('', footer);
  return lines.join('\n');
}

/* ---------- لوحات المفاتيح ---------- */

export const confirmKeyboard = (pendingId) => ({
  inline_keyboard: [
    [
      { text: '✅ نعم، سجّل', callback_data: `ok:${pendingId}` },
      { text: '✏️ تعديل', callback_data: `edit:${pendingId}` },
    ],
    [{ text: '❌ إلغاء', callback_data: `cancel:${pendingId}` }],
  ],
});

export const editFieldsKeyboard = (pendingId) => ({
  inline_keyboard: [
    [
      { text: '💰 المبلغ', callback_data: `f:amount:${pendingId}` },
      { text: '🏬 الجهة', callback_data: `f:party:${pendingId}` },
    ],
    [
      { text: '🏷 التصنيف', callback_data: `f:category:${pendingId}` },
      { text: '📅 التاريخ', callback_data: `f:date:${pendingId}` },
    ],
    [
      { text: '📊 دخل/مصروف', callback_data: `f:direction:${pendingId}` },
      { text: '📝 ملاحظة', callback_data: `f:note:${pendingId}` },
    ],
    [{ text: '⬅️ رجوع', callback_data: `back:${pendingId}` }],
  ],
});

export function categoryKeyboard(pendingId) {
  const rows = [];
  for (let i = 0; i < CATEGORIES.length; i += 2) {
    rows.push(
      CATEGORIES.slice(i, i + 2).map((c, j) => ({
        text: c,
        callback_data: `setcat:${i + j}:${pendingId}`,
      })),
    );
  }
  rows.push([{ text: '⬅️ رجوع', callback_data: `edit:${pendingId}` }]);
  return { inline_keyboard: rows };
}

export const savedKeyboard = (txId) => ({
  inline_keyboard: [
    [
      { text: '🗑 حذف', callback_data: `del:${txId}` },
      { text: '📊 ملخص اليوم', callback_data: `rep:today` },
    ],
  ],
});

export const mainMenu = () => ({
  keyboard: [
    [{ text: '📊 ملخص اليوم' }, { text: '🗓 هذا الأسبوع' }],
    [{ text: '📅 هذا الشهر' }, { text: '🏷 حسب التصنيف' }],
    [{ text: '🔍 بحث' }, { text: '🧾 آخر العمليات' }],
    [{ text: '⬇️ تصدير CSV' }, { text: '❓ مساعدة' }],
  ],
  resize_keyboard: true,
});

export const reportPeriodKeyboard = () => ({
  inline_keyboard: [
    [
      { text: 'اليوم', callback_data: 'rep:today' },
      { text: 'أمس', callback_data: 'rep:yesterday' },
      { text: '7 أيام', callback_data: 'rep:week' },
    ],
    [
      { text: 'هذا الشهر', callback_data: 'rep:month' },
      { text: 'الشهر الماضي', callback_data: 'rep:prev_month' },
      { text: 'السنة', callback_data: 'rep:year' },
    ],
  ],
});

/* ---------- التقارير ---------- */

export function summaryText(label, rows, byCategory) {
  const income = rows.find((r) => r.direction === 'income');
  const expense = rows.find((r) => r.direction === 'expense');
  const inTotal = income?.total ?? 0;
  const outTotal = expense?.total ?? 0;
  const currency = 'SAR';

  const lines = [
    `📊 <b>ملخص ${esc(label)}</b>`,
    DIVIDER,
    `⬆️ الدخل: <b>${esc(money(inTotal, currency))}</b> (${income?.count ?? 0} عملية)`,
    `⬇️ المصروف: <b>${esc(money(outTotal, currency))}</b> (${expense?.count ?? 0} عملية)`,
    `⚖️ الصافي: <b>${esc(money(inTotal - outTotal, currency))}</b>`,
  ];

  if (byCategory?.length) {
    lines.push('', '🏷 <b>المصروفات حسب التصنيف</b>', DIVIDER);
    const max = byCategory[0].total || 1;
    for (const c of byCategory) {
      const bars = '▰'.repeat(Math.max(1, Math.round((c.total / max) * 8)));
      const pct = outTotal ? Math.round((c.total / outTotal) * 100) : 0;
      lines.push(`${bars} ${esc(c.category)} — ${esc(money(c.total, currency))} (${pct}%)`);
    }
  }

  if (!rows.length) lines.push('', '<i>لا توجد عمليات في هذه الفترة.</i>');
  return lines.join('\n');
}

export function transactionList(title, items) {
  if (!items.length) return `<b>${esc(title)}</b>\n\n<i>لا توجد نتائج.</i>`;
  const lines = [`<b>${esc(title)}</b>`, DIVIDER];
  for (const t of items) {
    const sign = t.direction === 'income' ? '➕' : '➖';
    lines.push(
      `${sign} <b>${esc(money(t.amount, t.currency))}</b> — ${esc(t.party || t.category)}`,
      `   <i>${esc(t.category)} · ${esc(formatDate(t.occurred_at))} · /tx${t.id}</i>`,
    );
  }
  lines.push('', '<i>أرسل /tx متبوعاً برقم العملية لعرضها أو حذفها.</i>');
  return lines.join('\n');
}

export const WELCOME = `👋 <b>أهلاً بك في مساعدك المحاسبي</b>

أرسل لي أي عملية مالية بأي طريقة تناسبك:

💬 <b>رسالة نصية</b>
<i>«دفعت اليوم 120 ريال في نون»</i>

🏦 <b>إشعار بنكي</b> — الصقه كنص أو أرسل صورته

📷 <b>صورة إيصال</b> — أستخرج المبلغ والمتجر والتاريخ

🧾 <b>فاتورة PDF</b> — أقرأها وأصنّفها

سأعرض عليك ملخص العملية، وبعد تأكيدك أحفظها.

${DIVIDER}
<b>الأوامر</b>
/today — ملخص اليوم
/week — ملخص الأسبوع
/month — ملخص الشهر
/categories — المصروفات حسب التصنيف
/last — آخر العمليات
/search كلمة — البحث في العمليات
/export — تصدير كل العمليات CSV
/help — المساعدة`;
