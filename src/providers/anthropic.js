/** مزوّد Anthropic — يدعم النص والصور وملفات PDF عبر structured outputs */
import Anthropic from '@anthropic-ai/sdk';
import { config } from './../config.js';
import { SCHEMA, systemPrompt, normalize, REFUSAL } from './../extraction.js';

let client;
const getClient = () => (client ??= new Anthropic({ apiKey: config.anthropic.key }));

const requestBase = () => ({
  model: config.anthropic.model,
  max_tokens: 2000,
  system: systemPrompt(),
  output_config: {
    effort: 'low',
    format: { type: 'json_schema', schema: SCHEMA },
  },
});

function parseResult(response, rawInput, source) {
  if (response.stop_reason === 'refusal') return REFUSAL;
  const text = response.content.find((b) => b.type === 'text')?.text;
  if (!text) throw new Error('لم يُرجع النموذج أي نص');
  return normalize(JSON.parse(text), rawInput, source);
}

export const capabilities = { text: true, image: true, pdf: true };

export async function extractFromText(text) {
  const response = await getClient().messages.create({
    ...requestBase(),
    messages: [
      { role: 'user', content: `استخرج العملية المالية من هذه الرسالة:\n\n${text}` },
    ],
  });
  return parseResult(response, text, 'text');
}

export async function extractFromImage(buffer, mediaType, caption) {
  const response = await getClient().messages.create({
    ...requestBase(),
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: normalizeMediaType(mediaType),
              data: buffer.toString('base64'),
            },
          },
          {
            type: 'text',
            text: caption
              ? `استخرج العملية المالية من هذه الصورة. ملاحظة من المستخدم: ${caption}`
              : 'استخرج العملية المالية من هذه الصورة (إيصال أو فاتورة أو إشعار بنكي).',
          },
        ],
      },
    ],
  });
  return parseResult(response, caption || '[صورة]', 'image');
}

export async function extractFromPdf(buffer, caption) {
  const response = await getClient().messages.create({
    ...requestBase(),
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'document',
            source: {
              type: 'base64',
              media_type: 'application/pdf',
              data: buffer.toString('base64'),
            },
          },
          {
            type: 'text',
            text: caption
              ? `استخرج العملية المالية من هذه الفاتورة. ملاحظة من المستخدم: ${caption}`
              : 'استخرج العملية المالية من هذه الفاتورة.',
          },
        ],
      },
    ],
  });
  return parseResult(response, caption || '[ملف PDF]', 'pdf');
}

function normalizeMediaType(mime = '') {
  const clean = mime.split(';')[0].trim().toLowerCase();
  return ['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(clean)
    ? clean
    : 'image/jpeg';
}
