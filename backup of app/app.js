"use strict";

/* =====================================================================
   MCQ NOTES + TEST APP — shared/generic engine
   Works for ANY subject: the HTML page just needs to set
     window.MCQ_DATA_URL = "subject.json";
   before this script loads, and include the standard containers
   (#notes-content > #mcq-list, #toolbar, #test-panel, #toast, etc.)
   This file has NO subject-specific content — all questions,
   headings and footer text come from the JSON file.
   ===================================================================== */

const DATA_URL = window.MCQ_DATA_URL || "data.json";

// Derive a per-subject storage prefix from the data file name so different
// subjects (gk.json, physics.json, chemistry.json, ...) never share the
// same bookmark/note/dark-mode keys in localStorage. Works automatically
// for any future subject — no extra config needed per page.
const SUBJECT_KEY = (DATA_URL.split("/").pop() || "data")
  .replace(/\.json$/i, "")
  .toLowerCase();
const STORAGE_PREFIX = `mcq-${SUBJECT_KEY}`;

let mcqData = []; // flat array of {idx, qNum, tag, question, options, correctIndex, explanation, [passageId, passageText, passageTitle, blankNum]}
let passageMap = {}; // optional shared reading passages: { id: { title, text } } — see "passages" in the JSON
let blankAnswerMap = {}; // cloze passages only: { passageId: { blankNum: "correct answer text" } } — built from every question that carries a blankNum, so each one can render the OTHERS as resolved text
let allCards = []; // DOM refs to each rendered .mcq-card
const BOOKMARK_FILTER = "__bookmarked__"; // special value for the ⭐ Bookmarked chip
let currentTopicFilter = "all"; // which chip is active on the Notes page

// One-time migration: older versions of this app stored everything under
// "gk-bm-*" / "gk-note-*" / "gk-dark" regardless of subject. Move the GK
// page's old keys onto the new subject-prefixed scheme so existing
// bookmarks/notes aren't lost, then leave the legacy keys alone for safety.
(function migrateLegacyGkKeys() {
  if (SUBJECT_KEY !== "gk") return;
  if (localStorage.getItem("mcq-gk-migrated") === "1") return;
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const oldKey = localStorage.key(i);
    if (!oldKey) continue;
    if (oldKey === "gk-dark") {
      if (localStorage.getItem("mcq-dark") === null) {
        localStorage.setItem("mcq-dark", localStorage.getItem(oldKey));
      }
    } else if (oldKey.startsWith("gk-bm-") || oldKey.startsWith("gk-note-")) {
      const newKey = `mcq-${oldKey}`;
      if (localStorage.getItem(newKey) === null) {
        localStorage.setItem(newKey, localStorage.getItem(oldKey));
      }
    }
  }
  localStorage.setItem("mcq-gk-migrated", "1");
})();

// =====================================================
//  BOOT
// =====================================================
init();

async function init() {
  restoreDarkMode();
  setupStaticListeners();

  try {
    const res = await fetch(DATA_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    applyMeta(data.meta || {});
    injectAppStyles();
    passageMap = data.passages || {};
    blankAnswerMap = buildBlankAnswerMap(data.questions || []);
    mcqData = (data.questions || []).map((q, idx) => attachPassage({ idx, ...q }));

    renderAllCards(mcqData);
    setupInputLimits(mcqData.length);
    injectTopicFilterBar();
  } catch (err) {
    console.error("Failed to load MCQ data:", err);
    const container = document.getElementById("mcq-list");
    if (container) {
      const warn = document.createElement("div");
      warn.className = "missing";
      warn.textContent = `⚠️ Could not load question data (${DATA_URL}). Please refresh the page or check your connection.`;
      container.appendChild(warn);
    }
    showToast("Failed to load questions");
  }
}

function applyMeta(meta) {
  if (meta.title) document.title = meta.title;

  const h1 = document.getElementById("page-title");
  if (h1 && meta.heading) h1.textContent = meta.heading;

  const descEl = document.getElementById("page-description");
  if (descEl && meta.description) descEl.textContent = meta.description;

  const footerEl = document.getElementById("page-footer");
  if (footerEl && meta.footer) footerEl.textContent = meta.footer;
}

function setupInputLimits(total) {
  const jumpInput = document.getElementById("jump-input");
  if (jumpInput) jumpInput.max = String(total);

  const testCount = document.getElementById("test-count");
  if (testCount) testCount.max = String(total);
}

// =====================================================
//  SHARED READING PASSAGES (optional)
//  A question may carry "passageId": "some-id". The passage text lives
//  ONCE in the JSON under  "passages": { "some-id": { "title", "text" } }
//  and every question that points to it shares it:
//    - Notes view : the passage is shown once above the first visible
//                   question of the group; the others get a collapsed
//                   "tap to view passage" bar (respects filters).
//    - Test mode  : the passage is shown with the question (always, since
//                   test order can be shuffled); collapsed when the
//                   previous question in the test used the same passage.
//  Questions WITHOUT passageId behave exactly as before.
// =====================================================
// Cloze passages (e.g. a fill-in-the-blank reading passage with many blanks,
// one MCQ per blank) carry "blankNum" on each question and store the shared
// text ONCE in passages[id].text with {{N}} tokens standing in for each
// blank — e.g. "...not to promote {{86}} own interests...". This scans every
// question up front so each individual MCQ can later render its OWN view of
// that passage: its own blank left open, every other blank already filled in
// with the correct answer (exactly like the user reads it filled-in on paper).
function buildBlankAnswerMap(questions) {
  const map = {};
  questions.forEach((q) => {
    if (!q.passageId || q.blankNum === undefined || q.blankNum === null) return;
    const correct = (q.options || []).find(
      (o, i) => i === q.correctIndex || o.correct,
    );
    if (!correct) return;
    if (!map[q.passageId]) map[q.passageId] = {};
    map[q.passageId][q.blankNum] = correct.text;
  });
  return map;
}

// Replaces every {{N}} token in a cloze passage's template text: the blank
// belonging to THIS question renders as a highlighted "_____", every other
// blank renders as its own correct answer (plain text). Falls back to "_____"
// for a token with no known answer yet, rather than leaving "{{N}}" showing.
function resolveClozeText(template, passageId, ownBlankNum) {
  const answers = blankAnswerMap[passageId] || {};
  return template.replace(/\{\{(\d+)\}\}/g, (match, numStr) => {
    const n = Number(numStr);
    if (n === ownBlankNum) {
      return `<mark class="cloze-blank">_____</mark>`;
    }
    const answer = answers[n];
    return answer !== undefined ? answer : "_____";
  });
}

function attachPassage(q) {
  if (!q.passageId) return q;
  const p = passageMap[q.passageId];
  if (!p) {
    console.warn(`Passage "${q.passageId}" not found for Q${q.qNum}`);
    return q;
  }
  const isObj = typeof p === "object";
  const rawText = isObj ? p.text || "" : String(p);
  const hasBlank = q.blankNum !== undefined && q.blankNum !== null;
  q.passageText = hasBlank
    ? resolveClozeText(rawText, q.passageId, q.blankNum)
    : rawText;
  q.passageTitle = isObj ? p.title || "" : "";
  return q;
}

function injectAppStyles() {
  if (document.getElementById("app-extra-styles")) return;
  const s = document.createElement("style");
  s.id = "app-extra-styles";
  s.textContent = `
    .mcq-passage, .test-passage {
      margin: 10px 0 14px;
      border: 1.5px solid var(--input-border);
      border-left: 4px solid var(--btn-primary);
      border-radius: 10px;
      background: var(--input-bg);
      color: var(--text);
    }
    .test-passage { margin: 0 0 14px; }
    .mcq-passage-head, .test-passage > summary {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 9px 14px;
      font-weight: 700;
      font-size: 0.9em;
      color: var(--heading);
      cursor: pointer;
      user-select: none;
    }
    .test-passage > summary { display: list-item; }
    .mcq-passage-hint {
      font-weight: 500;
      font-size: 0.85em;
      color: var(--text-muted);
      white-space: nowrap;
    }
    .mcq-passage-body, .test-passage-body {
      padding: 2px 14px 12px;
      line-height: 1.65;
      font-size: 0.95em;
      font-weight: 400;
      white-space: pre-line;
    }
    .mcq-passage.collapsed .mcq-passage-body { display: none; }
    .cloze-blank {
      background: var(--btn-primary);
      color: #fff;
      padding: 0 6px;
      border-radius: 4px;
      font-weight: 700;
      letter-spacing: 1px;
    }
    .test-timer {
      display: inline-block;
      margin-left: 10px;
      padding: 2px 10px;
      border: 1.5px solid var(--input-border);
      border-radius: 999px;
      background: var(--input-bg);
      color: var(--heading);
      font-weight: 700;
      font-size: 0.9em;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
  `;
  document.head.appendChild(s);
}

// Notes view: for each run of visible cards that share a passageId, the
// FIRST visible card shows the passage open; the rest show a collapsed bar.
// Called from renumberVisibleCards(), which already runs after every
// filter / bookmark-filter change, so this always follows what is on screen.
function updatePassageVisibility() {
  let prevPassageId = null; // passageId of the previous VISIBLE card
  allCards.forEach((card) => {
    if (card.style.display === "none") return; // hidden cards don't count
    const pid = card._passageId || null;
    if (card._passageBox) {
      // Cloze cards (own blank highlighted) never auto-collapse as a "repeat" —
      // unlike a plain shared passage, their text is DIFFERENT every time
      // (a different blank is open), so hiding it by default would hide new
      // information, not a duplicate.
      const repeat = !!pid && pid === prevPassageId && !card._clozeMode;
      setPassageCollapsed(card._passageBox, repeat);
    }
    prevPassageId = pid;
  });
}

function setPassageCollapsed(box, collapsed) {
  box.classList.toggle("collapsed", collapsed);
  const hint = box.querySelector(".mcq-passage-hint");
  if (hint) hint.textContent = collapsed ? "tap to view" : "tap to hide";
}

function buildPassageBox(data) {
  const box = document.createElement("div");
  box.className = "mcq-passage";

  const head = document.createElement("div");
  head.className = "mcq-passage-head";
  const title = document.createElement("span");
  title.textContent = "📖 " + (data.passageTitle || "Reading passage");
  const hint = document.createElement("span");
  hint.className = "mcq-passage-hint";
  head.append(title, hint);
  head.onclick = () => setPassageCollapsed(box, !box.classList.contains("collapsed"));

  const body = document.createElement("div");
  body.className = "mcq-passage-body";
  body.innerHTML = data.passageText;

  box.append(head, body);
  setPassageCollapsed(box, false);
  return box;
}

// =====================================================
//  RENDER — build every .mcq-card from JSON data
// =====================================================
function renderAllCards(list) {
  const container = document.getElementById("mcq-list");
  if (!container) return;

  const frag = document.createDocumentFragment();
  allCards = [];

  list.forEach((data) => {
    const card = buildCard(data);
    allCards.push(card);
    frag.appendChild(card);
  });

  container.appendChild(frag);
  renumberVisibleCards();
}

// =====================================================
//  DYNAMIC BADGE NUMBERING
//  The little blue "MCQ N (...)" badge always counts 1..N
//  within whatever is CURRENTLY visible (All questions, or
//  a single topic filter) — it is NOT the same as data.qNum.
//  qNum stays fixed forever and is what bookmarks/notes/test
//  mode key off of, so filtering never breaks saved state.
// =====================================================
function renumberVisibleCards() {
  let n = 0;
  allCards.forEach((card) => {
    if (card.style.display === "none") return;
    n += 1;
    if (card._tagEl) {
      const suffix = extractPaperSuffix(card._paperTag);
      card._tagEl.textContent = suffix ? `MCQ ${n} ${suffix}` : `MCQ ${n}`;
    }
  });
  updatePassageVisibility();
}

// Pulls a trailing "(...)" annotation — e.g. "(Past Paper 2025)" — off the
// original static tag string, so it can be re-attached to the dynamic
// number without dragging along the old fixed MCQ number.
function extractPaperSuffix(tag) {
  if (!tag) return "";
  const m = tag.match(/\(([^)]*)\)\s*$/);
  return m ? `(${m[1]})` : "";
}

function buildCard(data) {
  const card = document.createElement("div");
  card.className = "mcq-card";
  card.id = `card-q${data.qNum}`;

  // ---- header row: tag + collapse toggle (left), bookmark + note (right) ----
  const headerDiv = document.createElement("div");
  headerDiv.className = "card-header";

  const leftDiv = document.createElement("div");
  leftDiv.className = "card-header-left";

  const tagEl = document.createElement("span");
  tagEl.className = "tag";
  // Badge text is filled in by renumberVisibleCards() right after the
  // card list is built/filtered — it reflects position within the
  // CURRENT view (All / a specific topic), not a fixed JSON value.
  card._tagEl = tagEl;
  card._paperTag = data.tag || ""; // e.g. "(Past Paper 2025)" suffix, if any
  leftDiv.appendChild(tagEl);

  const colBtn = document.createElement("button");
  colBtn.className = "collapse-toggle";
  colBtn.textContent = "▼ Hide";
  colBtn.onclick = () => toggleCard(card, colBtn);
  leftDiv.appendChild(colBtn);

  const actionsDiv = document.createElement("div");
  actionsDiv.className = "card-actions";

  const bmBtn = document.createElement("button");
  bmBtn.className = "icon-btn";
  bmBtn.title = "Bookmark this question";
  bmBtn.innerHTML = "🔖";
  bmBtn.onclick = () => toggleBookmark(data.qNum, card, bmBtn);
  actionsDiv.appendChild(bmBtn);

  const noteBtn = document.createElement("button");
  noteBtn.className = "icon-btn";
  noteBtn.title = "Add/edit note";
  noteBtn.innerHTML = "📝";
  noteBtn.onclick = () => toggleNoteEditor(data.qNum, card);
  actionsDiv.appendChild(noteBtn);

  headerDiv.appendChild(leftDiv);
  headerDiv.appendChild(actionsDiv);
  card.appendChild(headerDiv);

  // ---- shared reading passage (only for questions with a passageId) ----
  if (data.passageText) {
    const pBox = buildPassageBox(data);
    card._passageBox = pBox;
    card._passageId = data.passageId;
    card._clozeMode = data.blankNum !== undefined && data.blankNum !== null;
    card.appendChild(pBox);
  }

  // ---- question text (always visible, outside the collapsible body) ----
  const questionEl = document.createElement("div");
  questionEl.className = "mcq-question";
  questionEl.innerHTML = data.question || "(no question text)";
  card.appendChild(questionEl);

  // ---- collapsible body: options + explanation + notes ----
  const body = document.createElement("div");
  body.className = "collapsible";

  const optUl = document.createElement("ul");
  optUl.className = "options";
  (data.options || []).forEach((opt, i) => {
    const li = document.createElement("li");
    li.textContent = opt.text;
    if (i === data.correctIndex || opt.correct) li.classList.add("correct");
    optUl.appendChild(li);
  });
  body.appendChild(optUl);

  if (data.explanation) {
    const expDiv = document.createElement("div");
    expDiv.className = "explanation";
    expDiv.textContent = data.explanation;
    body.appendChild(expDiv);
  }

  // ---- user note area ----
  const noteArea = document.createElement("div");
  noteArea.className = "user-note-area";
  noteArea.id = `note-area-${data.qNum}`;

  const noteDisplay = document.createElement("div");
  noteDisplay.className = "user-note-display";
  noteDisplay.id = `note-display-${data.qNum}`;
  noteDisplay.style.display = "none";

  const noteTA = document.createElement("textarea");
  noteTA.className = "user-note-textarea";
  noteTA.id = `note-ta-${data.qNum}`;
  noteTA.placeholder = "Type your note here…";

  const noteBtns = document.createElement("div");
  noteBtns.className = "note-btns";
  noteBtns.id = `note-btns-${data.qNum}`;
  noteBtns.style.display = "none";

  const saveNoteBtn = document.createElement("button");
  saveNoteBtn.className = "btn btn-primary";
  saveNoteBtn.style.fontSize = "0.78em";
  saveNoteBtn.textContent = "💾 Save";
  saveNoteBtn.onclick = () => saveNote(data.qNum);

  const delNoteBtn = document.createElement("button");
  delNoteBtn.className = "btn btn-danger";
  delNoteBtn.style.fontSize = "0.78em";
  delNoteBtn.textContent = "🗑 Delete";
  delNoteBtn.onclick = () => deleteNote(data.qNum);

  const cancelNoteBtn = document.createElement("button");
  cancelNoteBtn.className = "btn btn-secondary";
  cancelNoteBtn.style.fontSize = "0.78em";
  cancelNoteBtn.textContent = "Cancel";
  cancelNoteBtn.onclick = () => closeNoteEditor(data.qNum);

  noteBtns.append(saveNoteBtn, delNoteBtn, cancelNoteBtn);
  noteArea.append(noteDisplay, noteTA, noteBtns);
  body.appendChild(noteArea);

  card.appendChild(body);

  // ---- restore saved state ----
  loadBookmark(data.qNum, card, bmBtn);
  loadNote(data.qNum, noteDisplay);

  return card;
}

// =====================================================
//  COLLAPSE / EXPAND
// =====================================================
function setCardCollapsed(card, collapsed) {
  const body = card.querySelector(".collapsible");
  const btn = card.querySelector(".collapse-toggle");
  if (!body || !btn) return;
  if (collapsed) {
    body.style.maxHeight = body.scrollHeight + "px"; // trigger from expanded
    requestAnimationFrame(() => {
      body.style.maxHeight = body.scrollHeight + "px";
      requestAnimationFrame(() => {
        body.classList.add("collapsed");
      });
    });
    btn.textContent = "▶ Show";
  } else {
    body.classList.remove("collapsed");
    body.style.maxHeight = body.scrollHeight + "px";
    setTimeout(() => {
      body.style.maxHeight = "none";
    }, 320);
    btn.textContent = "▼ Hide";
  }
}

function toggleCard(card, btn) {
  const body = card.querySelector(".collapsible");
  if (!body) return;
  const isCollapsed = body.classList.contains("collapsed");
  setCardCollapsed(card, !isCollapsed);
}

function collapseAll() {
  allCards.forEach((c) => setCardCollapsed(c, true));
  showToast("All explanations collapsed");
}

function expandAll() {
  allCards.forEach((c) => setCardCollapsed(c, false));
  showToast("All explanations expanded");
}

// =====================================================
//  TOPIC FILTER BAR (Notes view) — only appears when the
//  JSON's questions carry a "topic" field.
// =====================================================
function injectTopicFilterBar() {
  const list = document.getElementById("mcq-list");
  if (!list || !list.parentElement) return;

  // Topics are optional. Subjects without topics still get All + Bookmarked.
  const topics = [...new Set(mcqData.map((d) => d.topic).filter(Boolean))];

  const bar = document.createElement("div");
  bar.id = "topic-filter-bar";
  bar.style.cssText =
    "display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px;";

  function makeChip(label, value, isActive) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "btn btn-secondary topic-chip";
    chip.dataset.topic = value;
    chip.textContent = label;
    chip.style.cssText = `font-size: 0.85em; padding: 6px 14px; border-radius: 20px;${
      isActive ? " outline: 2px solid var(--btn-primary);" : ""
    }`;
    chip.onclick = () => filterByTopic(value);
    return chip;
  }

  bar.appendChild(makeChip(`📚 All (${mcqData.length})`, "all", true));
  topics.forEach((topic) => {
    const count = mcqData.filter((d) => d.topic === topic).length;
    bar.appendChild(makeChip(`${topic} (${count})`, topic, false));
  });
  bar.appendChild(
    makeChip(`⭐ Bookmarked (${countBookmarks()})`, BOOKMARK_FILTER, false),
  );

  list.parentElement.insertBefore(bar, list);

  // Message shown when the current filter has no questions
  // (e.g. the Bookmarked filter while nothing is bookmarked yet).
  const empty = document.createElement("div");
  empty.id = "filter-empty-msg";
  empty.textContent =
    "⭐ No bookmarked questions yet. Tap the bookmark icon on any question, or answer wrong in Test mode and it will be added automatically.";
  empty.style.cssText =
    "display: none; padding: 20px; text-align: center; opacity: 0.8; font-style: italic;";
  list.parentElement.insertBefore(empty, list);
}

function filterByTopic(topic) {
  currentTopicFilter = topic;

  document.querySelectorAll(".topic-chip").forEach((chip) => {
    chip.style.outline =
      chip.dataset.topic === topic ? "2px solid var(--btn-primary)" : "none";
  });

  applyTopicFilter();
  renumberVisibleCards();

  if (topic === "all") showToast("Showing all questions");
  else if (topic === BOOKMARK_FILTER) showToast("Showing bookmarked questions ⭐");
  else showToast(`Filtered: ${topic}`);
}

// Shows/hides cards according to the active chip (All / a topic / Bookmarked)
function applyTopicFilter() {
  let visible = 0;
  allCards.forEach((card, i) => {
    const data = mcqData[i];
    let show;
    if (currentTopicFilter === "all") show = true;
    else if (currentTopicFilter === BOOKMARK_FILTER)
      show = isBookmarked(data.qNum);
    else show = data.topic === currentTopicFilter;
    card.style.display = show ? "" : "none";
    if (show) visible++;
  });

  const empty = document.getElementById("filter-empty-msg");
  if (empty) empty.style.display = visible === 0 ? "block" : "none";
}

function countBookmarks() {
  return mcqData.filter((d) => isBookmarked(d.qNum)).length;
}

// Called every time a bookmark is added/removed (Notes view, Test mode,
// or the automatic bookmarking after a test answer). Keeps the chip's
// count right, and refreshes the list if the Bookmarked filter is open.
function refreshBookmarkFilter() {
  refreshTestTopicSelect();
  const chip = document.querySelector(
    `.topic-chip[data-topic="${BOOKMARK_FILTER}"]`,
  );
  if (chip) chip.textContent = `⭐ Bookmarked (${countBookmarks()})`;

  if (currentTopicFilter === BOOKMARK_FILTER) {
    applyTopicFilter();
    renumberVisibleCards();
  }
}

// =====================================================
//  JUMP TO QUESTION
// =====================================================
function jumpToQ() {
  const val = parseInt(document.getElementById("jump-input").value);
  if (!val) {
    showToast("Enter a question number");
    return;
  }

  const target = document.getElementById(`card-q${val}`);
  if (target) {
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.style.transition = "box-shadow 0.2s";
    target.style.boxShadow = "0 0 0 3px #3b82f6";
    setTimeout(() => {
      target.style.boxShadow = "";
    }, 1500);
    showToast(`Jumped to Q${val}`);
  } else {
    showToast(`Q${val} not found`);
  }
}

// =====================================================
//  DARK MODE
// =====================================================
function toggleDark() {
  const on = document.body.classList.toggle("dark");
  localStorage.setItem("mcq-dark", on ? "1" : "0"); // shared UI preference across all subjects
  const dt = document.getElementById("dark-toggle");
  if (dt) dt.textContent = on ? "☀️ Light Mode" : "🌙 Dark Mode";
  const dtTest = document.getElementById("dark-toggle-test");
  if (dtTest) dtTest.textContent = on ? "☀️" : "🌙";
}

function restoreDarkMode() {
  if (localStorage.getItem("mcq-dark") === "1") {
    document.body.classList.add("dark");
    const dt = document.getElementById("dark-toggle");
    if (dt) dt.textContent = "☀️ Light Mode";
  }
}

// =====================================================
//  BOOKMARKS
// =====================================================
// Shared read/write helpers — keyed by qNum, so a question's bookmark
// state is the same whether it was set from the Notes view or from
// Test mode.
function isBookmarked(qNum) {
  return localStorage.getItem(`${STORAGE_PREFIX}-bm-${qNum}`) === "1";
}

function setBookmarked(qNum, on) {
  const key = `${STORAGE_PREFIX}-bm-${qNum}`;
  if (on) {
    localStorage.setItem(key, "1");
  } else {
    localStorage.removeItem(key);
  }
  refreshBookmarkFilter();
}

// Keeps the Notes-view card (if it's been rendered) visually in sync
// whenever a bookmark is toggled from somewhere else, e.g. Test mode.
function syncBookmarkCard(qNum, on) {
  const card = document.getElementById(`card-q${qNum}`);
  if (!card) return;
  card.classList.toggle("bookmarked", on);
  const btn = card.querySelector(".card-actions .icon-btn");
  if (btn) btn.classList.toggle("active", on);
}

function toggleBookmark(qNum, card, btn) {
  const on = !isBookmarked(qNum);
  setBookmarked(qNum, on);
  card.classList.toggle("bookmarked", on);
  btn.classList.toggle("active", on);
  showToast(on ? `Q${qNum} bookmarked ⭐` : `Q${qNum} bookmark removed`);
}

function loadBookmark(qNum, card, btn) {
  if (isBookmarked(qNum)) {
    card.classList.add("bookmarked");
    btn.classList.add("active");
  }
}

// Bookmark toggle for Test mode — no .mcq-card involved, just the
// single test-panel button, plus keeping the Notes-view card in sync.
function toggleTestBookmark() {
  const data = testQueue[testCurrent];
  if (!data) return;
  const on = !isBookmarked(data.qNum);
  setBookmarked(data.qNum, on);
  updateTestBookmarkBtn(data.qNum);
  syncBookmarkCard(data.qNum, on);
  showToast(on ? `Q${data.qNum} bookmarked ⭐` : `Q${data.qNum} bookmark removed`);
}

function updateTestBookmarkBtn(qNum) {
  const btn = document.getElementById("test-bookmark-btn");
  if (!btn) return;
  btn.classList.toggle("active", isBookmarked(qNum));
}

// =====================================================
//  NOTES
// =====================================================
function toggleNoteEditor(qNum, card) {
  const ta = document.getElementById(`note-ta-${qNum}`);
  const btns = document.getElementById(`note-btns-${qNum}`);
  const isOpen = ta.style.display === "block";
  if (isOpen) {
    closeNoteEditor(qNum);
  } else {
    ta.value = localStorage.getItem(`${STORAGE_PREFIX}-note-${qNum}`) || "";
    ta.style.display = "block";
    btns.style.display = "flex";
    ta.focus();
    const body = card.querySelector(".collapsible");
    if (body && body.classList.contains("collapsed")) {
      setCardCollapsed(card, false);
    }
  }
}

function saveNote(qNum) {
  const ta = document.getElementById(`note-ta-${qNum}`);
  const disp = document.getElementById(`note-display-${qNum}`);
  const text = ta.value.trim();
  if (text) {
    localStorage.setItem(`${STORAGE_PREFIX}-note-${qNum}`, text);
    disp.textContent = "📝 " + text;
    disp.style.display = "block";
    showToast("Note saved!");
  } else {
    deleteNote(qNum);
    return;
  }
  closeNoteEditor(qNum);
}

function deleteNote(qNum) {
  localStorage.removeItem(`${STORAGE_PREFIX}-note-${qNum}`);
  const disp = document.getElementById(`note-display-${qNum}`);
  if (disp) {
    disp.textContent = "";
    disp.style.display = "none";
  }
  closeNoteEditor(qNum);
  showToast("Note deleted");
}

function closeNoteEditor(qNum) {
  const ta = document.getElementById(`note-ta-${qNum}`);
  const btns = document.getElementById(`note-btns-${qNum}`);
  if (ta) ta.style.display = "none";
  if (btns) btns.style.display = "none";
}

function loadNote(qNum, disp) {
  const saved = localStorage.getItem(`${STORAGE_PREFIX}-note-${qNum}`);
  if (saved) {
    disp.textContent = "📝 " + saved;
    disp.style.display = "block";
  }
}

// =====================================================
//  TEST MODE
// =====================================================
let testQueue = [];
let testCurrent = 0;
let testAnswers = {};
let testTotal = 0;
let kbFocusIdx = -1; // keyboard-highlighted option index
let testPassageOpen = {}; // test position -> passage open/closed (user's own toggle, per session)

// ---- stopwatch (test mode) ----
// Starts when a test (or a retry) starts, is shown on EVERY test question
// next to "Question X of Y", and is frozen + reported on the results page.
// Based on Date.now() (not tick counting), so it stays accurate even if the
// browser throttles timers while the tab is in the background.
let testStartedAt = 0; // Date.now() at the start of the current attempt
let testTimerId = null; // setInterval handle (null = not running)
let testElapsedMs = 0; // frozen total, set when the test is finished
let testTimerEl = null; // the single <span> that shows the time

function formatElapsed(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function getTestTimerEl() {
  if (!testTimerEl) {
    testTimerEl = document.createElement("span");
    testTimerEl.id = "test-timer";
    testTimerEl.className = "test-timer";
    testTimerEl.title = "Time since the test started";
  }
  return testTimerEl;
}

function updateTestTimer() {
  getTestTimerEl().textContent = "⏱ " + formatElapsed(Date.now() - testStartedAt);
}

function startTestTimer() {
  stopTestTimer();
  testStartedAt = Date.now();
  testElapsedMs = 0;
  updateTestTimer();
  testTimerId = setInterval(updateTestTimer, 250);
}

function stopTestTimer() {
  if (testTimerId !== null) {
    clearInterval(testTimerId);
    testTimerId = null;
  }
}

// Stops the clock and keeps the final value on screen + in testElapsedMs.
function freezeTestTimer() {
  if (testTimerId === null) return; // already stopped
  testElapsedMs = Date.now() - testStartedAt;
  stopTestTimer();
  getTestTimerEl().textContent = "⏱ " + formatElapsed(testElapsedMs);
}

// Returns a COPY of the question with its options array shuffled into a
// random order, and correctIndex recalculated to point at wherever the
// correct option landed. The original mcqData object is never mutated,
// so Notes view keeps showing options in their fixed JSON order.
function shuffleQuestionOptions(data) {
  if (!data.options || data.options.length < 2) return data; // nothing to shuffle

  const order = data.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }

  return {
    ...data,
    options: order.map((origIdx) => data.options[origIdx]),
    correctIndex: order.indexOf(data.correctIndex),
  };
}

function enterTestMode() {
  if (!mcqData.length) {
    showToast("Questions are still loading, try again in a moment");
    return;
  }
  ensureTopicSelect();
  document.body.classList.add("test-mode");
  document.getElementById("test-setup").style.display = "block";
  document.getElementById("test-active").style.display = "none";
  document.getElementById("test-results").style.display = "none";
}

// =====================================================
//  TOPIC FILTER (only appears when the JSON's questions
//  carry a "topic" field — e.g. subject/english/english.json.
//  Subjects without a "topic" field are unaffected.)
// =====================================================
// Test-mode dropdown. It is ALWAYS created now (even for subjects without
// topics, e.g. math): "All", the topics (if the JSON has any), and a
// "⭐ Bookmarked" option that tests only the bookmarked questions.
let testBookmarkMode = false; // true when the running test came from the ⭐ Bookmarked option

// Questions that can be tested for a given dropdown value.
function selectablePool(value) {
  const pool = mcqData.filter((d) => d.correctIndex >= 0);
  if (value === BOOKMARK_FILTER) return pool.filter((d) => isBookmarked(d.qNum));
  if (value && value !== "all") return pool.filter((d) => d.topic === value);
  return pool;
}

// ---- From / To range (replaces the old "Count" box) --------------------
// Range is by question number (qNum, the same number shown as "MCQ n").
// The boxes are always PRE-FILLED with the lowest / highest qNum of the
// chosen pool (All, a topic, or Bookmarked) and can never go outside it.
// The old Count input is kept in the DOM but hidden.

// Lowest / highest qNum available for the current dropdown choice.
function testRangeBounds() {
  const select = document.getElementById("test-topic");
  if (!select) return null;
  const base = selectablePool(select.value);
  if (!base.length) return null;
  const nums = base.map((d) => d.qNum);
  return { lo: Math.min(...nums), hi: Math.max(...nums) };
}

// Current From/To, clamped into the available bounds (empty box = bound).
function getTestRange() {
  const b = testRangeBounds();
  if (!b) return { from: 1, to: 0 }; // nothing available -> empty range
  const clamp = (v) => Math.min(b.hi, Math.max(b.lo, v));
  const f = parseInt(document.getElementById("test-from")?.value);
  const t = parseInt(document.getElementById("test-to")?.value);
  return {
    from: Number.isNaN(f) ? b.lo : clamp(f),
    to: Number.isNaN(t) ? b.hi : clamp(t),
  };
}

function rangedPool(topic) {
  const { from, to } = getTestRange();
  return selectablePool(topic).filter((d) => d.qNum >= from && d.qNum <= to);
}

// Only the "N questions selected" hint (safe to call while typing).
function updateTestRangeInfo() {
  const select = document.getElementById("test-topic");
  const info = document.getElementById("test-range-info");
  if (!select || !info) return;
  const n = rangedPool(select.value).length;
  info.textContent = `${n} question${n === 1 ? "" : "s"} selected`;
}

// resetValues=true -> refill with the full range (lowest..highest).
// resetValues=false -> keep what was typed, but clamp it into the bounds.
// Called on dropdown change, on entering/leaving test setup, and when the
// bookmark set changes — NOT on every keystroke (that would fight typing).
function updateTestRange(resetValues) {
  const fromEl = document.getElementById("test-from");
  const toEl = document.getElementById("test-to");
  if (!fromEl || !toEl) return;
  const b = testRangeBounds();
  if (b) {
    fromEl.min = toEl.min = String(b.lo);
    fromEl.max = toEl.max = String(b.hi);
    if (resetValues) {
      fromEl.value = String(b.lo);
      toEl.value = String(b.hi);
    } else {
      const r = getTestRange(); // already clamped, empty -> bound
      fromEl.value = String(r.from);
      toEl.value = String(r.to);
    }
  } else {
    fromEl.value = "";
    toEl.value = "";
  }
  updateTestRangeInfo();
}

// Keeps the ⭐ Bookmarked count in the dropdown fresh and the Count box's max right.
function refreshTestTopicSelect() {
  const select = document.getElementById("test-topic");
  if (!select) return;
  const opt = select.querySelector(`option[value="${BOOKMARK_FILTER}"]`);
  if (opt) opt.textContent = `⭐ Bookmarked (${countBookmarks()})`;
  updateTestRange(false);
}

function ensureTopicSelect() {
  if (document.getElementById("test-topic")) {
    refreshTestTopicSelect(); // already injected — just refresh the bookmarked count
    updateTestRange(true); // entering test setup: start with the full range
    return;
  }

  const topics = [...new Set(mcqData.map((d) => d.topic).filter(Boolean))];

  const countLabel = document.getElementById("test-count")?.closest("label");
  const row = countLabel?.parentElement;
  if (!row) return;

  const label = document.createElement("label");
  label.style.cssText =
    "display: flex; flex-direction: column; gap: 4px; font-size: 0.9em; font-weight: 600;";
  label.textContent = topics.length ? "Topic" : "Questions";

  const select = document.createElement("select");
  select.id = "test-topic";
  select.style.cssText =
    "padding: 6px 10px; border-radius: 7px; border: 1.5px solid var(--input-border); background: var(--input-bg); color: var(--text); font-size: 1em; outline: none; cursor: pointer;";

  const allOpt = document.createElement("option");
  allOpt.value = "all";
  allOpt.textContent = topics.length
    ? `📚 All Topics (${mcqData.length})`
    : `📚 All Questions (${mcqData.length})`;
  select.appendChild(allOpt);

  topics.forEach((topic) => {
    const count = mcqData.filter((d) => d.topic === topic).length;
    const opt = document.createElement("option");
    opt.value = topic;
    opt.textContent = `${topic} (${count})`;
    select.appendChild(opt);
  });

  const bmOpt = document.createElement("option");
  bmOpt.value = BOOKMARK_FILTER;
  bmOpt.textContent = `⭐ Bookmarked (${countBookmarks()})`;
  select.appendChild(bmOpt);

  select.addEventListener("change", () => {
    refreshTestTopicSelect();
    updateTestRange(true);
  });

  label.appendChild(select);
  row.insertBefore(label, countLabel); // Topic first, then Range, then Order

  // From / To range (replaces Count)
  const rangeLabel = document.createElement("label");
  rangeLabel.style.cssText =
    "display: flex; flex-direction: column; gap: 4px; font-size: 0.9em; font-weight: 600;";
  rangeLabel.textContent = "Questions (from - to)";
  const inputCss =
    "width: 76px; padding: 6px 10px; border-radius: 7px; border: 1.5px solid var(--input-border); background: var(--input-bg); color: var(--text); font-size: 1em; outline: none;";
  const rangeRow = document.createElement("div");
  rangeRow.style.cssText = "display: flex; align-items: center; gap: 6px;";
  const fromEl = document.createElement("input");
  fromEl.type = "number";
  fromEl.id = "test-from";
  fromEl.style.cssText = inputCss;
  const dash = document.createElement("span");
  dash.textContent = "to";
  dash.style.fontWeight = "400";
  const toEl = document.createElement("input");
  toEl.type = "number";
  toEl.id = "test-to";
  toEl.style.cssText = inputCss;
  [fromEl, toEl].forEach((el) => {
    el.addEventListener("input", updateTestRangeInfo); // live count while typing
    el.addEventListener("change", () => updateTestRange(false)); // clamp when done typing
  });
  rangeRow.append(fromEl, dash, toEl);
  const info = document.createElement("span");
  info.id = "test-range-info";
  info.style.cssText = "font-size: 0.8em; font-weight: 400; opacity: 0.75;";
  rangeLabel.append(rangeRow, info);
  row.insertBefore(rangeLabel, countLabel);
  countLabel.style.display = "none"; // old Count box is no longer used

  refreshTestTopicSelect();
  updateTestRange(true);
}

function exitTestMode() {
  stopTestTimer();
  document.body.classList.remove("test-mode");
  document.getElementById("test-active").style.display = "none";
  document.getElementById("test-results").style.display = "none";
  document.getElementById("test-setup").style.display = "block";
  refreshTestTopicSelect();
  updateTestRange(true);
}

function startTest() {
  const order = document.getElementById("test-order").value;
  const topicSel = document.getElementById("test-topic");
  const topic = topicSel ? topicSel.value : "all";

  let pool = selectablePool(topic);
  if (topic === BOOKMARK_FILTER && !pool.length) {
    showToast("⭐ No bookmarked questions to test yet");
    return;
  }
  testBookmarkMode = topic === BOOKMARK_FILTER;

  // From / To (by qNum), clamped into the available questions. The test uses
  // every question inside the range.
  const { from, to } = getTestRange();
  if (from > to) {
    showToast("'From' must be less than or equal to 'To'");
    updateTestRange(false);
    return;
  }
  updateTestRange(false); // write the clamped values back into the boxes
  pool = pool.filter((d) => d.qNum >= from && d.qNum <= to);
  if (!pool.length) {
    showToast("No questions in this range");
    return;
  }
  const count = pool.length;

  if (order === "shuffle") {
    pool = pool.sort(() => Math.random() - 0.5);
  }

  testQueue = pool.slice(0, count).map(shuffleQuestionOptions);
  testTotal = testQueue.length;
  testCurrent = 0;
  testAnswers = {};
  testPassageOpen = {};

  document.getElementById("test-setup").style.display = "none";
  document.getElementById("test-active").style.display = "block";
  document.getElementById("test-results").style.display = "none";

  const testJumpInput = document.getElementById("test-jump-input");
  if (testJumpInput) testJumpInput.max = String(testTotal);

  startTestTimer();
  renderTestQuestion();
}

function renderTestQuestion() {
  const data = testQueue[testCurrent];
  const label = document.getElementById("test-progress-label");
  const qTag = document.getElementById("test-q-tag");
  const qText = document.getElementById("test-question");
  const optUl = document.getElementById("test-options");
  const expDiv = document.getElementById("test-explanation");
  const btnNext = document.getElementById("btn-next");
  const btnPrev = document.getElementById("btn-prev");
  const btnFinish = document.getElementById("btn-finish");

  label.textContent = `Question ${testCurrent + 1} of ${testTotal}`;
  label.appendChild(getTestTimerEl()); // textContent above clears children, so re-attach every render
  qTag.textContent = data.tag;
  qText.innerHTML = buildTestQuestionHTML(data);
  bindTestPassageToggle(qText);
  expDiv.style.display = "none";
  expDiv.textContent = data.explanation || "";
  kbFocusIdx = -1; // reset keyboard focus on each new question

  const dtTest = document.getElementById("dark-toggle-test");
  if (dtTest)
    dtTest.textContent = document.body.classList.contains("dark")
      ? "☀️"
      : "🌙";

  updateTestBookmarkBtn(data.qNum);

  optUl.innerHTML = "";
  const answered = testAnswers[testCurrent];
  const isAnswered = answered !== undefined;

  // Cards with only 1 option — show as "Reveal Answer" card
  if (data.options.length === 1) {
    const li = document.createElement("li");
    if (isAnswered) {
      li.textContent = data.options[0].text;
      li.classList.add("selected-correct", "locked");
    } else {
      li.textContent = "👁 Click to Reveal Answer";
      li.style.cursor = "pointer";
      li.style.fontStyle = "italic";
      li.style.color = "var(--btn-primary)";
      li.onclick = () => answerQuestion(0);
    }
    optUl.appendChild(li);
  } else {
    data.options.forEach((opt, i) => {
      const li = document.createElement("li");
      li.textContent = opt.text;

      if (isAnswered) {
        li.classList.add("locked");
        if (i === data.correctIndex) {
          li.classList.add(
            answered === i ? "selected-correct" : "reveal-correct",
          );
        } else if (i === answered && answered !== data.correctIndex) {
          li.classList.add("selected-wrong");
        }
      } else {
        li.onclick = () => answerQuestion(i);
      }
      optUl.appendChild(li);
    });
  }

  if (isAnswered && data.explanation) {
    expDiv.style.display = "block"; // subjects without explanations (e.g. math) show no empty box
  }

  btnPrev.disabled = testCurrent === 0;
  const isLast = testCurrent === testTotal - 1;
  btnNext.style.display = isLast ? "none" : "inline-block";
  btnFinish.style.display = isLast ? "inline-block" : "none";
}

// Test mode: prepend the shared passage (if any) to the question. Open by
// default, but collapsed when the previous question in this test used the
// same passage. The reader's own open/close choice is remembered per
// question so answering (which re-renders) never flips it back.
function buildTestQuestionHTML(data) {
  if (!data.passageText) return data.question;
  const prev = testQueue[testCurrent - 1];
  const isCloze = data.blankNum !== undefined && data.blankNum !== null;
  const sameAsPrev =
    !isCloze && !!(prev && prev.passageId && prev.passageId === data.passageId);
  const open =
    testPassageOpen[testCurrent] !== undefined
      ? testPassageOpen[testCurrent]
      : !sameAsPrev;
  const title = data.passageTitle || "Reading passage";
  return (
    `<details class="test-passage"${open ? " open" : ""}>` +
    `<summary>📖 ${title}</summary>` +
    `<div class="test-passage-body">${data.passageText}</div>` +
    `</details>` +
    `<div class="test-q-line">${data.question}</div>`
  );
}

function bindTestPassageToggle(qText) {
  const det = qText.querySelector("details.test-passage");
  if (!det) return;
  const pos = testCurrent;
  det.addEventListener("toggle", () => {
    testPassageOpen[pos] = det.open;
  });
}

function answerQuestion(choiceIdx) {
  testAnswers[testCurrent] = choiceIdx;
  // In a ⭐ Bookmarked test, right/wrong answers never change bookmark status.
  if (!testBookmarkMode) autoBookmarkFromAnswer(testQueue[testCurrent], choiceIdx);
  renderTestQuestion();
}

// Automatic bookmarking while giving a test:
//  - wrong answer  -> bookmark the question (if it isn't already)
//  - right answer  -> remove the bookmark (if it was bookmarked)
function autoBookmarkFromAnswer(data, choiceIdx) {
  if (!data || data.options.length === 1) return; // "reveal answer" cards have no right/wrong
  const correct = choiceIdx === data.correctIndex;
  const marked = isBookmarked(data.qNum);

  if (!correct && !marked) {
    setBookmarked(data.qNum, true);
    syncBookmarkCard(data.qNum, true);
    showToast(`Q${data.qNum} wrong, bookmarked ⭐`);
  } else if (correct && marked) {
    setBookmarked(data.qNum, false);
    syncBookmarkCard(data.qNum, false);
    showToast(`Q${data.qNum} correct, bookmark removed`);
  }
}

function testNav(dir) {
  testCurrent = Math.max(0, Math.min(testTotal - 1, testCurrent + dir));
  renderTestQuestion();
}

function finishTest() {
  freezeTestTimer();
  let correct = 0;
  testQueue.forEach((data, i) => {
    if (testAnswers[i] === data.correctIndex) correct++;
  });

  document.getElementById("test-active").style.display = "none";
  document.getElementById("test-results").style.display = "block";

  const pct = Math.round((correct / testTotal) * 100);
  const circle = document.getElementById("score-display");
  circle.innerHTML = `${pct}%<span>${correct} / ${testTotal}</span>`;

  const msg = document.getElementById("result-msg");
  const det = document.getElementById("result-detail");
  if (pct >= 80) {
    msg.textContent = "🎉 Excellent Work!";
  } else if (pct >= 60) {
    msg.textContent = "👍 Good Job!";
  } else if (pct >= 40) {
    msg.textContent = "📖 Keep Studying!";
  } else {
    msg.textContent = "💪 Don't Give Up!";
  }
  det.textContent = `You answered ${correct} out of ${testTotal} questions correctly (${pct}%).`;

  let timeEl = document.getElementById("result-time");
  if (!timeEl) {
    timeEl = document.createElement("p");
    timeEl.id = "result-time";
    timeEl.style.cssText = "font-weight: 700; color: var(--heading); margin: 6px 0 0;";
    det.insertAdjacentElement("afterend", timeEl);
  }
  const avgSec = testTotal ? Math.round(testElapsedMs / 1000 / testTotal) : 0;
  timeEl.textContent = `⏱ Time taken: ${formatElapsed(testElapsedMs)} (about ${avgSec}s per question)`;
}

function retryTest() {
  testCurrent = 0;
  testAnswers = {};
  testPassageOpen = {};
  if (document.getElementById("test-order")?.value === "shuffle") {
    testQueue = testQueue.sort(() => Math.random() - 0.5);
  }
  testQueue = testQueue.map(shuffleQuestionOptions);
  document.getElementById("test-results").style.display = "none";
  document.getElementById("test-active").style.display = "block";
  startTestTimer();
  renderTestQuestion();
}

// =====================================================
//  TEST JUMP
// =====================================================
function testJump() {
  const val = parseInt(document.getElementById("test-jump-input").value);
  if (!val || val < 1) {
    showToast("Enter a valid question number");
    return;
  }
  // "val" is the position within THIS test session (1..testTotal), matching
  // the "Question X of Y" label — not the question's original qNum. That's
  // what the input box is next to, so jump by position.
  if (val > testTotal) {
    showToast(`This test only has ${testTotal} questions`);
    return;
  }
  testCurrent = val - 1;
  renderTestQuestion();
  showToast(`Jumped to question ${val}`);
}

// =====================================================
//  KEYBOARD NAVIGATION (test mode only)
// =====================================================
function getTestOptions() {
  return Array.from(document.querySelectorAll("#test-options li"));
}

function updateKbFocus(items) {
  items.forEach((li, i) => {
    li.classList.toggle("kb-focus", i === kbFocusIdx);
  });
}

// =====================================================
//  STATIC LISTENERS — elements that exist in the base HTML
//  (independent of the fetched question data)
// =====================================================
function setupStaticListeners() {
  const jumpInput = document.getElementById("jump-input");
  if (jumpInput) {
    jumpInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") jumpToQ();
    });
  }

  const testJumpInput = document.getElementById("test-jump-input");
  if (testJumpInput) {
    testJumpInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.stopPropagation();
        testJump();
      }
    });
  }

  document.addEventListener("keydown", function (e) {
    if (!document.body.classList.contains("test-mode")) return;
    const testActive = document.getElementById("test-active");
    if (!testActive || testActive.style.display === "none") return;

    if (document.activeElement === document.getElementById("test-jump-input"))
      return;

    const answered = testAnswers[testCurrent] !== undefined;
    const items = getTestOptions();
    const optCount = items.length;

    switch (e.key) {
      case "ArrowUp":
        e.preventDefault();
        if (optCount === 0) break;
        kbFocusIdx = kbFocusIdx <= 0 ? optCount - 1 : kbFocusIdx - 1;
        updateKbFocus(items);
        break;

      case "ArrowDown":
        e.preventDefault();
        if (optCount === 0) break;
        kbFocusIdx = kbFocusIdx >= optCount - 1 ? 0 : kbFocusIdx + 1;
        updateKbFocus(items);
        break;

      case "Enter":
        e.preventDefault();
        if (answered) {
          const isLast = testCurrent === testTotal - 1;
          if (isLast) finishTest();
          else testNav(1);
        } else if (kbFocusIdx >= 0 && kbFocusIdx < optCount) {
          answerQuestion(kbFocusIdx);
        } else if (optCount === 1) {
          answerQuestion(0);
        }
        break;

      case "ArrowLeft":
      case "Backspace":
        if (
          e.key === "Backspace" &&
          document.activeElement.tagName === "INPUT"
        )
          break;
        e.preventDefault();
        testNav(-1);
        break;

      case "ArrowRight":
        e.preventDefault();
        testNav(1);
        break;
    }
  });
}

// =====================================================
//  TOAST
// =====================================================
let _toastTimer;
function showToast(msg) {
  const t = document.getElementById("toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

// =====================================================
//  PWA SERVICE WORKER
// =====================================================
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js");
}