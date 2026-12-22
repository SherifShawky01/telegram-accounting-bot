import { config } from './config.js';

const API = `https://api.telegram.org/bot${config.telegramToken}`;
const FILE_API = `https://api.telegram.org/file/bot${config.telegramToken}`;

async function call(method, body, { timeoutMs = 70_000 } = {}) {
  const res = await fetch(`${API}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = await res.json();
  if (!json.ok) {
    const err = new Error(`Telegram ${method} failed: ${json.description}`);
    err.code = json.error_code;
    err.parameters = json.parameters;
    throw err;
  }
  return json.result;
}

export const getUpdates = (offset) =>
  call('getUpdates', {
    offset,
    timeout: 50,
    allowed_updates: ['message', 'callback_query'],
  });

export const sendMessage = (chatId, text, extra = {}) =>
  call('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...extra,
  });

export const editMessageText = (chatId, messageId, text, extra = {}) =>
  call('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...extra,
  }).catch((e) => {
    // تجاهل "message is not modified"
    if (!String(e.message).includes('not modified')) throw e;
  });

export const answerCallback = (id, text, showAlert = false) =>
  call('answerCallbackQuery', { callback_query_id: id, text, show_alert: showAlert })
    .catch(() => {}); // انتهاء صلاحية الاستعلام ليس خطأ يستحق الإيقاف

export const sendChatAction = (chatId, action = 'typing') =>
  call('sendChatAction', { chat_id: chatId, action }).catch(() => {});

export const setMyCommands = (commands) =>
  call('setMyCommands', { commands, scope: { type: 'default' } });

/** يحمّل ملفاً من تيليجرام ويعيد { buffer, mime } */
export async function downloadFile(fileId) {
  const file = await call('getFile', { file_id: fileId });
  const res = await fetch(`${FILE_API}/${file.file_path}`, {
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`فشل تحميل الملف: HTTP ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  const mime = res.headers.get('content-type') || guessMime(file.file_path);
  return { buffer, mime, path: file.file_path };
}

function guessMime(path = '') {
  const ext = path.split('.').pop().toLowerCase();
  return {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
    webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf',
  }[ext] || 'application/octet-stream';
}

export async function sendDocument(chatId, filename, content, caption) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  if (caption) form.append('caption', caption);
  form.append('document', new Blob([content], { type: 'text/csv' }), filename);
  const res = await fetch(`${API}/sendDocument`, { method: 'POST', body: form });
  const json = await res.json();
  if (!json.ok) throw new Error(`sendDocument failed: ${json.description}`);
  return json.result;
}
