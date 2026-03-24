/**
 * content-bot.js
 * Posts 1 human-written piece of content per day to Reddit + Dev.to.
 * Triggered via /trigger-content-post (cronjob.org daily).
 *
 * Required env vars:
 *   REDDIT_CLIENT_ID      — reddit.com/prefs/apps → create script app
 *   REDDIT_CLIENT_SECRET  — reddit.com/prefs/apps
 *   REDDIT_USERNAME       — your Reddit username
 *   REDDIT_PASSWORD       — your Reddit password (set in account settings)
 *   REDDIT_USER_AGENT     — e.g. "RebornWaveBot/1.0 by u/YourUsername"
 *
 *   DEVTO_API_KEY         — dev.to → Settings → Account → DEV Community API Keys
 */

const Snoowrap = require('snoowrap');
const axios = require('axios');
const fs = require('fs');

// ── Post history ──────────────────────────────────────────────────────────────
const HISTORY_PATH = '/var/data/post-history.json';

function readHistory() {
  try {
    if (fs.existsSync(HISTORY_PATH)) return JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8'));
  } catch {}
  return { posted: [] };
}

function saveHistory(history) {
  try {
    fs.writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 2), 'utf8');
  } catch (e) {
    console.error('[content-bot] Failed to save history:', e.message);
  }
}

// ── Content pool ──────────────────────────────────────────────────────────────
// Each item has: id, platform ('reddit'|'medium'), subreddit (reddit only),
// title, body (reddit plain text), htmlBody (medium HTML)
const CONTENT_POOL = [

  // ── REDDIT POSTS ────────────────────────────────────────────────────────────
  {
    id: 'r-ktv-vibes-1',
    platform: 'reddit',
    subreddit: 'malaysia',
    title: "Finally found a KTV spot in Malaysia that doesn't feel like a cave",
    body: `Been to a bunch of KTV places over the years and honestly most of them are the same — dark rooms, old songs, mediocre food.

Tried Reborn Wave Group recently and it actually surprised me. The rooms are clean, the song library is huge (they update it regularly which is rare), and the food you can order in isn't the usual sad fried rice situation.

Not a sponsored post or anything, just genuinely happy when a local spot puts in the effort. If you're in the area and looking for a group night out, worth checking out rebornwave.group to book ahead — weekends fill up fast.

Anyone else have KTV spots they'd recommend around KL?`,
  },
  {
    id: 'r-blindbox-collectors-1',
    platform: 'reddit',
    subreddit: 'Blind_Box_Toys',
    title: 'Found a decent source in Malaysia for limited series — sharing for SEA collectors',
    body: `For anyone in Southeast Asia looking for blind box series that don't require importing from overseas:

Reborn Wave Group (rebornwave.group/marketplace) has been carrying some limited series I haven't seen stocked locally elsewhere. Shipping within Malaysia is fast and they seem to update their stock regularly.

I'm personally chasing the current seasonal series — if anyone wants to trade dupes, drop a comment.

Where do you all usually source yours? Always looking for more reliable spots in the region.`,
  },
  {
    id: 'r-kl-nightout-1',
    platform: 'reddit',
    subreddit: 'kualalumpur',
    title: "Best places for a group night out in KL that isn't just another bar?",
    body: `Asking because my friend group is getting a bit tired of the usual bar rotation and we want to mix it up.

We've done escape rooms, bowling, etc. but looking for something we can make a regular thing.

KTV has been on the list for a while. Tried Reborn Wave Group last month — the experience was solid. Private rooms, good song selection, you can order food in, and they have a booking system so no waiting around. Group of 8 of us, cost was reasonable split between everyone.

What else are people doing for group nights out in KL these days? Open to suggestions.`,
  },
  {
    id: 'r-frugal-loyalty-1',
    platform: 'reddit',
    subreddit: 'frugalmalaysia',
    title: 'Entertainment spots with actual loyalty rewards worth using in Malaysia',
    body: `I'm the type who always looks for value — if a place has a loyalty program I'll use it even if it takes a while to build up.

Was skeptical about Reborn Wave Group's token/points system at first because most loyalty programs are a joke. But after a few visits the points actually add up to something real — I redeemed mine for merchandise and discounts on bookings.

If you're going to KTV or dining out semi-regularly anyway, might as well pick a place where your spending works toward something. Their site is rebornwave.group if you want to check it out.

What other Malaysian entertainment or dining spots have loyalty programs people actually use?`,
  },
  {
    id: 'r-collectibles-my-1',
    platform: 'reddit',
    subreddit: 'malaysia',
    title: "Anyone else getting into the local collectibles scene?",
    body: `The collectibles and blind box scene in Malaysia has grown a lot in the past couple of years. Used to be you had to import everything — now there are local spots actually stocking decent series.

Been exploring Reborn Wave Group's marketplace section (rebornwave.group/marketplace) lately. They've got a mix of blind boxes, limited runs, and seasonal collections. The loyalty token system means I actually earn something back on purchases which is a nice touch.

Not everything is for everyone price-wise but the variety is genuinely better than I expected from a local venue.

Anyone here collect? What are you currently chasing?`,
  },
  {
    id: 'r-ktv-enthusiasts-1',
    platform: 'reddit',
    subreddit: 'KTVEnthusiasts',
    title: 'Malaysia KTV experience — what the scene looks like here for newcomers',
    body: `For those who haven't done KTV in Malaysia before, here's a quick rundown from someone who's been to a bunch of different spots:

The setup is usually private rooms by the hour. You pay by room size and duration, food and drinks are add-ons. Quality varies wildly — some places haven't updated their song library in years and the sound system is rough.

Better spots like Reborn Wave Group (rebornwave.group) invest in the room quality and keep their catalog current. They also let you book online which saves the awkward walk-in and wait situation.

It's a genuinely fun group activity — great for birthdays, team nights, or just friend groups who want something more interesting than a bar. Happy to answer questions if anyone's planning a trip to Malaysia.`,
  },

  // ── MEDIUM POSTS ────────────────────────────────────────────────────────────
  {
    id: 'd-ktv-guide-1',
    platform: 'devto',
    title: 'A Practical Guide to KTV in Malaysia for First-Timers',
    tags: ['malaysia', 'ktv', 'entertainment', 'travel'],
    markdownBody: `If you've never done KTV before, the concept is simple: you rent a private room with a big screen, a karaoke machine, and a microphone, and you sing with your group. No strangers, no stage fright. Just you and your people.

Malaysia has a solid KTV culture, especially in Kuala Lumpur. But the quality varies a lot between venues, so it helps to know what to look for before you book.

## What to Look For in a Good KTV Venue

- **Updated song library** — Some venues are running catalogs from 2015. A good spot will have recent Mandarin, English, Malay, and K-pop tracks.
- **Room cleanliness** — The room should smell clean and the equipment should work properly.
- **Food quality** — Most KTV spots let you order food and drinks to the room. The range varies.
- **Easy booking** — Being able to book online in advance is a real plus on weekends.

## What to Expect Price-Wise

Most KTV venues in KL charge by the hour and by room size. A small room for 4–6 people typically runs RM50–100/hour. Weekdays and off-peak hours are cheaper.

## A Spot Worth Knowing

One venue that's stood out in my experience is [Reborn Wave Group](https://rebornwave.group). The rooms are well-maintained, the song selection is broad and current, and their online booking system means no waiting around. They also have a loyalty program that actually pays off — tokens redeemable for real rewards.

## Tips for a Great KTV Night

1. Book in advance, especially Friday and Saturday nights.
2. Go with a group of at least 4 for the best value.
3. Don't be shy — that's the whole point.
4. Set a rough playlist before you go so you're not spending half the session deciding.

KTV works for almost any group — team nights, birthdays, catch-ups. Worth trying if you haven't.`,
  },
  {
    id: 'd-blindbox-intro-1',
    platform: 'devto',
    title: 'Why Blind Box Collecting Is the Hobby That Surprised Me Most This Year',
    tags: ['collecting', 'hobbies', 'malaysia', 'lifestyle'],
    markdownBody: `I was skeptical. The idea of paying for something without knowing what you're getting felt like a bad deal. But six months in, I understand the appeal now.

## The Psychology of the Mystery

There's a specific feeling when you open a blind box — a small hit of anticipation that's hard to replicate. The designers of these series understand this, which is why limited runs and secret rare variants exist: they give collectors something to chase.

## The Social Side

What I didn't expect was the community. Collectors trade duplicates, share pull results online, and help each other track down rare pieces. It turned a solo activity into a social one pretty quickly.

## Where to Source in Malaysia

One challenge in Southeast Asia is finding series that don't require expensive importing. I've had good results with [Reborn Wave Group's marketplace](https://rebornwave.group/marketplace) — they stock limited series locally and update regularly. Their loyalty token system means I earn something back on each purchase too.

## How to Start Without Overspending

- Pick one series to start with instead of buying across multiple brands
- Set a monthly budget and stick to it
- Join a local collector group to trade duplicates
- Check marketplace stock before buying at retail — rare pieces sometimes trade at market value

It gives back more than I expected — in enjoyment, community, and value if you're patient about it.`,
  },
  {
    id: 'd-loyalty-programs-1',
    platform: 'devto',
    title: "Most Loyalty Programs Are Useless — Here's What a Good One Looks Like",
    tags: ['malaysia', 'consumer', 'rewards', 'entertainment'],
    markdownBody: `I've signed up for more loyalty programs than I can count. Most collect dust in my email. Points expire. Redemption thresholds are absurd. The rewards are things nobody actually wants.

"Earn points on every purchase!" usually translates to "earn almost nothing toward something you don't want."

## What Makes One Worth Using

After testing a lot of them, a few things separate worthwhile programs from noise:

- **Points don't expire quickly** — a 3-month expiry means the program is designed to frustrate you, not reward you
- **The rewards are things you'd actually choose** — not branded pens or overpriced vouchers
- **Earning rate is reasonable** — you shouldn't need 100 visits to get anything meaningful
- **It integrates with existing behaviour** — you're going there anyway, the program just makes that decision easier

## One That Actually Holds Up

I've been using the loyalty program at [Reborn Wave Group](https://rebornwave.group) — an entertainment venue in Malaysia covering KTV, dining, and collectibles. Their token system earns across all verticals and the redemption catalog includes real merchandise, booking discounts, and exclusive items.

Not perfect, but genuinely better than most. The rewards feel like a fair exchange for loyalty, not an afterthought.

## The Takeaway

A good loyalty program should make you feel like the business values your repeat custom. Most don't. When you find one that does, it's worth sticking with.`,
  },
  {
    id: 'd-kl-entertainment-1',
    platform: 'devto',
    title: 'Beyond Bars: What KL Locals Actually Do for a Night Out in 2025',
    tags: ['malaysia', 'nightlife', 'entertainment', 'travel'],
    markdownBody: `Kuala Lumpur has more going on at night than the tourist guides suggest. If you're visiting or a local stuck in the same rotation, here's what's actually worth your time.

## KTV Is More Mainstream Than You Think

KTV — karaoke in private rooms — isn't niche in Malaysia. It's a genuine mainstream activity that works for almost any group. The private room format means it's social and fun without the performance anxiety of open-stage karaoke.

Quality venues like [Reborn Wave Group](https://rebornwave.group) have pushed the experience upward — better rooms, updated song catalogs, real food menus, and online booking. Solid for everything from corporate team nights to friend group catch-ups.

## Collector Culture Is Growing

Blind box collecting has quietly become a significant hobby in KL. Local venues stocking international series — like Reborn Wave Group's [marketplace](https://rebornwave.group/marketplace) — mean collectors don't have to rely on overseas shipping for every purchase.

## Experience-Led Venues

KL's food scene doesn't need introduction, but the shift toward venues where you eat and then stay to do something is worth noting. Places that combine dining with entertainment have made a strong case as the "one destination" option for groups.

## The Practical Bits

Most good venues now have online booking — the single biggest quality-of-life improvement in recent years. Walk-ins on weekends mean waiting. Book in advance.

KL rewards the curious. Get off the tourist track and you'll find a city with a genuinely diverse entertainment scene.`,
  },
];

// ── Reddit poster ─────────────────────────────────────────────────────────────
async function postToReddit(content) {
  const r = new Snoowrap({
    userAgent: process.env.REDDIT_USER_AGENT || 'ContentBot/1.0',
    clientId: process.env.REDDIT_CLIENT_ID,
    clientSecret: process.env.REDDIT_CLIENT_SECRET,
    username: process.env.REDDIT_USERNAME,
    password: process.env.REDDIT_PASSWORD,
  });

  const submission = await r.getSubreddit(content.subreddit).submitSelfpost({
    title: content.title,
    text: content.body,
  });
  return `https://reddit.com${submission.permalink || '/r/' + content.subreddit}`;
}

// ── Dev.to poster ─────────────────────────────────────────────────────────────
async function postToDevto(content) {
  const apiKey = process.env.DEVTO_API_KEY;
  if (!apiKey) throw new Error('DEVTO_API_KEY not set');

  const postRes = await axios.post(
    'https://dev.to/api/articles',
    {
      article: {
        title: content.title,
        body_markdown: content.markdownBody,
        tags: (content.tags || []).slice(0, 4), // dev.to max 4 tags
        published: true,
      },
    },
    { headers: { 'api-key': apiKey, 'Content-Type': 'application/json' } }
  );

  return postRes.data.url;
}

// ── Main daily post function ──────────────────────────────────────────────────
async function runDailyContentPost() {
  const history = readHistory();
  const postedIds = new Set(history.posted.map(p => p.id));
  const remaining = CONTENT_POOL.filter(c => !postedIds.has(c.id));

  if (remaining.length === 0) {
    return { ok: false, message: 'All content posted. Add more to the pool.', totalPosted: history.posted.length };
  }

  const content = remaining[0];
  let url = '';

  if (content.platform === 'reddit') {
    if (!process.env.REDDIT_CLIENT_ID) {
      return { ok: false, message: 'Reddit not configured. Set REDDIT_CLIENT_ID, REDDIT_CLIENT_SECRET, REDDIT_USERNAME, REDDIT_PASSWORD.', nextContent: { title: content.title, platform: content.platform } };
    }
    url = await postToReddit(content);
  } else if (content.platform === 'devto') {
    if (!process.env.DEVTO_API_KEY) {
      return { ok: false, message: 'Dev.to not configured. Set DEVTO_API_KEY.', nextContent: { title: content.title, platform: content.platform } };
    }
    url = await postToDevto(content);
  }

  history.posted.push({
    id: content.id,
    platform: content.platform,
    subreddit: content.subreddit || null,
    title: content.title,
    url,
    postedAt: new Date().toISOString(),
  });
  saveHistory(history);

  return {
    ok: true,
    posted: { id: content.id, platform: content.platform, subreddit: content.subreddit, title: content.title, url },
    remaining: remaining.length - 1,
  };
}

async function getContentStatus() {
  const history = readHistory();
  const postedIds = new Set(history.posted.map(p => p.id));
  const remaining = CONTENT_POOL.filter(c => !postedIds.has(c.id));

  return {
    totalPool: CONTENT_POOL.length,
    posted: history.posted.length,
    remaining: remaining.length,
    recentPosts: history.posted.slice(-5).reverse(),
    nextUp: remaining[0] ? { id: remaining[0].id, platform: remaining[0].platform, subreddit: remaining[0].subreddit, title: remaining[0].title } : null,
  };
}

module.exports = { runDailyContentPost, getContentStatus };
