// ================= CONFIGURATION =================
const SENDER_EMAIL = 'alert@icici.bank.in';
const DEFAULT_DAYS = 7;

// Google OAuth 2.0 Web Client ID (from Google Cloud Console -> Credentials)
const GOOGLE_CLIENT_ID = '1001898788090-p9scl0npcjdvjp6h3atvvvldp7rt6tl1.apps.googleusercontent.com';

// Static allowlist of Gmail / Google Workspace addresses (lowercase)
const ALLOWED_EMAILS = [
  'jayaram.accts@gmail.com',
  'prashanth.gopinath@gmail.com',
  'theshore@trishvam.com',
  'am.atithipy@gmail.com',
  'rm.theshore@trishvam.com',
  'rm.lamontana@tgihotels.com',
];
// =================================================

function verifyGoogleToken(idToken) {
  if (!idToken) return { ok: false, email: 'anonymous/no-token' };
  try {
    const res = UrlFetchApp.fetch(
      'https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken),
      { muteHttpExceptions: true }
    );
    if (res.getResponseCode() !== 200) {
      return { ok: false, email: 'invalid-token' };
    }
    const info = JSON.parse(res.getContentText());
    if (info.aud !== GOOGLE_CLIENT_ID || String(info.email_verified) !== 'true') {
      return { ok: false, email: info.email || 'unverified-token' };
    }
    const email = (info.email || '').toLowerCase();
    return { ok: ALLOWED_EMAILS.includes(email), email };
  } catch (err) {
    console.error('Token verification failed:', err);
    return { ok: false, email: 'token-error' };
  }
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

function doGet(e) {
  const q = e && e.parameter ? e.parameter.q : '';
  const idToken = e && e.parameter ? e.parameter.token : '';
  if (q || idToken) {
    const auth = verifyGoogleToken(idToken);
    if (!auth.ok) {
      logUnauthorizedAccess(auth.email, 'api');
      return jsonResponse({ status: 'unauthorized', message: `Unauthorized. ${auth.email} is not on the access list.` });
    }
    return jsonResponse(lookupTransaction(q));
  }
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Transaction Confirmation')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// Called by Index.html via google.script.run
function searchFromUI(rawText, idToken) {
  const auth = verifyGoogleToken(idToken);
  if (!auth.ok) {
    logUnauthorizedAccess(auth.email, 'searchFromUI');
    return `Unauthorized. ${auth.email} is not on the access list.`;
  }
  return lookupTransaction(rawText);
}

// Shared by both Telegram doPost() and Web UI searchFromUI()
function lookupTransaction(rawText) {
  const { txnQuery, dateFilter } = parseQuery(rawText || '');
  if (!txnQuery) return { status: 'error', message: 'Please provide a transaction ID.' };

  const gmailQuery = `from:${SENDER_EMAIL} ${dateFilter}`;
  const threads = GmailApp.search(gmailQuery, 0, 50);

  const matches = [];
  for (const thread of threads) {
    for (const message of thread.getMessages()) {
      const body = message.getPlainBody() || '';
      const parsed = extractTransaction(body, txnQuery);
      if (parsed) matches.push(parsed);
    }
  }

  if (matches.length === 0) return { status: 'not_found', message: 'No transaction found' };
  if (matches.length > 1) {
    return {
      status: 'multiple',
      count: matches.length,
      message: `Multiple matches found (${matches.length}). Please send the full transaction ID.`,
    };
  }
  return { status: 'ok', transaction: matches[0] };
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
function parseInfo(info) {
  const dashParts = info.split('-').map(s => s.trim());
  if ((dashParts[0] === 'NEFT' || dashParts[0] === 'RTGS') && dashParts.length >= 3) {
    return {
      rail: dashParts[0],
      reference: dashParts[1] || info,
      sender: dashParts[2] || 'N/A',
      remarks: dashParts.slice(3).filter(Boolean).join(' - ') || dashParts[0],
    };
  }

  const starParts = info.split('*').map(s => s.trim()).filter(Boolean);
  if (starParts[0] === 'UPI' && starParts.length >= 2) {
    const vpa = starParts[3] || '';
    const bank = starParts[4] || '';
    return {
      rail: 'UPI',
      reference: starParts[1],
      sender: [vpa, bank].filter(Boolean).join(' · ') || 'UPI',
      remarks: starParts[2] || 'UPI',
    };
  }
  if (starParts[0] === 'BIL' && starParts[1] === 'INFT' && starParts.length >= 3) {
    return {
      rail: 'INFT',
      reference: starParts[2],
      sender: 'ICICI Internal (INFT)',
      remarks: starParts.slice(3).join(' ') || 'INFT',
    };
  }
  if (starParts[0] === 'INF' && starParts.length >= 3) {
    return {
      rail: starParts[1] || 'INF',
      reference: starParts[2],
      sender: starParts[3] || 'INF',
      remarks: starParts.slice(4).join(' ') || starParts[1],
    };
  }
  if (info.toUpperCase().startsWith('BY CASH')) {
    return { rail: 'CASH', reference: info, sender: info.replace(/^BY CASH\s*-?\s*/i, '') || 'Cash', remarks: 'Cash Deposit' };
  }
  if (starParts[0] === 'EZY') {
    return { rail: 'POS', reference: starParts[1] || info, sender: 'ICICI POS', remarks: info };
  }

  return { rail: 'OTHER', reference: info, sender: 'N/A', remarks: info };
}

function extractTransaction(body, txnQuery) {
  const normalized = body.replace(/\s+/g, ' ');
  const amountMatch = normalized.match(/Rs\.\s*([\d,]+\.\d{2})/i);
  const dateMatch = normalized.match(/\bon\s+(\d{1,2}-[A-Za-z]{3}-\d{2,4})\b/i);
  const infoMatch = normalized.match(/Info:\s*(.+?)(?:\.(?:\s|$)|$)/i);

  if (!amountMatch || !infoMatch) return null;

  const info = infoMatch[1].trim();
  const q = txnQuery.toLowerCase();
  const tokens = info.toLowerCase().split(/[-*_\s/]+/);
  const matched = info.toLowerCase().endsWith(q) || tokens.some(t => t.endsWith(q)) || info.toLowerCase().includes(q);
  if (!matched) return null;

  const parsed = parseInfo(info);
  return {
    amount: amountMatch[1].trim(),
    date: dateMatch ? dateMatch[1].trim() : 'N/A',
    rail: parsed.rail,
    reference: parsed.reference,
    sender: parsed.sender,
    remarks: parsed.remarks,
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

