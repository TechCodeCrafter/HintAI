import { Link, useNavigate } from "@tanstack/react-router";
import { FileText, Folder, GitBranch, StickyNote, X } from "lucide-react";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { IndexSummaryNote } from "@/components/index-summary-note";
import { activityFraction } from "@/lib/context/index-status";
import { FolderPickerFields } from "@/components/review-pack-dialog";
import { useFolderPicker } from "@/components/use-folder-picker";
import { GitDiagramConnect } from "@/components/gitdiagram-connect";
import { GitHubConnect } from "@/components/github-connect";
import { MaterialUploadPanel } from "@/components/material-upload-panel";
import { splitMaterialFiles } from "@/lib/material-upload";
import {
  combineAddOutcomes,
  describeAddStep,
  indexingView,
  marksFromSources,
  type AddOutcome,
  type SourceMark,
} from "@/components/add-material-outcome";
import { Input } from "@/components/ui/input";
import { MeetHintMark } from "@/components/meethint-mark";
import { MetricCard } from "@/components/ui/metric-card";
import { getContextRepository } from "@/lib/context/service";
import type { FolderLoadOptions } from "@/lib/repo/folder";
import { warmPhase } from "@/lib/search/readiness";
import { citationText, isDocumentCitation, isFileCitation } from "@/lib/search/cite";
import { useMeetHint } from "@/lib/store";

type Step = "identity" | "material" | "indexing";

const OFF_TARGET = "Another Knowledge Space was opened while this one was indexing. Open this space from Knowledge Spaces and add the material there.";

export function CreateContextFlow() {
  const navigate = useNavigate();
  const folderPicker = useFolderPicker();
  const [step, setStep] = useState<Step>("identity");
  const [githubToken, setGithubToken] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [showDescription, setShowDescription] = useState(false);
  const [contextId, setContextId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // True from the moment material is handed over until every part of it has
  // been dealt with, so the screen never judges the result part-way through.
  const [adding, setAdding] = useState(false);
  // Why the files in a mixed selection were left out when its PDFs went in.
  const [filesNote, setFilesNote] = useState<string | null>(null);
  // The judged result of the last selection: what it actually added to this
  // space, not the store's status. Null while working or before any upload.
  const [outcome, setOutcome] = useState<AddOutcome | null>(null);

  const createNamedContext = useMeetHint((s) => s.createNamedContext);
  const attachFolderToContext = useMeetHint((s) => s.attachFolderToContext);
  const addPdfFiles = useMeetHint((s) => s.addPdfFiles);
  const contextStatus = useMeetHint((s) => s.contextStatus);
  const ingestProgress = useMeetHint((s) => s.ingestProgress);
  const indexActivity = useMeetHint((s) => s.indexActivity);
  const loadingFolder = useMeetHint((s) => s.loadingFolder);
  const folderError = useMeetHint((s) => s.folderError);
  const contextError = useMeetHint((s) => s.contextError);
  const sources = useMeetHint((s) => s.sources);
  const chunks = useMeetHint((s) => s.chunks);
  const card = useMeetHint((s) => s.card);
  const searching = useMeetHint((s) => s.searching);
  const activeContextId = useMeetHint((s) => s.activeContextId);
  const [probe, setProbe] = useState("");

  // "booting" is the store's initial state and only the cockpit runs boot(),
  // so a fresh account would sit on it forever. Only real work blocks uploads.
  const working = adding || loadingFolder || contextStatus === "hydrating";
  const busy = creating || working || folderPicker.reading;
  const symbolCount = useMemo(() => chunks.filter((chunk) => "symbol" in chunk && chunk.symbol).length, [chunks]);
  const sourceCount = sources.length;
  const workingId = contextId ?? activeContextId;
  // "Ready" only when the last selection added something usable to the space
  // this flow created. A stored source count is not enough: an unreadable PDF
  // is stored as a source with nothing to search. Judged from the flow's own
  // work, so the screen cannot sit on "Indexing…" once that work is over.
  const view = indexingView({ adding, outcome, onTarget: activeContextId === workingId });
  // "Ready" here means what it means on the cockpit's chip: the material is
  // indexed and search is warm for it, so Done leads to a Listen that is on.
  const warm = useMeetHint((s) => warmPhase(s.warm) === "ready");
  const indexingDone = step === "indexing" && view === "ready" && warm;
  const indexingFailed = step === "indexing" && view === "failed";
  const failureNote =
    (outcome?.tone === "error" ? (outcome.reason ?? outcome.text) : null) ??
    (activeContextId !== workingId ? OFF_TARGET : null) ??
    folderError ??
    contextError ??
    "Nothing in that selection could be read. Try different files or another folder.";
  const hasUsableMaterial = useMemo(() => marksFromSources(sources).some((mark) => !mark.problem), [sources]);
  // Problems to show beneath the stats when part of the selection was usable.
  const readyNote = outcome?.tone === "warn" ? (outcome.reason ?? null) : null;
  // The side tip follows the step, so it never repeats advice that no longer applies.
  const tip =
    step === "identity"
      ? ""
      : step === "material"
        ? "Add the material you would want open during a call. You can add more later."
        : indexingFailed
          ? "Text, Markdown, Office files, code, and PDFs can be added. Images and archives cannot."
          : indexingDone
            ? "Choose Done to start a live session, or add more material first."
            : "Indexing runs on this device. Keep this page open until it finishes.";
  // The bar follows the reader and the indexer when they are reporting. It is
  // held under 100 until the flow itself has judged the result. Before either
  // reports it starts empty, so it never runs backward. The one placeholder
  // left is an index pass over several contexts, which has no total to measure.
  const measured = working ? activityFraction(indexActivity) : null;
  const progress = indexingDone
    ? 100
    : view === "ready"
      ? 99
      : measured !== null
        ? Math.min(99, Math.round(measured * 100))
        : ingestProgress && ingestProgress.total > 0
          ? Math.min(99, Math.round((ingestProgress.current / ingestProgress.total) * 100))
          : null;

  async function continueToMaterial() {
    const trimmed = name.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    try {
      const id = await createNamedContext({
        name: trimmed,
        description: description.trim() || undefined,
      });
      setContextId(id);
      setStep("material");
    } finally {
      setCreating(false);
    }
  }

  // Source rows this flow stored, so a failed attempt can take back its own
  // unusable rows without touching anything else.
  const flowRows = useRef(new Set<string>());

  /** The target space's rows straight from storage; the store may show another space. */
  async function storedMarks(target: string): Promise<SourceMark[]> {
    try {
      return marksFromSources(await getContextRepository().listSources(target));
    } catch {
      return [];
    }
  }

  /**
   * Runs one step and judges it by what changed in the stored sources, read
   * straight after the step so the next one cannot overwrite its error.
   */
  async function runStep(
    kind: "files" | "pdfs",
    target: string,
    action: () => Promise<unknown>,
  ): Promise<{ outcome: AddOutcome; after: SourceMark[] }> {
    const beforeState = useMeetHint.getState();
    const before = await storedMarks(target);
    let threw = false;
    try {
      await action();
    } catch {
      threw = true;
    }
    const after = await storedMarks(target);
    const afterState = useMeetHint.getState();
    const known = new Set(before.map((mark) => mark.key));
    for (const mark of after) if (!known.has(mark.key)) flowRows.current.add(mark.key);
    const outcome = describeAddStep({
      kind,
      before,
      after,
      folderError: afterState.folderError,
      contextError: afterState.contextError !== beforeState.contextError ? afterState.contextError : null,
      threw,
      unusableHint: "Choose a different file.",
    });
    return { outcome, after };
  }

  /**
   * After a failed attempt, remove the rows this flow stored that cannot be
   * used (an unreadable PDF), so the space really is as it was before.
   */
  async function dropUnusableFlowRows(target: string) {
    const marks = await storedMarks(target);
    const ids = marks.filter((mark) => mark.problem && flowRows.current.has(mark.key)).map((mark) => mark.key);
    if (ids.length === 0) return;
    try {
      await useMeetHint.getState().removeSources(target, ids);
      for (const id of ids) flowRows.current.delete(id);
    } catch {
      // Left in place; the space's source list still shows them as failed.
    }
  }

  /** Indexes one selection: its files first, then any PDFs that came with it. */
  async function addMaterial(files: File[], pdfs: File[], options?: FolderLoadOptions) {
    if (!workingId || adding || (files.length === 0 && pdfs.length === 0)) return;
    const target = workingId;
    setStep("indexing");
    setAdding(true);
    setFilesNote(null);
    setOutcome(null);
    const outcomes: AddOutcome[] = [];
    try {
      let filesStep: AddOutcome | null = null;
      let pdfStep: AddOutcome | null = null;
      if (files.length > 0) {
        filesStep = (await runStep("files", target, () => attachFolderToContext(target, files, options))).outcome;
        outcomes.push(filesStep);
      }
      if (pdfs.length > 0) {
        // addPdfFiles adds to whichever space is active. Stop if that is no
        // longer the one this flow created.
        pdfStep =
          useMeetHint.getState().activeContextId !== target
            ? { tone: "error", text: OFF_TARGET, reason: OFF_TARGET }
            : (await runStep("pdfs", target, () => addPdfFiles(pdfs))).outcome;
        outcomes.push(pdfStep);
      }
      const combined = combineAddOutcomes(outcomes);
      // Nothing usable came of this attempt: take back its unusable rows. On a
      // partial success they stay, named in the note and the source list.
      if (combined?.tone === "error") await dropUnusableFlowRows(target);
      if (useMeetHint.getState().activeContextId !== target) {
        setOutcome({ tone: "error", text: OFF_TARGET, reason: OFF_TARGET });
      } else if (combined && combined.tone !== "error" && filesStep?.tone === "error" && pdfStep) {
        // The files were left out but the PDFs went in: the files' reason gets
        // its own line, and the note under the stats keeps only the PDF part.
        setFilesNote(filesStep.reason ?? filesStep.text);
        setOutcome({ ...combined, reason: pdfStep.tone === "ok" ? undefined : pdfStep.reason });
      } else {
        setOutcome(combined);
      }
    } catch {
      setOutcome({
        tone: "error",
        text: "Could not add that material. Try again, or pick different files.",
        reason: "Could not add that material. Try again, or pick different files.",
      });
    } finally {
      setAdding(false);
    }
  }

  function chooseAgain() {
    setFilesNote(null);
    setOutcome(null);
    setStep("material");
  }

  const stepIndex = step === "identity" ? 1 : step === "material" ? 2 : 3;
  const cite = card?.citations?.[0];
  const citePath = cite ? (isFileCitation(cite) || isDocumentCitation(cite) ? cite.path : citationText(cite)) : null;

  function askFirst(event: FormEvent) {
    event.preventDefault();
    const text = probe.trim();
    if (!text || searching || !indexingDone) return;
    void useMeetHint.getState().search(text);
  }

  const steps = [
    { n: 1, title: "Create space", detail: "Name the project" },
    { n: 2, title: "Connect sources", detail: "Add your files" },
    { n: 3, title: "Review and index", detail: "Then test a question" },
  ] as const;

  return (
    <div className="onboard">
      <div className="onboard-card">
        <div className="onboard-bar">
          <Link to="/home" className="onboard-brand">
            <MeetHintMark decorative className="onboard-mark" />
            MeetHint
          </Link>
          <Link to="/home" className="onboard-close" aria-label="Close">
            <X aria-hidden className="size-4" />
          </Link>
        </div>
        <main className="onboard-main">
            {step === "identity" ? (
              <section className="onboard-identity">
                <header className="onboard-head">
                  <h1>Bring your knowledge.</h1>
                  <p>Create a space for your project, company or client. MeetHint will use its sources to answer your questions.</p>
                </header>
                <label className="onboard-field">
                  <span>Space name</span>
                  <Input
                    data-testid="context-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="e.g. Platform Engineering"
                    autoComplete="off"
                  />
                </label>
                {showDescription ? (
                  <label className="onboard-field">
                    <span>Description</span>
                    <Input
                      value={description}
                      onChange={(event) => setDescription(event.target.value)}
                      placeholder="Optional"
                      autoComplete="off"
                    />
                  </label>
                ) : (
                  <button type="button" className="onboard-add" onClick={() => setShowDescription(true)}>
                    + Add description
                  </button>
                )}
                <p className="onboard-can">You can connect</p>
                <ul className="onboard-caps">
                  <li><Folder aria-hidden />Folders</li>
                  <li><GitBranch aria-hidden />Repos</li>
                  <li><FileText aria-hidden />Documents</li>
                  <li><StickyNote aria-hidden />Notes</li>
                </ul>
                <button
                  type="button"
                  className="onboard-continue"
                  data-testid="create-context-submit"
                  disabled={!name.trim() || creating}
                  onClick={() => void continueToMaterial()}
                >
                  {creating ? "Creating…" : "Continue to sources →"}
                </button>
                <p className="onboard-trust">Your sources remain under your control.</p>
              </section>
            ) : null}

            {step === "material" ? (
              <section className="space-y-6">
                <header className="onboard-head">
                  <h1>Add material</h1>
                </header>
                <MaterialUploadPanel
                  presentation="sources"
                  disabled={busy}
                  folderReading={folderPicker.reading}
                  onFolderClick={() => void folderPicker.offerFolder()}
                  onFiles={(files) => addMaterial(files, [])}
                  onPdfs={(files) => addMaterial([], files)}
                  onAdd={(files, pdfs) => addMaterial(files, pdfs)}
                  onFolderDrop={(files, detail) => folderPicker.acceptList(files, detail)}
                />
                <GitHubConnect
                  disabled={busy}
                  onToken={setGithubToken}
                  onFiles={(files) => {
                    const split = splitMaterialFiles(files);
                    void addMaterial(split.other, split.pdfs);
                  }}
                />
                <GitDiagramConnect
                  disabled={busy}
                  token={githubToken}
                  onFiles={(files) => {
                    const split = splitMaterialFiles(files);
                    void addMaterial(split.other, split.pdfs);
                  }}
                />
              </section>
            ) : null}

            {step === "indexing" && !indexingFailed ? (
              <section
                className="space-y-6"
                data-testid={indexingDone ? "indexing-complete" : "indexing"}
              >
                <header className="onboard-head">
                  <h1>{indexingDone ? "Ready" : "Indexing…"}</h1>
                  <p>
                    {indexingDone
                      ? "Your material is indexed. Ask a question and check the citation, then start a live session."
                      : "MeetHint is reading and indexing your material on this device."}
                  </p>
                </header>
                <div
                  className="mh-progress"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress ?? undefined}
                  aria-label="Indexing progress"
                >
                  <span style={progress === null ? undefined : { width: `${progress}%` }} />
                </div>
                <div className="ds-metric-grid" data-testid="index-stats">
                  <MetricCard label="Sources" value={sourceCount} />
                  <MetricCard label="Evidence spans" value={chunks.length} valueClassName="mh-display" />
                  {/* Symbol chunks are off by default; a permanent 0 reads as a fault. */}
                  {symbolCount > 0 ? <MetricCard label="Code symbols" value={symbolCount} /> : null}
                  <MetricCard label="Progress" value={progress === null ? "…" : `${progress}%`} />
                </div>
                <IndexSummaryNote working={!indexingDone} bar={false} />
                {filesNote ? (
                  <p className="text-sm text-warn" role="status" data-testid="indexing-files-note">
                    {filesNote}
                  </p>
                ) : null}
                {indexingDone && readyNote ? (
                  <p className="text-sm text-warn" role="status" data-testid="indexing-note">
                    {readyNote}
                  </p>
                ) : null}
                {indexingDone ? (
                  <form className="onboard-probe" onSubmit={askFirst}>
                    <label htmlFor="onboard-question">Ask a question</label>
                    <textarea
                      id="onboard-question"
                      rows={2}
                      value={probe}
                      placeholder="A question this material should answer"
                      onChange={(event) => setProbe(event.target.value)}
                    />
                    <button type="submit" disabled={!probe.trim() || searching}>
                      {searching ? "Searching…" : "Ask"}
                    </button>
                    {card?.query && card.say ? (
                      <div className="onboard-evidence">
                        <p>{card.say}</p>
                        {citePath ? <p className="onboard-cite">{citePath}</p> : null}
                      </div>
                    ) : card?.query && !searching ? (
                      <p className="onboard-silence">No cited line in this Knowledge Space for that question.</p>
                    ) : null}
                  </form>
                ) : null}
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    className="mh-cta"
                    data-testid="indexing-done"
                    disabled={!indexingDone || !workingId || busy}
                    onClick={() => {
                      if (!workingId) return;
                      void navigate({ to: "/context/$id/live", params: { id: workingId } });
                    }}
                  >
                    Done
                  </button>
                  {indexingDone && workingId ? (
                    <Link to="/home" className="onboard-quiet">
                      Go to dashboard
                    </Link>
                  ) : null}
                  {indexingDone ? (
                    <button
                      type="button"
                      className="min-h-12 px-3 text-sm text-muted hover:text-fg"
                      data-testid="indexing-add-more"
                      onClick={chooseAgain}
                    >
                      Add more material
                    </button>
                  ) : null}
                </div>
              </section>
            ) : null}

            {indexingFailed ? (
              <section className="space-y-6" data-testid="indexing-failed">
                <header className="onboard-head">
                  <h1>Nothing was indexed</h1>
                  <p>
                    {hasUsableMaterial
                      ? "MeetHint could not use that selection. The material already in this space is unchanged."
                      : "MeetHint could not use that selection, so this Knowledge Space is still empty."}
                  </p>
                </header>
                <p className="text-sm leading-relaxed text-warn" role="alert" data-testid="indexing-failed-reason">
                  {failureNote}
                </p>
                {filesNote && filesNote !== failureNote ? (
                  <p className="text-sm leading-relaxed text-warn" data-testid="indexing-files-note">
                    {filesNote}
                  </p>
                ) : null}
                <button type="button" className="mh-cta" data-testid="indexing-retry" onClick={chooseAgain}>
                  Choose different material
                </button>
              </section>
            ) : null}

            <FolderPickerFields
              picker={folderPicker}
              onIndex={(files, options, pdfs) => {
                void addMaterial(files, pdfs, options);
              }}
            />
            {step !== "identity" && tip ? (
              <p className="onboard-side-note" data-testid="create-tip">
                {tip}
              </p>
            ) : null}
        </main>
        <footer className="onboard-foot">
          <div className="onboard-dots" aria-hidden>
            {steps.map((item) => (
              <span key={item.n} data-state={item.n < stepIndex ? "done" : item.n === stepIndex ? "current" : "upcoming"} />
            ))}
          </div>
          <p className="onboard-stepcount">
            Step {stepIndex} of 3 · {steps[stepIndex - 1].title}
          </p>
        </footer>
      </div>
    </div>
  );
}
