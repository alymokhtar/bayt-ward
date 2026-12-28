import { requireAssistantAdmin } from "@/lib/assistant/access";
import { getAssistantConfig, isAssistantEnabled } from "@/lib/assistant/config";
import { AssistantPrivacyError, assertSafeConversation } from "@/lib/assistant/privacy";
import { AssistantRateLimitError, withAssistantLocalLimit } from "@/lib/assistant/rate-limit";
import { runAssistant } from "@/lib/assistant/service";
import { GroqRateLimitError } from "@/lib/assistant/groq-provider";
import type { AssistantFilters, AssistantMessage } from "@/lib/assistant/types";
import { isValidDateKey } from "@/lib/business-day";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const dateKey = z.string().refine(isValidDateKey);

const requestSchema = z.object({
  messages: z.array(
    z.object({
      role: z.enum(["user", "assistant"]),
      content: z.string().trim().min(1).max(8000),
    }).strict(),
  ).min(1).max(24),
  filters: z.object({
    from: dateKey.optional(),
    to: dateKey.optional(),
    channel: z.enum(["ALL", "POS", "ONLINE"]).default("ALL"),
  }).strict().default({ channel: "ALL" }),
}).strict();

const MAX_BODY_BYTES = 64 * 1024;
const MAX_CONVERSATION_CHARS = 32_000;

function jsonResponse(
  body: Record<string, unknown>,
  status = 200,
  headers: Record<string, string> = {},
) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

async function readLimitedBody(request: Request): Promise<string> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    throw new Error("REQUEST_TOO_LARGE");
  }

  if (!request.body) {
    throw new Error("INVALID_REQUEST_BODY");
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let body = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new Error("REQUEST_TOO_LARGE");
      }
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
  } finally {
    reader.releaseLock();
  }

  return body;
}

function hasCrossSiteOrigin(request: Request): boolean {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") return true;

  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin !== new URL(request.url).origin;
  } catch {
    return true;
  }
}

function getErrorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (message === "UNAUTHORIZED") {
    return jsonResponse({ error: "يجب تسجيل الدخول لاستخدام المساعد." }, 401);
  }
  if (message === "FORBIDDEN") {
    return jsonResponse({ error: "المساعد متاح لحسابات ADMIN فقط." }, 403);
  }
  if (message === "ASSISTANT_DISABLED") {
    return jsonResponse({ error: "المساعد معطل حاليًا." }, 503);
  }
  if (message === "ASSISTANT_NOT_CONFIGURED") {
    return jsonResponse({ error: "إعدادات المساعد غير مكتملة." }, 503);
  }
  if (message === "PERSONAL_DATA_NOT_ALLOWED") {
    return jsonResponse({
      error: "احذف أي بيانات شخصية أو سرية من السؤال، ثم أعد صياغته كسؤال مجمع.",
    }, 422);
  }
  if (message === "ASSISTANT_RATE_LIMITED") {
    return jsonResponse({ error: "الطلبات متزامنة أو متقاربة أكثر من الحد المحلي المؤقت." }, 429);
  }
  if (message === "REQUEST_TOO_LARGE") {
    return jsonResponse({ error: "حجم الطلب أكبر من الحد المسموح." }, 413);
  }
  if (message === "INVALID_ASSISTANT_CONVERSATION" || message === "INVALID_REQUEST_BODY") {
    return jsonResponse({ error: "صيغة المحادثة غير صالحة أو تجاوزت الحد." }, 400);
  }
  if (message === "INVALID_DATE_RANGE" || message === "INVALID_ASSISTANT_DATE_RANGE") {
    return jsonResponse({ error: "نطاق التاريخ غير صالح أو أطول من المسموح." }, 400);
  }
  if (message === "GROQ_RATE_LIMITED") {
    const rateLimitError = error instanceof GroqRateLimitError ? error : null;
    const category = rateLimitError?.category ?? "rate_limit";
    const retryAfterSeconds = rateLimitError?.retryAfterSeconds ?? null;
    const message = rateLimitError && !rateLimitError.classificationAvailable
      ? "أعاد Groq خطأ حدّ الاستخدام، لكن تعذر تحديد ما إذا كان حدًا مؤقتًا أم نفاد حصة. تحقق من Groq Console."
      : category === "quota_exceeded"
      ? "نفدت حصة Groq المتاحة حاليًا. تحقق من الحصة ووقت تجددها في Groq Console."
      : retryAfterSeconds !== null
        ? `وصل Groq إلى حد الطلبات المؤقت؛ حاول مجددًا بعد ${retryAfterSeconds} ثانية.`
        : "وصل Groq إلى حد الطلبات المؤقت؛ حاول مجددًا بعد قليل.";
    return jsonResponse(
      {
        error: message,
        code: category,
        classificationAvailable: rateLimitError?.classificationAvailable ?? false,
        ...(retryAfterSeconds !== null ? { retryAfterSeconds } : {}),
      },
      429,
      retryAfterSeconds !== null ? { "Retry-After": String(retryAfterSeconds) } : {},
    );
  }
  if (
    message === "GROQ_TIMEOUT" ||
    message === "GROQ_UNAVAILABLE" ||
    message === "GROQ_SEARCH_UNSUPPORTED"
  ) {
    return jsonResponse({ error: "تعذر إكمال طلب المساعد حاليًا؛ النظام الأساسي لم يتأثر." }, 503);
  }

  return jsonResponse({ error: "حدث خطأ أثناء تنفيذ طلب المساعد." }, 502);
}

export async function POST(request: Request) {
  let user;
  try {
    user = await requireAssistantAdmin();
  } catch (error) {
    return getErrorResponse(error);
  }

  if (hasCrossSiteOrigin(request)) {
    return jsonResponse({ error: "تم رفض الطلب." }, 403);
  }

  if (!isAssistantEnabled()) {
    return jsonResponse({ error: "المساعد معطل حاليًا." }, 503);
  }

  if (!getAssistantConfig().enabled) {
    return jsonResponse({ error: "إعدادات المساعد غير مكتملة أو غير مدعومة." }, 503);
  }

  try {
    const text = await readLimitedBody(request);
    let raw: unknown;
    try {
      raw = JSON.parse(text) as unknown;
    } catch {
      return jsonResponse({ error: "تعذر قراءة جسم الطلب." }, 400);
    }

    const parsed = requestSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonResponse({ error: "الرسالة أو سجل المحادثة غير صالح." }, 400);
    }

    const messages: AssistantMessage[] = parsed.data.messages;
    const filters: AssistantFilters = parsed.data.filters;
    if (messages[messages.length - 1]?.role !== "user") {
      return jsonResponse({ error: "يجب أن تنتهي المحادثة برسالة مستخدم." }, 400);
    }
    if (messages.reduce((total, item) => total + item.content.length, 0) > MAX_CONVERSATION_CHARS) {
      return jsonResponse({ error: "سياق المحادثة أطول من الحد المسموح." }, 413);
    }

    try {
      assertSafeConversation(messages);
    } catch (error) {
      if (error instanceof AssistantPrivacyError) {
        return getErrorResponse(error);
      }
      throw error;
    }

    const reply = await withAssistantLocalLimit(
      user.id,
      () => runAssistant(messages, filters),
    );
    return jsonResponse({ ...reply });
  } catch (error) {
    if (error instanceof AssistantRateLimitError) {
      return getErrorResponse(error);
    }
    if (error instanceof AssistantPrivacyError) {
      return getErrorResponse(error);
    }

    const errorCode = error instanceof Error ? error.message : "UNKNOWN";
    console.error("Assistant request failed", { code: errorCode });
    return getErrorResponse(error);
  }
}
