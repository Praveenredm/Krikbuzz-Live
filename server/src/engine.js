export const TEAMS = {
  IND: {
    code: 'IND',
    name: 'India',
    shortName: 'IND',
    color: '#2563eb',
    batters: [
      'Rohit Sharma',
      'Yashasvi Jaiswal',
      'Virat Kohli',
      'Suryakumar Yadav',
      'Hardik Pandya',
      'Rishabh Pant',
      'Ravindra Jadeja',
      'Axar Patel',
      'Jasprit Bumrah',
      'Arshdeep Singh',
      'Kuldeep Yadav',
    ],
    bowlers: [
      'Jasprit Bumrah',
      'Arshdeep Singh',
      'Hardik Pandya',
      'Axar Patel',
      'Kuldeep Yadav',
      'Ravindra Jadeja',
    ],
  },
  AUS: {
    code: 'AUS',
    name: 'Australia',
    shortName: 'AUS',
    color: '#eab308',
    batters: [
      'Travis Head',
      'Mitchell Marsh',
      'Steve Smith',
      'Glenn Maxwell',
      'Marcus Stoinis',
      'Tim David',
      'Josh Inglis',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood',
    ],
    bowlers: [
      'Mitchell Starc',
      'Pat Cummins',
      'Josh Hazlewood',
      'Adam Zampa',
      'Glenn Maxwell',
      'Marcus Stoinis',
    ],
  },
};

export const BUCKETS = ['0-5', '6-10', '11+'];

export function isValidBucket(bucket) {
  return BUCKETS.includes(bucket);
}

export function getBucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = getBucketForRuns(actualRuns);
  if (predictedBucket === actualBucket) return 10;
  const pIdx = BUCKETS.indexOf(predictedBucket);
  const aIdx = BUCKETS.indexOf(actualBucket);
  if (pIdx !== -1 && aIdx !== -1 && Math.abs(pIdx - aIdx) === 1) return 3;
  return 0;
}

export function formatOvers(legalBalls) {
  const completed = Math.floor(legalBalls / 6);
  const balls = legalBalls % 6;
  return `${completed}.${balls}`;
}

export function formatRunRate(runs, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return '0.00';
  return (runs / (legalBalls / 6)).toFixed(2);
}

export function getTeamsForInnings(match, innings) {
  const teamA = TEAMS[match.team_a] || TEAMS.IND;
  const teamB = TEAMS[match.team_b] || TEAMS.AUS;
  if (innings === 1) return { batting: teamA, bowling: teamB };
  return { batting: teamB, bowling: teamA };
}

/**
 * Reconstructs the complete, exact match state and scorecard from persisted balls.
 */
export function computeMatchState(match, balls) {
  const maxOvers = Number(match.total_overs || 6);
  const maxLegalBalls = maxOvers * 6;

  const createInningsState = (inningsNum) => {
    const { batting, bowling } = getTeamsForInnings(match, inningsNum);
    return {
      innings: inningsNum,
      battingTeam: batting.code,
      battingTeamName: batting.name,
      bowlingTeam: bowling.code,
      bowlingTeamName: bowling.name,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: '0.00',
      extras: { total: 0, wd: 0, nb: 0, b: 0, lb: 0 },
      batters: {},
      bowlers: {},
      fallOfWickets: [],
      overRuns: {},
      overBalls: {},
      currentOverBalls: [],
      striker: batting.batters[0],
      nonStriker: batting.batters[1],
      nextBatterIndex: 2,
      currentBowler: bowling.bowlers[0],
      partnership: { runs: 0, balls: 0 },
      isComplete: false,
      ballsList: [],
    };
  };

  const inn1 = createInningsState(1);
  const inn2 = createInningsState(2);
  const inningsMap = { 1: inn1, 2: inn2 };

  const ensureBatter = (inn, name) => {
    if (!inn.batters[name]) {
      inn.batters[name] = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: '0.0',
        isOut: false,
        dismissal: 'not out',
      };
    }
    return inn.batters[name];
  };

  const ensureBowler = (inn, name) => {
    if (!inn.bowlers[name]) {
      inn.bowlers[name] = {
        name,
        legalBalls: 0,
        overs: '0.0',
        runs: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        dots: 0,
        economy: '0.00',
      };
    }
    return inn.bowlers[name];
  };

  ensureBatter(inn1, inn1.striker);
  ensureBatter(inn1, inn1.nonStriker);
  ensureBatter(inn2, inn2.striker);
  ensureBatter(inn2, inn2.nonStriker);

  let currentInningsNum = 1;
  let lastSeq = 0;

  for (const ball of balls) {
    lastSeq = Math.max(lastSeq, ball.seq);
    const inn = inningsMap[ball.innings] || inn1;
    currentInningsNum = Math.max(currentInningsNum, ball.innings);

    const { batting, bowling } = getTeamsForInnings(match, ball.innings);
    const striker = ensureBatter(inn, ball.batter || inn.striker);
    ensureBatter(inn, inn.nonStriker);
    const bowler = ensureBowler(inn, ball.bowler || inn.currentBowler);

    const isWide = ball.extra_type === 'WD';
    const isNoBall = ball.extra_type === 'NB';
    const isBye = ball.extra_type === 'B';
    const isLegBye = ball.extra_type === 'LB';
    const isLegal = Boolean(ball.is_legal);

    const runsBat = Number(ball.runs_bat || 0);
    const extraRuns = Number(ball.extra_runs || 0);
    const totalRuns = Number(ball.total_runs != null ? ball.total_runs : runsBat + extraRuns);

    inn.runs += totalRuns;
    inn.overRuns[ball.over_num] = (inn.overRuns[ball.over_num] || 0) + totalRuns;
    if (!inn.overBalls[ball.over_num]) inn.overBalls[ball.over_num] = [];
    inn.overBalls[ball.over_num].push(ball);

    if (ball.over_num !== Math.floor(inn.legalBalls / 6)) {
      inn.currentOverBalls = inn.overBalls[ball.over_num];
    } else {
      inn.currentOverBalls.push(ball);
    }

    if (isWide) {
      inn.extras.wd += extraRuns;
      inn.extras.total += extraRuns;
      bowler.wides += extraRuns;
      bowler.runs += totalRuns;
    } else if (isNoBall) {
      inn.extras.nb += extraRuns;
      inn.extras.total += extraRuns;
      bowler.noBalls += 1;
      bowler.runs += totalRuns;
      striker.runs += runsBat;
      if (runsBat === 4) striker.fours += 1;
      if (runsBat === 6) striker.sixes += 1;
    } else if (isBye) {
      inn.extras.b += extraRuns;
      inn.extras.total += extraRuns;
      striker.balls += 1;
      inn.partnership.balls += 1;
    } else if (isLegBye) {
      inn.extras.lb += extraRuns;
      inn.extras.total += extraRuns;
      striker.balls += 1;
      inn.partnership.balls += 1;
    } else {
      striker.runs += runsBat;
      striker.balls += 1;
      if (runsBat === 4) striker.fours += 1;
      if (runsBat === 6) striker.sixes += 1;
      bowler.runs += runsBat;
      if (runsBat === 0 && !ball.is_wicket) bowler.dots += 1;
      inn.partnership.balls += 1;
    }

    inn.partnership.runs += totalRuns;

    if (isLegal) {
      inn.legalBalls += 1;
      bowler.legalBalls += 1;
    }

    if (ball.is_wicket) {
      inn.wickets += 1;
      if (ball.wicket_type !== 'Run Out') {
        bowler.wickets += 1;
      }
      const dismissedName = ball.dismissed_batter || striker.name;
      const dismissedBatter = ensureBatter(inn, dismissedName);
      dismissedBatter.isOut = true;
      dismissedBatter.dismissal =
        ball.wicket_type === 'Run Out'
          ? 'run out'
          : ball.wicket_type === 'Bowled'
            ? `b ${bowler.name}`
            : ball.wicket_type === 'LBW'
              ? `lbw b ${bowler.name}`
              : `c & b ${bowler.name}`;
      if (ball.wicket_type === 'Caught') {
        dismissedBatter.dismissal = `c fielder b ${bowler.name}`;
      }

      inn.fallOfWickets.push({
        wicket: inn.wickets,
        runs: inn.runs,
        overs: formatOvers(inn.legalBalls),
        batter: dismissedBatter.name,
        bowler: bowler.name,
        type: ball.wicket_type || 'Wicket',
      });

      inn.partnership = { runs: 0, balls: 0 };

      if (inn.wickets < 10 && inn.nextBatterIndex < batting.batters.length) {
        const nextBat = batting.batters[inn.nextBatterIndex++];
        ensureBatter(inn, nextBat);
        if (dismissedName === inn.striker) {
          inn.striker = nextBat;
        } else {
          inn.nonStriker = nextBat;
        }
      }
    } else if (!isWide) {
      // Rotate strike on odd runs
      const rotateRuns = isBye || isLegBye ? extraRuns : runsBat;
      if (rotateRuns % 2 === 1) {
        const tmp = inn.striker;
        inn.striker = inn.nonStriker;
        inn.nonStriker = tmp;
      }
    }

    // End of over check
    if (isLegal && inn.legalBalls > 0 && inn.legalBalls % 6 === 0) {
      const tmp = inn.striker;
      inn.striker = inn.nonStriker;
      inn.nonStriker = tmp;
      const nextOverIdx = Math.floor(inn.legalBalls / 6);
      inn.currentBowler = bowling.bowlers[nextOverIdx % bowling.bowlers.length];
    }

    inn.overs = formatOvers(inn.legalBalls);
    inn.runRate = formatRunRate(inn.runs, inn.legalBalls);
    inn.ballsList.push(ball);

    const target = ball.innings === 2 ? inn1.runs + 1 : null;
    if (
      inn.wickets >= 10 ||
      inn.legalBalls >= maxLegalBalls ||
      (target !== null && inn.runs >= target)
    ) {
      inn.isComplete = true;
    }
  }

  // Finalize batter & bowler derived stats
  for (const inn of [inn1, inn2]) {
    inn.overs = formatOvers(inn.legalBalls);
    inn.runRate = formatRunRate(inn.runs, inn.legalBalls);
    for (const b of Object.values(inn.batters)) {
      b.strikeRate = b.balls > 0 ? ((b.runs / b.balls) * 100).toFixed(1) : '0.0';
    }
    for (const bw of Object.values(inn.bowlers)) {
      bw.overs = formatOvers(bw.legalBalls);
      bw.economy = formatRunRate(bw.runs, bw.legalBalls);
    }
  }

  const target = inn1.isComplete ? inn1.runs + 1 : null;
  let activeInnings = currentInningsNum;
  if (inn1.isComplete && !inn2.isComplete) {
    activeInnings = 2;
  }

  const isMatchComplete = inn1.isComplete && inn2.isComplete;
  let status = match.status || 'live';
  let result = null;

  if (isMatchComplete && target !== null) {
    status = 'completed';
    if (inn2.runs >= target) {
      result = `${inn2.battingTeamName} won by ${10 - inn2.wickets} wicket${10 - inn2.wickets === 1 ? '' : 's'}`;
    } else if (inn1.runs > inn2.runs) {
      const margin = inn1.runs - inn2.runs;
      result = `${inn1.battingTeamName} won by ${margin} run${margin === 1 ? '' : 's'}`;
    } else {
      result = 'Match tied!';
    }
  }

  const activeInn = inningsMap[activeInnings];
  const currentOverNum = Math.floor(activeInn.legalBalls / 6);
  const nextBallInOver = (activeInn.legalBalls % 6) + 1;
  const remainingBalls = Math.max(0, maxLegalBalls - activeInn.legalBalls);
  const runsNeeded = target !== null ? Math.max(0, target - inn2.runs) : null;
  const requiredRunRate =
    target !== null && remainingBalls > 0 && activeInnings === 2
      ? (runsNeeded / (remainingBalls / 6)).toFixed(2)
      : null;

  // Compact leaderboard stats for batters/bowlers
  const sanitizeInnings = (inn) => {
    const battersArray = Object.values(inn.batters);
    const bowlersArray = Object.values(inn.bowlers);
    return {
      innings: inn.innings,
      battingTeam: inn.battingTeam,
      battingTeamName: inn.battingTeamName,
      bowlingTeam: inn.bowlingTeam,
      bowlingTeamName: inn.bowlingTeamName,
      runs: inn.runs,
      wickets: inn.wickets,
      legalBalls: inn.legalBalls,
      overs: inn.overs,
      runRate: inn.runRate,
      extras: inn.extras,
      striker: inn.striker,
      nonStriker: inn.nonStriker,
      currentBowler: inn.currentBowler,
      partnership: inn.partnership,
      isComplete: inn.isComplete,
      fallOfWickets: inn.fallOfWickets,
      overRuns: inn.overRuns,
      batters: battersArray,
      bowlers: bowlersArray,
      recentBalls: (inn.overBalls[Math.floor(Math.max(0, inn.legalBalls - 1) / 6)] || []).slice(-8),
    };
  };

  return {
    matchId: match.id,
    title: match.title,
    venue: match.venue,
    status,
    totalOvers: maxOvers,
    lastSeq,
    currentInnings: activeInnings,
    currentOver: currentOverNum, // 0-indexed over currently being bowled (or next to start)
    nextBallInOver,
    target,
    runsNeeded,
    remainingBalls,
    requiredRunRate,
    result,
    isMatchComplete,
    innings1: sanitizeInnings(inn1),
    innings2: sanitizeInnings(inn2),
    currentScore: sanitizeInnings(activeInn),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Checks whether predictions for (innings, over) are allowed.
 * Over number is 1-indexed for user-facing API (over=1 is the first over, 0.1-0.6).
 * Also accepts 0-indexed over gracefully if someone passes over=0 in the first over?
 * Spec: "before each over, fans predict the runs bucket for the next over. Locked when the over starts."
 * We use 1-indexed over (1..totalOvers) so over=1 is before legalBalls>0 in innings 1,
 * over=2 is locked once legalBalls >= 6 (i.e. 1st ball of over 2 is bowled).
 */
export function getNextPredictableOver(state) {
  if (state.isMatchComplete) return null;
  const activeInn = state.currentInnings === 2 ? state.innings2 : state.innings1;
  if (activeInn.isComplete) {
    if (state.currentInnings === 1 && !state.innings2.isComplete) {
      return { innings: 2, over: 1 };
    }
    return null;
  }
  const currentOverZeroIdx = Math.floor(activeInn.legalBalls / 6);
  const currentOverStarted =
    Object.keys(activeInn.overRuns || {}).map(Number).includes(currentOverZeroIdx) ||
    activeInn.legalBalls > currentOverZeroIdx * 6;
  const nextOver = currentOverZeroIdx + (currentOverStarted ? 2 : 1);
  if (nextOver <= state.totalOvers) {
    return { innings: state.currentInnings, over: nextOver };
  }
  if (state.currentInnings === 1) {
    return { innings: 2, over: 1 };
  }
  return null;
}

export function isNextPredictableOver(state, innings, over) {
  const next = getNextPredictableOver(state);
  return Boolean(next && next.innings === innings && next.over === over);
}

export function isOverLocked(state, innings, over) {
  if (state.isMatchComplete) return true;
  if (innings < state.currentInnings) return true;
  if (innings > state.currentInnings) return false;
  const inn = innings === 1 ? state.innings1 : state.innings2;
  if (inn.isComplete) return true;
  const targetOverZeroIdx = over - 1;
  const overRunsKeys = Object.keys(inn.overRuns).map(Number);
  if (overRunsKeys.includes(targetOverZeroIdx)) return true;
  if (inn.legalBalls > targetOverZeroIdx * 6) return true;
  return false;
}

function pickWeighted(items) {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let r = Math.random() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item.value;
  }
  return items[items.length - 1].value;
}

export function generateNextDelivery(match, state, override = {}) {
  const activeInnNum = state.innings1.isComplete && !state.innings2.isComplete ? 2 : state.currentInnings;
  const inn = activeInnNum === 1 ? state.innings1 : state.innings2;
  const { batting, bowling } = getTeamsForInnings(match, activeInnNum);

  const overNum = Math.floor(inn.legalBalls / 6);
  const ballInOver = (inn.legalBalls % 6) + 1;
  const batter = override.batter || inn.striker || batting.batters[0];
  const bowler = override.bowler || inn.currentBowler || bowling.bowlers[overNum % bowling.bowlers.length];

  let runsBat = 0;
  let extraType = override.extraType || null;
  let extraRuns = 0;
  let isLegal = true;
  let isWicket = Boolean(override.isWicket);
  let wicketType = override.wicketType || null;

  if (override.runs !== undefined || override.extraType || override.isWicket !== undefined) {
    runsBat = Number(override.runs || 0);
    if (extraType === 'WD') {
      extraRuns = Math.max(1, Number(override.extraRuns || 1));
      isLegal = false;
      runsBat = 0;
    } else if (extraType === 'NB') {
      extraRuns = Math.max(1, Number(override.extraRuns || 1));
      isLegal = false;
    } else if (extraType === 'B' || extraType === 'LB') {
      extraRuns = Math.max(1, Number(override.extraRuns || runsBat || 1));
      runsBat = 0;
      isLegal = true;
    }
    if (isWicket && !wicketType) {
      wicketType = 'Caught';
    }
  } else {
    // Realistic exciting T20 delivery weights
    const outcome = pickWeighted([
      { value: '0', weight: 22 },
      { value: '1', weight: 30 },
      { value: '2', weight: 10 },
      { value: '3', weight: 2 },
      { value: '4', weight: 15 },
      { value: '6', weight: 9 },
      { value: 'W', weight: 6 },
      { value: 'WD', weight: 3 },
      { value: 'NB', weight: 1.5 },
      { value: 'LB', weight: 1.5 },
    ]);

    if (outcome === '0' || outcome === '1' || outcome === '2' || outcome === '3' || outcome === '4' || outcome === '6') {
      runsBat = Number(outcome);
    } else if (outcome === 'W') {
      isWicket = true;
      wicketType = pickWeighted([
        { value: 'Caught', weight: 55 },
        { value: 'Bowled', weight: 22 },
        { value: 'LBW', weight: 13 },
        { value: 'Run Out', weight: 10 },
      ]);
      runsBat = 0;
    } else if (outcome === 'WD') {
      extraType = 'WD';
      extraRuns = 1;
      isLegal = false;
    } else if (outcome === 'NB') {
      extraType = 'NB';
      extraRuns = 1;
      runsBat = pickWeighted([
        { value: 0, weight: 35 },
        { value: 1, weight: 35 },
        { value: 4, weight: 20 },
        { value: 6, weight: 10 },
      ]);
      isLegal = false;
    } else if (outcome === 'LB') {
      extraType = 'LB';
      extraRuns = 1;
      isLegal = true;
    }
  }

  const totalRuns = runsBat + extraRuns;
  const label = isWicket
    ? 'W'
    : extraType === 'WD'
      ? extraRuns > 1 ? `${extraRuns}wd` : 'WD'
      : extraType === 'NB'
        ? runsBat > 0 ? `${runsBat}+nb` : 'NB'
        : extraType === 'B'
          ? `${extraRuns}b`
          : extraType === 'LB'
            ? `${extraRuns}lb`
            : String(runsBat);

  return {
    innings: activeInnNum,
    over_num: overNum,
    ball_in_over: ballInOver,
    is_legal: isLegal ? 1 : 0,
    runs_bat: runsBat,
    extra_type: extraType,
    extra_runs: extraRuns,
    total_runs: totalRuns,
    is_wicket: isWicket ? 1 : 0,
    wicket_type: wicketType,
    dismissed_batter: isWicket ? batter : null,
    batter,
    bowler,
    label,
  };
}
