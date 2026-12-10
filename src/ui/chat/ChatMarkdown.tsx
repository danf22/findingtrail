import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import rehypeTableBars from './rehypeTableBars';
import { hasListOnlyFilters, isSafeAppHref } from '@findingtrail/domain';
import { listHref, navigate, parseHash } from '../router';

/** Older answers may link to Metrics with thread filters it ignores; open the explorer instead. */
export function chatAppHref(href: string): string {
  const route = parseHash(href);
  return route.name === 'metrics' && route.board === 'overview' && hasListOnlyFilters(route.filters) ? listHref(route.filters) : href;
}

/**
 * Assistant answers as Markdown: no raw HTML, no images, and links only to app routes or github.com.
 * Any other link renders as plain text.
 */
export function ChatMarkdown({ children, onNavigate }: { children: string; onNavigate?: () => void }) {
  return (
    <div className="markdown chat-markdown">
      <ReactMarkdown
        skipHtml
        // GFM adds tables (and strikethrough and task lists); without it a Markdown table renders as plain text.
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize, rehypeTableBars]}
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
              const target = chatAppHref(href);
              return (
                <a
                  href={target}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(target);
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
