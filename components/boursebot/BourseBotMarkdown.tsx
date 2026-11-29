"use client";

import Link from "next/link";
import { Fragment } from "react";
import ScoreBadge from "@/components/ui/ScoreBadge";
import SignalBadge from "@/components/ui/SignalBadge";
import { isSignalLabel } from "@/lib/ui/score-signal-tokens";
import { parseMarkdown, type InlineNode } from "./markdown";
import styles from "./BourseBot.module.css";

function Strong({ text }: { text: string }) {
  // Même échelle vert → rouge que le reste du site pour un score /100 ou un signal.
  const score = /^(\d{1,3})\s?\/\s?100$/.exec(text.trim());
  if (score && Number(score[1]) <= 100) return <ScoreBadge score={Number(score[1])} outOf />;
  if (isSignalLabel(text.trim())) return <SignalBadge label={text.trim() as Parameters<typeof SignalBadge>[0]["label"]} />;
  return <strong>{text}</strong>;
}

function Inline({ nodes, onNavigate }: { nodes: InlineNode[]; onNavigate?: () => void }) {
  return (
    <>
      {nodes.map((node, i) => {
        switch (node.kind) {
          case "strong":
            return <Strong key={i} text={node.text} />;
          case "em":
            return <em key={i}>{node.text}</em>;
          case "link":
            return node.internal ? (
              <Link key={i} href={node.href} className={styles.link} onClick={onNavigate}>
                {node.text}
              </Link>
            ) : (
              <a key={i} href={node.href} className={styles.link} target="_blank" rel="noopener noreferrer nofollow">
                {node.text}
              </a>
            );
          default:
            return <Fragment key={i}>{node.text}</Fragment>;
        }
      })}
    </>
  );
}

export default function BourseBotMarkdown({ text, onNavigate }: { text: string; onNavigate?: () => void }) {
  const blocks = parseMarkdown(text);
  return (
    <>
      {blocks.map((block, i) =>
        block.kind === "ol" ? (
          <ol key={i} className={`${styles.list} ${styles.olist}`} start={block.start}>
            {block.items.map((item, j) => (
              <li key={j}>
                <Inline nodes={item} onNavigate={onNavigate} />
              </li>
            ))}
          </ol>
        ) : block.kind === "ul" ? (
          <ul key={i} className={styles.list}>
            {block.items.map((item, j) => (
              <li key={j}>
                <Inline nodes={item} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        ) : (
          <p key={i} className={styles.para}>
            {block.lines.map((line, j) => (
              <Fragment key={j}>
                {j > 0 ? <br /> : null}
                <Inline nodes={line} onNavigate={onNavigate} />
              </Fragment>
            ))}
          </p>
        )
      )}
    </>
  );
}
