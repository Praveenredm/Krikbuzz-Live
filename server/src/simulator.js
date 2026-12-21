import { config } from './config.js';
import { computeMatchState, generateNextDelivery, scorePrediction } from './engine.js';
import { generateBallCommentary, generateInningsSummary } from './ai.js';
import { formatBallMessage } from './wsHub.js';

export function createMatchEngine({ repo, wsHub }) {
  const timers = new Map();
  let running = config.autoSimulate;
  let matchCompletePauseUntil = 0;

  function scoreCompletedOverIfNeeded(matchId, previousState, nextState, ball) {
    const prevInn = ball.innings === 1 ? previousState.innings1 : previousState.innings2;
    const nextInn = ball.innings === 1 ? nextState.innings1 : nextState.innings2;

    const fullOverCompleted =
      Boolean(ball.is_legal) &&
      nextInn.legalBalls > 0 &&
      nextInn.legalBalls % 6 === 0 &&
      nextInn.legalBalls !== prevInn.legalBalls;
    const inningsEndedMidOver = !prevInn.isComplete && nextInn.isComplete && !fullOverCompleted;

    if (!fullOverCompleted && !inningsEndedMidOver) return [];

    // 1-indexed over number that just completed or ended mid-over
    const overNumOneBased = ball.over_num + 1;
    const actualRuns = Number(nextInn.overRuns[ball.over_num] || 0);
    const pending = repo.getPendingPredictionsForOver(matchId, ball.innings, overNumOneBased);

    const results = [];
    if (fullOverCompleted) {
      for (const p of pending) {
        const pts = scorePrediction(p.bucket, actualRuns);
        const updated = repo.scorePredictionRow(p.id, actualRuns, pts);
        results.push(updated);
      }
    } else if (inningsEndedMidOver) {
      // Do NOT score partial overs (all out or target reached mid-over); void them.
      for (const p of pending) {
        const updated = repo.voidPredictionRow(p.id, actualRuns);
        results.push(updated);
      }
      // Also void any future pending predictions for this completed innings (defensive).
      for (let futureOver = overNumOneBased + 1; futureOver <= nextState.totalOvers; futureOver++) {
        const futurePending = repo.getPendingPredictionsForOver(matchId, ball.innings, futureOver);
        for (const p of futurePending) {
          repo.voidPredictionRow(p.id, 0);
        }
      }
    }

    if (results.length > 0 && fullOverCompleted) {
      const leaderboard = repo.getLeaderboard(matchId);
      wsHub.broadcast(matchId, {
        type: 'prediction_scored',
        matchId,
        innings: ball.innings,
        over: overNumOneBased,
        actualRuns,
        scoredCount: results.length,
        leaderboard,
      });
    } else if (results.length > 0 && inningsEndedMidOver) {
      wsHub.broadcast(matchId, {
        type: 'prediction_voided',
        matchId,
        innings: ball.innings,
        over: overNumOneBased,
        voidedCount: results.length,
      });
    }
    return results;
  }

  function triggerInningsSummaryAsync(match, state, inningsNum) {
    generateInningsSummary(match, state, inningsNum)
      .then((res) => {
        const saved = repo.saveInningsSummary({
          matchId: match.id,
          innings: inningsNum,
          summaryText: res.summary,
          highlights: res.highlights,
        });
        wsHub.broadcast(match.id, {
          type: 'innings_summary',
          matchId: match.id,
          summary: saved,
        });
      })
      .catch((err) => {
        console.error('[innings-summary-err]', err.message);
      });
  }

  function stepBall(matchId = 'demo', override = {}) {
    const match = repo.getMatch(matchId);
    if (!match) {
      throw new Error(`Match '${matchId}' not found`);
    }

    let ballsBefore = repo.getBalls(matchId);
    let prevState = computeMatchState(match, ballsBefore);

    // If match already finished, reset cleanly so demo loops forever
    if (prevState.isMatchComplete) {
      const reset = repo.resetMatch(matchId);
      ballsBefore = [];
      prevState = computeMatchState(reset, []);
      wsHub.broadcast(matchId, {
        type: 'match_reset',
        matchId,
        edition: reset.edition,
        state: prevState,
      });
    }

    const delivery = generateNextDelivery(match, prevState, override);
    const savedBall = repo.insertBall(matchId, delivery);

    const allBalls = [...ballsBefore, savedBall];
    const nextState = computeMatchState(match, allBalls);

    // Broadcast ball + updated score immediately (NEVER blocked by AI commentary)
    const ballPayload = formatBallMessage(savedBall);
    wsHub.broadcast(matchId, ballPayload);
    wsHub.broadcast(matchId, {
      type: 'score',
      matchId,
      state: nextState,
    });

    // Score predictions when an over completes
    scoreCompletedOverIfNeeded(matchId, prevState, nextState, savedBall);

    // Update match completion status & generate innings summary (G2) asynchronously
    if (!prevState.innings1.isComplete && nextState.innings1.isComplete) {
      triggerInningsSummaryAsync(match, nextState, 1);
    }
    if (!prevState.innings2.isComplete && nextState.innings2.isComplete) {
      repo.updateMatchStatus(matchId, 'completed');
      triggerInningsSummaryAsync(match, nextState, 2);
      if (matchId === 'demo') {
        // Brief celebration window before looping forever
        matchCompletePauseUntil = Date.now() + Math.max(4000, config.simIntervalMs * 2);
      }
    }

    // Async non-blocking AI commentary per ball
    generateBallCommentary(savedBall, nextState)
      .then((commentary) => {
        if (!commentary) return;
        repo.updateBallCommentary(matchId, savedBall.seq, commentary);
        wsHub.broadcast(matchId, {
          type: 'commentary',
          matchId,
          seq: savedBall.seq,
          commentary,
        });
      })
      .catch((err) => {
        console.error('[commentary-err]', err.message);
      });

    return {
      ball: ballPayload,
      state: nextState,
    };
  }

  function resetDemo(matchId = 'demo') {
    const match = repo.resetMatch(matchId);
    const state = computeMatchState(match, []);
    matchCompletePauseUntil = 0;
    wsHub.broadcast(matchId, {
      type: 'match_reset',
      matchId,
      edition: match.edition,
      state,
    });
    wsHub.broadcast(matchId, {
      type: 'score',
      matchId,
      state,
    });
    return { match, state };
  }

  function startSimulator(matchId = 'demo') {
    if (timers.has(matchId)) {
      running = true;
      return;
    }
    running = true;
    const timer = setInterval(() => {
      if (!running) return;
      if (matchId === 'demo' && matchCompletePauseUntil > Date.now()) {
        return;
      }
      try {
        stepBall(matchId);
      } catch (err) {
        console.error('[simulator-err]', err.message);
      }
    }, config.simIntervalMs);
    timer.unref();
    timers.set(matchId, timer);
  }

  function stopSimulator(matchId = 'demo') {
    running = false;
    const timer = timers.get(matchId);
    if (timer) {
      clearInterval(timer);
      timers.delete(matchId);
    }
  }

  function isRunning(matchId = 'demo') {
    return running && timers.has(matchId);
  }

  function stopAll() {
    for (const timer of timers.values()) {
      clearInterval(timer);
    }
    timers.clear();
  }

  return {
    stepBall,
    resetDemo,
    startSimulator,
    stopSimulator,
    isRunning,
    stopAll,
  };
}
