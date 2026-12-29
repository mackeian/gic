const ALLOWED_LABEL_NAME = "--Allow";
const DISALLOWED_LABEL_NAME = "--Disallow";
const SCREENING_LABEL_NAME = "--Screen";
const BLOCKED_LABEL_NAME = "--Blocked";
const ALL_LABEL_NAMES = [ALLOWED_LABEL_NAME, DISALLOWED_LABEL_NAME, SCREENING_LABEL_NAME, BLOCKED_LABEL_NAME];

const DATABASE_SPREADSHEEET_PROPERTY_NAME = "DATABASE_SPREADSHEET_URL";
const ALLOWED_SENDERS_SHEET_NAME = "ALLOWED SENDERS";
const DISALLOWED_SENDERS_SHEET_NAME = "DISALLOWED SENDERS";
const SETTINGS_SHEET_NAME = "SETTINGS";
const CLEANUP_PREVIEW_SHEET_NAME = "CLEANUP PREVIEW";

const RUN_FUNCTION_NAME = "gic_run";
const CLEANUP_FUNCTION_NAME = "gic_cleanup";
// Trigger functions of earlier versions. init() replaces their triggers.
const LEGACY_FUNCTION_NAMES = [
  "updated_allowed_senders_from_labelled_threads",
  "updated_disallowed_senders_from_labelled_threads",
  "move_unknown_and_disallowed_senders_from_inbox"
];

const NUMBER_THREADS_TO_FILTER_ON = 150;
const MAX_THREADS_TO_TRASH_PER_RUN = 300;
const MAX_RUN_MILLIS = 4.5 * 60 * 1000; // Apps Script stops a run at 6 minutes
const MAX_CONSECUTIVE_ERRORS = 5;
const DAY_MILLIS = 24 * 60 * 60 * 1000;

const AUTO_DOMAIN_SOURCE = "auto: domain";

// name: [default value, description]. Edited by the user in the SETTINGS sheet.
const DEFAULT_SETTINGS = {
  CLEANUP_MODE: ["PREVIEW", "PREVIEW = only list what would be trashed, ON = move it to Trash, OFF = do nothing"],
  TRASH_BLOCKED_AFTER_DAYS: [30, "Age in days before mail labelled --Blocked is moved to Trash"],
  TRASH_SCREENED_AFTER_DAYS: [90, "Age in days before unreviewed mail in --Screen is moved to Trash"],
  BLOCK_DOMAIN_AFTER_SENDERS: [2, "Block a whole domain once this many of its addresses are disallowed (0 = never)"]
};

// Domains many unrelated senders share. These are never blocked automatically.
const SHARED_DOMAINS = [
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "hotmail.se", "live.com", "live.se", "msn.com",
  "yahoo.com", "yahoo.se", "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com",
  "gmx.com", "gmx.de", "gmx.net", "zoho.com", "fastmail.com", "hey.com", "telia.com", "comhem.se", "bredband.net",
  "google.com", "microsoft.com", "apple.com", "amazon.com", "amazonses.com", "github.com", "gitlab.com",
  "linkedin.com", "slack.com", "atlassian.com", "atlassian.net", "zendesk.com", "salesforce.com",
  "hubspot.com", "hubspotemail.net", "sendgrid.net", "mailchimpapp.net", "mcsv.net", "substack.com", "calendly.com"
];

/***
DEPLOY
***/
function doGet(e) {
  init();
  const triggers = _getAllTriggerFunctionNames();
  const labels = GmailApp.getUserLabels().map(label => label.getName());

  const settings = _readSettings(_getDatabaseSpreadsheet());
  const t = HtmlService.createTemplateFromFile("index");
  t.data = {
    database_url: _getDatabaseSpreadsheet().getUrl(),
    settings: settings,
    label_allowed: labels.includes(ALLOWED_LABEL_NAME),
    label_disallowed: labels.includes(DISALLOWED_LABEL_NAME),
    label_screen: labels.includes(SCREENING_LABEL_NAME),
    label_blocked: labels.includes(BLOCKED_LABEL_NAME),
    trigger_run: triggers.includes(RUN_FUNCTION_NAME),
    trigger_cleanup: triggers.includes(CLEANUP_FUNCTION_NAME)
  };
  return t.evaluate();
}

/***
INITIALIZATION
Safe to run again: it only creates what is missing.
***/
function init() {
  const props = PropertiesService.getUserProperties();
  if (!props.getProperty(DATABASE_SPREADSHEEET_PROPERTY_NAME)) {
    const created = SpreadsheetApp.create("GIC - Gmail Inbox Control: Database");
    created.getActiveSheet().setName(ALLOWED_SENDERS_SHEET_NAME);
    props.setProperty(DATABASE_SPREADSHEEET_PROPERTY_NAME, created.getUrl());
    Logger.log("Spreadsheet database created, at url: %s", created.getUrl());
  }

  const spreadsheet = _getDatabaseSpreadsheet();
  _getOrCreateSheet(spreadsheet, ALLOWED_SENDERS_SHEET_NAME);
  _getOrCreateSheet(spreadsheet, DISALLOWED_SENDERS_SHEET_NAME);
  _createMissingSettings(spreadsheet);
  _getLabels();

  const existing = _getAllTriggerFunctionNames();
  if (!existing.includes(RUN_FUNCTION_NAME)) {
    ScriptApp.newTrigger(RUN_FUNCTION_NAME).timeBased().everyMinutes(10).create();
  }
  if (!existing.includes(CLEANUP_FUNCTION_NAME)) {
    ScriptApp.newTrigger(CLEANUP_FUNCTION_NAME).timeBased().everyDays(1).atHour(3).create();
  }
  // Last, so that a failure above leaves the old triggers working.
  ScriptApp.getProjectTriggers()
    .filter(trigger => LEGACY_FUNCTION_NAMES.includes(trigger.getHandlerFunction()))
    .forEach(trigger => ScriptApp.deleteTrigger(trigger));
}

/***
APPLICATION - Triggers
***/

// Every 10 minutes: learn from the user's labels and spam marks, then filter the inbox.
function gic_run() {
  _withLock(() => {
    const ctx = _createContext();
    _learnFromDisallowLabel(ctx);
    _learnFromSpam(ctx);
    _learnFromAllowLabel(ctx);
    _filterInbox(ctx);
  });
}

// Every night: trash old blocked and unreviewed mail, or only list it, depending on CLEANUP_MODE.
function gic_cleanup() {
  _withLock(() => {
    const ctx = _createContext();
    if (ctx.settings.CLEANUP_MODE === "OFF") {
      return;
    }
    const candidates = _findThreadsToTrash(ctx);
    if (ctx.settings.CLEANUP_MODE === "ON") {
      for (let i = 0; i < candidates.length; i += 100) { // Gmail accepts at most 100 at a time
        GmailApp.moveThreadsToTrash(candidates.slice(i, i + 100).map(candidate => candidate.thread));
      }
      Logger.log("🗑️ Moved %s threads to Trash", candidates.length);
    } else {
      _writeCleanupPreview(ctx, candidates);
    }
  });
}

// Lists what cleanup would trash, whatever CLEANUP_MODE is. Never trashes anything.
function gic_preview_cleanup() {
  _withLock(() => {
    const ctx = _createContext();
    _writeCleanupPreview(ctx, _findThreadsToTrash(ctx));
  });
}

// Keeps triggers from earlier versions working until init() has replaced them.
function updated_allowed_senders_from_labelled_threads() { gic_run(); }
function updated_disallowed_senders_from_labelled_threads() { gic_run(); }
function move_unknown_and_disallowed_senders_from_inbox() { gic_run(); }

/***
LEARNING
***/
function _learnFromDisallowLabel(ctx) {
  _forEachThread(ctx, `label:${DISALLOWED_LABEL_NAME}`, thread => {
    _disallowThread(ctx, thread, "label --Disallow");
  });
}

// Gmail does not tell who marked a mail as spam. Mail that carries one of our labels
// was outside Spam when we saw it, so the user must have moved it there. Mail that
// Gmail itself caught has no such label, and is ignored.
function _learnFromSpam(ctx) {
  [SCREENING_LABEL_NAME, ALLOWED_LABEL_NAME].forEach(labelName => {
    _forEachThread(ctx, `in:spam label:${labelName}`, thread => {
      const sender = _getThreadSender(ctx, thread);
      if (sender && _getDomain(sender) !== ctx.ownDomain) {
        ctx.senders.disallow(sender, "marked as spam");
      }
      thread.removeLabel(ctx.labels[SCREENING_LABEL_NAME]);
      thread.removeLabel(ctx.labels[ALLOWED_LABEL_NAME]);
    });
  });
}

function _learnFromAllowLabel(ctx) {
  _forEachThread(ctx, `label:${ALLOWED_LABEL_NAME}`, thread => {
    const sender = _getThreadSender(ctx, thread);
    const labelNames = thread.getLabels().map(label => label.getName());
    // --Allow is also what we put on allowed mail in the inbox. Only on screened or
    // blocked mail is it certain that the user added it, and may it undo a block.
    const isUserChoice = labelNames.includes(SCREENING_LABEL_NAME) || labelNames.includes(BLOCKED_LABEL_NAME);
    const status = sender ? ctx.senders.lookup(sender).status : "allow";

    if (sender && (status === "unknown" || (isUserChoice && status === "block"))) {
      ctx.senders.allow(sender, "label --Allow");
    }
    const isNowBlocked = status === "block" && !isUserChoice;

    thread.removeLabel(ctx.labels[SCREENING_LABEL_NAME]);
    thread.removeLabel(ctx.labels[BLOCKED_LABEL_NAME]);
    if (isNowBlocked || !thread.isInInbox()) {
      thread.removeLabel(ctx.labels[ALLOWED_LABEL_NAME]);
    }
  });
}

/***
FILTERING
***/
function _filterInbox(ctx) {
  _forEachThread(ctx, `in:inbox AND NOT label:${ALLOWED_LABEL_NAME}`, thread => {
    const sender = _getThreadSender(ctx, thread);
    if (!sender || _isAllowed(ctx, thread, sender)) {
      thread.addLabel(ctx.labels[ALLOWED_LABEL_NAME]);
      thread.removeLabel(ctx.labels[SCREENING_LABEL_NAME]);
      thread.removeLabel(ctx.labels[BLOCKED_LABEL_NAME]);
      return;
    }
    if (ctx.senders.lookup(sender).status === "block") {
      Logger.log("🚫 Blocked: %s", sender);
      _moveToBlocked(ctx, thread);
      return;
    }
    Logger.log("🕵🏼‍♂️ Unknown sender, moving to screening: %s", sender);
    thread.addLabel(ctx.labels[SCREENING_LABEL_NAME]);
    thread.moveToArchive();
  });
}

function _isAllowed(ctx, thread, sender) {
  const verdict = ctx.senders.lookup(sender);
  if (verdict.status === "allow") {
    return true;
  }
  if (verdict.status === "block" && !verdict.isAutoDomain) {
    return false;
  }
  // Unknown, or only blocked by a guess about the domain: people the user writes to are allowed.
  if (_hasMessageFromMe(ctx, thread) || _hasSentMailTo(sender)) {
    ctx.senders.allow(sender, "auto: you have emailed them");
    return true;
  }
  return false;
}

function _disallowThread(ctx, thread, source) {
  const sender = _getThreadSender(ctx, thread);
  if (sender) {
    ctx.senders.disallow(sender, source);
    _moveToBlocked(ctx, thread);
  }
  thread.removeLabel(ctx.labels[DISALLOWED_LABEL_NAME]);
}

function _moveToBlocked(ctx, thread) {
  thread.addLabel(ctx.labels[BLOCKED_LABEL_NAME]);
  thread.removeLabel(ctx.labels[SCREENING_LABEL_NAME]);
  thread.removeLabel(ctx.labels[ALLOWED_LABEL_NAME]);
  if (thread.isInInbox()) {
    thread.moveToArchive();
  }
}

/***
CLEANUP
***/
function _findThreadsToTrash(ctx) {
  const candidates = [];
  const seen = {};
  collect(BLOCKED_LABEL_NAME, ctx.settings.TRASH_BLOCKED_AFTER_DAYS, "block");
  collect(SCREENING_LABEL_NAME, ctx.settings.TRASH_SCREENED_AFTER_DAYS, "unknown");
  return candidates;

  function collect(labelName, days, expectedStatus) {
    const cutoff = Date.now() - days * DAY_MILLIS;
    const query = `label:${labelName} older_than:${days}d -in:inbox -is:starred`;
    _forEachThreadInAllPages(ctx, query, thread => {
      if (candidates.length >= MAX_THREADS_TO_TRASH_PER_RUN || seen[thread.getId()]) {
        return;
      }
      const sender = _getThreadSender(ctx, thread);
      const status = sender ? ctx.senders.lookup(sender).status : "allow";
      const hasOtherLabels = thread.getLabels().some(label => !ALL_LABEL_NAMES.includes(label.getName()));
      // The search matches single messages, so every condition is checked for the whole thread.
      const isExpendable = thread.getLastMessageDate().getTime() < cutoff
        && (status === expectedStatus || status === "block")
        && !hasOtherLabels
        && !thread.isInInbox()
        && !thread.hasStarredMessages()
        && !_hasMessageFromMe(ctx, thread);
      if (isExpendable) {
        seen[thread.getId()] = true;
        candidates.push({ thread: thread, sender: sender, labelName: labelName });
      }
    }, () => candidates.length >= MAX_THREADS_TO_TRASH_PER_RUN);
  }
}

function _writeCleanupPreview(ctx, candidates) {
  const sheet = _getOrCreateSheet(ctx.spreadsheet, CLEANUP_PREVIEW_SHEET_NAME);
  const rows = [["Last message", "Sender", "Subject", "Label", "Link"]].concat(candidates.map(candidate => [
    candidate.thread.getLastMessageDate(),
    _asPlainText(candidate.sender),
    _asPlainText(candidate.thread.getFirstMessageSubject()),
    _asPlainText(candidate.labelName),
    candidate.thread.getPermalink()
  ]));
  sheet.clearContents();
  sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  Logger.log("Cleanup preview: %s threads would be moved to Trash", candidates.length);
}

// Subjects come from strangers: stop Sheets from running one as a formula.
function _asPlainText(value) {
  const text = String(value || "");
  return /^[=+\-@]/.test(text) ? "'" + text : text;
}

/***
SENDER LISTS
An entry is one of:
  name@example.com   that address
  @example.com       every address at exactly that domain
  example.com        every address at that domain and its subdomains
Anything else (e.g. "@example") matches as a part of the address.
The most specific entry decides. If both lists have an equally specific one, allow wins.
***/
function _createSenders(spreadsheet, settings, ownDomain) {
  const allowSheet = _getOrCreateSheet(spreadsheet, ALLOWED_SENDERS_SHEET_NAME);
  const blockSheet = _getOrCreateSheet(spreadsheet, DISALLOWED_SENDERS_SHEET_NAME);
  let allowed = _readEntries(allowSheet);
  let blocked = _readEntries(blockSheet);

  function lookup(address) {
    const allow = _bestMatch(allowed, address);
    const block = _bestMatch(blocked, address);
    if (allow.score === 0 && block.score === 0) {
      return { status: "unknown", isAutoDomain: false };
    }
    if (allow.score >= block.score) {
      return { status: "allow", isAutoDomain: false };
    }
    return { status: "block", isAutoDomain: block.entry.source.indexOf(AUTO_DOMAIN_SOURCE) === 0 };
  }

  function allow(address, source) {
    _removeEntry(blockSheet, address);
    blocked = blocked.filter(entry => entry.value !== address);
    if (!allowed.some(entry => entry.value === address)) {
      allowed.push(_appendEntry(allowSheet, address, source));
      Logger.log("✅ Allowed %s (%s)", address, source);
    }
  }

  function disallow(address, source) {
    _removeEntry(allowSheet, address);
    allowed = allowed.filter(entry => entry.value !== address);
    if (blocked.some(entry => entry.value === address)) {
      return;
    }
    blocked.push(_appendEntry(blockSheet, address, source));
    Logger.log("🚫 Disallowed %s (%s)", address, source);
    blockDomainIfRepeated(_getDomain(address));
  }

  function blockDomainIfRepeated(domain) {
    const limit = settings.BLOCK_DOMAIN_AFTER_SENDERS;
    const isShared = SHARED_DOMAINS.some(shared => domain === shared || domain.endsWith("." + shared));
    if (limit === 0 || isShared || domain === ownDomain) {
      return;
    }
    const entry = "@" + domain;
    const hasAllowedSender = allowed.some(item => item.value.endsWith(entry))
      || _bestMatch(allowed, "someone" + entry).score > 0;
    const isBlockedAlready = blocked.some(item => item.value === entry);
    const count = blocked.filter(item => item.value.endsWith(entry) && item.value !== entry).length;
    if (!hasAllowedSender && !isBlockedAlready && count >= limit) {
      blocked.push(_appendEntry(blockSheet, entry, `${AUTO_DOMAIN_SOURCE} (${count} disallowed senders)`));
      Logger.log("🚫 Disallowed the whole domain %s", entry);
    }
  }

  return { lookup: lookup, allow: allow, disallow: disallow };
}

function _bestMatch(entries, address) {
  return entries.reduce((best, entry) => {
    const score = _matchScore(entry.value, address);
    return score > best.score ? { score: score, entry: entry } : best;
  }, { score: 0, entry: null });
}

function _matchScore(value, address) {
  const domain = _getDomain(address);
  if (value === address) return 4;
  if (value === "@" + domain) return 3;
  if (/^[^@\s]+\.[^@\s]+$/.test(value)) {
    return domain === value || domain.endsWith("." + value) ? 2 : 0;
  }
  const isAddressOrDomain = /@[^@\s]+\.[^@\s]+$/.test(value);
  return !isAddressOrDomain && value.length >= 3 && address.includes(value) ? 1 : 0;
}

function _readEntries(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow === 0) {
    return [];
  }
  return sheet.getRange(1, 1, lastRow, 3).getValues()
    .map(row => ({ value: _normalizeEntry(row[0]), source: String(row[2] || "") }))
    .filter(entry => entry.value !== ""); // An empty entry would match every sender
}

function _normalizeEntry(value) {
  const text = String(value || "").trim().toLowerCase();
  return text.includes("<") ? _parseAddress(text) || "" : text;
}

function _appendEntry(sheet, value, source) {
  // The apostrophe stops Sheets from reading "@example.com" as a formula. It is not stored in the value.
  sheet.appendRow([_asPlainText(value), new Date(), source]);
  return { value: value, source: source };
}

function _removeEntry(sheet, value) {
  const lastRow = sheet.getLastRow();
  if (lastRow === 0) {
    return;
  }
  const values = sheet.getRange(1, 1, lastRow, 1).getValues();
  for (let i = values.length - 1; i >= 0; i--) {
    if (_normalizeEntry(values[i][0]) === value) {
      sheet.deleteRow(i + 1);
    }
  }
}

/***
HELPERS
***/
function _createContext() {
  const spreadsheet = _getDatabaseSpreadsheet();
  const settings = _readSettings(spreadsheet);
  const myAddresses = _getMyAddresses(spreadsheet);
  const ownDomain = _getDomain(myAddresses[0]);
  return {
    startedAt: Date.now(),
    spreadsheet: spreadsheet,
    settings: settings,
    labels: _getLabels(),
    myAddresses: myAddresses,
    ownDomain: ownDomain,
    senders: _createSenders(spreadsheet, settings, ownDomain)
  };
}

function _withLock(work) {
  const lock = LockService.getUserLock();
  if (!lock.tryLock(1000)) {
    Logger.log("Another run is in progress, skipping this one.");
    return;
  }
  try {
    work();
  } finally {
    lock.releaseLock();
  }
}

// One failing thread must not stop the others, but if Gmail is down we give up quickly.
// Returns whether there may be more threads to fetch.
function _forEachThread(ctx, query, handle, start) {
  const threads = GmailApp.search(query, start || 0, NUMBER_THREADS_TO_FILTER_ON);
  let consecutiveErrors = 0;
  for (const thread of threads) {
    if (Date.now() - ctx.startedAt > MAX_RUN_MILLIS) {
      Logger.log("Out of time, continuing in the next run.");
      return false;
    }
    try {
      handle(thread);
      consecutiveErrors = 0;
    } catch (error) {
      consecutiveErrors++;
      Logger.log("⚠️ Skipping thread %s: %s", thread.getId(), error);
      if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        throw error;
      }
    }
  }
  return threads.length === NUMBER_THREADS_TO_FILTER_ON;
}

// Only for handlers that don't change what the query matches, or pages would be skipped.
function _forEachThreadInAllPages(ctx, query, handle, isDone) {
  let start = 0;
  while (!isDone() && _forEachThread(ctx, query, handle, start)) {
    start += NUMBER_THREADS_TO_FILTER_ON;
  }
}

// The first sender in the thread who is not the user, or null.
function _getThreadSender(ctx, thread) {
  for (const message of thread.getMessages()) {
    const address = _parseAddress(message.getFrom());
    if (address && !ctx.myAddresses.includes(address)) {
      return address;
    }
  }
  return null;
}

function _hasMessageFromMe(ctx, thread) {
  return thread.getMessages().some(message =>
    !message.isDraft() && ctx.myAddresses.includes(_parseAddress(message.getFrom())));
}

function _hasSentMailTo(address) {
  // The address comes from a stranger and goes into a search query, so only plain ones are used.
  if (!/^[a-z0-9._+-]+@[a-z0-9.-]+$/.test(address)) {
    return false;
  }
  return GmailApp.search(`in:sent to:${address}`, 0, 1).length > 0;
}

// Only the address counts: the display name is free text that the sender chooses.
function _parseAddress(from) {
  const text = String(from || "").trim().toLowerCase();
  const inBrackets = /<([^<>]*)>\s*$/.exec(text);
  const address = (inBrackets ? inBrackets[1] : text).trim();
  return /^[^\s@]+@[^\s@]+$/.test(address) ? address : null;
}

function _getDomain(address) {
  return address.slice(address.lastIndexOf("@") + 1);
}

// The user owns the database spreadsheet. Reading its owner avoids asking for one more permission.
function _getMyAddresses(spreadsheet) {
  const owner = spreadsheet.getOwner();
  if (!owner || !owner.getEmail()) {
    throw new Error("Can't tell which address is yours: the database spreadsheet must be in your own My Drive.");
  }
  return [owner.getEmail()].concat(GmailApp.getAliases()).map(address => address.toLowerCase());
}

function _getDatabaseSpreadsheet() {
  const url = PropertiesService.getUserProperties().getProperty(DATABASE_SPREADSHEEET_PROPERTY_NAME);
  if (!url) {
    throw new Error("No database spreadsheet url found in User Properties, make sure you've run the init() command that sets up all configurations.");
  }
  return SpreadsheetApp.openByUrl(url);
}

function _getOrCreateSheet(spreadsheet, name) {
  return spreadsheet.getSheetByName(name) || spreadsheet.insertSheet(name);
}

function _getLabels() {
  const labels = {};
  ALL_LABEL_NAMES.forEach(name => {
    labels[name] = GmailApp.getUserLabelByName(name) || GmailApp.createLabel(name);
  });
  return labels;
}

function _createMissingSettings(spreadsheet) {
  const sheet = _getOrCreateSheet(spreadsheet, SETTINGS_SHEET_NAME);
  const existing = Object.keys(_readSettingRows(sheet));
  Object.keys(DEFAULT_SETTINGS)
    .filter(name => !existing.includes(name))
    .forEach(name => sheet.appendRow([name].concat(DEFAULT_SETTINGS[name])));
}

function _readSettings(spreadsheet) {
  const sheet = spreadsheet.getSheetByName(SETTINGS_SHEET_NAME);
  const rows = sheet ? _readSettingRows(sheet) : {};

  function days(name) {
    const value = rows[name];
    return Number.isInteger(value) && value >= 1 ? value : DEFAULT_SETTINGS[name][0];
  }
  const mode = String(rows.CLEANUP_MODE || "").trim().toUpperCase();
  const limit = rows.BLOCK_DOMAIN_AFTER_SENDERS;
  return {
    // Anything that is not clearly ON must never trash mail
    CLEANUP_MODE: ["ON", "OFF"].includes(mode) ? mode : "PREVIEW",
    TRASH_BLOCKED_AFTER_DAYS: days("TRASH_BLOCKED_AFTER_DAYS"),
    TRASH_SCREENED_AFTER_DAYS: days("TRASH_SCREENED_AFTER_DAYS"),
    // 1 would block a whole domain on the first disallowed sender
    BLOCK_DOMAIN_AFTER_SENDERS: limit === 0 || (Number.isInteger(limit) && limit >= 2)
      ? limit : DEFAULT_SETTINGS.BLOCK_DOMAIN_AFTER_SENDERS[0]
  };
}

function _readSettingRows(sheet) {
  const lastRow = sheet.getLastRow();
  const rows = {};
  if (lastRow > 0) {
    sheet.getRange(1, 1, lastRow, 2).getValues().forEach(row => { rows[String(row[0]).trim()] = row[1]; });
  }
  return rows;
}

function _getAllTriggerFunctionNames() {
  return ScriptApp.getProjectTriggers().map(trigger => trigger.getHandlerFunction());
}
