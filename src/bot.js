import { randomUUID } from 'node:crypto';
import { config, CATEGORIES } from './config.js';
import * as tg from './tg.js';
import * as db from './db.js';
import { extractFromText, extractFromImage, extractFromPdf, capabilities } from './ai.js';
import { range, parseUserDate, todayISO } from './dates.js';
import {
  esc, transactionCard, confirmKeyboard, editFieldsKeyboard,
  categoryKeyboard, savedKeyboard, mainMenu, reportPeriodKeyboard,
  summaryText, transactionList, WELCOME,
} from './format.js';

const newId = () => randomUUID().replaceAll('-', '').slice(0, 10);

function allowed(userId) {
  return config.allowedUserIds.length === 0 || config.allowedUserIds.includes(userId);
}

/* =========================== الموجّه الرئيسي =========================== */

export async function handleUpdate(update) {
  if (update.message) return handleMessage(update.message);
  if (update.callback_query) return handleCallback(update.callback_query);
}

/* =============================== الرسائل =============================== */

async function handleMessage(msg) {
  const userId = msg.from?.id;
  const chatId = msg.chat.id;
  if (!userId || msg.from.is_bot) return;

  if (!allowed(userId)) {
    await tg.sendMessage(chatId, '⛔️ هذا البوت خاص. لا تملك صلاحية استخدامه.');
    return;
  }

  if (msg.photo?.length) return handlePhoto(msg, userId, chatId);
  if (msg.document) return handleDocument(msg, userId, chatId);

  const text = (msg.text || msg.caption || '').trim();
  if (!text) {
    await tg.sendMessage(chatId, 'أرسل نصاً أو صورة إيصال أو فاتورة PDF.');
    return;
  }

  // حالة محادثة قائمة (تعديل حقل / بحث) لها الأولوية إلا إذا أرسل المستخدم أمراً
  const state = db.getState(userId);
  if (state && !text.startsWith('/')) {
    return handleStatefulText(state, text, userId, chatId);
  }

  if (text.startsWith('/')) return handleCommand(text, userId, chatId);
  if (await handleMenuButton(text, userId, chatId)) return;

  return ingestText(text, userId, chatId);
}

/* ------------------------------ الأوامر ------------------------------ */

async function handleCommand(text, userId, chatId) {
  const [rawCmd, ...rest] = text.split(/\s+/);
  const cmd = rawCmd.split('@')[0].toLowerCase();
  const arg = rest.join(' ').trim();

  const txMatch = cmd.match(/^\/tx(\d+)$/);
  if (txMatch) return showTransaction(Number(txMatch[1]), userId, chatId);

  switch (cmd) {
    case '/start':
      db.clearState(userId);
      await tg.sendMessage(chatId, WELCOME, { reply_markup: mainMenu() });
      return;
    case '/help':
      await tg.sendMessage(chatId, WELCOME, { reply_markup: mainMenu() });
      return;
    case '/today':
      return sendReport('today', userId, chatId);
    case '/week':
      return sendReport('week', userId, chatId);
    case '/month':
      return sendReport('month', userId, chatId);
    case '/report':
      await tg.sendMessage(chatId, '📊 اختر الفترة:', {
        reply_markup: reportPeriodKeyboard(),
      });
      return;
    case '/categories':
      return sendCategories(userId, chatId);
    case '/last':
      return sendLast(userId, chatId);
    case '/search':
      if (arg) return runSearch(arg, userId, chatId);
      db.setState(userId, 'awaiting_search');
      await tg.sendMessage(chatId, '🔍 أرسل كلمة البحث (اسم متجر، تصنيف، أو ملاحظة):');
      return;
    case '/export':
      return exportCsv(userId, chatId);
    case '/cancel':
      db.clearState(userId);
      await tg.sendMessage(chatId, '✅ تم الإلغاء.', { reply_markup: mainMenu() });
      return;
    default:
      await tg.sendMessage(chatId, 'أمر غير معروف. أرسل /help لعرض الأوامر.');
  }
}

async function handleMenuButton(text, userId, chatId) {
  switch (text) {
    case '📊 ملخص اليوم': await sendReport('today', userId, chatId); return true;
    case '🗓 هذا الأسبوع': await sendReport('week', userId, chatId); return true;
    case '📅 هذا الشهر': await sendReport('month', userId, chatId); return true;
    case '🏷 حسب التصنيف': await sendCategories(userId, chatId); return true;
    case '🧾 آخر العمليات': await sendLast(userId, chatId); return true;
    case '⬇️ تصدير CSV': await exportCsv(userId, chatId); return true;
    case '❓ مساعدة':
      await tg.sendMessage(chatId, WELCOME, { reply_markup: mainMenu() });
      return true;
    case '🔍 بحث':
      db.setState(userId, 'awaiting_search');
      await tg.sendMessage(chatId, '🔍 أرسل كلمة البحث:');
      return true;
    default:
      return false;
  }
}

/* --------------------------- الحالات المؤقتة --------------------------- */

async function handleStatefulText(state, text, userId, chatId) {
  db.clearState(userId);

  if (state.state === 'awaiting_search') return runSearch(text, userId, chatId);

  if (state.state === 'editing') {
    const { pendingId, field } = state.payload;
    const pending = db.getPending(pendingId);
    if (!pending) {
      await tg.sendMessage(chatId, '⌛️ انتهت صلاحية هذه العملية. أرسلها من جديد.');
      return;
    }
    const t = pending.data;

    switch (field) {
      case 'amount': {
        const amount = Number(text.replace(/[^\d.,]/g, '').replace(',', '.'));
        if (!Number.isFinite(amount) || amount <= 0) {
          db.setState(userId, 'editing', state.payload);
          await tg.sendMessage(chatId, '❌ مبلغ غير صالح. أرسل رقماً موجباً مثل 120.50');
          return;
        }
        t.amount = amount;
        break;
      }
      case 'party':
        t.party = text.slice(0, 120);
        break;
      case 'note':
        t.note = text === '-' ? null : text.slice(0, 300);
        break;
      case 'date': {
        const iso = parseUserDate(text);
        if (!iso) {
          db.setState(userId, 'editing', state.payload);
          await tg.sendMessage(chatId, '❌ تاريخ غير صالح. استخدم YYYY-MM-DD أو DD/MM/YYYY أو «اليوم».');
          return;
        }
        t.occurred_at = iso;
        break;
      }
    }

    t.confidence = 1;
    db.putPending(pendingId, userId, chatId, t);
    await renderPending(pending.chat_id, pending.message_id, pendingId, t);
    return;
  }
}

/* ============================ استقبال المُدخلات ============================ */

async function ingestText(text, userId, chatId) {
  await tg.sendChatAction(chatId, 'typing');
  await withExtraction(chatId, userId, () => extractFromText(text));
}

const NO_VISION_MESSAGE =
  '📷 <b>قراءة الصور غير مفعّلة حالياً.</b>\n\n' +
  'المزوّد النصي المضبوط لا يقرأ الصور، ولن أخمّن محتواها حتى لا أسجّل مبلغاً خاطئاً.\n\n' +
  'اكتب لي التفاصيل نصاً بدلاً من ذلك:\n' +
  '<i>«دفعت 120 ريال في نون اليوم»</i>\n\n' +
  'لتفعيل قراءة الإيصالات والفواتير: أضف <code>ANTHROPIC_API_KEY</code> إلى ملف <code>.env</code>.';

async function handlePhoto(msg, userId, chatId) {
  if (!capabilities.image) {
    await tg.sendMessage(chatId, NO_VISION_MESSAGE);
    return;
  }
  const photo = msg.photo.at(-1); // أعلى دقة متاحة
  await tg.sendChatAction(chatId, 'typing');
  await withExtraction(chatId, userId, async () => {
    const { buffer, mime } = await tg.downloadFile(photo.file_id);
    return extractFromImage(buffer, mime, msg.caption);
  });
}

async function handleDocument(msg, userId, chatId) {
  const doc = msg.document;
  const mime = doc.mime_type || '';
  const isPdf = mime === 'application/pdf' || /\.pdf$/i.test(doc.file_name || '');
  const isImage = mime.startsWith('image/');

  if (!isPdf && !isImage) {
    await tg.sendMessage(chatId, '❌ أدعم الصور وملفات PDF فقط.');
    return;
  }
  if ((isImage && !capabilities.image) || (isPdf && !capabilities.pdf)) {
    await tg.sendMessage(chatId, NO_VISION_MESSAGE);
    return;
  }
  if (doc.file_size > 20 * 1024 * 1024) {
    await tg.sendMessage(chatId, '❌ الملف كبير جداً (الحد 20 ميغابايت).');
    return;
  }

  await tg.sendChatAction(chatId, 'typing');
  await withExtraction(chatId, userId, async () => {
    const { buffer } = await tg.downloadFile(doc.file_id);
    return isPdf
      ? extractFromPdf(buffer, msg.caption)
      : extractFromImage(buffer, mime, msg.caption);
  });
}

/** يشغّل الاستخراج، يعالج الأخطاء، ويعرض بطاقة التأكيد */
async function withExtraction(chatId, userId, extractor) {
  let result;
  try {
    result = await extractor();
  } catch (error) {
    console.error('[extract]', error);
    if (error.unsupported) {
      await tg.sendMessage(chatId, NO_VISION_MESSAGE);
      return;
    }
    await tg.sendMessage(
      chatId,
      error.retryable
        ? '⏳ الخادم مشغول (تجاوز حد الطلبات). أعد المحاولة بعد دقيقة.'
        : '⚠️ تعذّر تحليل المُدخل حالياً. حاول مرة أخرى بعد قليل، أو أرسل التفاصيل نصياً.',
    );
    return;
  }

  if (!result.is_transaction) {
    await tg.sendMessage(
      chatId,
      `🤔 ${esc(result.reason || 'لم أجد عملية مالية في هذا المُدخل.')}\n\n` +
        '<i>مثال: «دفعت اليوم 120 ريال في نون»</i>',
    );
    return;
  }

  const pendingId = newId();
  db.putPending(pendingId, userId, chatId, result);
  const sent = await tg.sendMessage(
    chatId,
    transactionCard(result, { footer: '<b>هل تريد تسجيل العملية؟</b>' }),
    { reply_markup: confirmKeyboard(pendingId) },
  );
  db.setPendingMessageId(pendingId, sent.message_id);
}

async function renderPending(chatId, messageId, pendingId, t, keyboard) {
  const text = transactionCard(t, {
    title: t.id ? 'تعديل عملية مسجلة' : undefined,
    footer: t.id ? '<b>هل تريد حفظ التعديلات؟</b>' : '<b>هل تريد تسجيل العملية؟</b>',
  });
  await tg.editMessageText(chatId, messageId, text, {
    reply_markup: keyboard || confirmKeyboard(pendingId),
  });
}

/* ============================== الأزرار ============================== */

async function handleCallback(query) {
  const userId = query.from.id;
  const chatId = query.message?.chat.id;
  const messageId = query.message?.message_id;
  const data = query.data || '';

  if (!allowed(userId)) {
    await tg.answerCallback(query.id, '⛔️ غير مصرّح لك.', true);
    return;
  }

  const [action, ...args] = data.split(':');

  try {
    switch (action) {
      case 'ok':      return await commitPending(query, args[0], userId, chatId, messageId);
      case 'cancel':  return await cancelPending(query, args[0], chatId, messageId);
      case 'edit':    return await openEditMenu(query, args[0], chatId, messageId);
      case 'back':    return await backToConfirm(query, args[0], chatId, messageId);
      case 'f':       return await pickField(query, args[0], args[1], userId, chatId, messageId);
      case 'setcat':  return await setCategory(query, Number(args[0]), args[1], userId, chatId, messageId);
      case 'setdir':  return await setDirection(query, args[0], args[1], userId, chatId, messageId);
      case 'rep':     return await onReportButton(query, args[0], userId, chatId);
      case 'del':     return await askDelete(query, Number(args[0]), chatId, messageId);
      case 'delok':   return await confirmDelete(query, Number(args[0]), userId, chatId, messageId);
      case 'delno':   return await tg.answerCallback(query.id, 'تم الإلغاء');
      default:        return await tg.answerCallback(query.id);
    }
  } catch (error) {
    console.error('[callback]', error);
    await tg.answerCallback(query.id, '⚠️ حدث خطأ. حاول مجدداً.', true);
  }
}

function requirePending(pendingId) {
  const pending = db.getPending(pendingId);
  return pending?.data ?? null;
}

async function commitPending(query, pendingId, userId, chatId, messageId) {
  const pending = db.getPending(pendingId);
  if (!pending) {
    await tg.answerCallback(query.id, '⌛️ انتهت صلاحية العملية', true);
    return;
  }
  const t = pending.data;
  db.dropPending(pendingId);
  db.clearState(userId);

  if (t.id) {
    db.updateTransaction(userId, t.id, t);
    await tg.editMessageText(
      chatId, messageId,
      transactionCard(t, { footer: `✅ <b>تم حفظ التعديلات</b> — رقم العملية <code>${t.id}</code>` }),
      { reply_markup: savedKeyboard(t.id) },
    );
    await tg.answerCallback(query.id, '✅ تم التعديل');
    return;
  }

  const id = db.saveTransaction(userId, t);
  await tg.editMessageText(
    chatId, messageId,
    transactionCard(t, { footer: `✅ <b>تم التسجيل</b> — رقم العملية <code>${id}</code>` }),
    { reply_markup: savedKeyboard(id) },
  );
  await tg.answerCallback(query.id, '✅ تم التسجيل');
}

async function cancelPending(query, pendingId, chatId, messageId) {
  db.dropPending(pendingId);
  await tg.editMessageText(chatId, messageId, '❌ <b>تم إلغاء العملية.</b> لم يُحفظ شيء.');
  await tg.answerCallback(query.id, 'تم الإلغاء');
}

async function openEditMenu(query, pendingId, chatId, messageId) {
  const t = requirePending(pendingId);
  if (!t) return tg.answerCallback(query.id, '⌛️ انتهت صلاحية العملية', true);
  await renderPending(chatId, messageId, pendingId, t, editFieldsKeyboard(pendingId));
  await tg.answerCallback(query.id, 'اختر الحقل المراد تعديله');
}

async function backToConfirm(query, pendingId, chatId, messageId) {
  const t = requirePending(pendingId);
  if (!t) return tg.answerCallback(query.id, '⌛️ انتهت صلاحية العملية', true);
  await renderPending(chatId, messageId, pendingId, t);
  await tg.answerCallback(query.id);
}

const FIELD_PROMPTS = {
  amount: '💰 أرسل المبلغ الجديد (رقم فقط):',
  party: '🏬 أرسل اسم الجهة أو المتجر:',
  note: '📝 أرسل الملاحظة الجديدة (أو «-» لحذفها):',
  date: '📅 أرسل التاريخ بصيغة YYYY-MM-DD أو DD/MM/YYYY أو «اليوم»:',
};

async function pickField(query, field, pendingId, userId, chatId, messageId) {
  const t = requirePending(pendingId);
  if (!t) return tg.answerCallback(query.id, '⌛️ انتهت صلاحية العملية', true);

  if (field === 'category') {
    await renderPending(chatId, messageId, pendingId, t, categoryKeyboard(pendingId));
    return tg.answerCallback(query.id, 'اختر التصنيف');
  }

  if (field === 'direction') {
    const keyboard = {
      inline_keyboard: [
        [
          { text: '⬇️ مصروف', callback_data: `setdir:expense:${pendingId}` },
          { text: '⬆️ دخل', callback_data: `setdir:income:${pendingId}` },
        ],
        [{ text: '⬅️ رجوع', callback_data: `edit:${pendingId}` }],
      ],
    };
    await renderPending(chatId, messageId, pendingId, t, keyboard);
    return tg.answerCallback(query.id);
  }

  db.setState(userId, 'editing', { pendingId, field });
  await tg.answerCallback(query.id);
  await tg.sendMessage(chatId, FIELD_PROMPTS[field] || 'أرسل القيمة الجديدة:');
}

async function setCategory(query, index, pendingId, userId, chatId, messageId) {
  const t = requirePending(pendingId);
  if (!t) return tg.answerCallback(query.id, '⌛️ انتهت صلاحية العملية', true);
  t.category = CATEGORIES[index] || 'أخرى';
  t.confidence = 1;
  db.putPending(pendingId, userId, chatId, t);
  await renderPending(chatId, messageId, pendingId, t);
  await tg.answerCallback(query.id, `التصنيف: ${t.category}`);
}

async function setDirection(query, direction, pendingId, userId, chatId, messageId) {
  const t = requirePending(pendingId);
  if (!t) return tg.answerCallback(query.id, '⌛️ انتهت صلاحية العملية', true);
  t.direction = direction === 'income' ? 'income' : 'expense';
  if (t.direction === 'income' && ['payment', 'transfer', 'withdrawal'].includes(t.kind)) {
    t.kind = 'income';
  }
  if (t.direction === 'expense' && ['income', 'receive', 'deposit', 'refund'].includes(t.kind)) {
    t.kind = 'payment';
  }
  db.putPending(pendingId, userId, chatId, t);
  await renderPending(chatId, messageId, pendingId, t);
  await tg.answerCallback(query.id);
}

async function onReportButton(query, period, userId, chatId) {
  await tg.answerCallback(query.id);
  await sendReport(period, userId, chatId);
}

/* ============================== التقارير ============================== */

async function sendReport(period, userId, chatId) {
  const { from, to, label } = range(period);
  const totals = db.summarize(userId, from, to);
  const byCategory = db.summarizeByCategory(userId, from, to);
  await tg.sendMessage(chatId, summaryText(label, totals, byCategory), {
    reply_markup: reportPeriodKeyboard(),
  });
}

async function sendCategories(userId, chatId) {
  const { from, to, label } = range('month');
  const rows = db.summarizeByCategory(userId, from, to);
  if (!rows.length) {
    await tg.sendMessage(chatId, `<i>لا توجد مصروفات في ${esc(label)}.</i>`);
    return;
  }
  const totals = db.summarize(userId, from, to);
  await tg.sendMessage(chatId, summaryText(label, totals, rows), {
    reply_markup: reportPeriodKeyboard(),
  });
}

async function sendLast(userId, chatId) {
  const items = db.recentTransactions(userId, 15);
  await tg.sendMessage(chatId, transactionList('🧾 آخر العمليات', items));
}

async function runSearch(term, userId, chatId) {
  const items = db.searchTransactions(userId, term.slice(0, 60));
  await tg.sendMessage(chatId, transactionList(`🔍 نتائج البحث عن «${esc(term)}»`, items));
}

/* ======================== عرض / تعديل / حذف عملية ======================== */

async function showTransaction(id, userId, chatId) {
  const t = db.getTransaction(userId, id);
  if (!t) {
    await tg.sendMessage(chatId, '❌ لا توجد عملية بهذا الرقم.');
    return;
  }
  const pendingId = newId();
  db.putPending(pendingId, userId, chatId, { ...t });
  const sent = await tg.sendMessage(chatId, transactionCard(t), {
    reply_markup: {
      inline_keyboard: [
        [
          { text: '✏️ تعديل', callback_data: `edit:${pendingId}` },
          { text: '🗑 حذف', callback_data: `del:${id}` },
        ],
      ],
    },
  });
  db.setPendingMessageId(pendingId, sent.message_id);
}

async function askDelete(query, id, chatId, messageId) {
  await tg.editMessageText(
    chatId, messageId,
    `🗑 <b>تأكيد حذف العملية رقم ${id}</b>\n\nلا يمكن التراجع عن هذا الإجراء.`,
    {
      reply_markup: {
        inline_keyboard: [[
          { text: '✅ نعم، احذف', callback_data: `delok:${id}` },
          { text: '❌ تراجع', callback_data: 'delno' },
        ]],
      },
    },
  );
  await tg.answerCallback(query.id);
}

async function confirmDelete(query, id, userId, chatId, messageId) {
  const ok = db.deleteTransaction(userId, id);
  await tg.editMessageText(
    chatId, messageId,
    ok ? `🗑 <b>تم حذف العملية رقم ${id}.</b>` : '❌ لم يتم العثور على العملية.',
  );
  await tg.answerCallback(query.id, ok ? 'تم الحذف' : 'غير موجودة');
}

/* =============================== التصدير =============================== */

async function exportCsv(userId, chatId) {
  const rows = db.allTransactions(userId);
  if (!rows.length) {
    await tg.sendMessage(chatId, '<i>لا توجد عمليات لتصديرها.</i>');
    return;
  }
  const header = ['id', 'التاريخ', 'الاتجاه', 'النوع', 'المبلغ', 'العملة', 'الجهة', 'التصنيف', 'ملاحظة'];
  const csvCell = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const lines = [header.map(csvCell).join(',')];
  for (const t of rows) {
    lines.push([
      t.id, t.occurred_at,
      t.direction === 'income' ? 'دخل' : 'مصروف',
      t.kind, t.amount, t.currency, t.party, t.category, t.note,
    ].map(csvCell).join(','));
  }
  // BOM حتى تفتح إكسل الملف بترميز UTF-8 صحيح
  const content = Buffer.from('﻿' + lines.join('\r\n'), 'utf8');
  await tg.sendDocument(
    chatId,
    `transactions-${todayISO()}.csv`,
    content,
    `⬇️ تم تصدير ${rows.length} عملية.`,
  );
}
