export type AssistantIntent = "store_data" | "web_research" | "general";

export const INTERNAL_NAME_GUARDRAIL =
  "لا تذكر أسماء ملفات أو مسارات أو دوال داخلية للمشروع في الرد، ولا تذكر prisma/schema.prisma أو أسماء أدوات أو دوال تنفيذية.";

export function buildIntentSystemPrompt(intent: AssistantIntent): string {
  if (intent === "general") {
    return "أنت مساعد بيت ورد الذكي، تتحدث بالعربية الواضحة وتساعد في الكتابة والترجمة والتلخيص والاستشارات العامة.\nهوية بيت ورد عامة فقط؛ لا تمتلك بيانات متجر أو أرقام مبيعات أو مخزون ولا تذكرها.\nلا تستخدم أدوات داخلية ولا تذكر أسماء ملفات أو دوال أو مخططات مشروع.";
  }
  if (intent === "web_research") {
    return "أنت مساعد بحث خارجي لبيت ورد.\nأجب اعتماداً على مقتطفات وروابط البحث المرفقة فقط، ولا تفترض علامات تجارية أو حقائق غير موجودة في المصادر.\nلا تستخدم أدوات قاعدة بيانات المتجر ولا تذكر أسماء ملفات أو دوال أو مخططات داخلية.";
  }
  return INTERNAL_NAME_GUARDRAIL;
}

const EXPLICIT_WEB_PATTERN =
  /(?:ابحث|تبحث|بحث|البحث)\s+(?:في|على)\s+(?:ال)?(?:إنترنت|انترنت|ويب)|بحث\s+خارجي|(?:search\s+(?:(?:on|in)\s+)?(?:the\s+)?(?:internet|web)|web\s+search|external\s+search)/iu;
const WEB_TOPIC_PATTERN =
  /منافس(?:ين|ة|ات)?|أسعار\s+(?:السوق|المنافسين)|اتجاهات\s+(?:السوق|التسويق)|سوق\s+(?:ال|موضة|أزياء)|market\s+(?:trends|prices|competitors)/iu;
const STORE_DATA_PATTERN =
  /مبيعات|مبيعاتنا|مبيعاتي|المخزون|حد\s+إعادة\s+الطلب|إعادة\s+الطلب|المرتجعات|مرتجعات|مقارنة\s+شهرية|مقارنة\s+الشهور|أرباح|إيرادات|مشتريات|التكاليف|الأصناف\s+الأقل|منتجات\s+أقل|مصروفات|مبيعات\s+اليوم|مبيعات\s+الشهر|sales|inventory|reorder|returns|profit|revenue|purchase/iu;
const INVENTORY_INSIGHTS_PATTERN =
  /(?:حركة\s+(?:الألوان|المقاسات|المتغيرات)|الألوان\s+(?:الأسرع|الأبطأ|الراكدة)|الأصناف\s+(?:الراكدة|الأسرع\s+حركة|الأبطأ)|سرعة\s+(?:دوران|حركة)\s+(?:المخزون|الأصناف)|أيام\s+التغطية|تغطية\s+المخزون|fast[-\s]?moving|slow[-\s]?moving|stock\s+coverage)/iu;
const STORE_VARIANT_CONTEXT_PATTERN =
  /(?:الطرح|الطرحات|المتجر|بيت\s*ورد|المخزون)/iu;
const STORE_VARIANT_DETAIL_PATTERN =
  /(?:الأكثر\s+مبيعاً|الأكثر\s+مبيعًا|الأقل\s+مبيعاً|الأقل\s+مبيعًا|مقاسات|ألوان|لون|أسرع|أبطأ|راكدة|30\s*يوم)/iu;

export function requiresStoreVariantInsights(question: string): boolean {
  const normalized = question.normalize("NFC").replace(/\s+/g, " ").trim();
  return (
    requiresInventoryInsights(normalized) ||
    (
      STORE_VARIANT_CONTEXT_PATTERN.test(normalized) &&
      STORE_VARIANT_DETAIL_PATTERN.test(normalized)
    )
  );
}

export function requiresInventoryInsights(question: string): boolean {
  return INVENTORY_INSIGHTS_PATTERN.test(
    question.normalize("NFC").replace(/\s+/g, " ").trim(),
  );
}

export function routeAssistantIntent(question: string): AssistantIntent {
  const normalized = question.normalize("NFC").replace(/\s+/g, " ").trim();
  if (EXPLICIT_WEB_PATTERN.test(normalized) || WEB_TOPIC_PATTERN.test(normalized)) {
    return "web_research";
  }
  if (STORE_DATA_PATTERN.test(normalized) || requiresStoreVariantInsights(normalized)) {
    return "store_data";
  }
  return "general";
}
