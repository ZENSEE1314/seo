const express = require('express');
const axios = require('axios');
const TelegramBot = require('node-telegram-bot-api');
const { google } = require('googleapis');
const fs = require('fs');
const path = require('path');
const { runDailyContentPost, getContentStatus } = require('./content-bot');

const app = express();
app.use(express.json({ limit: '2mb' }));

const PORT = process.env.PORT || 10000;
const TRIGGER_SECRET = process.env.TRIGGER_SECRET || 'change-me';

const TARGET_CHAT_ID = process.env.TELEGRAM_CHAT_ID; // string
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;

// Rebornwave SEO webhook integration
const SEO_WEBHOOK_URL = (process.env.SEO_WEBHOOK_URL || 'https://rebornwave.group/api/seo/webhook').replace(/\/$/, '');
const SEO_WEBHOOK_KEY = process.env.SEO_WEBHOOK_KEY || '';

// GSC config
const GSC_PROPERTY = process.env.GSC_PROPERTY || 'sc-domain:rebornwave.group';
const MONEY_KEYWORDS = (process.env.MONEY_KEYWORDS || 'reborn,KTV,Restaurant,blind box,game')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

const DOMAIN = (process.env.DOMAIN || 'https://rebornwave.group').replace(/\/$/, '');

function requireAuth(req, res, next) {
  const provided = req.header('X-TRIGGER-SECRET') || req.query.secret;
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
  // You set env var GSC_SERVICE_ACCOUNT_JSON to RAW JSON text
  // Example: {"type":"service_account",...}
  const raw = process.env.GSC_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('Missing env var: GSC_SERVICE_ACCOUNT_JSON');
  return JSON.parse(raw);
}

async function getGscCtrByDay() {
  // CTR calculation: clicks / impressions
  // We'll fetch last 2 days for the whole property. Then detect CTR drop > 15%.
  const sa = getServiceAccount();

  const jwt = new google.auth.JWT({
    email: sa.client_email,
    key: sa.private_key,
    scopes: ['https://www.googleapis.com/auth/webmasters.readonly'],
  });

  const searchconsole = google.searchconsole({ version: 'v1', auth: jwt });

  const now = new Date();
  // Use dates in YYYY-MM-DD for the last 2 full days (yesterday and day before)
  const toYMD = (d) => d.toISOString().slice(0, 10);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const dayBefore = new Date(now);
  dayBefore.setDate(now.getDate() - 2);

  const dateStart = toYMD(dayBefore);
  const dateEnd = toYMD(yesterday);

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
    requestBody: {
      startDate: dateStart,
      endDate: dateEnd,
      dimensions: ['page', 'date'],
      rowLimit: 25000,
    },
  });

  const rows2 = res2.data.rows || [];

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
    };
  }

  const y = toYMD(yesterday);
  const b = toYMD(dayBefore);

  const drops = [];
  for (const [, v] of map.entries()) {
    const yd = v.byDate[y];
    const bd = v.byDate[b];
    if (!yd || !bd) continue;

    // Drop rule based on CTR day-over-day
    const ctrToday = yd.impressions ? (yd.clicks / yd.impressions) : 0;
    const ctrYesterday = bd.impressions ? (bd.clicks / bd.impressions) : 0;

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
    } else {
      // If yesterday CTR is 0, we can't compute a meaningful dropRatio.
      // You may want an alternative rule. For now, skip.
    }
  }

  // sort by most negative dropRatio
  drops.sort((a, b) => a.dropRatio - b.dropRatio);
  return { ok: true, dateToday: y, dateYesterday: b, drops };
}

function deriveGscProperty(domainUrl) {
  try {
    const u = new URL(domainUrl);
    return 'sc-domain:' + u.hostname;
  } catch (e) {
    return 'sc-domain:rebornwave.group';
  }
}

async function getGscCtrByDayForProperty(gscProperty) {
  const sa = getServiceAccount();
  const jwt = new google.auth.JWT({
    email: sa.client_email,
    key: sa.private_key,
    scopes: ['https://www.googleapis.com/auth/webmasters.readonly'],
  });
  const searchconsole = google.searchconsole({ version: 'v1', auth: jwt });
  const now = new Date();
  const toYMD = (d) => d.toISOString().slice(0, 10);
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  const dayBefore = new Date(now); dayBefore.setDate(now.getDate() - 2);
  const dateStart = toYMD(dayBefore);
  const dateEnd = toYMD(yesterday);
  const res2 = await searchconsole.searchanalytics.query({
    siteUrl: gscProperty,
    requestBody: { startDate: dateStart, endDate: dateEnd, dimensions: ['page', 'date'], rowLimit: 25000 },
  });
  const rows2 = res2.data.rows || [];
  const map = new Map();
  for (const r of rows2) {
    const [page, date] = r.keys;
    if (!map.has(page)) map.set(page, { page, byDate: {} });
    map.get(page).byDate[date] = {
      impressions: r.impressions || 0,
      clicks: r.clicks || 0,
      ctr: r.impressions ? r.clicks / r.impressions : 0,
    };
  }
  const y = toYMD(yesterday);
  const b = toYMD(dayBefore);
  const drops = [];
  for (const [, v] of map.entries()) {
    const yd = v.byDate[y];
    const bd = v.byDate[b];
    if (!yd || !bd) continue;
    const ctrToday = yd.impressions ? yd.clicks / yd.impressions : yd.ctr;
    const ctrYesterday = bd.impressions ? bd.clicks / bd.impressions : bd.ctr;
    if (ctrYesterday > 0) {
      const dropRatio = (ctrToday - ctrYesterday) / ctrYesterday;
      if (dropRatio < -0.15) {
        drops.push({ page: v.page, ctrToday, ctrYesterday, dropRatio, impressionsToday: yd.impressions, impressionsYesterday: bd.impressions });
      }
    }
  }
  drops.sort((a, b) => a.dropRatio - b.dropRatio);
  return { ok: true, dateToday: y, dateYesterday: b, drops };
}

function readDiskConfig() {
  const DISK_DIR = '/var/data';
  const CONFIG_PATH = path.join(DISK_DIR, 'config.json');
  try {
    if (!fs.existsSync(DISK_DIR)) fs.mkdirSync(DISK_DIR, { recursive: true });
    if (!fs.existsSync(CONFIG_PATH)) {
      const defaultConfig = {
        domains: [
          { domain: 'https://rebornwave.group', keywords: ['reborn', 'KTV', 'Restaurant', 'blind box', 'game'] },
        ],
      };
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(defaultConfig, null, 2), 'utf8');
    }
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (e) {
    return {
      domains: [
        { domain: 'https://rebornwave.group', keywords: ['reborn', 'KTV', 'Restaurant', 'blind box', 'game'] },
      ],
    };
  }
}

// ── Multi-source rank fetcher ────
// Searches keyword WITHOUT site: filter — scans top results for domain position
async function fetchRankDDG(keyword, domain) {
  try {
    const q   = encodeURIComponent(keyword);
    const url = `https://html.duckduckgo.com/html/?q=${q}`;
    const res = await axios.get(url, {
      timeout: 20000,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', Accept: 'text/html' },
    });
    const html  = String(res.data);
    // Extract result URLs from DuckDuckGo HTML
    const links = [...html.matchAll(/class="result__url"[^>]*>([^<]+)</g)].map(m => m[1].trim());
    const pos   = links.findIndex(l => l.includes(domain));
    return { source: 'DuckDuckGo', rank: pos >= 0 ? pos + 1 : null };
  } catch { return null; }
}

async function fetchRankBing(keyword, domain) {
  try {
    // Fetch pages 1 and 2 (top 20 results)
    const pages = [1, 11];
    let globalPos = 0;
    for (const first of pages) {
      const q   = encodeURIComponent(keyword);
      const url = `https://www.bing.com/search?q=${q}&first=${first}&count=10`;
      const res = await axios.get(url, {
        timeout: 20000,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
      });
      const html  = String(res.data);
      // Extract organic result links (cite tags contain clean domain)
      const cites = [...html.matchAll(/<cite[^>]*>([^<]+)<\/cite>/g)].map(m => m[1].trim());
      for (const cite of cites) {
        globalPos++;
        if (cite.toLowerCase().includes(domain.toLowerCase())) {
          return { source: 'Bing', rank: globalPos };
        }
      }
    }
    return { source: 'Bing', rank: null };
  } catch { return null; }
}

async function getRankSignalsForDomain(domainUrl, keywords) {
  const rankSignals = [];
  const targetDomain = new URL(domainUrl).hostname;

  for (const kw of (keywords || []).slice(0, 5)) {
    // Try DuckDuckGo first, then Bing as fallback
    let result = await fetchRankDDG(kw, targetDomain);
    if (!result) result = await fetchRankBing(kw, targetDomain);

    if (!result) {
      rankSignals.push({ keyword: kw, visibility: 'unknown', rank: null, source: 'none', error: 'all sources failed' });
    } else {
      rankSignals.push({
        keyword:    kw,
        visibility: result.rank ? 'visible' : 'not_visible',
        rank:       result.rank,
        source:     result.source,
      });
    }
    await new Promise(r => setTimeout(r, 800));
  }

  return rankSignals;
}

async function pushMetaToWebhook(domainUrl, rankSignals) {
  if (!SEO_WEBHOOK_KEY) return; // skip if not configured

  // Derive the path: for the homepage, use '/'
  const path = '/';

  // Build keywords string from visible ranked keywords
  const visibleKws = (rankSignals || [])
    .filter(r => r.visibility === 'visible')
    .map(r => r.keyword);

  if (visibleKws.length === 0) return; // nothing useful to push

  const payload = {
    path,
    keywords: visibleKws.join(', '),
    // title and description are omitted so the webhook does a partial update
  };

  try {
    await axios.post(SEO_WEBHOOK_URL, payload, {
      headers: { 'x-api-key': SEO_WEBHOOK_KEY, 'Content-Type': 'application/json' },
      timeout: 15000,
    });
    console.log(`[webhook] Pushed meta for ${domainUrl} → ${SEO_WEBHOOK_URL}`);
  } catch (e) {
    console.error(`[webhook] Failed to push meta for ${domainUrl}: ${e.message}`);
  }
}

async function runDaily() {
  const cfg = readDiskConfig();
  const domains = Array.isArray(cfg.domains) ? cfg.domains : [];

  const results = [];

  for (const item of domains) {
    const domainUrl = item.domain;
    const keywords = Array.isArray(item.keywords) ? item.keywords : [];

    const rankSignals = await getRankSignalsForDomain(domainUrl, keywords);

    // Technical homepage proxy
    let tech = '';
    try {
      tech = await fetchWithJina(`https://r.jina.ai/${domainUrl}/`);
    } catch (e) {
      tech = `Error fetching homepage: ${String(e.message || e)}`;
    }

    // GSC Pulse per-domain: override GSC_PROPERTY dynamically
    const gscProperty = deriveGscProperty(domainUrl);
    let gscPulse;
    try {
      gscPulse = await getGscCtrByDayForProperty(gscProperty);
    } catch (e) {
      gscPulse = { status: 'ERROR', error: String(e.stack || e) };
    }

    results.push({
      domain: domainUrl,
      keywords,
      rankSignals,
      technical: String(tech).slice(0, 2500),
      gscPulse,
    });

    // Push updated keywords to rebornwave.group SEO webhook
    await pushMetaToWebhook(domainUrl, rankSignals);
  }

  return { ok: true, routine: 'daily', results };
}

async function runWeekly() {
  // Best-effort scaffold. You can expand later.
  return {
    ok: true,
    routine: 'weekly',
    note: 'weekly scaffold (competitor/PAA/link audit not implemented in scaffold yet)'
  };
}

let lastRun = { at: null, routine: null, ok: false, output: null };

app.get('/status', (req, res) => {
  res.json({ ok: true, lastRun });
});

app.post('/trigger-daily', requireAuth, async (req, res) => {
  try {
    const output = await runDaily();
    lastRun = { at: new Date().toISOString(), routine: 'daily', ok: output.ok, output };

    // Telegram daily summary
    if (TELEGRAM_BOT_TOKEN && TARGET_CHAT_ID) {
      // Build message for all domains
      const allResults = output.results || [];
      let msg = `📈 Daily SEO Report — ${new Date().toDateString()}\n`;

      for (const dr of allResults) {
        const domainLabel = (dr.domain || '').replace(/^https?:\/\//, '');
        const gsc   = dr.gscPulse || {};
        const gdrops = Array.isArray(gsc.drops) ? gsc.drops : [];
        msg += `\n━━━━━━━━━━━━━━\n🌐 ${domainLabel}\n`;
        if (gsc.ok) {
          msg += `GSC: ${gsc.dateYesterday} → ${gsc.dateToday} | CTR drops: ${gdrops.length === 0 ? '✅ 0' : `⚠️ ${gdrops.length}`}\n`;
          if (gdrops.length > 0) {
            const top = gdrops[0];
            msg += `  Drop: ${top.page}\n`;
          }
        } else {
          msg += `GSC: ⚠️ ${gsc.error ? String(gsc.error).slice(0, 60) : 'error'}\n`;
        }
        const rs = Array.isArray(dr.rankSignals) ? dr.rankSignals : [];
        if (rs.length > 0) {
          msg += `🔎 Rankings:\n`;
          for (const r of rs) {
            const flag = r.rank !== null && r.rank <= 3 ? ' 🏆' : r.rank !== null && r.rank <= 10 ? ' ✅' : r.rank !== null && r.rank <= 20 ? ' 🔵' : '';
            const rankStr = r.rank ? `#${r.rank} (${r.source})${flag}` : `Not found (${r.source || 'unknown'})`;
            msg += `  • "${r.keyword}": ${rankStr}\n`;
          }
        }
      }

      const bot = new TelegramBot(TELEGRAM_BOT_TOKEN);
      await bot.sendMessage(TARGET_CHAT_ID, msg);
    }

    res.json({ ok: true, output });
  } catch (e) {
    lastRun = { at: new Date().toISOString(), routine: 'daily', ok: false, output: String(e.stack || e) };
    res.status(500).json({ ok: false, error: String(e.stack || e) });
  }
});

// Settings UI routes
const SETTINGS_HTML_PATH = path.join(__dirname, 'public', 'settings.html');

app.get('/settings', requireAuth, (req, res) => {
  res.sendFile(SETTINGS_HTML_PATH);
});

app.get('/settings/current', requireAuth, (req, res) => {
  const DISK_DIR = '/var/data';
  const CONFIG_PATH = path.join(DISK_DIR, 'config.json');
  try {
    if (!fs.existsSync(DISK_DIR)) fs.mkdirSync(DISK_DIR, { recursive: true });
    if (!fs.existsSync(CONFIG_PATH)) {
      const defaultConfig = {
        domains: [
          { domain: 'https://rebornwave.group', keywords: ['reborn', 'KTV', 'Restaurant', 'blind box', 'game'] },
        ],
      };
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(defaultConfig, null, 2), 'utf8');
    }
    const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    res.json({ ok: true, domains: cfg.domains || [] });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e.stack || e) });
  }
});

app.post('/settings/config', requireAuth, (req, res) => {
  try {
    const DISK_DIR = '/var/data';
    const CONFIG_PATH = path.join(DISK_DIR, 'config.json');
    if (!fs.existsSync(DISK_DIR)) fs.mkdirSync(DISK_DIR, { recursive: true });

    const body = req.body || {};
    const domains = Array.isArray(body.domains) ? body.domains : [];

    const normalized = domains
      .map(d => {
        const domain = d && d.domain ? String(d.domain).trim() : '';
        const keywords = Array.isArray(d.keywords) ? d.keywords.map(String).map(s => s.trim()).filter(Boolean) : [];
        return { domain, keywords };
      })
      .filter(d => d.domain);

    if (normalized.length === 0) return res.status(400).json({ ok: false, error: 'No valid domains provided' });

    const cfg = { domains: normalized };
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
    res.json({ ok: true, saved: normalized.length });
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e.stack || e) });
  }
});

app.post('/run-weekly', requireAuth, async (req, res) => {
  try {
    const output = await runWeekly();
    lastRun = { at: new Date().toISOString(), routine: 'weekly', ok: output.ok, output };

    if (TELEGRAM_BOT_TOKEN && TARGET_CHAT_ID) {
      const bot = new TelegramBot(TELEGRAM_BOT_TOKEN);
      await bot.sendMessage(TARGET_CHAT_ID, `📊 Weekly SEO run completed (scaffold) for ${DOMAIN}.`);
    }

    res.json({ ok: true, output });
  } catch (e) {
    lastRun = { at: new Date().toISOString(), routine: 'weekly', ok: false, output: String(e.stack || e) };
    res.status(500).json({ ok: false, error: String(e.stack || e) });
  }
});

// Telegram bot (avoid multiple pollers)
// Render may run multiple instances; polling causes ETELEGRAM 409 conflicts.
// We'll only start polling when explicitly enabled.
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
      const output = await runDaily();
      lastRun = { at: new Date().toISOString(), routine: 'daily', ok: output.ok, output };
      const totalDrops = (output.results || []).reduce((n, r) => n + (r.gscPulse?.drops?.length || 0), 0);
      await bot.sendMessage(chatId, `Daily SEO done. GSC CTR drops >15%: ${totalDrops}`);
      return;
    }

    if (text === '/run_weekly') {
      await bot.sendMessage(chatId, 'Running /run_weekly...');
      const output = await runWeekly();
      lastRun = { at: new Date().toISOString(), routine: 'weekly', ok: output.ok, output };
      await bot.sendMessage(chatId, 'Weekly SEO done. (scaffold)');
      return;
    }
  });
}

// ── Content post routes ───────────────────────────────────────────────────────
app.post('/trigger-content-post', requireAuth, async (req, res) => {
  try {
    const result = await runDailyContentPost();

    // Send Telegram notification
    if (TELEGRAM_BOT_TOKEN && TARGET_CHAT_ID) {
      const bot = new TelegramBot(TELEGRAM_BOT_TOKEN);
      if (result.ok) {
        await bot.sendMessage(TARGET_CHAT_ID,
          `✍️ Content posted!\n📌 r/${result.posted.subreddit}\n📝 ${result.posted.title}\n🔗 ${result.posted.url}\n\n📊 Remaining in pool: ${result.remaining}`
        );
      } else {
        await bot.sendMessage(TARGET_CHAT_ID, `⚠️ Content post skipped: ${result.message}`);
      }
    }

    res.json(result);
  } catch (e) {
    const msg = String(e.message || e);
    if (TELEGRAM_BOT_TOKEN && TARGET_CHAT_ID) {
      const bot = new TelegramBot(TELEGRAM_BOT_TOKEN);
      await bot.sendMessage(TARGET_CHAT_ID, `❌ Content post error: ${msg.slice(0, 200)}`).catch(() => {});
    }
    res.status(500).json({ ok: false, error: msg });
  }
});

app.get('/content-status', requireAuth, async (req, res) => {
  try {
    const status = await getContentStatus();
    res.json(status);
  } catch (e) {
    res.status(500).json({ ok: false, error: String(e.message) });
  }
});

// ── Debug: test a single keyword rank so you can see raw results ──────────────
app.get('/debug-rank', requireAuth, async (req, res) => {
  const keyword = String(req.query.keyword || 'KTV Malaysia');
  const domain  = String(req.query.domain  || 'rebornwave.group');

  const ddgResult  = await fetchRankDDG(keyword, domain);
  const bingResult = await fetchRankBing(keyword, domain);

  // Also grab the raw DDG HTML snippet so we can see if it's being blocked
  let ddgSnippet = '';
  try {
    const r = await axios.get(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(keyword)}`, {
      timeout: 20000,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36', Accept: 'text/html' },
    });
    const html = String(r.data);
    const links = [...html.matchAll(/class="result__url"[^>]*>([^<]+)</g)].map(m => m[1].trim());
    ddgSnippet = links.length > 0 ? links.slice(0, 10) : `NO result__url found — first 300 chars: ${html.slice(0, 300)}`;
  } catch (e) {
    ddgSnippet = `fetch error: ${e.message}`;
  }

  res.json({ keyword, domain, ddgResult, bingResult, ddgTopLinks: ddgSnippet });
});

app.listen(PORT, () => {
  console.log(`SEO service listening on ${PORT}`);
});
