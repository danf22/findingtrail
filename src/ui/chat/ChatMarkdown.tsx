import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import { isSafeAppHref } from '@findingtrail/domain';
import { navigate } from '../router';

/**
 * Assistant answers as Markdown: no raw HTML, no images, and links only to app routes or github.com.
 * Any other link renders as plain text.
 */
export function ChatMarkdown({ children, onNavigate }: { children: string; onNavigate?: () => void }) {
  return (
    <div className="markdown chat-markdown">
      <ReactMarkdown
        skipHtml
        rehypePlugins={[rehypeSanitize]}
        components={{
          img: () => null,
          table: ({ node: _t, ...props }) => (
            <div className="chat-table-wrap" tabIndex={0} role="region" aria-label="Table">
              <table {...props} />
            </div>
          ),
          a: ({ node: _node, href, children: label }) => {
            if (!href || !isSafeAppHref(href)) return <span>{label}</span>;
            if (href.startsWith('#/')) {
              return (
                <a
                  href={href}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(href);
                    onNavigate?.();
                  }}
                >
                  {label}
                </a>
              );
            }
            return (
              <a href={href} target="_blank" rel="noopener noreferrer">
                {label}
              </a>
            );
          },
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
