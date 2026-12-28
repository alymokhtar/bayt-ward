import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

export function safeAssistantMarkdownUrl(rawUrl: string): string | undefined {
  const url = rawUrl.trim();
  if (!url || /[\u0000-\u001f\u007f\\]/.test(url) || url.startsWith("//")) {
    return undefined;
  }

  if (/^[a-z][a-z\d+.-]*:/i.test(url)) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" || parsed.protocol === "http:"
        ? parsed.href
        : undefined;
    } catch {
      return undefined;
    }
  }

  return url;
}

const components: Components = {
  h1: ({ children }) => (
    <h2 className="text-xl font-bold leading-8 text-brown">{children}</h2>
  ),
  h2: ({ children }) => (
    <h3 className="text-lg font-bold leading-8 text-brown">{children}</h3>
  ),
  h3: ({ children }) => (
    <h4 className="text-base font-semibold leading-7 text-brown">{children}</h4>
  ),
  p: ({ children }) => <p className="leading-7">{children}</p>,
  ul: ({ children }) => (
    <ul className="list-disc space-y-1 ps-6 leading-7">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="list-decimal space-y-1 ps-6 leading-7">{children}</ol>
  ),
  li: ({ children }) => <li className="ps-1">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="border-e-2 border-gold pe-4 text-muted">
      {children}
    </blockquote>
  ),
  table: ({ children }) => (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="min-w-full text-right text-sm">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="bg-background/70 text-brown">{children}</thead>
  ),
  th: ({ children }) => (
    <th className="whitespace-nowrap px-3 py-2 font-semibold">{children}</th>
  ),
  td: ({ children }) => (
    <td className="border-t border-border px-3 py-2 align-top">{children}</td>
  ),
  pre: ({ children }) => (
    <pre
      dir="ltr"
      className="overflow-x-auto rounded-lg bg-background p-3 text-left text-sm leading-6"
    >
      {children}
    </pre>
  ),
  code: ({ children, className }) => (
    <code
      dir="ltr"
      className={`rounded bg-background px-1 py-0.5 font-mono text-[0.9em] [unicode-bidi:isolate] ${className ?? ""}`}
    >
      {children}
    </code>
  ),
  a: ({ children, href }) => {
    const safeHref = href ? safeAssistantMarkdownUrl(href) : undefined;
    if (!safeHref) return <span>{children}</span>;

    const isExternal = /^https?:\/\//i.test(safeHref);
    return (
      <a
        href={safeHref}
        className="break-all text-gold underline"
        {...(isExternal
          ? { target: "_blank", rel: "noopener noreferrer nofollow" }
          : {})}
      >
        {children}
      </a>
    );
  },
  img: ({ alt }) => (alt ? <span>{alt}</span> : null),
};

export function AssistantMarkdown({ content }: { content: string }) {
  return (
    <div dir="rtl" className="space-y-3 leading-7 text-brown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        urlTransform={(url) => safeAssistantMarkdownUrl(url) ?? ""}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
