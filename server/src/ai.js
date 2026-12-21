import { config } from './config.js';

// Optional test hook for injecting a fake LLM caller without hitting external APIs
let customLLMCaller = null;
export function setLLMCaller(fn) {
  customLLMCaller = fn;
}
export function resetLLMCaller() {
  customLLMCaller = null;
}

function getProvider() {
  if (customLLMCaller) return 'mock';
  if (config.ai.geminiKey) return 'gemini';
  if (config.ai.groqKey) return 'groq';
  if (config.ai.openrouterKey) return 'openrouter';
  if (config.ai.openaiKey) return 'openai';
  return null;
}

export function getAIStatus() {
  const provider = getProvider();
  return {
    enabled: Boolean(provider),
    provider: provider || 'grounded-local',
    moderationMode: provider ? `llm-cached+${provider}` : 'rule-based',
  };
}

async function callLLM({ system, prompt, maxTokens = 160, temperature = 0.2, timeoutMs = 4000 }) {
  if (customLLMCaller) {
    return customLLMCaller({ system, prompt, maxTokens, temperature, timeoutMs });
  }
  const provider = getProvider();
  if (!provider) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.ai.geminiModel}:generateContent?key=${encodeURIComponent(config.ai.geminiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: maxTokens, temperature },
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    const endpointMap = {
      groq: { url: 'https://api.groq.com/openai/v1/chat/completions', key: config.ai.groqKey, model: config.ai.groqModel },
      openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', key: config.ai.openrouterKey, model: config.ai.openrouterModel },
      openai: { url: 'https://api.openai.com/v1/chat/completions', key: config.ai.openaiKey, model: config.ai.openaiModel },
    };
    const ep = endpointMap[provider];
    const res = await fetch(ep.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ep.key}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: ep.model,
        max_tokens: maxTokens,
        temperature,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Fast, deterministic, grounded one-line commentary (used immediately or as fallback)
function pickBySeed(arr, seed) {
  return arr[Math.abs(seed) % arr.length];
}

export function buildGroundedCommentary(ball, state) {
  const overLabel = `${ball.over_num}.${ball.ball_in_over}`;
  const score = `${state.currentScore.runs}/${state.currentScore.wickets}`;
  const seed = (ball.seq || 1) * 7 + (ball.runs_bat || 0) * 3;

  if (ball.is_wicket) {
    const lines = [
      `WICKET! ${ball.bowler} strikes (${ball.wicket_type || 'out'}) — ${ball.dismissed_batter || ball.batter} departs at ${score} (${overLabel}).`,
      `Gone! ${ball.dismissed_batter || ball.batter} falls to ${ball.bowler} (${ball.wicket_type || 'out'}). Score is ${score} after ${overLabel}.`,
      `Big breakthrough! ${ball.bowler} removes ${ball.dismissed_batter || ball.batter} via ${ball.wicket_type || 'wicket'}. ${state.currentScore.battingTeam} ${score}.`,
    ];
    return pickBySeed(lines, seed);
  }

  if (ball.extra_type === 'WD') {
    return `Wide ball from ${ball.bowler} — ${ball.extra_runs} extra run added; ${state.currentScore.battingTeam} move to ${score}.`;
  }
  if (ball.extra_type === 'NB') {
    const batNote = ball.runs_bat > 0 ? ` plus ${ball.runs_bat} off the bat` : '';
    return `No-ball by ${ball.bowler}! ${ball.extra_runs} extra${batNote}, bringing ${state.currentScore.battingTeam} to ${score}.`;
  }
  if (ball.extra_type === 'LB' || ball.extra_type === 'B') {
    const kind = ball.extra_type === 'LB' ? 'leg bye' : 'bye';
    return `${ball.extra_runs} ${kind} off ${ball.bowler} at ${overLabel}; score now ${score}.`;
  }

  if (ball.runs_bat === 6) {
    const lines = [
      `SIX! ${ball.batter} launches ${ball.bowler} over the rope at ${overLabel}. ${state.currentScore.battingTeam} surge to ${score}!`,
      `Maximum! Clean strike by ${ball.batter} off ${ball.bowler} for 6 — score jumps to ${score}.`,
      `Huge hit! ${ball.batter} clears the boundary against ${ball.bowler}; ${state.currentScore.battingTeam} ${score}.`,
    ];
    return pickBySeed(lines, seed);
  }
  if (ball.runs_bat === 4) {
    const lines = [
      `FOUR! ${ball.batter} pierces the gap off ${ball.bowler} at ${overLabel}. ${state.currentScore.battingTeam} ${score}.`,
      `Cracking boundary from ${ball.batter} against ${ball.bowler}! Moves the score to ${score}.`,
      `Raced away to the fence — ${ball.batter} takes 4 off ${ball.bowler}. Score: ${score}.`,
    ];
    return pickBySeed(lines, seed);
  }
  if (ball.runs_bat === 3) {
    return `Great running! ${ball.batter} collects 3 off ${ball.bowler} at ${overLabel}; ${state.currentScore.battingTeam} ${score}.`;
  }
  if (ball.runs_bat === 2) {
    return `Two runs! ${ball.batter} works ${ball.bowler} into the gap at ${overLabel}. Score: ${score}.`;
  }
  if (ball.runs_bat === 1) {
    return `Single taken by ${ball.batter} off ${ball.bowler} at ${overLabel} to keep the board ticking (${score}).`;
  }
  const dots = [
    `Dot ball! Tight line from ${ball.bowler} to ${ball.batter} at ${overLabel}. Score stays ${score}.`,
    `No run. ${ball.bowler} keeps ${ball.batter} quiet on ${overLabel}; ${state.currentScore.battingTeam} ${score}.`,
  ];
  return pickBySeed(dots, seed);
}

export async function generateBallCommentary(ball, state) {
  const fallback = buildGroundedCommentary(ball, state);
  if (!getProvider()) return fallback;

  const facts = {
    over: `${ball.over_num}.${ball.ball_in_over}`,
    batter: ball.batter,
    bowler: ball.bowler,
    runsBat: ball.runs_bat,
    extraType: ball.extra_type,
    extraRuns: ball.extra_runs,
    totalRuns: ball.total_runs,
    isWicket: Boolean(ball.is_wicket),
    wicketType: ball.wicket_type,
    battingTeam: state.currentScore.battingTeam,
    teamScore: `${state.currentScore.runs}/${state.currentScore.wickets}`,
  };

  const out = await callLLM({
    system:
      'You are a crisp cricket commentator. Write EXACTLY ONE energetic sentence of commentary using ONLY the JSON ball facts provided. Never invent shot types, speeds, distances, crowd reactions, or stats not in the JSON.',
    prompt: `Ball data: ${JSON.stringify(facts)}`,
    maxTokens: 60,
    temperature: 0.35,
    timeoutMs: 3500,
  });

  if (!out) return fallback;
  return out.replace(/\s+/g, ' ').trim();
}

// ============================================================================
// Task 4: Reviewed, word-boundary Moderation with normalization & LLM caching
// Note: Short ambiguous abbreviations like "bc" and "mc" are intentionally
//       EXCLUDED to avoid false positives ("bc that was a huge six", "mc Dhoni").
//       When no LLM key is configured, moderation runs in rule-based mode.
// ============================================================================

const REVIEWED_PROFANITY_WORDS = [
  'fuck',
  'fucking',
  'fucker',
  'motherfucker',
  'shit',
  'bullshit',
  'bitch',
  'asshole',
  'bastard',
  'dickhead',
  'cunt',
  'slut',
  'whore',
  'retard',
  'faggot',
  'nigger',
  'nigga',
  'dumbass',
  'scumbag',
  'madarchod',
  'behenchod',
  'bhenchod',
  'chutiya',
  'bhosdike',
  'harami',
  'gandu',
  'randi',
  'stfu',
  'fack', // catches f@ck obfuscation
  'idiot',
  'kys',
];

const REVIEWED_ABUSE_PHRASES = [
  'kill yourself',
  'go die',
  'i will kill you',
  'shut the fuck up',
  'piece of shit',
  'terrorist scum',
  'trash human',
  'you are an idiot',
  'you are a moron',
  'stupid idiot',
  'loser scum',
];

const LEET_MAP = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  '$': 's',
};

export function normalizeModerationText(input) {
  let s = String(input || '').toLowerCase();
  // Decode '!' to 'i' ONLY when adjacent to letters on both sides (e.g. "sh!t" -> "shit", NOT "great!!!")
  s = s.replace(/([a-z0-9])!([a-z0-9])/g, '$1i$2');
  // Decode common leetspeak substitutions
  s = s.replace(/[013457@$]/g, (ch) => LEET_MAP[ch] || ch);
  // Replace non-alphanumeric punctuation (except spaces) with spaces
  s = s.replace(/[^a-z0-9\s]+/g, ' ');
  // Collapse multiple spaces
  s = s.replace(/\s+/g, ' ').trim();
  // Collapse spaced-out single letters (e.g. "f u c k" -> "fuck", "s h i t" -> "shit")
  s = s.replace(/\b(?:[a-z]\s+){2,}[a-z]\b/g, (seq) => seq.replace(/\s+/g, ''));
  // Collapse runs of 3+ identical characters down to 1 (e.g. "fuuuuuck" -> "fuck")
  s = s.replace(/(.)\1{2,}/g, '$1');
  return s;
}

const moderationWordRegexes = REVIEWED_PROFANITY_WORDS.map(
  (w) => new RegExp(`\\b${w}\\b`, 'i')
);
const moderationPhraseRegexes = REVIEWED_ABUSE_PHRASES.map(
  (p) => new RegExp(`\\b${p.replace(/\s+/g, '\\s+')}\\b`, 'i')
);

// Bounded LRU-style cache for LLM moderation verdicts keyed by normalized text
const MODERATION_CACHE_MAX = 500;
const moderationCache = new Map();

export function clearModerationCache() {
  moderationCache.clear();
}

function getCachedVerdict(key) {
  if (!moderationCache.has(key)) return null;
  const val = moderationCache.get(key);
  moderationCache.delete(key);
  moderationCache.set(key, val);
  return val;
}

function setCachedVerdict(key, val) {
  if (moderationCache.size >= MODERATION_CACHE_MAX) {
    const oldestKey = moderationCache.keys().next().value;
    moderationCache.delete(oldestKey);
  }
  moderationCache.set(key, val);
}

export async function moderateChatMessage(text) {
  const raw = String(text || '').trim();
  if (!raw) {
    return { allowed: false, reason: 'Message cannot be empty', source: 'validation' };
  }
  if (raw.length > 400) {
    return { allowed: false, reason: 'Message exceeds 400 character limit', source: 'validation' };
  }

  // Excessive repeated spam characters on raw text
  if (/(.)\1{9,}/.test(raw)) {
    return {
      allowed: false,
      reason: 'Message blocked by moderation: spam pattern detected.',
      source: 'rule-based',
    };
  }

  const normalized = normalizeModerationText(raw);
  // Secondary variant collapses double letters (e.g. "fuuck" -> "fuck", "shhiiit" -> "shit")
  const collapsed = normalized.replace(/(.)\1+/g, '$1');

  for (const re of moderationWordRegexes) {
    if (re.test(normalized) || re.test(collapsed)) {
      return {
        allowed: false,
        reason: 'Message blocked by AI moderation: abusive or hateful language is not allowed.',
        source: 'rule-based',
      };
    }
  }
  for (const re of moderationPhraseRegexes) {
    if (re.test(normalized)) {
      return {
        allowed: false,
        reason: 'Message blocked by AI moderation: abusive or hateful language is not allowed.',
        source: 'rule-based',
      };
    }
  }

  if (getProvider()) {
    const cached = getCachedVerdict(normalized);
    if (cached) {
      return { ...cached, cached: true };
    }

    const verdict = await callLLM({
      system:
        'You are a strict chat moderator for a family-friendly cricket match chat. Reply ONLY with ALLOW or BLOCK:<short reason>. Block hate speech, slurs, harassment, threats, profanity, or explicit abuse. Allow normal cricket banter like "what a six!" or "mc Dhoni" or "bc that was huge".',
      prompt: `Message: "${raw}"`,
      maxTokens: 20,
      temperature: 0,
      timeoutMs: 2500,
    });

    // Fail-closed policy: if LLM moderation is configured and times out / returns empty, block the message safely.
    if (!verdict) {
      return {
        allowed: false,
        reason: 'Message blocked: AI moderation service is temporarily unavailable. Please try again.',
        source: 'llm-fail-closed',
      };
    }

    if (verdict.toUpperCase().startsWith('BLOCK')) {
      const reason = verdict.includes(':') ? verdict.split(':').slice(1).join(':').trim() : 'Abusive content detected';
      const result = {
        allowed: false,
        reason: `Message blocked by AI moderation: ${reason}`,
        source: 'llm',
      };
      setCachedVerdict(normalized, result);
      return result;
    }

    const allowResult = { allowed: true, reason: null, source: 'llm' };
    setCachedVerdict(normalized, allowResult);
    return allowResult;
  }

  return { allowed: true, reason: null, source: 'rule-based' };
}

function buildMatchFacts(match, state, balls, summaries) {
  const allBatters = [
    ...state.innings1.batters.map((b) => ({ ...b, innings: 1, team: state.innings1.battingTeam })),
    ...state.innings2.batters.map((b) => ({ ...b, innings: 2, team: state.innings2.battingTeam })),
  ].filter((b) => b.balls > 0 || b.runs > 0 || b.isOut);

  const allBowlers = [
    ...state.innings1.bowlers.map((b) => ({ ...b, innings: 1, team: state.innings1.bowlingTeam })),
    ...state.innings2.bowlers.map((b) => ({ ...b, innings: 2, team: state.innings2.bowlingTeam })),
  ].filter((b) => b.legalBalls > 0 || b.runs > 0 || b.wides > 0 || b.noBalls > 0);

  const sortedBatters = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  const sortedBowlers = [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
  const totalFours = allBatters.reduce((s, b) => s + b.fours, 0);
  const totalSixes = allBatters.reduce((s, b) => s + b.sixes, 0);
  const lastBalls = balls.slice(-6).map((b) => ({
    seq: b.seq,
    over: `${b.over_num}.${b.ball_in_over}`,
    batter: b.batter,
    bowler: b.bowler,
    label: b.label,
    totalRuns: b.total_runs,
    isWicket: Boolean(b.is_wicket),
  }));

  return {
    matchTitle: match.title,
    venue: match.venue,
    toss: match.toss,
    status: state.status,
    result: state.result,
    totalOvers: state.totalOvers,
    currentInnings: state.currentInnings,
    target: state.target,
    runsNeeded: state.runsNeeded,
    remainingBalls: state.remainingBalls,
    requiredRunRate: state.requiredRunRate,
    totalBallsBowled: balls.length,
    totalFours,
    totalSixes,
    innings1: {
      team: state.innings1.battingTeamName,
      code: state.innings1.battingTeam,
      runs: state.innings1.runs,
      wickets: state.innings1.wickets,
      overs: state.innings1.overs,
      runRate: state.innings1.runRate,
      extras: state.innings1.extras,
      fallOfWickets: state.innings1.fallOfWickets,
      isComplete: state.innings1.isComplete,
    },
    innings2: {
      team: state.innings2.battingTeamName,
      code: state.innings2.battingTeam,
      runs: state.innings2.runs,
      wickets: state.innings2.wickets,
      overs: state.innings2.overs,
      runRate: state.innings2.runRate,
      extras: state.innings2.extras,
      fallOfWickets: state.innings2.fallOfWickets,
      isComplete: state.innings2.isComplete,
    },
    currentBatterPairs: {
      striker: state.currentScore.striker,
      nonStriker: state.currentScore.nonStriker,
      currentBowler: state.currentScore.currentBowler,
      partnership: state.currentScore.partnership,
    },
    topScorer: sortedBatters[0] || null,
    bestBowler: sortedBowlers[0] || null,
    batters: sortedBatters,
    bowlers: sortedBowlers,
    lastBalls,
    inningsSummaries: summaries || [],
  };
}

function answerFromFactsLocally(question, facts) {
  const q = question.toLowerCase().trim();

  // Unanswerable / out-of-scope guardrails
  const outOfScope = [
    /\b(weather|rain|temperature|humidity|forecast|ticket|price|salary|net worth|age|birthday|wife|height|career|odi|test career|ipl|world cup|next match|who will win|predict|prediction|odds|bet|bitcoin|stock|president|prime minister|movie|recipe|code|capital of)\b/i,
  ];
  if (outOfScope.some((re) => re.test(q))) {
    return "I can only answer questions from this match's stored live data, and I don't have that information.";
  }

  if (facts.totalBallsBowled === 0) {
    if (q.includes('venue') || q.includes('where') || q.includes('stadium')) {
      return `This match (${facts.matchTitle}) is being played at ${facts.venue}.`;
    }
    if (q.includes('toss')) {
      return facts.toss ? `Toss: ${facts.toss}.` : 'Toss information is not available in the match data.';
    }
    return 'No balls have been bowled yet in this match, so there are no live stats available yet.';
  }

  if (q.includes('top scorer') || q.includes('highest scorer') || q.includes('most runs') || q.includes('leading run')) {
    if (!facts.topScorer) return 'No batter stats are recorded yet.';
    const t = facts.topScorer;
    return `${t.name} (${t.team}) is the top scorer with ${t.runs} run${t.runs === 1 ? '' : 's'} off ${t.balls} ball${t.balls === 1 ? '' : 's'} (${t.fours} fours, ${t.sixes} sixes, SR ${t.strikeRate}).`;
  }

  if (q.includes('most wickets') || q.includes('best bowler') || q.includes('top bowler') || q.includes('leading wicket')) {
    if (!facts.bestBowler) return 'No bowler stats are recorded yet.';
    const b = facts.bestBowler;
    return `${b.name} (${b.team}) leads the bowling with ${b.wickets} wicket${b.wickets === 1 ? '' : 's'} for ${b.runs} runs in ${b.overs} overs (economy ${b.economy}).`;
  }

  if (q.includes('target') || q.includes('need to win') || q.includes('runs needed') || q.includes('required')) {
    if (facts.target == null) {
      return `The 1st innings is still in progress (${facts.innings1.code} ${facts.innings1.runs}/${facts.innings1.wickets} in ${facts.innings1.overs} overs), so no target has been set yet.`;
    }
    if (facts.result) {
      return `The target was ${facts.target}. Match result: ${facts.result}.`;
    }
    return `${facts.innings2.team} need ${facts.runsNeeded} more run${facts.runsNeeded === 1 ? '' : 's'} from ${facts.remainingBalls} ball${facts.remainingBalls === 1 ? '' : 's'} to reach the target of ${facts.target} (RRR: ${facts.requiredRunRate}).`;
  }

  if (q.includes('run rate') || q.includes('crr') || q.includes('rrr')) {
    const active = facts.currentInnings === 2 ? facts.innings2 : facts.innings1;
    let ans = `${active.team}'s current run rate is ${active.runRate} (${active.runs}/${active.wickets} in ${active.overs} overs).`;
    if (facts.requiredRunRate !== null && !facts.result) {
      ans += ` Required run rate is ${facts.requiredRunRate}.`;
    }
    return ans;
  }

  if (q.includes('extras') || q.includes('wide') || q.includes('no ball') || q.includes('no-ball') || q.includes('bye')) {
    const i1 = facts.innings1.extras;
    const i2 = facts.innings2.extras;
    if (facts.currentInnings === 2) {
      return `Extras: ${facts.innings1.code} ${i1.total} (wd ${i1.wd}, nb ${i1.nb}, b ${i1.b}, lb ${i1.lb}); ${facts.innings2.code} ${i2.total} (wd ${i2.wd}, nb ${i2.nb}, b ${i2.b}, lb ${i2.lb}).`;
    }
    return `Extras so far for ${facts.innings1.code}: ${i1.total} (wd ${i1.wd}, nb ${i1.nb}, b ${i1.b}, lb ${i1.lb}).`;
  }

  if (q.includes('six') || q.includes('four') || q.includes('boundar')) {
    return `Across the match so far, batters have hit ${facts.totalFours} four${facts.totalFours === 1 ? '' : 's'} and ${facts.totalSixes} six${facts.totalSixes === 1 ? '' : 'es'}.`;
  }

  if (q.includes('fall of wicket') || q.includes('who is out') || q.includes('wickets fallen') || q.includes('dismiss')) {
    const active = facts.currentInnings === 2 ? facts.innings2 : facts.innings1;
    if (!active.fallOfWickets.length) {
      return `No wickets have fallen yet in innings ${facts.currentInnings} (${active.code} ${active.runs}/${active.wickets}).`;
    }
    const list = active.fallOfWickets
      .map((w) => `${w.wicket}-${w.runs} (${w.batter}, ${w.overs} ov)`)
      .join(', ');
    return `Fall of wickets for ${active.code}: ${list}.`;
  }

  if (q.includes('partnership')) {
    const p = facts.currentBatterPairs.partnership;
    return `The current partnership between ${facts.currentBatterPairs.striker} and ${facts.currentBatterPairs.nonStriker} is ${p.runs} run${p.runs === 1 ? '' : 's'} off ${p.balls} ball${p.balls === 1 ? '' : 's'}.`;
  }

  if (q.includes('who is batting') || q.includes('striker') || q.includes('crease') || q.includes('who is bowling') || q.includes('bowler now')) {
    return `At the crease: ${facts.currentBatterPairs.striker}* and ${facts.currentBatterPairs.nonStriker}. Current bowler: ${facts.currentBatterPairs.currentBowler}.`;
  }

  if (q.includes('last ball') || q.includes('recent') || q.includes('last over')) {
    const seq = facts.lastBalls.map((b) => `${b.over}: ${b.label} (${b.batter} vs ${b.bowler})`).join('; ');
    return `Recent deliveries: ${seq}.`;
  }

  if (q.includes('venue') || q.includes('where') || q.includes('stadium') || q.includes('ground')) {
    return `${facts.matchTitle} is being played at ${facts.venue}.`;
  }

  if (q.includes('toss')) {
    return facts.toss ? `Toss: ${facts.toss}.` : 'Toss information is not recorded.';
  }

  if (q.includes('result') || q.includes('who won') || q.includes('winner')) {
    if (facts.result) return facts.result;
    const active = facts.currentInnings === 2 ? facts.innings2 : facts.innings1;
    return `The match is still live (${active.code} ${active.runs}/${active.wickets} in ${active.overs} overs). No final result yet.`;
  }

  if (q.includes('summary') || q.includes('highlight')) {
    if (facts.inningsSummaries.length > 0) {
      const latest = facts.inningsSummaries[facts.inningsSummaries.length - 1];
      return `${latest.summary} Highlights: ${latest.highlights.join(' | ')}`;
    }
    const active = facts.currentInnings === 2 ? facts.innings2 : facts.innings1;
    return `${facts.matchTitle}: ${active.code} are ${active.runs}/${active.wickets} in ${active.overs} overs (RR ${active.runRate}).`;
  }

  for (const b of facts.batters) {
    const last = b.name.toLowerCase().split(' ').pop();
    if (q.includes(b.name.toLowerCase()) || (last && last.length >= 4 && q.includes(last))) {
      return `${b.name} (${b.team}): ${b.runs} runs off ${b.balls} balls (${b.fours} fours, ${b.sixes} sixes, SR ${b.strikeRate}) — ${b.dismissal}.`;
    }
  }
  for (const bw of facts.bowlers) {
    const last = bw.name.toLowerCase().split(' ').pop();
    if (q.includes(bw.name.toLowerCase()) || (last && last.length >= 4 && q.includes(last))) {
      return `${bw.name} (${bw.team}) bowling: ${bw.wickets}/${bw.runs} in ${bw.overs} overs (economy ${bw.economy}).`;
    }
  }

  if (q.includes('score') || q.includes('status') || q.includes('update') || q.includes('match') || q.includes('over')) {
    const i1 = `${facts.innings1.code} ${facts.innings1.runs}/${facts.innings1.wickets} (${facts.innings1.overs} ov, RR ${facts.innings1.runRate})`;
    if (facts.currentInnings === 2) {
      const i2 = `${facts.innings2.code} ${facts.innings2.runs}/${facts.innings2.wickets} (${facts.innings2.overs} ov, RR ${facts.innings2.runRate})`;
      return `Live score: ${i1} | ${i2}${facts.result ? ` — ${facts.result}` : ` — target ${facts.target}`}.`;
    }
    return `Live score: ${i1}. Batting: ${facts.currentBatterPairs.striker}* & ${facts.currentBatterPairs.nonStriker}. Bowling: ${facts.currentBatterPairs.currentBowler}.`;
  }

  return "I can only answer questions backed by this match's stored live data (score, run rate, top scorer, best bowler, extras, partnerships, fall of wickets, recent balls, venue, or toss). I don't have data to answer that question.";
}

// ============================================================================
// Task 6: Post-check verifying LLM answers never invent numbers or player names
// ============================================================================
export function verifyGroundedAnswer(answer, facts) {
  if (!answer || typeof answer !== 'string') return false;
  const factsText = JSON.stringify(facts);
  const factsLower = factsText.toLowerCase();

  // Extract all numbers (integers and decimals) from the LLM answer
  const answerNums = answer.match(/\b\d+(?:\.\d+)?\b/g) || [];
  const allowedNums = new Set(factsText.match(/\b\d+(?:\.\d+)?\b/g) || []);
  // Also allow basic ordinal/small grammatical numbers 1, 2
  allowedNums.add('1');
  allowedNums.add('2');
  for (const n of answerNums) {
    if (!allowedNums.has(n)) {
      return false;
    }
  }

  // Extract capitalized two-word name-like spans (e.g. "MS Dhoni", "Sachin Tendulkar")
  const nameMatches = answer.match(/\b[A-Z][a-z]+\s+[A-Z][a-z]+\b/g) || [];
  const ignorePhrases = new Set([
    'Match Facts',
    'Ask The',
    'Fall Of',
    'Run Rate',
    'Required Run',
    'No Balls',
    'No Ball',
    'Top Scorer',
    'Best Bowler',
    'Wankhede Stadium',
    'Live T20',
  ]);
  for (const nm of nameMatches) {
    if (ignorePhrases.has(nm)) continue;
    if (!factsLower.includes(nm.toLowerCase())) {
      return false;
    }
  }

  return true;
}

export async function answerMatchQuestion({ question, match, state, balls, summaries }) {
  const cleanedQ = String(question || '').trim();
  if (!cleanedQ) {
    return 'Please ask a question about the match.';
  }
  const facts = buildMatchFacts(match, state, balls, summaries);
  const fallback = answerFromFactsLocally(cleanedQ, facts);

  // Out-of-scope refusal is always enforced deterministically before calling any LLM
  if (/I can only answer questions from this match's stored live data/i.test(fallback)) {
    return fallback;
  }

  if (getProvider()) {
    const answer = await callLLM({
      system: [
        'You are "Ask the Match", a strictly grounded cricket stats assistant.',
        'RULES:',
        '1. Answer ONLY using the MATCH_FACTS JSON provided by the user.',
        '2. NEVER invent, estimate, or guess any number, player stat, weather, career record, or future outcome.',
        '3. If the answer cannot be directly derived from MATCH_FACTS, reply clearly: "I don\'t have that information in the stored match data."',
        '4. Keep answers concise (1-3 sentences) and cite exact numbers from MATCH_FACTS.',
      ].join('\n'),
      prompt: `QUESTION: ${cleanedQ}\n\nMATCH_FACTS: ${JSON.stringify(facts)}`,
      maxTokens: 160,
      temperature: 0,
      timeoutMs: 4500,
    });
    if (answer && verifyGroundedAnswer(answer, facts)) {
      return answer;
    }
  }

  return fallback;
}

// G2: Innings Summary with 3 highlights
export async function generateInningsSummary(match, state, inningsNum) {
  const inn = inningsNum === 1 ? state.innings1 : state.innings2;
  const topBat = [...inn.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const topBowl = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const overEntries = Object.entries(inn.overRuns || {}).map(([k, v]) => ({ over: Number(k) + 1, runs: Number(v) }));
  const biggestOver = overEntries.sort((a, b) => b.runs - a.runs)[0];

  const defaultSummary = `${inn.battingTeamName} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate})${inningsNum === 1 ? `, setting a target of ${inn.runs + 1}` : ''}.`;
  const defaultHighlights = [
    topBat
      ? `Top knock: ${topBat.name} scored ${topBat.runs} off ${topBat.balls} balls (${topBat.fours}x4, ${topBat.sixes}x6).`
      : `Team total reached ${inn.runs}/${inn.wickets} in ${inn.overs} overs.`,
    topBowl
      ? `Pick of the bowlers: ${topBowl.name} took ${topBowl.wickets}/${topBowl.runs} in ${topBowl.overs} overs (econ ${topBowl.economy}).`
      : `Bowling side conceded ${inn.extras.total} extras.`,
    biggestOver
      ? `Biggest over: Over ${biggestOver.over} produced ${biggestOver.runs} run${biggestOver.runs === 1 ? '' : 's'}.`
      : `Innings run rate finished at ${inn.runRate}.`,
  ];

  if (!getProvider()) {
    return { summary: defaultSummary, highlights: defaultHighlights };
  }

  const out = await callLLM({
    system:
      'Write a concise cricket innings summary with STRICTLY grounded facts. Return valid JSON: {"summary":"one sentence","highlights":["h1","h2","h3"]}. Never invent numbers not in the input.',
    prompt: JSON.stringify({
      innings: inningsNum,
      battingTeam: inn.battingTeamName,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      runRate: inn.runRate,
      extras: inn.extras.total,
      topBat,
      topBowl,
      biggestOver,
    }),
    maxTokens: 180,
    temperature: 0.2,
    timeoutMs: 4000,
  });

  if (out) {
    try {
      const parsed = JSON.parse(out.replace(/^```json\s*|\s*```$/g, '').trim());
      if (parsed.summary && Array.isArray(parsed.highlights) && parsed.highlights.length === 3) {
        return { summary: parsed.summary, highlights: parsed.highlights };
      }
    } catch {
      // fall through to deterministic grounded summary
    }
  }

  return { summary: defaultSummary, highlights: defaultHighlights };
}
