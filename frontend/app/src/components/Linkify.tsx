import { Fragment } from 'react';

const URL_RE = /(https?:\/\/[^\s]+)/g;

const MENTION_RE = /(@[a-zA-Z0-9_.-]{3,32})(?![\w.-])/g;

export function Linkify({ text, mentions = [] }: { text: string; mentions?: string[] }) {
  const resolved = new Set(mentions.map((m) => m.toLowerCase()));
  return (
    <>
      {text.split(URL_RE).map((part, i) =>
        /^https?:\/\//.test(part) ? (
          <a
            key={i}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="text-teal underline break-all"
          >
            {part}
          </a>
        ) : (
          <Fragment key={i}>
            {resolved.size === 0
              ? part
              : part.split(MENTION_RE).map((chunk, j) =>
                  chunk.startsWith('@') && resolved.has(chunk.slice(1).toLowerCase()) ? (
                    <span key={j} className="font-semibold text-teal">
                      {chunk}
                    </span>
                  ) : (
                    <Fragment key={j}>{chunk}</Fragment>
                  ),
                )}
          </Fragment>
        ),
      )}
    </>
  );
}
