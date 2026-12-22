import * as tg from './tg.js';
import * as db from './db.js';
import { handleUpdate } from './bot.js';
import { config } from './config.js';
import { providerName, visionProviderName } from './ai.js';

const COMMANDS = [
  { command: 'start', description: 'بدء الاستخدام' },
  { command: 'today', description: 'ملخص اليوم' },
  { command: 'week', description: 'ملخص آخر 7 أيام' },
  { command: 'month', description: 'ملخص الشهر' },
  { command: 'report', description: 'تقرير حسب فترة' },
  { command: 'categories', description: 'المصروفات حسب التصنيف' },
  { command: 'last', description: 'آخر العمليات' },
  { command: 'search', description: 'البحث في العمليات' },
  { command: 'export', description: 'تصدير CSV' },
  { command: 'cancel', description: 'إلغاء العملية الحالية' },
  { command: 'help', description: 'المساعدة' },
];

let running = true;

async function main() {
  await tg.setMyCommands(COMMANDS);
  db.purgeOldPending();
  console.log(`✅ البوت يعمل`);
  console.log(`   النص:   ${providerName}`);
  console.log(`   الصور:  ${visionProviderName || 'معطّلة (أضف ANTHROPIC_API_KEY لتفعيلها)'}`);
  console.log(`   البيانات: ${config.dbPath}`);

  let offset = db.getOffset();
  let backoff = 1000;

  while (running) {
    try {
      const updates = await tg.getUpdates(offset);
      backoff = 1000;

      for (const update of updates) {
        offset = update.update_id + 1;
        db.setOffset(offset);
        enqueue(update);
      }
    } catch (error) {
      if (error.name === 'TimeoutError' || error.name === 'AbortError') continue;
      console.error('[poll]', error.message);
      await sleep(backoff);
      backoff = Math.min(backoff * 2, 60_000);
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * طابور تنفيذ لكل مستخدم.
 *
 * استدعاء النموذج قد يستغرق دقائق (بدء بارد على الخادم)، ومعالجة التحديثات
 * تسلسلياً تعني أن مستخدماً واحداً يجمّد البوت للبقية. الطابور يحفظ ترتيب
 * رسائل المستخدم الواحد — وهو شرط لصحة حالات التعديل — ويسمح بالتوازي بين
 * المستخدمين المختلفين.
 */
const queues = new Map();

function enqueue(update) {
  const userId = update.message?.from?.id ?? update.callback_query?.from?.id ?? 0;
  const previous = queues.get(userId) ?? Promise.resolve();

  const next = previous
    .then(() => handleUpdate(update))
    .catch((error) => console.error('[update]', update.update_id, error));

  queues.set(userId, next);
  next.finally(() => {
    if (queues.get(userId) === next) queues.delete(userId);
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log('\n⏹ إيقاف البوت...');
    running = false;
    setTimeout(() => process.exit(0), 500);
  });
}

process.on('unhandledRejection', (reason) => console.error('[unhandled]', reason));

main().catch((error) => {
  console.error('فشل تشغيل البوت:', error);
  process.exit(1);
});
