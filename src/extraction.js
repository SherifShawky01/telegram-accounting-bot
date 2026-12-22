import { config, CATEGORIES, KINDS } from './config.js';
import { todayISO, nowLabel } from './dates.js';

/** مخطط JSON المشترك — يُستخدم كـ structured output مع Anthropic وكوصف نصي مع المزوّدات الأخرى */
export const SCHEMA = {
  type: 'object',
  properties: {
    is_transaction: {
      type: 'boolean',
      description: 'هل يحتوي المُدخل على عملية مالية حقيقية قابلة للتسجيل؟',
    },
    amount: { type: 'number', description: 'المبلغ كرقم موجب' },
    currency: { type: 'string', description: 'رمز العملة ISO مثل SAR أو AED أو USD' },
    party: { type: 'string', description: 'اسم المتجر أو الشخص أو الجهة، أو نص فارغ' },
    occurred_at: { type: 'string', description: 'تاريخ العملية بصيغة YYYY-MM-DD' },
    kind: { type: 'string', enum: Object.keys(KINDS) },
    direction: { type: 'string', enum: ['income', 'expense'] },
    category: { type: 'string', enum: CATEGORIES },
    note: { type: 'string', description: 'ملاحظة قصيرة أو تفاصيل إضافية' },
    confidence: { type: 'number', description: 'درجة الثقة من 0 إلى 1' },
    missing: {
      type: 'array',
      items: { type: 'string' },
      description: 'الحقول التي لم تُذكر صراحة وتم تخمينها',
    },
    reason: {
      type: 'string',
      description: 'عند is_transaction=false: سبب التعذّر بالعربية موجّه للمستخدم',
    },
  },
  required: [
    'is_transaction', 'amount', 'currency', 'party', 'occurred_at',
    'kind', 'direction', 'category', 'note', 'confidence', 'missing', 'reason',
  ],
  additionalProperties: false,
};

export function systemPrompt() {
  return `أنت محرك استخراج بيانات مالية لبوت محاسبي شخصي عربي.

مهمتك: تحويل أي مُدخل (رسالة نصية، إشعار بنكي، إيصال، فاتورة) إلى عملية مالية منظمة.

قواعد ثابتة:
- تاريخ اليوم هو ${todayISO()} (${nowLabel()}). "اليوم" = هذا التاريخ، "أمس" = اليوم السابق له، "الأسبوع الماضي" = قدّر تاريخاً معقولاً داخل ذلك الأسبوع.
- إذا لم يُذكر التاريخ إطلاقاً، استخدم تاريخ اليوم وأضف "occurred_at" إلى قائمة missing.
- العملة الافتراضية عند عدم ذكرها: ${config.currency}. "ريال" = SAR، "درهم" = AED، "دينار" = KWD أو BHD حسب السياق، "جنيه" = EGP، "دولار" = USD.
- amount دائماً رقم موجب. اتجاه العملية يُحدَّد بـ direction وليس بإشارة المبلغ.
- direction = "expense" للدفع والشراء والحوالة الصادرة والسحب والفواتير. direction = "income" للراتب والاستلام والحوالة الواردة والاسترجاع والإيداع.
- kind: payment (دفع/شراء)، transfer (حوالة صادرة)، receive (حوالة واردة)، income (دخل/راتب)، refund (استرجاع)، withdrawal (سحب نقدي)، deposit (إيداع).
- category يجب أن تكون واحدة من القائمة المسموحة حرفياً. اختر "أخرى" فقط عند تعذّر التصنيف.
- في الإيصالات والفواتير: خذ الإجمالي النهائي (وليس المجموع الفرعي أو الضريبة)، واسم المتجر، والتاريخ المطبوع.
- في الإشعارات البنكية: الجهة هي اسم المستفيد أو المرسل، والتاريخ هو تاريخ العملية المذكور.
- إذا لم يكن المُدخل عملية مالية (سؤال، تحية، نص غير مالي)، اضبط is_transaction=false واشرح السبب بالعربية في reason، واملأ باقي الحقول بقيم افتراضية.
- confidence أقل من 0.6 عندما تخمّن المبلغ أو الجهة.
- لا تخترع اسم متجر غير موجود؛ اترك party نصاً فارغاً بدلاً من التخمين.

الفئات المسموحة: ${CATEGORIES.join(' | ')}`;
}

/** تعليمات إضافية للمزوّدات التي لا تدعم structured outputs */
export function jsonInstructions() {
  return `
أعد الإجابة على هيئة كائن JSON واحد فقط — بلا أي نص قبله أو بعده، وبلا علامات \`\`\`.

المفاتيح المطلوبة كلها إلزامية:
{
  "is_transaction": true أو false,
  "amount": رقم موجب,
  "currency": "SAR",
  "party": "اسم الجهة أو نص فارغ",
  "occurred_at": "YYYY-MM-DD",
  "kind": "${Object.keys(KINDS).join('" أو "')}",
  "direction": "expense" أو "income",
  "category": "واحدة من الفئات المسموحة حرفياً",
  "note": "ملاحظة أو نص فارغ",
  "confidence": رقم بين 0 و 1,
  "missing": ["أسماء الحقول المخمّنة"],
  "reason": "سبب التعذّر بالعربية أو نص فارغ"
}`;
}

/**
 * يستخرج كائن JSON من ردّ نصي قد يحتوي على أسوار كود أو شرح إضافي.
 * لازم للمزوّدات التي لا تضمن مخرجاً منظماً.
 */
export function parseJsonLoose(text) {
  if (!text) throw new Error('رد فارغ من النموذج');

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [];
  if (fenced) candidates.push(fenced[1]);
  candidates.push(text);

  for (const candidate of candidates) {
    const trimmed = candidate.trim();
    try {
      return JSON.parse(trimmed);
    } catch { /* جرّب استخراج أول كائن متوازن */ }

    const start = trimmed.indexOf('{');
    if (start === -1) continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '"') { inString = !inString; continue; }
      if (inString) continue;
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(trimmed.slice(start, i + 1));
          } catch { break; }
        }
      }
    }
  }
  throw new Error('تعذّر استخراج JSON من رد النموذج');
}

/** يضبط قيم النموذج على القيم المسموحة قبل عرضها للمستخدم */
export function normalize(data, rawInput, source) {
  if (!data?.is_transaction) {
    return {
      is_transaction: false,
      reason: data?.reason || 'لم أجد عملية مالية في هذا المُدخل.',
    };
  }
  return {
    is_transaction: true,
    amount: Math.abs(Number(data.amount)) || 0,
    currency: String(data.currency || config.currency).toUpperCase().slice(0, 5),
    party: String(data.party ?? '').trim() || null,
    note: String(data.note ?? '').trim() || null,
    occurred_at: /^\d{4}-\d{2}-\d{2}$/.test(data.occurred_at) ? data.occurred_at : todayISO(),
    category: CATEGORIES.includes(data.category) ? data.category : 'أخرى',
    kind: KINDS[data.kind] ? data.kind : 'payment',
    direction: data.direction === 'income' ? 'income' : 'expense',
    confidence: Number.isFinite(Number(data.confidence)) ? Number(data.confidence) : 0.7,
    missing: Array.isArray(data.missing) ? data.missing : [],
    source,
    raw_input: rawInput?.slice(0, 2000) ?? null,
  };
}

export const REFUSAL = {
  is_transaction: false,
  reason: 'تعذّر تحليل هذا المُدخل. جرّب صياغة مختلفة أو صورة أوضح.',
};
