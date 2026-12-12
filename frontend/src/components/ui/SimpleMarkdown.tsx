"use client";

import { Fragment } from "react";
import { parseSimpleMarkdown, type Inline } from "@/lib/simpleMarkdown";

function Inlines({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((p, i) =>
        p.bold ? (
          <strong key={i} className="font-semibold">{p.text}</strong>
        ) : p.italic ? (
          <em key={i}>{p.text}</em>
        ) : (
          <Fragment key={i}>{p.text}</Fragment>
        )
      )}
    </>
  );
}

/** Renders an AI reply's markdown subset as React text nodes (no raw HTML). */
export function SimpleMarkdown({ text }: { text: string }) {
  const blocks = parseSimpleMarkdown(text);
  return (
    <div className="space-y-2">
      {blocks.map((b, i) => {
        if (b.kind === "h")
          return (
            <p key={i} className="font-semibold">
              <Inlines parts={b.content} />
            </p>
          );
        if (b.kind === "ul")
          return (
            <ul key={i} className="list-disc space-y-1 ps-5">
              {b.items.map((it, j) => (
                <li key={j}><Inlines parts={it} /></li>
              ))}
            </ul>
          );
        if (b.kind === "ol")
          return (
            <ol key={i} start={b.start} className="list-decimal space-y-1 ps-5">
              {b.items.map((it, j) => (
                <li key={j}><Inlines parts={it} /></li>
              ))}
            </ol>
          );
        return (
          <p key={i}>
            {b.lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                <Inlines parts={l} />
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
