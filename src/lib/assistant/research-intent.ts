const EXPLICIT_WEB_SEARCH_PATTERN =
  /(?:^|[\s،؛,.!?])(?:ابحث|تبحث|بحث|البحث)\s+(?:لي\s+)?(?:في|على)\s+(?:ال)?(?:إنترنت|انترنت|ويب)|(?:^|[\s،؛,.!?])(?:بحث|البحث)\s+خارجي(?:ا)?|(?:^|[\s،؛,.!?])(?:search\s+(?:(?:on|in)\s+)?(?:the\s+)?(?:internet|web)|web\s+search|external\s+search)/giu;

const NEGATED_ARABIC_SEARCH_PREFIX =
  /(?:^|\s)(?:لا|لم|لن|دون|بدون)\s*(?:(?:أريد|اريد|أرغب|ارغب)(?:ك)?\s*)?(?:(?:أن|ان)\s*)?(?:(?:ابحث|تبحث|بحث|البحث|تستخدم|تقم\s+ب(?:ال)?بحث)\s*)?$/iu;
const NEGATED_ENGLISH_SEARCH_PREFIX =
  /(?:^|\s)(?:don't|do not|never|without|no)\s*(?:please\s*)?(?:search\s*)?$/i;

export function explicitlyRequestsWebSearch(question: string): boolean {
  const normalized = question.normalize("NFC").replace(/\s+/g, " ").trim();
  for (const match of normalized.matchAll(EXPLICIT_WEB_SEARCH_PATTERN)) {
    const previousClause = normalized
      .slice(0, match.index)
      .split(/[.!؟?\n،؛]/)
      .pop()
      ?.trim() ?? "";
    if (
      NEGATED_ARABIC_SEARCH_PREFIX.test(previousClause) ||
      NEGATED_ENGLISH_SEARCH_PREFIX.test(previousClause)
    ) {
      continue;
    }
    return true;
  }
  return false;
}
