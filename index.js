const express = require('express');
const axios = require('axios');
const TelegramBot = require('node-telegram-bot-api');
const { google } = require('googleapis');
HEAD

const fs = require('fs');
const path = require('path');
5301b84 (Initial commit: setting up render-seo-service)

const app = express();
app.use(express.json({ limit: '2mb' }));

const PORT = process.env.PORT || 10000;
const TRIGGER_SECRET = process.env.TRIGGER_SECRET || 'change-me';

const TARGET_CHAT_ID = process.env.TELEGRAM_CHAT_ID; // string
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;

HEAD
// GSC config
const GSC_PROPERTY = process.env.GSC_PROPERTY || 'sc-domain:rebornwave.group';
const MONEY_KEYWORDS = (process.env.MONEY_KEYWORDS || 'reborn,KTV,Restaurant,blind box,game')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

const DOMAIN = (process.env.DOMAIN || 'https://rebornwave.group').replace(/\/$/, '');

// Disk-backed settings
const DISK_DIR = process.env.DISK_DIR || '/var/data';
const CONFIG_PATH = path.join(DISK_DIR, 'config.json');

function ensureDefaultConfig() {
  try {
    if (!fs.existsSync(DISK_DIR)) fs.mkdirSync(DISK_DIR, { recursive: true });
    if (!fs.existsSync(CONFIG_PATH)) {
      const defaultConfig = {
        domains: [
          {
            domain: 'https://rebornwave.group',
            keywords: ['reborn', 'KTV', 'Restaurant', 'blind box', 'game'],
          },
        ],
      };
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(defaultConfig, null, 2), 'utf8');
    }
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (e) {
    return {
      domains: [
        {
          domain: 'https://rebornwave.group',
          keywords: ['reborn', 'KTV', 'Restaurant', 'blind box', 'game'],
        },
      ],
    };
  }
}

function loadConfig() {
  return ensureDefaultConfig();
}

function deriveGscProperty(domainUrl) {
  const u = new URL(domainUrl);
  return `sc-domain:${u.hostname}`;
}
 5301b84 (Initial commit: setting up render-seo-service)

function requireAuth(req, res, next) {
  const provided = req.header('X-TRIGGER-SECRET');
  if (!provided || provided !== TRIGGER_SECRET) {
    return res.status(401).json({ ok: false, error: 'unauthorized' });
  }
  next();
}

async function fetchWithJina(url) {
  const res = await axios.get(url, { timeout: 30000 });
  return res.data;
}

function getServiceAccount() {
 HEAD
  // You set env var GSC_SERVICE_ACCOUNT_JSON to RAW JSON text
  // Example: {"type":"service_account",...}

 5301b84 (Initial commit: setting up render-seo-service)
  const raw = process.env.GSC_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Missing env var: GSC_SERVICE_ACCOUNT_JSON');
  return JSON.parse(raw);
}

 HEAD
async function getGscCtrByDay() {
  // CTR calculation: clicks / impressions
  // We'll fetch last 2 days for the whole property. Then detect CTR drop > 15%.

async function getGscCtrByDayForProperty(gscProperty) {
 5301b84 (Initial commit: setting up render-seo-service)
  const sa = getServiceAccount();

  const jwt = new google.auth.JWT({
    email: sa.client_email,
    key: sa.private_key,
    scopes: ['https://www.googleapis.com/auth/webmasters.readonly'],
  });

  const searchconsole = google.searchconsole({ version: 'v1', auth: jwt });

  const now = new Date();
 HEAD
  // Use dates in YYYY-MM-DD for the last 2 full days (yesterday and day before)

 5301b84 (Initial commit: setting up render-seo-service)
  const toYMD = (d) => d.toISOString().slice(0, 10);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const dayBefore = new Date(now);
  dayBefore.setDate(now.getDate() - 2);

  const dateStart = toYMD(dayBefore);
  const dateEnd = toYMD(yesterday);

 HEAD
  const res = await searchconsole.searchanalytics.query({
    siteUrl: GSC_PROPERTY,
    requestBody: {
      startDate: dateStart,
      endDate: dateEnd,
      dimensions: ['page'],
      rowLimit: 25000,
      // We'll request both CTR and its components. We'll compute ctr from clicks/impressions.
    },
  });

  const rows = res.data.rows || [];

  // rows include: { keys: ['page-url'], clicks, impressions, ctr, position }
  // But we requested start/end spanning 2 days; Search Console aggregates across span.
  // For true day-over-day, we need per-day dimension.
  // We'll re-query with dimensions ['page','date'] to split by day.
  const res2 = await searchconsole.searchanalytics.query({
    siteUrl: GSC_PROPERTY,

  const res2 = await searchconsole.searchanalytics.query({
    siteUrl: gscProperty,
 5301b84 (Initial commit: setting up render-seo-service)
    requestBody: {
      startDate: dateStart,
      endDate: dateEnd,
      dimensions: ['page', 'date'],
      rowLimit: 25000,
    },
  });

  const rows2 = res2.data.rows || [];

 HEAD
  // Build map: page -> { yesterday:{impr,clicks}, dayBefore:{...} }
  const map = new Map();

  for (const r of rows2) {
    const [page, date] = r.keys;
    const key = page;
    if (!map.has(key)) {
      map.set(key, { page: key, byDate: {} });
    }
    map.get(key).byDate[date] = {
      impressions: r.impressions || 0,
      clicks: r.clicks || 0,
      ctr: (r.impressions ? (r.clicks / r.impressions) : 0),
      position: r.position || null

  const map = new Map();
  for (const r of rows2) {
    const [page, date] = r.keys;
    if (!map.has(page)) map.set(page, { page, byDate: {} });
    map.get(page).byDate[date] = {
      impressions: r.impressions || 0,
      clicks: r.clicks || 0,
      ctr: r.impressions ? r.clicks / r.impressions : 0,
 5301b84 (Initial commit: setting up render-seo-service)
    };
  }

  const y = toYMD(yesterday);
  const b = toYMD(dayBefore);

  const drops = [];
  for (const [, v] of map.entries()) {
    const yd = v.byDate[y];
    const bd = v.byDate[b];
    if (!yd || !bd) continue;

 HEAD
    // Drop rule based on CTR day-over-day
    const ctrToday = yd.impressions ? (yd.clicks / yd.impressions) : 0;
    const ctrYesterday = bd.impressions ? (bd.clicks / bd.impressions) : 0;

    const ctrToday = yd.impressions ? yd.clicks / yd.impressions : yd.ctr;
    const ctrYesterday = bd.impressions ? bd.clicks / bd.impressions : bd.ctr;
 5301b84 (Initial commit: setting up render-seo-service)

    if (ctrYesterday > 0) {
      const dropRatio = (ctrToday - ctrYesterday) / ctrYesterday;
      if (dropRatio < -0.15) {
        drops.push({
          page: v.page,
          ctrToday,
          ctrYesterday,
          dropRatio,
          impressionsToday: yd.impressions,
          impressionsYesterday: bd.impressions,
        });
      }
 HEAD
    } else {
      // If yesterday CTR is 0, we can't compute a meaningful dropRatio.
      // You may want an alternative rule. For now, skip.
    }
  }

  // sort by most negative dropRatio

    }
  }

 5301b84 (Initial commit: setting up render-seo-service)
  drops.sort((a, b) => a.dropRatio - b.dropRatio);
  return { ok: true, dateToday: y, dateYesterday: b, drops };
}

 HEAD
async function runDaily() {
  // Rank & visibility (best-effort heuristic)
  // We fetch SERP HTML via jina.ai and estimate visibility + first appearance of the domain.
  const rankSignals = [];
  const targetDomain = 'rebornwave.group';

  for (const kw of MONEY_KEYWORDS.slice(0, 5)) {

async function getRankSignalsForDomain(domainUrl, keywords) {
  const rankSignals = [];
  const targetDomain = new URL(domainUrl).hostname;

  for (const kw of (keywords || []).slice(0, 5)) {
 5301b84 (Initial commit: setting up render-seo-service)
    const q = encodeURIComponent(`${kw} site:${targetDomain}`);
    const primary = `https://s.jina.ai/http://www.google.com/search?q=${q}`;
    const fallback = `https://r.jina.ai/http://www.google.com/search?q=${q}`;

    let html = null;
    let used = null;

    try {
      html = await fetchWithJina(primary);
      used = 's.jina.ai';
    } catch (e1) {
      try {
        html = await fetchWithJina(fallback);
        used = 'r.jina.ai';
      } catch (e2) {
        rankSignals.push({
          keyword: kw,
          visibility: 'unknown',
          matches: 0,
          heuristicFirstIndex: -1,
          source: 'none',
          error: `rank fetch failed: ${String(e1.message || e1)} / fallback: ${String(e2.message || e2)}`,
        });
        continue;
      }
    }

    const text = String(html);
 HEAD
    const matches = [...text.matchAll(new RegExp(targetDomain.replace('.', '\\.').replace('-', '\\-'), 'g'))];

    const matches = [...text.matchAll(new RegExp(targetDomain.replace('.', '\\.'), 'g'))];
 5301b84 (Initial commit: setting up render-seo-service)
    const count = matches.length;
    const firstPos = count ? text.indexOf(targetDomain) : -1;

    const visibility = count > 0 ? 'visible' : 'not_visible';

    rankSignals.push({
      keyword: kw,
      visibility,
      matches: count,
      heuristicFirstIndex: firstPos,
      source: used,
    });
  }

 HEAD
  // Technical homepage proxy
  let tech = '';
  try {
    tech = await fetchWithJina(`https://r.jina.ai/${DOMAIN}/`);
  } catch (e) {
    tech = `Error fetching homepage: ${String(e.message || e)}`;
  }

  // GSC Pulse
  let gscPulse;
  try {
    gscPulse = await getGscCtrByDay();
  } catch (e) {
    gscPulse = { status: 'ERROR', error: String(e.stack || e) };
  }

  return {
    ok: true,
    routine: 'daily',
    domain: DOMAIN,
    keywords: MONEY_KEYWORDS,
    rankSignals,
    technical: String(tech).slice(0, 2500),
    gscPulse,
  };
}

async function runWeekly() {
  // Best-effort scaffold. You can expand later.
  return {
    ok: true,
    routine: 'weekly',
    note: 'weekly scaffold (competitor/PAA/link audit not implemented in scaffold yet)'
  };

  return rankSignals;
}

async function getTechnicalForDomain(domainUrl) {
  let tech = '';
  try {
    tech = await fetchWithJina(`https://r.jina.ai/${domainUrl}/`);
  } catch (e) {
    tech = `Error fetching homepage: ${String(e.message || e)}`;
  }
  return String(tech).slice(0, 2500);
}

async function runDailyAllDomains() {
  const cfg = loadConfig();
  const domains = Array.isArray(cfg.domains) ? cfg.domains : [];

  const results = [];
  for (const item of domains) {
    const domainUrl = item.domain;
    const keywords = Array.isArray(item.keywords) ? item.keywords : [];

    const rankSignals = await getRankSignalsForDomain(domainUrl, keywords);
    const technical = await getTechnicalForDomain(domainUrl);

    const gscProperty = deriveGscProperty(domainUrl);
    let gscPulse;
    try {
      gscPulse = await getGscCtrByDayForProperty(gscProperty);
    } catch (e) {
      gscPulse = { ok: false, status: 'ERROR', error: String(e.stack || e) };
    }

    results.push({
      domain: domainUrl,
      keywords,
      rankSignals,
      technical,
      gscPulse,
    });
  }

  return { ok: true, routine: 'daily', results };
}

async function runWeeklyAllDomains() {
  // scaffold: later implement competitor/PAA/link audit
  const cfg = loadConfig();
  const domains = Array.isArray(cfg.domains) ? cfg.domains : [];
  return { ok: true, routine: 'weekly', note: 'weekly scaffold', domains: domains.map(d => d.domain) };
 5301b84 (Initial commit: setting up render-seo-service)
}

let lastRun = { at: null, routine: null, ok: false, output: null };

app.get('/status', (req, res) => {
  res.json({ ok: true, lastRun });
});

 HEAD
app.post('/trigger-daily', requireAuth, async (req, res) => {
  try {
    const output = await runDaily();
    lastRun = { at: new Date().toISOString(), routine: 'daily', ok: output.ok, output };

    // Telegram daily summary
    if (TELEGRAM_BOT_TOKEN && TARGET_CHAT_ID) {
      const gsc = output.gscPulse || {};
      const drops = gsc.drops || [];
      const dateToday = gsc.dateToday || 'n/a';
      const dateYesterday = gsc.dateYesterday || 'n/a';

      let msg = `📈 Daily SEO summary — ${DOMAIN}\nGSC Pulse: ${dateYesterday} → ${dateToday}`;
      msg += `\nPages with CTR drop > 15%: ${drops.length}`;

      if (drops.length > 0) {
        const top = drops[0];
        msg += `\nTop drop: ${top.page}`;
        if (typeof top.ctrYesterday === 'number' && typeof top.ctrToday === 'number') {
          msg += `\nCTR: ${(top.ctrYesterday * 100).toFixed(2)}% → ${(top.ctrToday * 100).toFixed(2)}%`;
        }
      }

      const rankSignals = output.rankSignals || [];
      if (rankSignals.length > 0) {
        msg += `\n\n🔎 Rank/Visibility (best-effort worldwide):`;
        for (const r of rankSignals) {
          msg += `\n- ${r.keyword}: ${r.visibility} (matches=${r.matches}, firstIdx=${r.heuristicFirstIndex}, src=${r.source})`;

// Settings UI (simple HTML)
app.get('/settings', requireAuth, (req, res) => {
  res.type('html').send(`
<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>SEO Settings</title>
  <style>
    body{font-family:Arial,Helvetica,sans-serif;max-width:900px;margin:24px auto;padding:0 16px;}
    textarea{width:100%;min-height:160px;}
    table{width:100%;border-collapse:collapse;margin-top:12px;}
    th,td{border:1px solid #ddd;padding:8px;vertical-align:top;}
    input{width:100%;}
    button{padding:10px 14px;margin-top:12px;}
  </style>
</head>
<body>
  <h2>SEO Settings (Disk: /var/data/config.json)</h2>
  <p>Update domains & keywords. Save will apply immediately to daily runs.</p>
  <form method="post" action="/settings/config" onsubmit="return confirm('Save settings?');">
    <table>
      <thead><tr><th>Domain (https://...)</th><th>Keywords (comma-separated)</th><th></th></tr></thead>
      <tbody id="rows"></tbody>
    </table>
    <button type="button" onclick="addRow()">+ Add domain</button>
    <button type="submit">Save</button>
  </form>

<script>
  const existing = ${JSON.stringify(loadConfig())};
  function keywordsToString(arr){ return (arr||[]).join(','); }
  function addRow(domain='', keywords=''){
    const tbody=document.getElementById('rows');
    const tr=document.createElement('tr');
    tr.innerHTML = `
      <td><input name="domain" value="${domain}" placeholder="https://example.com" /></td>
      <td><input name="keywords" value="${keywords}" placeholder="kw1,kw2,kw3" /></td>
      <td><button type="button" onclick="this.closest('tr').remove()">Remove</button></td>
    `;
    tbody.appendChild(tr);
  }
  // initialize
  const items = existing.domains || [];
  if(items.length===0){ addRow('https://rebornwave.group', 'reborn,KTV,Restaurant,blind box,game'); }
  for(const d of items){ addRow(d.domain, keywordsToString(d.keywords)); }

  function collectRows(){
    const rows=[];
    document.querySelectorAll('#rows tr').forEach(tr=>{
      const inputs=tr.querySelectorAll('input');
      const domain=inputs[0].value.trim();
      const keywords=inputs[1].value.trim();
      if(domain){ rows.push({domain, keywords: keywords.split(',').map(s=>s.trim()).filter(Boolean)}); }
    });
    return rows;
  }

  // intercept submit to send JSON
  document.querySelector('form').addEventListener('submit', async (e)=>{
    e.preventDefault();
    const rows=collectRows();
    const res=await fetch('/settings/config',{
      method:'POST',
      headers:{'Content-Type':'application/json','X-TRIGGER-SECRET':'${TRIGGER_SECRET}'},
      body: JSON.stringify({domains: rows})
    });
    if(res.ok){ location.reload(); } else {
      const t=await res.text();
      alert('Save failed: '+t);
    }
  });

  function addRowWrapper(){ addRow(); }
  window.addRow=addRow;
</script>
</body>
</html>
  `);
});

// Settings save
app.post('/settings/config', requireAuth, (req, res) => {
  try {
    const body = req.body || {};
    const domains = Array.isArray(body.domains) ? body.domains : [];

    // normalize
    const normalized = domains
      .map(d => {
        const domain = d.domain;
        const keywords = Array.isArray(d.keywords) ? d.keywords : [];
        return { domain, keywords: keywords.map(String) };
      })
      .filter(d => d.domain);

    if (normalized.length === 0) {
      return res.status(400).json({ ok: false, error: 'No valid domains provided' });
    }

    const cfg = { domains: normalized };
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
    return res.json({ ok: true, saved: normalized.length });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e.stack || e) });
  }
});

app.post('/trigger-daily', requireAuth, async (req, res) => {
  try {
    const output = await runDailyAllDomains();
    lastRun = { at: new Date().toISOString(), routine: 'daily', ok: output.ok, output };

    if (TELEGRAM_BOT_TOKEN && TARGET_CHAT_ID) {
      const parts = [];
      parts.push(`📈 Daily SEO summary — ${output.results.length} domain(s)`);

      for (const r of output.results) {
        const domain = r.domain;
        const gsc = r.gscPulse || {};
        const drops = gsc.drops || [];
        const dateToday = gsc.dateToday || 'n/a';
        const dateYesterday = gsc.dateYesterday || 'n/a';

        parts.push(`\n---\n${domain}`);
        parts.push(`GSC Pulse: ${dateYesterday} → ${dateToday}`);
        parts.push(`CTR drop > 15% pages: ${drops.length}`);
        if (drops.length > 0) {
          const top = drops[0];
          parts.push(`Top drop: ${top.page}`);
          if (typeof top.ctrYesterday === 'number' && typeof top.ctrToday === 'number') {
            parts.push(`CTR: ${(top.ctrYesterday * 100).toFixed(2)}% → ${(top.ctrToday * 100).toFixed(2)}%`);
          }
        }

        const rankSignals = r.rankSignals || [];
        if (rankSignals.length > 0) {
          parts.push('🔎 Rank/Visibility (best-effort):');
          for (const rs of rankSignals) {
            parts.push(`- ${rs.keyword}: ${rs.visibility} (matches=${rs.matches}, firstIdx=${rs.heuristicFirstIndex}, src=${rs.source})`);
          }
 5301b84 (Initial commit: setting up render-seo-service)
        }
      }

      const bot = new TelegramBot(TELEGRAM_BOT_TOKEN);
 HEAD
      await bot.sendMessage(TARGET_CHAT_ID, msg);

      await bot.sendMessage(TARGET_CHAT_ID, parts.join('\n'));
 5301b84 (Initial commit: setting up render-seo-service)
    }

    res.json({ ok: true, output });
  } catch (e) {
    lastRun = { at: new Date().toISOString(), routine: 'daily', ok: false, output: String(e.stack || e) };
    res.status(500).json({ ok: false, error: String(e.stack || e) });
  }
});

app.post('/run-weekly', requireAuth, async (req, res) => {
  try {
 HEAD
    const output = await runWeekly();

    const output = await runWeeklyAllDomains();
 5301b84 (Initial commit: setting up render-seo-service)
    lastRun = { at: new Date().toISOString(), routine: 'weekly', ok: output.ok, output };

    if (TELEGRAM_BOT_TOKEN && TARGET_CHAT_ID) {
      const bot = new TelegramBot(TELEGRAM_BOT_TOKEN);
 HEAD
      await bot.sendMessage(TARGET_CHAT_ID, `📊 Weekly SEO run completed (scaffold) for ${DOMAIN}.`);

      await bot.sendMessage(TARGET_CHAT_ID, `📊 Weekly SEO run completed (scaffold). Domains: ${output.domains.join(', ')}`);
 5301b84 (Initial commit: setting up render-seo-service)
    }

    res.json({ ok: true, output });
  } catch (e) {
    lastRun = { at: new Date().toISOString(), routine: 'weekly', ok: false, output: String(e.stack || e) };
    res.status(500).json({ ok: false, error: String(e.stack || e) });
  }
});

 HEAD
// Telegram bot (avoid multiple pollers)
// Render may run multiple instances; polling causes ETELEGRAM 409 conflicts.
// We'll only start polling when explicitly enabled.

// Telegram polling (avoid multiple pollers)
 5301b84 (Initial commit: setting up render-seo-service)
const ENABLE_TELEGRAM_POLLING = (process.env.ENABLE_TELEGRAM_POLLING || 'false').toLowerCase() === 'true';

if (TELEGRAM_BOT_TOKEN && TARGET_CHAT_ID && ENABLE_TELEGRAM_POLLING) {
  const bot = new TelegramBot(TELEGRAM_BOT_TOKEN, { polling: true });

  bot.on('message', async (msg) => {
    const chatId = String(msg.chat.id);
    const text = String(msg.text || '').trim();
    if (chatId !== String(TARGET_CHAT_ID)) return;

    if (text === '/status') {
      await bot.sendMessage(chatId, `Last run: ${lastRun.routine || 'none'} at ${lastRun.at || 'n/a'}; ok=${lastRun.ok}`);
      return;
    }

    if (text === '/run_daily') {
      await bot.sendMessage(chatId, 'Running /run_daily...');
 HEAD
      const output = await runDaily();
      lastRun = { at: new Date().toISOString(), routine: 'daily', ok: output.ok, output };
      const drops = output.gscPulse?.drops || [];
      await bot.sendMessage(chatId, `Daily SEO done. GSC Pulse drops>15%: ${drops.length}`);

      const output = await runDailyAllDomains();
      lastRun = { at: new Date().toISOString(), routine: 'daily', ok: output.ok, output };
      await bot.sendMessage(chatId, `Daily SEO done for ${output.results.length} domain(s).`);
 5301b84 (Initial commit: setting up render-seo-service)
      return;
    }

    if (text === '/run_weekly') {
      await bot.sendMessage(chatId, 'Running /run_weekly...');
 HEAD
      const output = await runWeekly();
      lastRun = { at: new Date().toISOString(), routine: 'weekly', ok: output.ok, output };
      await bot.sendMessage(chatId, 'Weekly SEO done. (scaffold)');

      const output = await runWeeklyAllDomains();
      lastRun = { at: new Date().toISOString(), routine: 'weekly', ok: output.ok, output };
      await bot.sendMessage(chatId, `Weekly SEO done (scaffold) for ${output.domains.length} domains.`);
 5301b84 (Initial commit: setting up render-seo-service)
      return;
    }
  });
}

app.listen(PORT, () => {
  console.log(`SEO service listening on ${PORT}`);
});
