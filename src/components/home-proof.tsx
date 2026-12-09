import { Link } from "@tanstack/react-router";
import { Check, Search } from "lucide-react";
import { useLayoutEffect } from "react";
import { AnswerSay } from "@/components/answer-say";
import { Button } from "@/components/ui/button";
import { HOME_PROOF_CHIPS } from "@/lib/repo/northstar";
import { receiptKicker } from "@/lib/search/answer-mode";
import { citationText, citedLineRange, isDocumentCitation, isFileCitation } from "@/lib/search/cite";
import { useMeetHint } from "@/lib/store";

export function HomeProof({ onCreate }: { onCreate?: () => void }) {
  const typedQuery = useMeetHint((s) => s.typedQuery);
  const setTypedQuery = useMeetHint((s) => s.setTypedQuery);
  const search = useMeetHint((s) => s.search);
  const searching = useMeetHint((s) => s.searching);
  const contexts = useMeetHint((s) => s.contexts);
  const contextStatus = useMeetHint((s) => s.contextStatus);
  const packId = useMeetHint((s) => s.pack.id);
  const hasUserSpace = contexts.length > 0;
  const firstSpaceId = contexts[0]?.id;
  const ready = !hasUserSpace && contextStatus === "ready" && packId === "northstar-payments";
  const card = useMeetHint((s) => s.card);
  const speaking = Boolean(card?.say);
  const firstChip = HOME_PROOF_CHIPS[0];

  useLayoutEffect(() => {
    if (hasUserSpace) return;
    const store = useMeetHint.getState();
    store.resetPack();
    store.setTypedQuery(firstChip);
  }, [firstChip, hasUserSpace]);

  useLayoutEffect(() => {
    if (window.location.hash.replace(/^#/, "") !== "ask") return;
    const input = document.querySelector<HTMLElement>('[data-testid="search-input"]');
    input?.focus();
  }, [hasUserSpace]);

  if (hasUserSpace && firstSpaceId) {
    return (
      <section className="space-y-4" data-testid="home-proof-user-space">
        <p className="text-sm text-body">
          Your material is loaded. Search before a call, or start Live to answer during the conversation.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            to="/context/$id/ask"
            params={{ id: firstSpaceId }}
            className="inline-flex h-10 items-center gap-2 rounded-sm border border-line px-4 text-sm font-medium text-fg hover:bg-hover"
          >
            <Search className="size-3.5" />
            Ask a question
          </Link>
          <Link
            to="/context/$id/live"
            params={{ id: firstSpaceId }}
            className="inline-flex h-10 items-center gap-2 rounded-sm bg-accent px-4 text-sm font-medium text-accent-fg hover:opacity-90"
          >
            Start Live
          </Link>
        </div>
      </section>
    );
  }

  function ask(question: string) {
    setTypedQuery(question);
    void search(question);
  }

  return (
    <section className="space-y-5" data-testid="home-proof">
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void search();
        }}
      >
        <textarea
          data-testid="search-input"
          value={typedQuery}
          onChange={(event) => setTypedQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void search();
            }
          }}
          rows={2}
          placeholder={firstChip}
          className="ground-input ground-question w-full"
        />
        <Button type="submit" size="sm" className="min-w-28" disabled={!ready || searching}>
          <Search className="size-3.5" />
          {searching ? "Searching…" : "Search"}
        </Button>
      </form>

      {ready ? (
      <div className="flex flex-wrap gap-2" data-testid="home-proof-chips">
        {HOME_PROOF_CHIPS.map((question) => (
          <button
            key={question}
            type="button"
            data-testid="home-proof-chip"
            disabled={!ready || searching}
            onClick={() => ask(question)}
            className="ground-chip text-xs disabled:opacity-40"
          >
            {question}
          </button>
        ))}
      </div>
      ) : null}

      <p className="text-sm text-muted" data-testid="home-proof-hint">
        {onCreate ? (
          <button type="button" className="text-body underline-offset-4 hover:text-fg hover:underline" onClick={onCreate}>
            Create a Knowledge Space with your company material →
          </button>
        ) : (
          <Link to="/create" className="text-body underline-offset-4 hover:text-fg hover:underline">
            Create a Knowledge Space with your company material →
          </Link>
        )}
      </p>

      {speaking ? (
        <article className="answer-receipt" data-testid="card">
          <div className="answer-receipt-body">
            {card?.query ? (
              <div className="min-w-0">
                <p className="receipt-kicker">They asked</p>
                <p className="mt-2 text-[17px] font-semibold leading-snug text-fg">“{card.query}”</p>
              </div>
            ) : null}
            <div className="space-y-3">
              <p className="receipt-kicker receipt-kicker-accent">
                {receiptKicker(card?.answerMode, card?.usedEvidence ?? (card?.citations.length ?? 0) > 0)}
              </p>
              {card?.say ? <AnswerSay text={card.say} /> : null}
              {card?.answerMode === "generated" ||
              (card?.answerMode === "synthesized" && !(card.usedEvidence ?? card.citations.length > 0)) ? (
                <p className="generated-note" title="Older answer. Not backed by your files.">
                  Older answer. Not backed by your files.
                </p>
              ) : null}
              {card && card.latencyMs > 0 ? (
                <p className="text-xs text-muted tabular-nums">Found in {(card.latencyMs / 1000).toFixed(2)}s</p>
              ) : null}
            </div>
            {card && card.answerMode !== "generated" && card.citations.length > 0 ? (
              <ul className="answer-receipt-cites" data-testid="home-proof-cite">
                {card.citations.map((cite) => {
                  const range = citedLineRange(cite);
                  const lines =
                    range == null
                      ? null
                      : range.startLine === range.endLine
                        ? `line ${range.startLine}`
                        : `lines ${range.startLine}–${range.endLine}`;
                  const path = isFileCitation(cite) || isDocumentCitation(cite) ? cite.path : citationText(cite);
                  return (
                    <li key={cite.evidenceId ?? citationText(cite)} className="cite-chip">
                      <Check className="size-3.5 shrink-0 text-ok" aria-hidden="true" />
                      <span className="cite-status">Verified</span>
                      <span className="break-all font-mono text-[12px] text-fg">{path}</span>
                      {lines ? <span className="font-mono text-[12px] text-fg">{lines}</span> : null}
                      <span className="sr-only">{citationText(cite)}</span>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        </article>
      ) : null}
    </section>
  );
}
