import { cn } from "cn";
import { TaskLink } from "@/components/tasks/task-link";
import { Fragment, type ReactNode } from "react";
import { AttachmentImage } from "@/components/attachments/attachment-image";
import { parseMarkdown, type Block, type Inline } from "@/lib/markdown";

// Formatted text from what someone typed (lib/markdown.ts, 2026-12-05): a task's description and its comments. Every
// piece is a React element, never injected HTML. Spacing and sizes follow the text around it, so it reads like the
// plain text it replaced, with the marks applied.

const LINK = "text-link underline underline-offset-4 wrap-anywhere hover:opacity-80";

/** Draws a stretch of plain text (or a code span's text) in place of the default: comments use it for their @mention and +link chips. */
export type RenderText = (text: string, key: string, inCode: boolean) => ReactNode;

function renderInline(nodes: Inline[], key = "", text?: RenderText): ReactNode[] {
  return nodes.map((node, index) => {
    const k = `${key}${index}`;
    switch (node.t) {
      case "text":
        return <Fragment key={k}>{text ? text(node.text, k, false) : node.text}</Fragment>;
      case "code":
        return (
          <code key={k} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em] wrap-anywhere">
            {text ? text(node.text, k, true) : node.text}
          </code>
        );
      case "strong":
        return (
          <strong key={k} className="font-semibold">
            {renderInline(node.children, `${k}.`, text)}
          </strong>
        );
      case "em":
        return <em key={k}>{renderInline(node.children, `${k}.`, text)}</em>;
      case "del":
        return <del key={k}>{renderInline(node.children, `${k}.`, text)}</del>;
      case "img": {
        // Only the app's own attachment route may draw — anything else is a link, never a remote fetch.
        const attachment = /^\/api\/attachments\/([A-Za-z0-9-]{1,64})$/u.exec(node.href)?.[1];
        if (attachment) return <AttachmentImage key={k} id={attachment} alt={node.alt} />;
        return (
          <a key={k} href={node.href} target="_blank" rel="noopener noreferrer nofollow" className={LINK}>
            {node.alt === "" ? node.href : node.alt}
          </a>
        );
      }
      case "link":
        return node.href.startsWith("/") ? (
          <TaskLink key={k} href={node.href} prefetch={false} className={LINK}>
            {renderInline(node.children, `${k}.`, text)}
          </TaskLink>
        ) : (
          <a key={k} href={node.href} target="_blank" rel="noopener noreferrer nofollow" className={LINK}>
            {renderInline(node.children, `${k}.`, text)}
          </a>
        );
    }
  });
}

function renderBlocks(blocks: Block[], key = "", text?: RenderText): ReactNode[] {
  return blocks.map((block, index) => {
    const k = `${key}${index}`;
    switch (block.t) {
      case "p":
        return (
          <p key={k}>
            {block.lines.map((line, n) => (
              <Fragment key={n}>
                {n > 0 ? <br /> : null}
                {renderInline(line, `${k}.${n}.`, text)}
              </Fragment>
            ))}
          </p>
        );
      case "h": {
        const Tag = block.level === 1 ? "h3" : block.level === 2 ? "h4" : "h5";
        return (
          <Tag key={k} className={cn("font-semibold tracking-tight", block.level === 1 ? "text-lg" : block.level === 2 ? "text-base" : "text-[0.95em]")}>
            {renderInline(block.children, `${k}.`, text)}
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
            <span className={cn(item.checked && "text-muted-foreground line-through")}>{renderInline(item.children, `${k}.${n}.`, text)}</span>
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
            {renderBlocks(block.blocks, `${k}.`, text)}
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

/** `text` as formatted blocks, spaced like paragraphs. `wrap-anywhere`, not `break-words`: anywhere also shrinks a paragraph's min-content, so an unbreakable URL cannot stretch a grid item past its track. */
export function Markdown({ text, className, renderText }: { text: string; className?: string; renderText?: RenderText }) {
  return (
    <div className={cn("grid min-w-0 gap-2 wrap-anywhere", className)} data-markdown>
      {renderBlocks(parseMarkdown(text), "", renderText)}
    </div>
  );
}
