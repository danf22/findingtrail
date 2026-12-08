import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
/** Markdown sin HTML crudo; además se sanitiza el resultado (sin script, on*, javascript:). */
export function Markdown({ children }: { children: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        skipHtml
        rehypePlugins={[rehypeSanitize]}
        components={{
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
