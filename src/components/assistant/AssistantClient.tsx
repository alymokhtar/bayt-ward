"use client";

import { useState, type FormEvent } from "react";
import { Bot, ExternalLink, RotateCcw, Send, UserRound } from "lucide-react";
import Button from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { AssistantMarkdown } from "@/components/assistant/AssistantMarkdown";
import type { AssistantFact, AssistantSource, AssistantTable } from "@/lib/assistant/types";

interface DisplayMessage {
  role: "user" | "assistant";
  content: string;
  facts?: AssistantFact[];
  tables?: AssistantTable[];
  warnings?: string[];
  sources?: AssistantSource[];
  provider?: string;
  researchPerformed?: boolean;
}

const EXAMPLES = [
  "قارن المبيعات بين الشهر الحالي والشهر الماضي",
  "ما المنتجات الأقل من حد إعادة الطلب؟",
  "ما أثر خفض سعر منتج بنسبة 10% مع ثبات الكمية؟",
  "ما أحدث اتجاهات تسويق الأزياء النسائية؟",
];

function formatValue(value: AssistantFact["value"], unit?: string): string {
  if (value === null) return "غير متاح";
  if (typeof value === "number") {
    const formatted = new Intl.NumberFormat("ar-EG-u-nu-latn", {
      maximumFractionDigits: 2,
    }).format(value);
    return unit ? `${formatted} ${unit}` : formatted;
  }
  return value;
}

function Facts({ facts }: { facts: AssistantFact[] }) {
  if (!facts.length) return null;
  const qualityLabels = {
    system: "معلومة من النظام",
    estimate: "تقدير",
    unreliable: "غير موثوق",
  } as const;
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {facts.map((item, index) => (
        <div
          key={`${item.id}-${item.period ?? ""}-${index}`}
          className="rounded-lg border border-border bg-background/70 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted">{item.label}</p>
            <span className={`rounded-full px-2 py-1 text-[10px] ${
              item.quality === "estimate"
                ? "bg-blue-50 text-blue-800"
                : item.quality === "unreliable"
                  ? "bg-amber-50 text-amber-900"
                  : "bg-emerald-50 text-emerald-800"
            }`}>
              {qualityLabels[item.quality ?? "system"]}
            </span>
          </div>
          <p className="mt-1 break-words text-base font-semibold text-brown">
            {formatValue(item.value, item.unit)}
          </p>
          <p className="mt-1 text-[11px] leading-5 text-muted">
            المصدر: {item.source}
            {item.period ? ` · الفترة: ${item.period}` : ""}
          </p>
        </div>
      ))}
    </div>
  );
}

function Sources({ sources }: { sources: AssistantSource[] }) {
  if (!sources.length) return null;
  return (
    <div className="space-y-1">
      <p className="text-xs font-semibold text-brown">مصادر البحث الخارجي</p>
      <ul className="space-y-1">
        {sources.map((source) => (
          <li key={source.url}>
            <a
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex max-w-full items-center gap-1 break-all text-xs text-gold underline"
            >
              <span>{source.title}</span>
              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Tables({ tables }: { tables: AssistantTable[] }) {
  if (!tables.length) return null;
  const labels: Record<string, string> = {
    product: "المنتج",
    category: "الفئة",
    size: "المقاس",
    color: "اللون",
    available: "المتاح",
    reorderAt: "حد التنبيه",
    quantity: "الكمية",
    revenue: "الإيراد",
    grossProfit: "الربح الإجمالي قبل المصروفات",
    profitQuality: "جودة الربح",
  };

  return (
    <div className="space-y-3">
      {tables.map((table, tableIndex) => {
        const columns = [...new Set(table.rows.flatMap((row) => Object.keys(row)))];
        if (!columns.length) return null;
        return (
          <div key={`${table.title}-${tableIndex}`} className="overflow-x-auto rounded-lg border border-border">
            <p className="border-b border-border bg-background/70 px-3 py-2 text-xs font-semibold text-brown">
              {table.title}
            </p>
            <table className="min-w-full text-right text-xs">
              <thead className="bg-background/50 text-muted">
                <tr>
                  {columns.map((column) => (
                    <th key={column} className="px-3 py-2 font-medium">
                      {labels[column] || column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, rowIndex) => (
                  <tr key={rowIndex} className="border-t border-border">
                    {columns.map((column) => (
                      <td key={column} className="px-3 py-2 text-brown">
                        {column === "profitQuality"
                          ? row[column] === "unreliable"
                            ? "تكلفة غير موثوقة"
                            : "من النظام"
                          : formatValue(row[column] ?? null)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

export function AssistantClient() {
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [channel, setChannel] = useState("ALL");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || busy) return;

    const nextMessages: DisplayMessage[] = [
      ...messages,
      { role: "user", content: trimmed },
    ];
    setMessages(nextMessages);
    setQuestion("");
    setError("");
    setBusy(true);

    try {
      const outboundMessages = [
        ...messages.map(({ role, content }) => ({ role, content })),
        { role: "user" as const, content: trimmed },
      ];
      const response = await fetch("/api/assistant/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: outboundMessages,
          filters: {
            ...(from ? { from } : {}),
            ...(to ? { to } : {}),
            channel,
          },
        }),
        cache: "no-store",
      });
      const result = await response.json() as {
        error?: string;
        code?: "rate_limit" | "quota_exceeded";
        classificationAvailable?: boolean;
        retryAfterSeconds?: number;
        answer?: string;
        facts?: AssistantFact[];
        tables?: AssistantTable[];
        warnings?: string[];
        sources?: AssistantSource[];
        provider?: string;
        researchPerformed?: boolean;
      };

      if (!response.ok) {
        if (response.status === 422) {
          setMessages((current) => current.slice(0, -1));
        }
        if (response.status === 429 && result.classificationAvailable === false) {
          setError(result.error || "أعاد Groq خطأ حدّ الاستخدام؛ تحقق من Groq Console.");
        } else if (response.status === 429 && result.code === "quota_exceeded") {
          const retryMessage = Number.isFinite(result.retryAfterSeconds)
            ? ` يمكن إعادة المحاولة بعد ${result.retryAfterSeconds} ثانية.`
            : "";
          setError(`نفدت حصة Groq اليومية أو المؤقتة المتاحة حاليًا.${retryMessage} تحقق من Groq Console لمعرفة موعد تجددها.`);
        } else if (response.status === 429 && result.code === "rate_limit") {
          setError(Number.isFinite(result.retryAfterSeconds)
            ? `تجاوز المساعد حد الطلبات المؤقت؛ انتظر ${result.retryAfterSeconds} ثانية ثم أعد المحاولة.`
            : "تجاوز المساعد حد الطلبات المؤقت؛ انتظر قليلًا ثم أعد المحاولة.");
        } else {
          setError(result.error || "تعذر إرسال السؤال.");
        }
        return;
      }

      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          content: result.answer || "لم يصل رد قابل للعرض.",
          facts: result.facts ?? [],
          tables: result.tables ?? [],
          warnings: result.warnings ?? [],
          sources: result.sources ?? [],
          provider: result.provider,
          researchPerformed: result.researchPerformed,
        },
      ]);
    } catch {
      setError("تعذر الاتصال بالمساعد. تحقق من اتصالك وحاول لاحقًا.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-3">
          <label className="space-y-1 text-xs text-muted">
            <span>من تاريخ</span>
            <input
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-card px-3 text-sm text-brown"
            />
          </label>
          <label className="space-y-1 text-xs text-muted">
            <span>إلى تاريخ</span>
            <input
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-card px-3 text-sm text-brown"
            />
          </label>
          <label className="space-y-1 text-xs text-muted">
            <span>قناة البيع</span>
            <select
              value={channel}
              onChange={(event) => setChannel(event.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-card px-3 text-sm text-brown"
            >
              <option value="ALL">كل القنوات</option>
              <option value="POS">نقطة البيع</option>
              <option value="ONLINE">أونلاين</option>
            </select>
          </label>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>المحادثة</CardTitle>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setMessages([]);
              setError("");
            }}
            disabled={busy || messages.length === 0}
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            محادثة جديدة
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {messages.length === 0 ? (
            <div className="space-y-3 rounded-xl bg-background/70 p-4">
              <p className="text-sm text-muted">ابدأ بسؤال تجاري أو إداري، أو اختر مثالًا:</p>
              <div className="flex flex-wrap gap-2">
                {EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => setQuestion(example)}
                    className="rounded-full border border-border px-3 py-2 text-right text-xs text-brown transition hover:border-gold hover:bg-gold/5"
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-h-[55vh] space-y-4 overflow-y-auto p-1" aria-live="polite">
              {messages.map((message, index) => (
                <article
                  key={`${message.role}-${index}`}
                  className={`space-y-3 rounded-xl p-4 ${
                    message.role === "user" ? "bg-gold/10" : "border border-border bg-card"
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-brown">
                    {message.role === "user" ? (
                      <UserRound className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Bot className="h-4 w-4 text-gold" aria-hidden="true" />
                    )}
                    <span>{message.role === "user" ? "أنت" : "مساعد بيت ورد"}</span>
                    {message.provider && (
                      <span className="rounded-full bg-gold/10 px-2 py-1 text-[10px]">
                        {message.provider === "gemini"
                          ? "Gemini"
                          : message.provider === "groq"
                            ? "Groq"
                            : message.provider}
                        {message.researchPerformed ? " · بحث ويب" : ""}
                      </span>
                    )}
                  </div>
                  {message.role === "assistant" ? (
                    <AssistantMarkdown content={message.content} />
                  ) : (
                    <p dir="rtl" className="whitespace-pre-wrap break-words text-sm leading-7 text-brown">
                      {message.content}
                    </p>
                  )}
                  {message.facts && <Facts facts={message.facts} />}
                  {message.tables && <Tables tables={message.tables} />}
                  {!!message.warnings?.length && (
                    <ul className="space-y-1 rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-900">
                      {message.warnings.map((warning, warningIndex) => (
                        <li key={warningIndex}>تنبيه: {warning}</li>
                      ))}
                    </ul>
                  )}
                  {message.sources && <Sources sources={message.sources} />}
                </article>
              ))}
              {busy && (
                <div className="flex items-center gap-2 text-sm text-muted" role="status">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-gold border-t-transparent" />
                  جارٍ تحليل السؤال...
                </div>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
              {error}
            </p>
          )}

          <form onSubmit={submit} className="space-y-2 border-t border-border pt-4">
            <label htmlFor="assistant-question" className="text-sm font-medium text-brown">
              سؤالك
            </label>
            <textarea
              id="assistant-question"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              rows={3}
              maxLength={8000}
              placeholder="اكتب سؤالك هنا..."
              className="w-full resize-y rounded-xl border border-border bg-card p-3 text-sm text-brown outline-none transition focus:border-gold focus:ring-2 focus:ring-gold/20"
              disabled={busy}
            />
            <div className="flex items-center justify-between gap-3">
              <p className="text-[11px] text-muted">
                لا تُدخل بيانات أشخاص أو أرقام فواتير. فحص النصوص لا يضمن اكتشاف كل الأسماء. المحادثة مؤقتة في هذه الصفحة.
              </p>
              <Button type="submit" loading={busy} disabled={!question.trim()}>
                <Send className="h-4 w-4" aria-hidden="true" />
                إرسال
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
