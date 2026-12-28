import assert from "node:assert/strict";
import test from "node:test";
import {
  ASSISTANT_PROJECT_CONTEXT,
  ASSISTANT_SYSTEM_PROMPT,
} from "./prompt";

test("assistant prompt supplies sourced project facts with deployment caveats", () => {
  assert.match(ASSISTANT_PROJECT_CONTEXT, /Next\.js 16\.2\.9/);
  assert.match(ASSISTANT_PROJECT_CONTEXT, /Prisma 6\.x/);
  assert.match(ASSISTANT_PROJECT_CONTEXT, /PostgreSQL/);
  assert.match(ASSISTANT_PROJECT_CONTEXT, /Neon/);
  assert.match(ASSISTANT_PROJECT_CONTEXT, /Cloudinary/);
  assert.match(ASSISTANT_PROJECT_CONTEXT, /Vercel/);
  assert.match(ASSISTANT_PROJECT_CONTEXT, /ADMIN/);
  assert.match(ASSISTANT_PROJECT_CONTEXT, /لا يثبت مزود قاعدة بيانات بيئة التشغيل الحالية/);
  assert.match(ASSISTANT_PROJECT_CONTEXT, /إعداد النشر الفعلي غير متحقق منه/);
  assert.match(ASSISTANT_PROJECT_CONTEXT, /لا تدّع أنك فتشت ملفات المشروع/);
});

test("assistant prompt requests concise Markdown and forbids raw HTML", () => {
  assert.match(ASSISTANT_SYSTEM_PROMPT, /ملخص مباشر/);
  assert.match(ASSISTANT_SYSTEM_PROMPT, /###/);
  assert.match(ASSISTANT_SYSTEM_PROMPT, /جدول Markdown صالحًا فقط عند مقارنة/);
  assert.match(ASSISTANT_SYSTEM_PROMPT, /لا تستخدم HTML خامًا/);
  assert.match(ASSISTANT_SYSTEM_PROMPT, /لا تكتب رموز \| كفواصل أعمدة داخل فقرة عادية/);
});
