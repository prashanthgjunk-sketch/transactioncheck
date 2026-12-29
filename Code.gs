// ================= CONFIGURATION =================
const SENDER_EMAIL = 'alert@icici.bank.in';
const DEFAULT_DAYS = 7;

// Static allowlist of Gmail addresses (lowercase)
const ALLOWED_EMAILS = [
  'prashanth.gopinath@gmail.com',
  'jayaram.accts@gmail.com',
  'theshore@trishvam.com',
];
// =================================================

function isAuthorizedEmail(source) {
  const email = (Session.getActiveUser().getEmail() || '').toLowerCase();
  if (email !== '' && ALLOWED_EMAILS.includes(email)) {
    return true;
  }
  logUnauthorizedAccess(email || 'anonymous/unknown', source || 'unknown');
  return false;
}

function logUnauthorizedAccess(email, source) {
  const timestamp = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm:ss z');
  console.warn(`Unauthorized access attempt: email=${email}, source=${source}, time=${timestamp}`);
  try {
    const ownerEmail = Session.getEffectiveUser().getEmail();
    if (ownerEmail) {
      MailApp.sendEmail({
        to: ownerEmail,
        subject: '[Security Alert] Unauthorized access attempt - Transaction Confirmation',
        body: `An unauthorized Google account attempted to access Transaction Confirmation.\n\nAccount: ${email}\nSource: ${source}\nTime: ${timestamp}`,
      });
    }
  } catch (err) {
    console.error('Failed to send security alert email:', err);
  }
}

function doGet() {
  if (!isAuthorizedEmail('doGet')) {
    return HtmlService.createHtmlOutput('<h3>Unauthorized</h3><p>Your Google account is not on the access list.</p>')
      .setTitle('Unauthorized');
  }
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Transaction Confirmation')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// Called by Index.html via google.script.run
function searchFromUI(rawText) {
  if (!isAuthorizedEmail('searchFromUI')) {
    return 'Unauthorized. Your Google account is not on the access list.';
  }
  return lookupTransaction(rawText);
}

// Shared by both Telegram doPost() and Web UI searchFromUI()
function lookupTransaction(rawText) {
  const { txnQuery, dateFilter } = parseQuery(rawText || '');
  if (!txnQuery) return 'Please provide a transaction ID.';

  const gmailQuery = `from:${SENDER_EMAIL} ${dateFilter} "${txnQuery}"`;
  const threads = GmailApp.search(gmailQuery, 0, 10);

  const matches = [];
  for (const thread of threads) {
    for (const message of thread.getMessages()) {
      const body = message.getPlainBody() || '';
      const parsed = extractTransaction(body, txnQuery);
      if (parsed) matches.push(parsed);
    }
  }

  if (matches.length === 0) return 'No transaction found';
  if (matches.length > 1) {
    return `Multiple matches found (${matches.length}). Please send the full transaction ID.`;
  }
  return `TransactionId: ${matches[0].info}\nAmount: Rs. ${matches[0].amount}\nDate: ${matches[0].date}`;
}

/**
 * Parses optional date filters from the query:
 * - "1m" / "2m" / "1 month" / "2 months"
 * - "YYYY-MM-DD..YYYY-MM-DD"
 * Defaults to newer_than:7d
 */
function parseQuery(text) {
  let remaining = text.trim();
  let dateFilter = `newer_than:${DEFAULT_DAYS}d`;

  const rangeMatch = remaining.match(/\b(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})\b/);
  if (rangeMatch) {
    dateFilter = `after:${rangeMatch[1]} before:${rangeMatch[2]}`;
    remaining = remaining.replace(rangeMatch[0], '').trim();
    return { txnQuery: remaining, dateFilter };
  }

  const monthMatch = remaining.match(/\b(\d+)\s*(m|month|months)\b/i);
  if (monthMatch) {
    const days = parseInt(monthMatch[1], 10) * 30;
    dateFilter = `newer_than:${days}d`;
    remaining = remaining.replace(monthMatch[0], '').trim();
    return { txnQuery: remaining, dateFilter };
  }

  return { txnQuery: remaining, dateFilter };
}

/**
 * Extracts Amount and Info from ICICI alert email body.
 */
function extractTransaction(body, txnQuery) {
  const normalized = body.replace(/\s+/g, ' ');
  if (!normalized.toLowerCase().includes(txnQuery.toLowerCase())) {
    return null;
  }

  const amountMatch = normalized.match(/Rs\.\s*([\d,]+\.\d{2})/i);
  const dateMatch = normalized.match(/\bon\s+(\d{1,2}-[A-Za-z]{3}-\d{2,4})\b/i);
  const infoMatch = normalized.match(/Info:\s*(.+?)(?:\.(?:\s|$)|$)/i);

  if (!amountMatch || !infoMatch) return null;

  return {
    amount: amountMatch[1].trim(),
    date: dateMatch ? dateMatch[1].trim() : 'N/A',
    info: infoMatch[1].trim(),
  };
}

function sendTelegramMessage(chatId, text) {
  const url = `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`;
  UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ chat_id: chatId, text: text }),
    muteHttpExceptions: true,
  });
}

/**
 * Run this function ONCE from the Apps Script editor after deploying the Web App.
 */
function setWebhook() {
  const webAppUrl = ScriptApp.getService().getUrl();
  const url = `https://api.telegram.org/bot${BOT_TOKEN}/setWebhook?url=${encodeURIComponent(webAppUrl)}`;
  const res = UrlFetchApp.fetch(url);
  Logger.log(res.getContentText());
}

