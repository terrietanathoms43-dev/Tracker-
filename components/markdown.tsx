import { cn } from "cn";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { parseMarkdown, type Block, type Inline } from "@/lib/markdown";

// Formatted text from what someone typed (lib/markdown.ts, 2026-12-05): a task's description and its comments. Every
// piece is a React element, never injected HTML. Spacing and sizes follow the text around it, so it reads like the
// plain text it replaced, with the marks applied.

const LINK = "text-link underline underline-offset-4 break-words hover:opacity-80";

function renderInline(nodes: Inline[], key = ""): ReactNode[] {
  return nodes.map((node, index) => {
    const k = `${key}${index}`;
    switch (node.t) {
      case "text":
        return <Fragment key={k}>{node.text}</Fragment>;
      case "code":
        return (
          <code key={k} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em] break-words">
            {node.text}
          </code>
        );
      case "strong":
        return (
          <strong key={k} className="font-semibold">
            {renderInline(node.children, `${k}.`)}
          </strong>
        );
      case "em":
        return <em key={k}>{renderInline(node.children, `${k}.`)}</em>;
      case "del":
        return <del key={k}>{renderInline(node.children, `${k}.`)}</del>;
      case "link":
        return node.href.startsWith("/") ? (
          <Link key={k} href={node.href} prefetch={false} className={LINK}>
            {renderInline(node.children, `${k}.`)}
          </Link>
        ) : (
          <a key={k} href={node.href} target="_blank" rel="noopener noreferrer nofollow" className={LINK}>
            {renderInline(node.children, `${k}.`)}
          </a>
        );
    }
  });
}

function renderBlocks(blocks: Block[], key = ""): ReactNode[] {
  return blocks.map((block, index) => {
    const k = `${key}${index}`;
    switch (block.t) {
      case "p":
        return (
          <p key={k}>
            {block.lines.map((line, n) => (
              <Fragment key={n}>
                {n > 0 ? <br /> : null}
                {renderInline(line, `${k}.${n}.`)}
              </Fragment>
            ))}
          </p>
        );
      case "h": {
        const Tag = block.level === 1 ? "h3" : block.level === 2 ? "h4" : "h5";
        return (
          <Tag key={k} className={cn("font-semibold tracking-tight", block.level === 1 ? "text-lg" : block.level === 2 ? "text-base" : "text-[0.95em]")}>
            {renderInline(block.children, `${k}.`)}
          </Tag>
        );
      }
      case "ul":
      case "ol": {
        const items = block.items.map((item, n) => (
          <li key={n} className={cn(item.checked !== null && "-ml-5 flex list-none items-start gap-2")}>
            {item.checked !== null ? (
              <span
                role="img"
                aria-label={item.checked ? "Done" : "Not done"}
                className={cn(
                  "mt-[0.3em] grid size-3.5 shrink-0 place-items-center rounded-[3px] border text-[10px] leading-none",
                  item.checked && "border-primary bg-primary text-primary-foreground",
                )}
              >
                {item.checked ? "✓" : ""}
              </span>
            ) : null}
            <span className={cn(item.checked && "text-muted-foreground line-through")}>{renderInline(item.children, `${k}.${n}.`)}</span>
          </li>
        ));
        return block.t === "ul" ? (
          <ul key={k} className={cn("grid gap-0.5", "list-disc pl-5 marker:text-muted-foreground")}>
            {items}
          </ul>
        ) : (
          <ol key={k} start={block.start === 1 ? undefined : block.start} className="grid list-decimal gap-0.5 pl-5 marker:text-muted-foreground">
            {items}
          </ol>
        );
      }
      case "quote":
        return (
          <blockquote key={k} className="grid gap-2 border-l-2 pl-3 text-muted-foreground">
            {renderBlocks(block.blocks, `${k}.`)}
          </blockquote>
        );
      case "code":
        return (
          <pre key={k} className="overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-[0.85em] leading-relaxed">
            <code>{block.text}</code>
          </pre>
        );
      case "hr":
        return <hr key={k} className="border-border" />;
    }
  });
}

/** `text` as formatted blocks, spaced like paragraphs. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("grid min-w-0 gap-2 break-words", className)} data-markdown>
      {renderBlocks(parseMarkdown(text))}
    </div>
  );
}
