import type { AssistantMessage } from "./types";

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE_PATTERN = /(?:\+?\d[\s().-]*){10,15}/;
const IDENTIFIER_PATTERN =
  /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|c[a-z0-9]{20,})\b/i;
const SENSITIVE_REQUEST_PATTERN =
  /(?:رقم\s*(?:الفاتورة|العميل|الهاتف|الصنف)|هاتف\s*العميل|بريد\s*العميل|اسم\s*العميل|اسم\s*الموظف|بيانات\s*(?:عميل|موظف|مورد)|كلمة\s*المرور|api[\s_-]*key|session[\s_-]*token|password|secret|invoice\s*(?:number|#)|customer\s*(?:name|phone|email)|employee\s*(?:name|salary)|sku|barcode|باركود|كود\s*المنتج|(?:العميل|الموظف|المورد)\s+(?:الذي|اللي|اسمه|رقمه|هاتفه|اشترى|اشترت))/i;
const PRIVATE_KEY_PATTERN =
  /^(?:id|(?:customer|employee|supplier|invoice|product|variant|user|coupon|order|sale|purchase|stock|loyalty|payment)(?:id|number|code)|customer(?:name|phone|email|address|id)|employee(?:name|salary|id)|supplier(?:name|phone|email|address|id)|invoice(?:number|id)|password|sessiontoken|apikey|sku|barcode)$/i;

function normalizeDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (digit) =>
    String(
      digit.charCodeAt(0) >= 0x06f0
        ? digit.charCodeAt(0) - 0x06f0
        : digit.charCodeAt(0) - 0x0660,
    ),
  );
}

export function containsPersonalOrSecretInput(value: string): boolean {
  const normalized = normalizeDigits(value);
  return (
    EMAIL_PATTERN.test(normalized) ||
    PHONE_PATTERN.test(normalized) ||
    IDENTIFIER_PATTERN.test(normalized) ||
    SENSITIVE_REQUEST_PATTERN.test(normalized)
  );
}

export function assertSafeConversation(messages: AssistantMessage[]): void {
  if (messages.some((message) => containsPersonalOrSecretInput(message.content))) {
    throw new AssistantPrivacyError();
  }
}

export class AssistantPrivacyError extends Error {
  constructor() {
    super("PERSONAL_DATA_NOT_ALLOWED");
    this.name = "AssistantPrivacyError";
  }
}

function isSensitiveKey(key: string): boolean {
  return PRIVATE_KEY_PATTERN.test(key.replace(/[_-]/g, ""));
}

function assertSafeValue(value: unknown, key = ""): void {
  if (isSensitiveKey(key)) {
    throw new AssistantPrivacyError();
  }

  if (typeof value === "string") {
    const normalized = normalizeDigits(value);
    if (
      EMAIL_PATTERN.test(normalized) ||
      PHONE_PATTERN.test(normalized) ||
      IDENTIFIER_PATTERN.test(normalized)
    ) {
      throw new AssistantPrivacyError();
    }
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((item) => assertSafeValue(item));
    return;
  }

  if (value && typeof value === "object") {
    for (const [nestedKey, nestedValue] of Object.entries(value)) {
      assertSafeValue(nestedValue, nestedKey);
    }
  }
}

export function assertSafeProviderPayload(payload: unknown): void {
  assertSafeValue(payload);
}

export function assertSafeGroqRequest(payload: unknown): void {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new AssistantPrivacyError();
  }
  const record = payload as Record<string, unknown>;
  const messages = record.messages;
  if (!Array.isArray(messages)) {
    throw new AssistantPrivacyError();
  }

  const privacyView = messages.map((message) => {
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      return message;
    }
    const messageRecord = message as Record<string, unknown>;
    if (messageRecord.role !== "assistant" || !Array.isArray(messageRecord.tool_calls)) {
      return message;
    }
    return {
      ...messageRecord,
      tool_calls: messageRecord.tool_calls.map((toolCall) => {
        if (!toolCall || typeof toolCall !== "object" || Array.isArray(toolCall)) {
          return toolCall;
        }
        const safeCall = { ...(toolCall as Record<string, unknown>) };
        delete safeCall.id;
        return safeCall;
      }),
    };
  });

  assertSafeProviderPayload({ ...record, messages: privacyView });
}

const RESEARCH_PRIVATE_CONTEXT =
  /(?:بيت\s*ورد|bayt\s*ward|متجري|متجرنا|مبيعات|أرباح|إيرادات|ايرادات|مخزون|فواتير|عملاؤنا|عملاء|تكلفة|سعرنا|بيانات\s*(?:المتجر|العمل)|عندي|عندنا|my\s+store|our\s+(?:sales|profit|inventory|customers))/i;
const RESEARCH_AMOUNT_PATTERN =
  /(?:[$€£]\s*\d|\d[\d,.]*\s*(?:جنيه|جنيهًا|جنيهات|دولار|دولارات|ريال|دينار|٪|%))/i;

export function prepareResearchQuery(question: string): string | null {
  const normalized = normalizeDigits(question);
  if (
    containsPersonalOrSecretInput(normalized) ||
    RESEARCH_PRIVATE_CONTEXT.test(normalized) ||
    RESEARCH_AMOUNT_PATTERN.test(normalized)
  ) {
    return null;
  }

  const query = question
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return query.length >= 4 ? query.slice(0, 1200) : null;
}

export function requiresResearch(question: string): boolean {
  return /(?:ابحث|بحث|الإنترنت|الانترنت|الويب|مصادر|أحدث|آخر|حالي|حديث|اليوم|هذا\s+الأسبوع|recent|latest|current|search|sources|online)/i.test(
    question,
  );
}

export function removeUnsupportedNumericSentences(answer: string): string {
  return answer
    .split(/(?<=[.!؟?])\s+|\n+/)
    .filter((sentence) => !/[\d\u0660-\u0669\u06f0-\u06f9]/.test(sentence))
    .join(" ")
    .trim();
}
