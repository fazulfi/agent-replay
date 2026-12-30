const MAX_DIFF_CHARS = 500_000;
const MAX_DIFF_LINES = 10_000;

const dom = {
  appShell: document.querySelector("#app-shell"),
  authView: document.querySelector("#auth-view"),
  authMessage: document.querySelector("#auth-message"),
  authRetry: document.querySelector("#auth-retry"),
  workspaceView: document.querySelector("#workspace-view"),
  workspaceContext: document.querySelector("#workspace-context"),
  workspacePath: document.querySelector("#workspace-path"),
  integrityStatus: document.querySelector("#integrity-status"),
  themeToggle: document.querySelector("#theme-toggle"),
  refreshButton: document.querySelector("#refresh-button"),
  checkpointCount: document.querySelector("#checkpoint-count"),
  timelineState: document.querySelector("#timeline-state"),
  timelineList: document.querySelector("#timeline-list"),
  detailEmpty: document.querySelector("#detail-empty"),
  detailHeading: document.querySelector("#detail-heading"),
  detailEmptyCopy: document.querySelector("#detail-empty-copy"),
  checkpointEmpty: document.querySelector("#checkpoint-empty"),
  checkpointEmptyTitle: document.querySelector("#checkpoint-empty-title"),
  checkpointEmptyCopy: document.querySelector("#checkpoint-empty-copy"),
  checkpointFiles: document.querySelector("#checkpoint-files"),
  detailLoading: document.querySelector("#detail-loading"),
  detailError: document.querySelector("#detail-error"),
  detailErrorMessage: document.querySelector("#detail-error-message"),
  detailRetry: document.querySelector("#detail-retry"),
  detailBack: document.querySelector("#detail-back"),
  redactedView: document.querySelector("#redacted-view"),
  redactedCopy: document.querySelector("#redacted-copy"),
  redactedBack: document.querySelector("#redacted-back"),
  diffView: document.querySelector("#diff-view"),
  diffCheckpointLabel: document.querySelector("#diff-checkpoint-label"),
  diffPath: document.querySelector("#diff-path"),
  diffBadges: document.querySelector("#diff-badges"),
  fileSelect: document.querySelector("#file-select"),
  diffSummary: document.querySelector("#diff-summary"),
  diffContent: document.querySelector("#diff-content"),
  diffScroll: document.querySelector("#diff-scroll"),
  diffModeLabel: document.querySelector("#diff-mode-label"),
  openRestore: document.querySelector("#open-restore"),
  restoreHint: document.querySelector("#restore-hint"),
  sessionStatus: document.querySelector("#session-status"),
  modalBackdrop: document.querySelector("#modal-backdrop"),
  restoreDialog: document.querySelector("#restore-dialog"),
  dialogClose: document.querySelector("#dialog-close"),
  dialogPath: document.querySelector("#dialog-path"),
  dialogCheckpoint: document.querySelector("#dialog-checkpoint"),
  dialogWorkspace: document.querySelector("#dialog-workspace"),
  dialogOperation: document.querySelector("#dialog-operation"),
  dialogConflict: document.querySelector("#dialog-conflict"),
  dialogSafety: document.querySelector("#dialog-safety"),
  dialogNotice: document.querySelector("#dialog-notice"),
  dialogNoticeTitle: document.querySelector("#dialog-notice-title"),
  dialogNoticeCopy: document.querySelector("#dialog-notice-copy"),
  dialogFooterNote: document.querySelector("#dialog-footer-note"),
  restoreCancel: document.querySelector("#restore-cancel"),
  restoreConfirm: document.querySelector("#restore-confirm"),
  liveRegion: document.querySelector("#live-region"),
};

const state = {
  csrfToken: null,
  status: null,
  runs: [],
  selectedRun: null,
  selectedPath: null,
  diff: null,
  diffView: "unified",
  diffRequestId: 0,
  restoring: false,
  restoreCompleted: false,
  dialogClosing: false,
  dialogReturnFocus: null,
  idempotencyKey: null,
  themeMedia: window.matchMedia("(prefers-color-scheme: dark)"),
};

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function announce(message) {
  dom.liveRegion.textContent = "";
  window.setTimeout(() => {
    dom.liveRegion.textContent = message;
  }, 20);
}

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = String(text);
  return element;
}

function showOnly(element) {
  for (const candidate of [dom.detailEmpty, dom.checkpointEmpty, dom.detailLoading, dom.detailError, dom.redactedView, dom.diffView]) {
    candidate.hidden = candidate !== element;
  }
  if (element === dom.diffView && !dom.diffView.dataset.entered) {
    dom.diffView.dataset.entered = "true";
    dom.diffView.classList.add("is-entering");
    dom.diffView.addEventListener("animationend", () => {
      dom.diffView.classList.remove("is-entering");
    }, { once: true });
  }
}

function showDetailEmpty() {
  const hasRuns = state.runs.length > 0;
  dom.detailHeading.textContent = hasRuns ? "Select a checkpoint." : "No checkpoints yet.";
  dom.detailEmptyCopy.textContent = hasRuns
    ? "Choose a checkpoint to inspect its changed files. Restore always creates a safety checkpoint first."
    : "Ask Step 5 to run /replay after a task. Completed checkpoints will appear in the timeline.";
  showOnly(dom.detailEmpty);
}

function formatTime(value) {
  if (typeof value !== "string" && typeof value !== "number") return "Time unavailable";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Time unavailable";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function normalizeChange(change) {
  if (typeof change === "string") return { path: change };
  if (!change || typeof change !== "object") return { path: "Unknown file" };
  return {
    ...change,
    path: typeof change.path === "string" ? change.path : typeof change.file === "string" ? change.file : "Unknown file",
  };
}

function normalizeRuns(status) {
  const source = Array.isArray(status?.runs) ? status.runs : [];
  return source.map((run, index) => {
    const rawChanges = Array.isArray(run?.changes) ? run.changes : Array.isArray(run?.files) ? run.files : Array.isArray(run?.changedPaths) ? run.changedPaths : [];
    const changes = rawChanges.map(normalizeChange);
    const snapshotId = run?.snapshotId ?? run?.afterSnapshotId ?? run?.snapshot?.id ?? null;
    const sequence = run?.sequence ?? run?.snapshot?.sequence ?? null;
    const timestamp = run?.endedAt ?? run?.checkpointedAt ?? run?.createdAt ?? run?.timestamp ?? null;
    return {
      ...run,
      snapshotId,
      sequence,
      timestamp,
      status: typeof run?.status === "string" ? run.status : "checkpointed",
      changes,
      fileCount: Number.isFinite(run?.fileCount) ? run.fileCount : changes.length,
      summary: typeof run?.summary === "string" ? run.summary : "",
      index,
    };
  }).sort((left, right) => {
    const sequenceDelta = Number(right.sequence ?? -1) - Number(left.sequence ?? -1);
    if (sequenceDelta !== 0) return sequenceDelta;
    return new Date(right.timestamp ?? 0).getTime() - new Date(left.timestamp ?? 0).getTime();
  });
}

async function api(path, { method = "GET", body, requestType, headers: extraHeaders } = {}) {
  const headers = new Headers({ Accept: "application/json" });
  for (const [name, value] of Object.entries(extraHeaders ?? {})) headers.set(name, value);
  if (requestType) headers.set("X-Agent-Replay-Request", requestType);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "The local server could not be reached.");
  }
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new ApiError(response.status, "INVALID_RESPONSE", "The local server returned an invalid response.");
    }
  }
  if (!response.ok) {
    throw new ApiError(response.status, data?.error?.code ?? "REQUEST_FAILED", data?.error?.message ?? "The request failed.");
  }
  return data;
}

function readFragmentCode() {
  if (!location.hash.startsWith("#")) return null;
  const params = new URLSearchParams(location.hash.slice(1));
  const code = params.get("code");
  return code && code.length <= 128 ? code : null;
}

function clearFragment() {
  history.replaceState(null, "", `${location.pathname}${location.search}`);
}

function setAuthMessage(message, isError = false) {
  dom.authMessage.textContent = message;
  dom.authMessage.classList.toggle("is-error", isError);
}

function showAuthError(error) {
  dom.authView.hidden = false;
  dom.workspaceView.hidden = true;
  dom.refreshButton.hidden = true;
  dom.workspaceContext.hidden = true;
  dom.sessionStatus.textContent = "No active session";
  const message = error instanceof ApiError && error.status === 401
    ? "The one-time code is invalid, expired, or already used. Run /replay again to open a fresh local link."
    : error.message;
  setAuthMessage(message, true);
  dom.authRetry.hidden = false;
  announce(message);
}

function applyStoredTheme() {
  try {
    const stored = localStorage.getItem("agent-replay-theme");
    if (stored === "light" || stored === "dark") document.documentElement.dataset.theme = stored;
  } catch {
    // Storage can be unavailable in hardened browser contexts.
  }
  updateThemeButton();
}

function effectiveTheme() {
  const explicit = document.documentElement.dataset.theme;
  if (explicit === "light" || explicit === "dark") return explicit;
  return state.themeMedia.matches ? "dark" : "light";
}

function updateThemeButton() {
  const next = effectiveTheme() === "dark" ? "light" : "dark";
  dom.themeToggle.textContent = next === "dark" ? "Dark mode" : "Light mode";
  dom.themeToggle.setAttribute("aria-label", `Switch to ${next} mode`);
}

function toggleTheme() {
  const next = effectiveTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("agent-replay-theme", next);
  } catch {
    // The theme still works for this page when storage is unavailable.
  }
  updateThemeButton();
}

function renderWorkspaceContext() {
  const status = state.status;
  dom.workspaceContext.hidden = false;
  dom.workspacePath.textContent = typeof status?.workspace === "string" ? status.workspace : "Workspace";
  const integrity = typeof status?.integrity === "string" ? status.integrity : "unknown";
  dom.integrityStatus.textContent = integrity === "ok" ? "Integrity OK" : `Integrity: ${integrity}`;
  dom.integrityStatus.classList.toggle("is-error", integrity !== "ok");
  dom.sessionStatus.textContent = "Session active";
}

function renderTimeline() {
  dom.checkpointCount.textContent = String(state.runs.length);
  dom.timelineList.replaceChildren();
  if (state.runs.length === 0) {
    dom.timelineState.hidden = false;
    dom.timelineState.textContent = "No checkpoints yet. Ask Step 5 to run /replay after a task.";
    return;
  }
  dom.timelineState.hidden = true;

  const fragment = document.createDocumentFragment();
  for (const run of state.runs) {
    const item = document.createElement("li");
    item.className = "timeline-item";
    const button = makeElement("button", "timeline-button");
    button.type = "button";
    button.dataset.snapshotId = run.snapshotId ?? "";
    button.setAttribute("aria-current", String(state.selectedRun?.snapshotId === run.snapshotId && run.snapshotId !== null));

    const title = makeElement("span", "timeline-title", run.sequence !== null ? `Checkpoint #${run.sequence}` : `Checkpoint ${run.index + 1}`);
    const badge = makeElement("span", "timeline-badge", run.status);
    if (run.status === "recording") badge.classList.add("is-recording");
    if (["aborted", "error", "failed"].includes(run.status)) badge.classList.add("is-error");
    const time = makeElement("span", "timeline-time", formatTime(run.timestamp));
    const summary = makeElement("span", "timeline-summary", run.summary || `${run.fileCount} changed ${run.fileCount === 1 ? "file" : "files"}`);
    button.append(title, badge, time, summary);
    button.addEventListener("click", () => {
      void selectRun(run.snapshotId);
    });
    item.append(button);
    fragment.append(item);
  }
  dom.timelineList.append(fragment);
}

function updateTimelineSelection() {
  for (const button of dom.timelineList.querySelectorAll(".timeline-button")) {
    const selected = Boolean(state.selectedRun?.snapshotId && button.dataset.snapshotId === state.selectedRun.snapshotId);
    button.setAttribute("aria-current", String(selected));
  }
}

function checkpointTitle(run) {
  if (!run) return "Checkpoint";
  return run.sequence !== null ? `Checkpoint #${run.sequence}` : `Checkpoint ${run.index + 1}`;
}

function showCheckpointOverview(message) {
  const run = state.selectedRun;
  showOnly(dom.checkpointEmpty);
  dom.checkpointEmptyTitle.textContent = checkpointTitle(run);
  dom.checkpointEmptyCopy.textContent = message || "Choose a changed file to inspect its diff.";
  dom.checkpointFiles.replaceChildren();
  for (const change of run?.changes ?? []) {
    const button = makeElement("button", "checkpoint-file");
    button.type = "button";
    const code = makeElement("code", "", change.path);
    const label = makeElement("span", "", change.restorable === false ? "Redacted" : "Inspect");
    button.append(code, label);
    button.addEventListener("click", () => {
      state.selectedPath = change.path;
      void loadDiff();
    });
    dom.checkpointFiles.append(button);
  }
}

function populateFileSelect(run) {
  dom.fileSelect.replaceChildren();
  for (const change of run.changes) {
    const option = document.createElement("option");
    option.value = change.path;
    option.textContent = change.restorable === false ? `${change.path} (redacted)` : change.path;
    dom.fileSelect.append(option);
  }
  dom.fileSelect.value = state.selectedPath;
}

async function selectRun(snapshotId, preferredPath = null) {
  const run = state.runs.find((candidate) => candidate.snapshotId === snapshotId) ?? null;
  if (!run) {
    state.selectedRun = null;
    state.selectedPath = null;
    state.diff = null;
    state.diffRequestId += 1;
    showDetailEmpty();
    updateTimelineSelection();
    return;
  }

  state.selectedRun = run;
  state.selectedPath = null;
  state.diff = null;
  state.restoreCompleted = false;
  state.diffRequestId += 1;
  updateTimelineSelection();

  if (!run.snapshotId) {
    showCheckpointOverview("This run does not have a completed snapshot yet.");
    return;
  }
  if (run.changes.length === 0) {
    showCheckpointOverview("This checkpoint has no inspectable file changes.");
    return;
  }

  const requested = run.changes.find((change) => change.path === preferredPath);
  const firstRestorable = run.changes.find((change) => change.restorable !== false);
  state.selectedPath = (requested ?? firstRestorable ?? run.changes[0]).path;
  populateFileSelect(run);
  await loadDiff();
}

function parseUnifiedStats(unified) {
  let additions = 0;
  let deletions = 0;
  if (typeof unified !== "string") return { additions, deletions };
  for (const line of unified.split(/\r?\n/)) {
    if (line.startsWith("+") && !line.startsWith("+++")) additions += 1;
    if (line.startsWith("-") && !line.startsWith("---")) deletions += 1;
  }
  return { additions, deletions };
}

function operationForDiff(diff) {
  if (diff?.before === null || diff?.before === undefined) return "Added";
  if (diff?.after === null || diff?.after === undefined) return "Deleted";
  return "Modified";
}

function appendDiffLines(fragment, value, mode) {
  if (value === null || value === undefined) {
    fragment.append(makeElement("span", "diff-line is-empty", mode === "before" ? "(File did not exist)" : "(File was deleted)"));
    return false;
  }
  if (typeof value !== "string") return false;
  const limited = value.slice(0, MAX_DIFF_CHARS);
  const lines = limited.split(/\r?\n/);
  let truncated = limited.length < value.length || lines.length > MAX_DIFF_LINES;
  const visible = lines.slice(0, MAX_DIFF_LINES);
  for (let index = 0; index < visible.length; index += 1) {
    const line = visible[index];
    const element = makeElement("span", "diff-line");
    if (mode === "unified") {
      if ((line.startsWith("+") && !line.startsWith("+++")) || (line.startsWith("-") && !line.startsWith("---"))) {
        element.classList.add(line.startsWith("+") ? "is-add" : "is-del");
      } else if (line.startsWith("@@") || line.startsWith("+++") || line.startsWith("---")) {
        element.classList.add("is-hunk");
      }
      element.textContent = line || " ";
    } else {
      element.textContent = `${String(index + 1).padStart(5, " ")}  ${line}`;
    }
    fragment.append(element);
  }
  if (truncated) fragment.append(makeElement("span", "diff-line is-empty", "Diff truncated for display."));
  return true;
}

function renderDiffContent() {
  const diff = state.diff;
  const fragment = document.createDocumentFragment();
  if (state.diffView === "unified") {
    const unified = typeof diff.unified === "string" ? diff.unified : null;
    if (unified !== null) {
      appendDiffLines(fragment, unified, "unified");
    } else {
      appendDiffLines(fragment, diff.before, "before");
      appendDiffLines(fragment, diff.after, "after");
    }
  } else {
    appendDiffLines(fragment, state.diffView === "before" ? diff.before : diff.after, state.diffView);
  }
  dom.diffContent.replaceChildren(fragment);
  dom.diffScroll.scrollTop = 0;
  dom.diffScroll.scrollLeft = 0;
}

function renderDiff() {
  const diff = state.diff;
  const run = state.selectedRun;
  dom.diffCheckpointLabel.textContent = checkpointTitle(run);
  dom.diffPath.textContent = typeof diff.path === "string" ? diff.path : state.selectedPath;
  dom.diffBadges.replaceChildren();

  const operation = operationForDiff(diff);
  const operationBadge = makeElement("span", `badge ${operation === "Added" ? "is-add" : operation === "Deleted" ? "is-delete" : ""}`, operation);
  const restorableBadge = makeElement("span", `badge ${diff.restorable === false ? "is-warning" : ""}`, diff.restorable === false ? "Not restorable" : "Restorable");
  dom.diffBadges.append(operationBadge, restorableBadge);

  const stats = parseUnifiedStats(diff.unified);
  dom.diffSummary.replaceChildren();
  dom.diffSummary.append(
    makeElement("strong", "", `+${stats.additions}`),
    document.createTextNode(" additions · "),
    makeElement("strong", "", `−${stats.deletions}`),
    document.createTextNode(" deletions · "),
    document.createTextNode(typeof diff.expectedCurrentHash === "string" ? "Hash checked at restore" : "Hash unavailable"),
  );

  const hasHash = typeof diff.expectedCurrentHash === "string" && diff.expectedCurrentHash.length > 0;
  const conflict = hasHash && typeof diff.currentHash === "string" && diff.currentHash !== diff.expectedCurrentHash;
  dom.openRestore.disabled = diff.restorable === false || !hasHash || conflict || state.restoring || state.restoreCompleted;
  if (state.restoreCompleted) {
    dom.restoreHint.textContent = "Restore finished. Refresh the diff before restoring again.";
  } else if (diff.restorable === false) {
    dom.restoreHint.textContent = "Sensitive or unsupported files cannot be restored.";
  } else if (conflict) {
    dom.restoreHint.textContent = "The file changed after this diff was loaded. Create a new checkpoint.";
  } else if (!hasHash) {
    dom.restoreHint.textContent = "A verified current hash is required before restore.";
  } else {
    dom.restoreHint.textContent = "Replaces the current file with the checkpoint version.";
  }

  for (const button of document.querySelectorAll("[data-diff-view]")) {
    const active = button.dataset.diffView === state.diffView;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  dom.diffModeLabel.textContent = "Text only";
  renderDiffContent();
  showOnly(dom.diffView);
}

async function loadDiff({ focusAfter = null } = {}) {
  const run = state.selectedRun;
  const path = state.selectedPath;
  if (!run?.snapshotId || !path) return;
  state.restoreCompleted = false;
  populateFileSelect(run);
  dom.fileSelect.value = path;
  const requestId = ++state.diffRequestId;
  showOnly(dom.detailLoading);
  dom.openRestore.disabled = true;
  try {
    const params = new URLSearchParams({ snapshotId: run.snapshotId, path });
    const diff = await api(`/api/diff?${params.toString()}`);
    if (requestId !== state.diffRequestId) return;
    if (!diff || typeof diff !== "object") throw new ApiError(500, "INVALID_RESPONSE", "The local server returned an invalid diff.");
    state.diff = diff;
    if (diff.restorable === false) {
      dom.redactedCopy.textContent = "Sensitive content is excluded from Agent Replay. No file content is shown here.";
      showOnly(dom.redactedView);
      if (focusAfter) dom.redactedBack.focus();
      announce("This file is redacted and cannot be restored.");
      return;
    }
    if (diff.binary === true || (diff.before != null && typeof diff.before !== "string") || (diff.after != null && typeof diff.after !== "string")) {
      throw new ApiError(422, "BINARY_UNSUPPORTED", "Binary files are not viewable or restorable in this MVP.");
    }
    renderDiff();
    if (focusAfter === "file") dom.fileSelect.focus();
    announce(`Loaded diff for ${diff.path ?? path}.`);
  } catch (error) {
    if (requestId !== state.diffRequestId) return;
    if (error instanceof ApiError && error.code === "SENSITIVE_FILE") {
      state.diff = null;
      state.restoreCompleted = true;
      dom.openRestore.disabled = true;
      dom.restoreHint.textContent = "Sensitive files cannot be restored.";
      showOnly(dom.redactedView);
      if (focusAfter) dom.redactedBack.focus();
      announce("This file is redacted and cannot be restored.");
      return;
    }
    state.diff = null;
    dom.detailErrorMessage.textContent = error.message;
    showOnly(dom.detailError);
    if (focusAfter) dom.detailRetry.focus();
    announce(`Diff unavailable. ${error.message}`);
  }
}

async function loadWorkspace({ initial = false } = {}) {
  const previousSnapshotId = state.selectedRun?.snapshotId ?? null;
  const previousPath = state.selectedPath;
  if (!initial) {
    dom.refreshButton.disabled = true;
    if (state.runs.length === 0) dom.timelineState.textContent = "Refreshing checkpoints…";
  }
  try {
    const status = await api("/api/status");
    state.status = status;
    state.csrfToken = typeof status.csrfToken === "string" ? status.csrfToken : null;
    state.runs = normalizeRuns(status);
    renderWorkspaceContext();
    renderTimeline();
    dom.authView.hidden = true;
    dom.workspaceView.hidden = false;
    dom.refreshButton.hidden = false;
    dom.authRetry.hidden = true;

    const selected = state.runs.find((run) => run.snapshotId && run.snapshotId === previousSnapshotId)
      ?? state.runs.find((run) => run.snapshotId)
      ?? null;
    if (selected) {
      await selectRun(selected.snapshotId, previousPath);
    } else {
      state.selectedRun = null;
      state.selectedPath = null;
      state.diff = null;
      state.diffRequestId += 1;
      if (state.runs.length === 0) showDetailEmpty();
      else showCheckpointOverview("Select a completed checkpoint to inspect its files.");
    }
  } catch (error) {
    if (initial || !state.status) {
      showAuthError(error);
    } else {
      dom.timelineState.hidden = false;
      dom.timelineState.textContent = error.message;
      announce(error.message);
    }
  } finally {
    dom.refreshButton.disabled = false;
  }
}

async function boot() {
  dom.authRetry.hidden = true;
  setAuthMessage("Checking the local session…");
  const code = readFragmentCode();
  if (code) clearFragment();
  try {
    if (code) {
      setAuthMessage("Exchanging the one-time code…");
      const session = await api("/api/session", { method: "POST", requestType: "session", body: { code } });
      state.csrfToken = typeof session.csrfToken === "string" ? session.csrfToken : null;
    }
    await loadWorkspace({ initial: true });
  } catch (error) {
    showAuthError(error);
  }
}

function setDialogNotice(type, title, copy) {
  dom.dialogNotice.hidden = false;
  dom.dialogNotice.className = `dialog-notice${type ? ` is-${type}` : ""}`;
  dom.dialogNoticeTitle.textContent = title;
  dom.dialogNoticeCopy.textContent = copy;
}

function resetDialog() {
  state.restoring = false;
  state.dialogClosing = false;
  dom.modalBackdrop.classList.remove("is-closing");
  dom.dialogNotice.hidden = true;
  dom.dialogNotice.className = "dialog-notice";
  dom.dialogNoticeTitle.textContent = "";
  dom.dialogNoticeCopy.textContent = "";
  dom.dialogClose.disabled = false;
  dom.restoreCancel.disabled = false;
  dom.restoreCancel.textContent = "Cancel";
  dom.restoreConfirm.hidden = false;
  dom.restoreConfirm.disabled = false;
  dom.restoreConfirm.textContent = "Restore file";
  dom.dialogFooterNote.textContent = "No force restore is available.";
  dom.dialogSafety.textContent = "Created and verified before restore";
}

function openRestoreDialog() {
  const diff = state.diff;
  if (!diff || state.restoreCompleted || diff.restorable === false || typeof diff.expectedCurrentHash !== "string" || !state.csrfToken) return;
  resetDialog();
  dom.modalBackdrop.classList.remove("is-closing");
  state.dialogReturnFocus = document.activeElement;
  state.idempotencyKey = crypto.randomUUID();
  dom.dialogPath.textContent = typeof diff.path === "string" ? diff.path : state.selectedPath;
  dom.dialogCheckpoint.textContent = checkpointTitle(state.selectedRun);
  dom.dialogWorkspace.textContent = typeof state.status?.workspace === "string" ? state.status.workspace : "Workspace";
  dom.dialogWorkspace.title = dom.dialogWorkspace.textContent;
  dom.dialogOperation.textContent = `${operationForDiff(diff)} · replace current file with checkpoint version`;

  const conflict = typeof diff.currentHash === "string" && diff.currentHash !== diff.expectedCurrentHash;
  dom.dialogConflict.textContent = conflict ? "Conflict detected — restore unavailable" : "Ready — the server rechecks the hash before writing";
  if (conflict) {
    setDialogNotice("error", "File changed externally.", "Create a new checkpoint with Step 5, review the new diff, and confirm again. Force restore is not available.");
    dom.restoreConfirm.hidden = true;
    dom.restoreCancel.textContent = "Close";
    dom.dialogFooterNote.textContent = "A new checkpoint is required.";
  }

  dom.modalBackdrop.hidden = false;
  dom.restoreCancel.focus();
  dom.appShell.inert = true;
  dom.appShell.setAttribute("aria-hidden", "true");
  announce("Restore confirmation dialog opened.");
}

function closeRestoreDialog() {
  if (state.restoring || state.dialogClosing) return;
  state.dialogClosing = true;
  dom.modalBackdrop.classList.add("is-closing");
  const finish = () => {
    state.dialogClosing = false;
    dom.modalBackdrop.classList.remove("is-closing");
    dom.appShell.inert = false;
    dom.appShell.removeAttribute("aria-hidden");
    dom.modalBackdrop.hidden = true;
    const returnFocus = state.dialogReturnFocus;
    state.dialogReturnFocus = null;
    if (returnFocus instanceof HTMLElement && returnFocus.isConnected && !returnFocus.hasAttribute("disabled")) {
      returnFocus.focus();
    } else if (!dom.refreshButton.hidden && !dom.refreshButton.hasAttribute("disabled")) {
      dom.refreshButton.focus();
    } else {
      dom.themeToggle.focus();
    }
  };
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    finish();
  } else {
    window.setTimeout(finish, 150);
  }
}

function trapDialogFocus(event) {
  if (event.key === "Escape") {
    event.preventDefault();
    closeRestoreDialog();
    return;
  }
  if (event.key !== "Tab") return;
  const focusable = [...dom.restoreDialog.querySelectorAll("button:not([disabled]):not([hidden]), select:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])")]
    .filter((element) => element.offsetParent !== null);
  if (focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function setRestoring(isRestoring) {
  state.restoring = isRestoring;
  dom.restoreDialog.setAttribute("aria-busy", String(isRestoring));
  dom.dialogClose.disabled = isRestoring;
  dom.restoreCancel.disabled = isRestoring;
  dom.restoreConfirm.disabled = isRestoring;
  const diff = state.diff;
  const hasHash = typeof diff?.expectedCurrentHash === "string" && diff.expectedCurrentHash.length > 0;
  const conflict = hasHash && typeof diff?.currentHash === "string" && diff.currentHash !== diff.expectedCurrentHash;
  dom.openRestore.disabled = isRestoring || state.restoreCompleted || !diff || diff.restorable === false || !hasHash || conflict;
  dom.restoreConfirm.textContent = isRestoring ? "Restoring…" : "Restore file";
}

function showRestoreSuccess(result) {
  state.restoreCompleted = true;
  const checkpointId = typeof result?.checkpointId === "string" ? result.checkpointId : null;
  const hash = typeof result?.hash === "string" ? result.hash : null;
  dom.dialogSafety.textContent = checkpointId ? `Safety checkpoint ${checkpointId}` : "Safety checkpoint created and verified";
  setDialogNotice(
    "success",
    "File restored.",
    `${result?.path ?? state.selectedPath} now matches the selected checkpoint.${hash ? ` Verified hash: ${hash}.` : ""}`,
  );
  dom.restoreConfirm.hidden = true;
  dom.openRestore.disabled = true;
  dom.restoreHint.textContent = "Restored. Refresh the diff before restoring again.";
  dom.restoreCancel.textContent = "Done";
  dom.dialogFooterNote.textContent = "Restore verified.";
  announce("File restored successfully.");
}

function showRestorePartial(result) {
  state.restoreCompleted = true;
  const checkpointId = typeof result?.checkpointId === "string" ? result.checkpointId : null;
  dom.dialogSafety.textContent = checkpointId ? `Safety checkpoint ${checkpointId}` : "Safety checkpoint created before restore";
  setDialogNotice(
    "warning",
    "Restore may be incomplete.",
    "Do not assume the file matches the checkpoint. Review the file, keep the safety checkpoint, and reload the timeline before trying again.",
  );
  dom.restoreConfirm.hidden = true;
  dom.openRestore.disabled = true;
  dom.restoreHint.textContent = "Partial state. Refresh the timeline and review the file.";
  dom.restoreCancel.textContent = "Close";
  dom.dialogFooterNote.textContent = "Partial state — manual review required.";
  announce("Restore finished in a partial state. Manual review is required.");
}

async function confirmRestore() {
  if (state.restoring || !state.diff || !state.idempotencyKey || !state.csrfToken) return;
  setRestoring(true);
  dom.dialogNotice.hidden = true;
  dom.dialogFooterNote.textContent = "Creating a safety checkpoint and verifying the restore…";
  announce("Restore in progress.");
  try {
    const result = await api("/api/restore", {
      method: "POST",
      requestType: "restore",
      headers: {
        "X-CSRF-Token": state.csrfToken,
        "X-Agent-Replay-CSRF": state.csrfToken,
      },
      body: {
        snapshotId: state.selectedRun.snapshotId,
        path: state.selectedPath,
        expectedCurrentHash: state.diff.expectedCurrentHash,
        idempotencyKey: state.idempotencyKey,
        csrfToken: state.csrfToken,
      },
    });
    const status = typeof result?.status === "string" ? result.status.toLowerCase() : "";
    if (status === "restored" || status === "success") {
      showRestoreSuccess(result);
    } else if (status.includes("partial")) {
      showRestorePartial(result);
    } else {
      state.restoreCompleted = true;
      setDialogNotice("warning", "Restore state needs review.", "The server returned an unrecognized state. Reload the timeline and inspect the file before retrying.");
      dom.restoreConfirm.hidden = true;
      dom.restoreCancel.textContent = "Close";
      dom.dialogFooterNote.textContent = "Unknown state — manual review required.";
      announce("The restore state needs manual review.");
    }
  } catch (error) {
    if (error instanceof ApiError && error.code === "CONFLICT") {
      state.restoreCompleted = true;
      setDialogNotice("error", "File changed externally.", error.message);
      dom.restoreConfirm.hidden = true;
      dom.restoreCancel.textContent = "Close";
      dom.dialogFooterNote.textContent = "A new checkpoint is required. Force restore is not available.";
      announce("Restore conflicted with an external file change.");
    } else if (error instanceof ApiError && error.code === "SENSITIVE_FILE") {
      state.restoreCompleted = true;
      setDialogNotice("error", "This file cannot be restored.", error.message);
      dom.restoreConfirm.hidden = true;
      dom.restoreCancel.textContent = "Close";
      dom.dialogFooterNote.textContent = "Sensitive files are excluded.";
      announce("This file cannot be restored.");
    } else if (error instanceof ApiError && ["PARTIAL", "PARTIAL_FAILURE"].includes(error.code)) {
      showRestorePartial({ path: state.selectedPath });
      dom.dialogNoticeCopy.textContent = `${error.message} Do not assume the file matches the checkpoint. Keep the safety checkpoint and reload the timeline before trying again.`;
      announce("Restore finished in a partial state. Manual review is required.");
    } else if (error instanceof ApiError && error.status === 401) {
      state.restoreCompleted = true;
      setDialogNotice("error", "Session expired.", "Close this dialog and run /replay again to open a fresh local link.");
      dom.restoreConfirm.hidden = true;
      dom.restoreCancel.textContent = "Close";
      dom.dialogFooterNote.textContent = "A new local session is required.";
      announce("The local session expired.");
    } else if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
      state.restoreCompleted = true;
      setDialogNotice("error", "Restore was not started.", error.message);
      dom.restoreConfirm.hidden = true;
      dom.restoreCancel.textContent = "Close";
      dom.dialogFooterNote.textContent = "The request was rejected before restore.";
      announce(`Restore was rejected. ${error.message}`);
    } else {
      state.restoreCompleted = true;
      setDialogNotice("error", "The restore result is unknown.", `${error.message} Retry uses the same idempotency key, so a completed restore will not be applied twice.`);
      dom.restoreConfirm.textContent = "Retry restore";
      dom.dialogFooterNote.textContent = "Retry is safe and idempotent.";
      announce("The restore result is unknown. An idempotent retry is available.");
    }
  } finally {
    setRestoring(false);
    if (!dom.restoreConfirm.hidden) {
      dom.restoreConfirm.textContent = "Retry restore";
      if (!dom.restoreConfirm.disabled) dom.restoreConfirm.focus();
    } else if (!dom.restoreCancel.disabled) {
      dom.restoreCancel.focus();
    }
  }
}

function bindEvents() {
  dom.themeToggle.addEventListener("click", toggleTheme);
  state.themeMedia.addEventListener("change", () => {
    if (!document.documentElement.dataset.theme) updateThemeButton();
  });
  dom.authRetry.addEventListener("click", () => {
    void boot();
  });
  dom.refreshButton.addEventListener("click", () => {
    void loadWorkspace();
  });
  dom.fileSelect.addEventListener("change", () => {
    state.selectedPath = dom.fileSelect.value;
    void loadDiff({ focusAfter: "file" });
  });
  for (const button of document.querySelectorAll("[data-diff-view]")) {
    button.addEventListener("click", () => {
      state.diffView = button.dataset.diffView;
      const scrollTop = dom.diffScroll.scrollTop;
      const scrollLeft = dom.diffScroll.scrollLeft;
      renderDiff();
      dom.diffScroll.scrollTop = scrollTop;
      dom.diffScroll.scrollLeft = scrollLeft;
    });
  }
  dom.detailRetry.addEventListener("click", () => {
    void loadDiff();
  });
  dom.detailBack.addEventListener("click", () => {
    showCheckpointOverview();
    dom.checkpointFiles.querySelector("button")?.focus();
  });
  dom.redactedBack.addEventListener("click", () => {
    showCheckpointOverview();
    dom.checkpointFiles.querySelector("button")?.focus();
  });
  dom.openRestore.addEventListener("click", openRestoreDialog);
  dom.dialogClose.addEventListener("click", closeRestoreDialog);
  dom.restoreCancel.addEventListener("click", closeRestoreDialog);
  dom.restoreConfirm.addEventListener("click", () => {
    void confirmRestore();
  });
  dom.modalBackdrop.addEventListener("keydown", trapDialogFocus);
  dom.modalBackdrop.addEventListener("click", (event) => {
    if (event.target === dom.modalBackdrop) closeRestoreDialog();
  });
}

applyStoredTheme();
bindEvents();
void boot();
