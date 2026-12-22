/**
 * واجهة موحّدة للاستخراج تخفي اختلاف المزوّدات.
 *
 * النص يمر عبر المزوّد المضبوط في AI_PROVIDER.
 * الصور وملفات PDF تحتاج نموذجاً بصرياً، وهو متاح عبر Anthropic فقط —
 * فإن لم يوجد مفتاح Anthropic نرفض المُدخل صراحةً بدل تخمين محتواه.
 */
import { config } from './config.js';
import * as openai from './providers/openai.js';
import * as anthropic from './providers/anthropic.js';

const textProvider = config.provider === 'anthropic' ? anthropic : openai;
const visionProvider = config.visionEnabled ? anthropic : null;

export const providerName = config.provider === 'anthropic'
  ? `Anthropic ${config.anthropic.model}`
  : `OpenAI-compatible ${config.openai.model}`;

export const visionProviderName = visionProvider
  ? `Anthropic ${config.anthropic.model}`
  : null;

export const capabilities = {
  text: true,
  image: Boolean(visionProvider),
  pdf: Boolean(visionProvider),
};

export const extractFromText = (text) => textProvider.extractFromText(text);

export function extractFromImage(buffer, mediaType, caption) {
  if (!visionProvider) throw unsupported('الصور');
  return visionProvider.extractFromImage(buffer, mediaType, caption);
}

export function extractFromPdf(buffer, caption) {
  if (!visionProvider) throw unsupported('ملفات PDF');
  return visionProvider.extractFromPdf(buffer, caption);
}

function unsupported(what) {
  const error = new Error(`لا يوجد مزوّد بصري لقراءة ${what}`);
  error.unsupported = true;
  return error;
}
