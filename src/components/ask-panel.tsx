import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { HelpedFeedback, answerKindFromCard } from "@/components/helped-feedback";
import { AnswerSay } from "@/components/answer-say";
import { AnswerModeBadge } from "@/components/answer-mode-control";
import { BetaSearchScopeNote } from "@/components/beta-onboarding";
import { useIndexedFileCount } from "@/components/use-indexed-file-count";
import { ContextShell } from "@/components/context-shell";
import { ProductStateAlert } from "@/components/product-state-alert";
import { SourcesExclusionAlert } from "@/components/sources-exclusion-alert";
import { allSourcesExcluded } from "@/lib/context/exclusions";
import { VerifiedCitations } from "@/components/verified-citations";
import { ConsideredSources } from "@/components/considered-sources";
import { SilenceReason } from "@/components/silence-reason";
import { stillLoaded } from "@/lib/search/considered";
import { currentWorkspaceId, defaultWorkspaceId } from "@/lib/auth/workspace";
import { useAccountVaultReady } from "@/lib/auth/account-session";
import { productState, productStateForSilence } from "@/lib/product-states";
import { ASSISTED_NOTE, EXPLAINED_NOTE, REASONED_NOTE, cardUsedEvidence, isAssistedAnswer, isExplainedAnswer, isReasonedAnswer } from "@/lib/search/answer-mode";
import { telemetryFromCard } from "@/lib/search/answer-history";
import { recordBetaEventOnce } from "@/lib/instrumentation/beta-telemetry";
import { useMeetHint } from "@/lib/store";
import { cleanCaption } from "@/lib/search/question";
import { modelFallbackNote } from "@/lib/search/silence";
import { EvidenceCard } from "@/components/evidence-view";
import { WhyAnswer } from "@/components/why-answer";
import { LexicalOnlyNote } from "@/components/lexical-only-note";
import { ASK_PAGE_LINE } from "@/lib/product-loop";
import { CodeHeavyHint } from "@/components/code-heavy-hint";

export function AskPanel({ spaceId }: { spaceId: string }) {
  const { ready: vaultReady } = useAccountVaultReady();
  const activeSpaceId = useMeetHint((s) => s.activeSpaceId);
  const pack = useMeetHint((s) => s.pack);
  const card = useMeetHint((s) => s.card);
  const searching = useMeetHint((s) => s.searching);
  const contextStatus = useMeetHint((s) => s.contextStatus);
  const search = useMeetHint((s) => s.search);
  const includeAllSourcesInSearch = useMeetHint((s) => s.includeAllSourcesInSearch);
  const sources = useMeetHint((s) => s.sources);
  const setOpenFile = useMeetHint((s) => s.setOpenFile);
  const openDocumentCitation = useMeetHint((s) => s.openDocumentCitation);
  const liveDraft = useMeetHint((s) => s.liveDraft);
  const [query, setQuery] = useState("");
  const loadedPaths = useMemo(() => new Set(pack.files.map((file) => file.path)), [pack.files]);
  const loadedSourceIds = useMemo(() => new Set(sources.map((source) => source.sourceId)), [sources]);
  const considered = useMemo(
    () => stillLoaded(card?.considered, { paths: loadedPaths, sourceIds: loadedSourceIds }),
    [card?.considered, loadedPaths, loadedSourceIds],
  );
  const userEditedRef = useRef(false);

  // Put live speech into the box as real text (unless the person is typing).
  useEffect(() => {
    if (userEditedRef.current || !liveDraft || liveDraft === "…") return;
    const spoken = cleanCaption(liveDraft);
    if (spoken) setQuery(spoken);
  }, [liveDraft]);

  useEffect(() => {
    if (!vaultReady) return;
    void useMeetHint.getState().activateSpace(spaceId);
  }, [spaceId, vaultReady]);

  const ready = contextStatus === "ready" && activeSpaceId === spaceId;
  const sourceCount = useMeetHint((s) => s.sources.length);
  // The note says "indexed", so it counts files search can reach, not files stored.
  const indexedFileCount = useIndexedFileCount();

  useEffect(() => {
    if (!ready) return;
    const raw = sessionStorage.getItem("meethint.pendingQuestion");
    if (!raw) return;
    let pending: { spaceId?: string; text?: string } | null = null;
    try {
      pending = JSON.parse(raw) as { spaceId?: string; text?: string };
    } catch {
      sessionStorage.removeItem("meethint.pendingQuestion");
      return;
    }
    if (pending?.spaceId !== spaceId || !pending.text?.trim()) return;
    sessionStorage.removeItem("meethint.pendingQuestion");
    const text = pending.text.trim();
    setQuery(text);
    void useMeetHint.getState().search(text);
  }, [ready, spaceId]);

  useEffect(() => {
    if (!ready) return;
    recordBetaEventOnce("FIRST_ASK", {
      workspaceId: currentWorkspaceId() ?? defaultWorkspaceId(),
      spaceId,
    });
  }, [ready, spaceId]);

  const indexing = contextStatus === "hydrating" || contextStatus === "booting";
  const noSources = ready && sourceCount === 0;
  const sourcesExcluded =
    ready && allSourcesExcluded(sources, pack.files, pack.excludePatterns);

  return (
    <ContextShell>
      <main className="mx-auto max-w-2xl space-y-8 pb-16 pt-8">
        <div className="space-y-2">
          <p className="mh-eyebrow">Ask</p>
          <h1 className="mh-display text-4xl sm:text-5xl">{pack.name}</h1>
          <BetaSearchScopeNote spaceName={pack.name} sourceCount={indexedFileCount} ready={ready} />
          <p className="text-xs text-muted" data-testid="ask-loop">
            {ASK_PAGE_LINE}
          </p>
        </div>
        {indexing ? <ProductStateAlert state={productState("indexing")} /> : null}
        {noSources ? <ProductStateAlert state={productState("no-knowledge")} /> : null}
        {sourcesExcluded ? (
          <SourcesExclusionAlert
            sources={sources}
            pack={pack}
            onIncludeAll={() => void includeAllSourcesInSearch()}
          />
        ) : null}
        {ready ? <CodeHeavyHint /> : null}

        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            const text = query.trim();
            if (!text || !ready) return;
            userEditedRef.current = false;
            void search(text);
          }}
        >
          <label className="sr-only" htmlFor="ask-query">
            Question
          </label>
          <textarea
            id="ask-query"
            data-testid="ask-query"
            rows={3}
            value={query}
            disabled={!ready || searching}
            placeholder={ready ? "Ask about this Knowledge Space…" : "Loading sources…"}
            className="w-full rounded-sm border border-line bg-surface px-3 py-2 text-sm text-fg"
            onChange={(event) => {
              userEditedRef.current = event.target.value !== "";
              setQuery(event.target.value);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <button type="submit" data-testid="ask-submit" className="mh-cta" disabled={!ready || searching || !query.trim()}>
              {searching ? "Searching…" : "Ask"}
            </button>
            <Link
              to="/context/$id/live"
              params={{ id: spaceId }}
              className="inline-flex h-11 items-center justify-center rounded-sm border border-line px-4 text-xs font-medium text-secondary hover:border-accent hover:text-fg"
            >
              Start live session
            </Link>
            <Link
              to="/context/$id"
              params={{ id: spaceId }}
              className="inline-flex h-11 items-center justify-center rounded-sm border border-line px-4 text-xs font-medium text-secondary hover:border-accent hover:text-fg"
            >
              Open Knowledge Space
            </Link>
          </div>
        </form>

        {card?.query ? (
          <EvidenceCard card={card} role="article" className="mh-panel space-y-4 p-5" data-testid="ask-card">
            <p className="text-xs text-muted">{card.query}</p>
            {card.say ? (
              <>
                <div className="flex items-center justify-end gap-1">
                  {card.answerId && spaceId && card.flightTier != null && card.flightLatencyMs != null ? (
                    <HelpedFeedback
                      answerId={card.answerId}
                      answerKind={answerKindFromCard(card)}
                      tier={card.flightTier}
                      latencyMs={card.flightLatencyMs}
                      workspaceId={currentWorkspaceId() ?? defaultWorkspaceId()}
                      spaceId={spaceId}
                      sourceIds={telemetryFromCard(card).sourceIds}
                    />
                  ) : null}
                </div>
                <AnswerSay text={card.say} />
                {isAssistedAnswer(card.answerMode) ? (
                  <p className="generated-note" data-testid="assisted-note">
                    {ASSISTED_NOTE}
                  </p>
                ) : null}
                {isExplainedAnswer(card.answerMode) ? (
                  <p className="generated-note" data-testid="explained-note">
                    {EXPLAINED_NOTE}
                  </p>
                ) : null}
                {isReasonedAnswer(card.answerMode) ? (
                  <p className="generated-note" data-testid="reasoned-note">
                    {REASONED_NOTE}
                  </p>
                ) : null}
                {card.modelFallback ? (
                  <p className="generated-note" data-testid="model-fallback-note" title={card.modelFallback}>
                    {modelFallbackNote(card.modelFallback)}
                  </p>
                ) : null}
              </>
            ) : card.silence ? (
              // This page has no file viewer, so the files are listed and not opened.
              <>
                <SilenceReason card={card} hits={considered} />
                {card.answerId && spaceId && card.flightTier != null && card.flightLatencyMs != null ? (
                  <div className="flex justify-end">
                    <HelpedFeedback
                      answerId={card.answerId}
                      answerKind="silent"
                      tier={card.flightTier}
                      latencyMs={card.flightLatencyMs}
                      workspaceId={currentWorkspaceId() ?? defaultWorkspaceId()}
                      spaceId={spaceId}
                      sourceIds={telemetryFromCard(card).sourceIds}
                    />
                  </div>
                ) : null}
              </>
            ) : (
              <>
                {card.reason ? (
                  <ProductStateAlert state={productStateForSilence(card)} />
                ) : null}
                <p className="text-sm text-muted">{card.reason ?? "No cited answer."}</p>
              </>
            )}
            {card.answerMode ? (
              <AnswerModeBadge mode={card.answerMode} usedEvidence={cardUsedEvidence(card)} />
            ) : null}
            <LexicalOnlyNote card={card} className="ml-2" />
            <VerifiedCitations
              citations={card.citations}
              explained={isExplainedAnswer(card.answerMode) || isAssistedAnswer(card.answerMode)}
              loadedPaths={ready ? loadedPaths : undefined}
              onOpenCited={(cite) => {
                if (cite.kind === "file") setOpenFile(cite.path);
                if (cite.kind === "document") openDocumentCitation(cite);
              }}
            />
            <WhyAnswer card={card} />
            {/* This page has no file viewer, so the list states the files and offers no dead click. */}
            {/* A silent Card's reason already opens to these files. */}
            {!card.say && card.silence ? null : <ConsideredSources sources={considered} silent={!card.say} />}
          </EvidenceCard>
        ) : null}
      </main>
    </ContextShell>
  );
}
