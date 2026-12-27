import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { requireAssistantAdmin } from "@/lib/assistant/access";
import { getAssistantConfig } from "@/lib/assistant/config";
import { notFound, redirect } from "next/navigation";
import { AssistantClient } from "@/components/assistant/AssistantClient";
import { Bot, ShieldCheck } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function AssistantPage() {
  try {
    await requireAssistantAdmin();
  } catch (error) {
    if (error instanceof Error && error.message === "UNAUTHORIZED") {
      redirect("/login?from=%2Fassistant");
    }
    if (error instanceof Error && error.message === "FORBIDDEN") {
      notFound();
    }
    throw error;
  }

  const config = getAssistantConfig();
  const enabled = config.enabled;
  const status = !enabled
    ? config.reason === "disabled"
      ? "المساعد متوقف افتراضيًا. يلزم تفعيله وإعداد Groq من بيئة الخادم."
      : config.reason === "unsupported_model"
        ? "معرّف نموذج Groq غير مدعوم لهذا التكامل."
        : "إعدادات Groq غير مكتملة؛ لم يتم إرسال أي طلب."
    : null;

  return (
    <div className="mx-auto max-w-5xl space-y-5" dir="rtl">
      <header className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gold/10">
          <Bot className="h-6 w-6 text-gold" aria-hidden="true" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-brown">المساعد الإداري والتجاري</h1>
          <p className="mt-1 text-sm text-muted">تحليل للقراءة فقط؛ لا ينفذ معاملات أو تعديلات.</p>
        </div>
      </header>

      <Card className="border-gold/20">
        <CardContent className="flex items-start gap-2 p-4 text-sm">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
          <p>
            لا تُدخل أسماء أو أرقام هواتف أو بريدًا إلكترونيًا أو أرقام فواتير. لا تُحفظ المحادثة
            في قاعدة البيانات. أرقام النظام تظهر كبطاقات من الخادم، والتحليل والتوقعات غير مؤكدة.
          </p>
        </CardContent>
      </Card>

      {status ? (
        <Card>
          <CardHeader>
            <CardTitle>المساعد غير متاح</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted">{status}</CardContent>
        </Card>
      ) : (
        <AssistantClient />
      )}
    </div>
  );
}
