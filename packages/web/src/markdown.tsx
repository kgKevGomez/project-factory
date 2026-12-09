import ReactMarkdown from "react-markdown";

/** Markdown with raw HTML disabled. Loaded on demand through `Markdown` in ui.tsx, which keeps the renderer out of the first load. */
export default function MarkdownBody({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        components={{
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer noopener" />,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
