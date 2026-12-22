/**
 * مزوّد متوافق مع OpenAI Chat Completions — للنص فقط.
 *
 * كثير من الخوادم المتوافقة لا تدعم response_format ولا json_schema ولا الصور،
 * لذا نرسل model / messages / stream فقط، ونفرض JSON عبر التعليمات ثم نحلّل
 * الرد تحليلاً متسامحاً.
 */
import { config } from './../config.js';
import {
  systemPrompt, jsonInstructions, parseJsonLoose, normalize,
} from './../extraction.js';

const endpoint = () => `${config.openai.url}/v1/chat/completions`;

async function complete(userContent) {
  const res = await fetch(endpoint(), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${config.openai.key}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: config.openai.model,
      stream: false,
      messages: [
        { role: 'system', content: systemPrompt() + '\n' + jsonInstructions() },
        { role: 'user', content: userContent },
      ],
    }),
    signal: AbortSignal.timeout(config.openai.timeoutMs),
  });

  if (res.status === 429) {
    const error = new Error('تجاوزت حد الطلبات على خادم الذكاء الاصطناعي');
    error.retryable = true;
    throw error;
  }
  if (!res.ok) {
    throw new Error(`AI HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error('رد فارغ من خادم الذكاء الاصطناعي');
  return text;
}

export const capabilities = { text: true, image: false, pdf: false };

export async function extractFromText(text) {
  const raw = await complete(`استخرج العملية المالية من هذه الرسالة:\n\n${text}`);
  return normalize(parseJsonLoose(raw), text, 'text');
}

/**
 * بعض الخوادم تُسقط أجزاء الصور قبل وصولها للنموذج، فالمحاولة هنا قد تُنتج
 * هلوسة لا قراءة. نفشل صراحةً بدل إرجاع بيانات مختلقة.
 */
export async function extractFromImage() {
  const error = new Error('المزوّد المتوافق مع OpenAI لا يقرأ الصور');
  error.unsupported = true;
  throw error;
}

export async function extractFromPdf() {
  const error = new Error('المزوّد المتوافق مع OpenAI لا يقرأ ملفات PDF');
  error.unsupported = true;
  throw error;
}
