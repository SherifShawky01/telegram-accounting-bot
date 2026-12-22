import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const envPath = resolve(process.cwd(), '.env');
if (existsSync(envPath)) process.loadEnvFile(envPath);

function required(name, why) {
  const value = process.env[name];
  if (!value) {
    console.error(`متغير البيئة ${name} غير موجود${why ? ` (${why})` : ''}.`);
    console.error('انسخ .env.example إلى .env وعبّئه.');
    process.exit(1);
  }
  return value;
}

const provider = (process.env.AI_PROVIDER || 'anthropic').toLowerCase();
if (!['anthropic', 'openai'].includes(provider)) {
  console.error(`AI_PROVIDER غير مدعوم: ${provider}. القيم المتاحة: anthropic | openai`);
  process.exit(1);
}

// مفتاح Anthropic اختياري مع مزوّد openai، لكنه الوحيد القادر على قراءة الصور.
const anthropicKey = process.env.ANTHROPIC_API_KEY || '';

export const config = {
  telegramToken: required('TELEGRAM_BOT_TOKEN'),

  provider,

  // أي خادم متوافق مع OpenAI Chat Completions
  openai: {
    url: (process.env.OPENAI_BASE_URL || 'https://api.openai.com').replace(/\/+$/, ''),
    key: provider === 'openai'
      ? required('OPENAI_API_KEY', 'مطلوب لأن AI_PROVIDER=openai')
      : process.env.OPENAI_API_KEY || '',
    model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    timeoutMs: Number(process.env.OPENAI_TIMEOUT_MS || 180_000),
  },

  anthropic: {
    key: provider === 'anthropic'
      ? required('ANTHROPIC_API_KEY', 'مطلوب لأن AI_PROVIDER=anthropic')
      : anthropicKey,
    model: process.env.MODEL || 'claude-opus-5',
  },

  /** الصور والفواتير تحتاج نموذجاً بصرياً — متاح فقط عبر Anthropic */
  visionEnabled: Boolean(anthropicKey),

  currency: process.env.DEFAULT_CURRENCY || 'SAR',
  timezone: process.env.TIMEZONE || 'Asia/Riyadh',
  dbPath: process.env.DB_PATH || './data/accountant.db',
  allowedUserIds: (process.env.ALLOWED_USER_IDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number),
};

export const CATEGORIES = [
  'مطاعم ومقاهي',
  'بقالة وسوبرماركت',
  'مشتريات وتسوق',
  'مواصلات ووقود',
  'فواتير واشتراكات',
  'صحة وأدوية',
  'تعليم',
  'ترفيه وسفر',
  'سكن وإيجار',
  'تحويلات',
  'رواتب ودخل',
  'رسوم بنكية',
  'أخرى',
];

// نوع العملية كما يعرضه البوت
export const KINDS = {
  payment: 'عملية دفع',
  transfer: 'حوالة صادرة',
  receive: 'حوالة واردة',
  income: 'دخل',
  refund: 'استرجاع',
  withdrawal: 'سحب نقدي',
  deposit: 'إيداع',
};
