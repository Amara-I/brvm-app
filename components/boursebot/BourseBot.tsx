"use client";

// BourseBot — lanceur flottant + panneau de discussion (bas à droite,
// au-dessus de la barre mobile). Aucune conversation n'est stockée côté serveur.

import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { usePathname } from "next/navigation";
import { useI18n } from "@/components/i18n/I18nProvider";
import { BOURSEBOT_LIMITS } from "@/lib/boursebot/config";
import { BOURSEBOT_TOOL_MARK, stripToolMarks } from "@/lib/boursebot/stream";
import BourseBotMarkdown from "./BourseBotMarkdown";
import styles from "./BourseBot.module.css";

type Role = "user" | "assistant";
interface Msg {
  id: number;
  role: Role;
  content: string;
  /** Message d'erreur local : jamais renvoyé au serveur. */
  local?: boolean;
}

const CHIP_KEYS = ["score", "highYield", "topSignals", "compare"] as const;

function BotIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.6c-.5.4-1.3.1-1.3-.6V16A2.5 2.5 0 0 1 4 13.5v-8Z"
        fill="currentColor"
      />
      <path d="M8 11.5 10.5 9l2 2L16 7.5" stroke="var(--bb-icon-line, #0d1117)" strokeWidth="1.7" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function BourseBot() {
  const { t } = useI18n();
  const pathname = usePathname();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  /** Le serveur consulte les données de la plateforme (appel d'outil en cours). */
  const [analysing, setAnalysing] = useState(false);
  const nextId = useRef(1);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => launcherRef.current?.focus());
  }, []);

  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, pending]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const send = useCallback(
    async (text: string) => {
      const question = text.trim();
      if (!question || pending) return;
      if (question.length > BOURSEBOT_LIMITS.maxUserMessageChars) {
        setMessages((prev) => [
          ...prev,
          { id: nextId.current++, role: "assistant", content: t("boursebot.tooLong", { max: BOURSEBOT_LIMITS.maxUserMessageChars }), local: true },
        ]);
        return;
      }
      const userMsg: Msg = { id: nextId.current++, role: "user", content: question };
      const history = [...messages.filter((m) => !m.local), userMsg]
        .slice(-BOURSEBOT_LIMITS.maxMessages)
        .map(({ role, content }) => ({ role, content }));
      const botId = nextId.current++;
      setMessages((prev) => [...prev, userMsg]);
      setInput("");
      setPending(true);
      const controller = new AbortController();
      abortRef.current = controller;
      const fail = (key: "unavailable" | "rateLimited" | "error" | "tooLong") =>
        setMessages((prev) => [
          ...prev.filter((m) => m.id !== botId),
          {
            id: botId,
            role: "assistant",
            content: key === "tooLong" ? t("boursebot.tooLong", { max: BOURSEBOT_LIMITS.maxUserMessageChars }) : t(`boursebot.${key}`),
            local: true,
          },
        ]);
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ messages: history }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          if (res.status === 429) fail("rateLimited");
          else if (res.status === 400 && body?.error === "too_long") fail("tooLong");
          else if (res.status === 503) fail("unavailable");
          else fail("error");
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let acc = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          acc += decoder.decode(value, { stream: true });
          if (acc.includes(BOURSEBOT_TOOL_MARK)) setAnalysing(true);
          const snapshot = stripToolMarks(acc);
          // Rien à afficher tant que seul le marqueur « analyse » est arrivé.
          if (!snapshot) continue;
          setAnalysing(false);
          setMessages((prev) => {
            const others = prev.filter((m) => m.id !== botId);
            return [...others, { id: botId, role: "assistant", content: snapshot }];
          });
        }
        acc += decoder.decode();
        if (!stripToolMarks(acc).trim()) fail("unavailable");
      } catch (error) {
        if ((error as { name?: string })?.name !== "AbortError") fail("unavailable");
      } finally {
        setPending(false);
        setAnalysing(false);
        abortRef.current = null;
      }
    },
    [messages, pending, t]
  );

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send(input);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send(input);
    }
  };

  const reset = () => {
    abortRef.current?.abort();
    setMessages([]);
    setPending(false);
    setAnalysing(false);
    inputRef.current?.focus();
  };

  if (pathname?.startsWith("/admin")) return null;

  const streaming = pending && messages[messages.length - 1]?.role === "assistant";

  return (
    <div className={styles.root} data-boursebot>
      {open ? (
        <section
          id={panelId}
          className={styles.panel}
          role="dialog"
          aria-modal="false"
          aria-label={t("boursebot.title")}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              close();
            }
          }}
        >
          <header className={styles.header}>
            <span className={styles.avatar} aria-hidden="true">
              <BotIcon size={18} />
            </span>
            <div className={styles.headText}>
              <p className={styles.title}>{t("boursebot.title")}</p>
              <p className={styles.subtitle}>{t("boursebot.subtitle")}</p>
            </div>
            {messages.length > 0 ? (
              <button type="button" className={styles.iconBtn} onClick={reset} aria-label={t("boursebot.reset")} title={t("boursebot.reset")}>
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            ) : null}
            <button type="button" className={styles.iconBtn} onClick={close} aria-label={t("boursebot.close")} title={t("boursebot.close")}>
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </header>

          <div ref={scrollRef} className={styles.thread} aria-live="polite" aria-busy={pending}>
            <div className={`${styles.msg} ${styles.bot}`}>
              <p className={styles.para}>{t("boursebot.welcome")}</p>
              <p className={`${styles.para} ${styles.lead}`}>{t("boursebot.welcomeLead")}</p>
            </div>
            {messages.length === 0 ? (
              <div className={styles.chips} role="group" aria-label={t("boursebot.suggestions")}>
                {CHIP_KEYS.map((key) => (
                  <button key={key} type="button" className={styles.chip} onClick={() => void send(t(`boursebot.chips.${key}`))}>
                    {t(`boursebot.chips.${key}`)}
                  </button>
                ))}
              </div>
            ) : null}
            {messages.map((m) => (
              <div key={m.id} className={`${styles.msg} ${m.role === "user" ? styles.user : styles.bot} ${m.local ? styles.notice : ""}`}>
                <span className={styles.srOnly}>{m.role === "user" ? t("boursebot.you") : t("boursebot.bot")} : </span>
                {m.role === "user" ? <p className={styles.para}>{m.content}</p> : <BourseBotMarkdown text={m.content} />}
              </div>
            ))}
            {pending && !streaming ? (
              <div className={`${styles.msg} ${styles.bot} ${styles.typing}`} role="status">
                <span className={styles.dots} aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                {analysing ? (
                  <span className={styles.analysing}>{t("boursebot.analysing")}</span>
                ) : (
                  <span className={styles.srOnly}>{t("boursebot.thinking")}</span>
                )}
              </div>
            ) : null}
          </div>

          <form className={styles.composer} onSubmit={onSubmit}>
            <textarea
              ref={inputRef}
              className={styles.input}
              rows={1}
              value={input}
              maxLength={BOURSEBOT_LIMITS.maxUserMessageChars}
              placeholder={t("boursebot.placeholder")}
              aria-label={t("boursebot.inputLabel")}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
            />
            <button type="submit" className={styles.send} disabled={pending || !input.trim()} aria-label={t("boursebot.send")}>
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 12 20 4l-6 16-2.5-6.5L4 12Z" fill="currentColor" />
              </svg>
            </button>
          </form>
          <p className={styles.disclaimer}>{t("boursebot.disclaimer")}</p>
        </section>
      ) : null}

      <button
        ref={launcherRef}
        type="button"
        className={styles.launcher}
        aria-label={open ? t("boursebot.close") : t("boursebot.launcher")}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        data-open={open || undefined}
      >
        {open ? (
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        ) : (
          <BotIcon />
        )}
      </button>
    </div>
  );
}
