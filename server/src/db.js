import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { hashPassword } from './auth.js';

export function createDatabase(dbPath = config.dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA synchronous = NORMAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'fan' CHECK(role IN ('fan', 'admin')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      team_a TEXT NOT NULL,
      team_b TEXT NOT NULL,
      venue TEXT NOT NULL,
      total_overs INTEGER NOT NULL DEFAULT 6,
      status TEXT NOT NULL DEFAULT 'live',
      toss TEXT,
      edition INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      is_legal INTEGER NOT NULL,
      runs_bat INTEGER NOT NULL,
      extra_type TEXT,
      extra_runs INTEGER NOT NULL DEFAULT 0,
      total_runs INTEGER NOT NULL,
      is_wicket INTEGER NOT NULL DEFAULT 0,
      wicket_type TEXT,
      dismissed_batter TEXT,
      batter TEXT NOT NULL,
      bowler TEXT NOT NULL,
      label TEXT NOT NULL,
      commentary TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, seq),
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);

    CREATE TABLE IF NOT EXISTS predictions (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK(bucket IN ('0-5', '6-10', '11+')),
      actual_runs INTEGER,
      points_awarded INTEGER,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'scored', 'void')),
      created_at TEXT NOT NULL,
      scored_at TEXT,
      UNIQUE(match_id, user_id, innings, over_num),
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_predictions_match ON predictions(match_id, innings, over_num);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match ON chat_messages(match_id, created_at);

    CREATE TABLE IF NOT EXISTS innings_summaries (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      innings INTEGER NOT NULL,
      summary_text TEXT NOT NULL,
      highlights_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, innings),
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
    );
  `);

  const now = new Date().toISOString();

  // Seed admin user idempotently (generate random password once if ADMIN_PASSWORD is not set)
  let generatedAdminPassword = null;
  const existingAdmin = db.prepare('SELECT id FROM users WHERE email = ?').get(config.adminEmail);
  if (!existingAdmin) {
    const adminPassword = config.adminPassword || (() => {
      generatedAdminPassword = crypto.randomBytes(12).toString('base64url');
      return generatedAdminPassword;
    })();
    db.prepare(`
      INSERT INTO users (id, email, password_hash, name, role, created_at)
      VALUES (?, ?, ?, ?, 'admin', ?)
    `).run(crypto.randomUUID(), config.adminEmail, hashPassword(adminPassword), config.adminName, now);
    if (generatedAdminPassword) {
      console.log(`\n[auth] Seeded admin account on first boot:`);
      console.log(`       Email:    ${config.adminEmail}`);
      console.log(`       Password: ${generatedAdminPassword}`);
      console.log(`       (Set ADMIN_PASSWORD in .env to use a fixed password.)\n`);
    }
  }

  // Seed always-live demo match idempotently
  const existingDemo = db.prepare('SELECT id FROM matches WHERE id = ?').get('demo');
  if (!existingDemo) {
    db.prepare(`
      INSERT INTO matches (id, title, team_a, team_b, venue, total_overs, status, toss, edition, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'live', ?, 1, ?, ?)
    `).run(
      'demo',
      'IND vs AUS · Live T20 Thriller',
      'IND',
      'AUS',
      'Wankhede Stadium, Mumbai',
      config.demoOvers,
      'India won the toss and elected to bat first',
      now,
      now
    );
  }

  // Repository helpers
  const repo = {
    raw: db,
    generatedAdminPassword,

    // Users
    createUser({ email, passwordHash, name, role = 'fan' }) {
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO users (id, email, password_hash, name, role, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, email.toLowerCase(), passwordHash, name, role, createdAt);
      return { id, email: email.toLowerCase(), name, role, created_at: createdAt };
    },
    getUserByEmail(email) {
      return db.prepare('SELECT * FROM users WHERE email = ?').get(String(email).toLowerCase()) || null;
    },
    getUserById(id) {
      return db.prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ?').get(id) || null;
    },

    // Matches
    listMatches() {
      return db.prepare("SELECT * FROM matches ORDER BY id = 'demo' DESC, created_at DESC").all();
    },
    getMatch(id) {
      return db.prepare('SELECT * FROM matches WHERE id = ?').get(id) || null;
    },
    updateMatchStatus(id, status) {
      db.prepare('UPDATE matches SET status = ?, updated_at = ? WHERE id = ?').run(status, new Date().toISOString(), id);
    },
    resetMatch(id) {
      const nowStr = new Date().toISOString();
      db.prepare('DELETE FROM balls WHERE match_id = ?').run(id);
      db.prepare('DELETE FROM innings_summaries WHERE match_id = ?').run(id);
      db.prepare('DELETE FROM predictions WHERE match_id = ?').run(id);
      db.prepare('UPDATE matches SET status = ?, edition = edition + 1, updated_at = ? WHERE id = ?').run('live', nowStr, id);
      return repo.getMatch(id);
    },

    // Balls
    getNextSeq(matchId) {
      const row = db.prepare('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM balls WHERE match_id = ?').get(matchId);
      return Number(row?.maxSeq || 0) + 1;
    },
    insertBall(matchId, ball) {
      const seq = ball.seq != null ? Number(ball.seq) : repo.getNextSeq(matchId);
      const createdAt = ball.created_at || new Date().toISOString();
      db.prepare(`
        INSERT INTO balls (
          match_id, seq, innings, over_num, ball_in_over, is_legal,
          runs_bat, extra_type, extra_runs, total_runs,
          is_wicket, wicket_type, dismissed_batter, batter, bowler,
          label, commentary, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        matchId,
        seq,
        ball.innings,
        ball.over_num,
        ball.ball_in_over,
        ball.is_legal ? 1 : 0,
        ball.runs_bat,
        ball.extra_type || null,
        ball.extra_runs || 0,
        ball.total_runs,
        ball.is_wicket ? 1 : 0,
        ball.wicket_type || null,
        ball.dismissed_batter || null,
        ball.batter,
        ball.bowler,
        ball.label,
        ball.commentary || null,
        createdAt
      );
      db.prepare('UPDATE matches SET updated_at = ? WHERE id = ?').run(createdAt, matchId);
      return db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq = ?').get(matchId, seq);
    },
    updateBallCommentary(matchId, seq, commentary) {
      db.prepare('UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?').run(commentary, matchId, seq);
    },
    getBalls(matchId) {
      return db.prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq ASC').all(matchId);
    },
    getBallsSince(matchId, sinceSeq = 0) {
      return db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC').all(matchId, Number(sinceSeq) || 0);
    },

    // Predictions
    createPrediction({ matchId, userId, userName, innings, overNum, bucket }) {
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO predictions (id, match_id, user_id, user_name, innings, over_num, bucket, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
      `).run(id, matchId, userId, userName, innings, overNum, bucket, createdAt);
      return db.prepare('SELECT * FROM predictions WHERE id = ?').get(id);
    },
    getUserPredictions(matchId, userId) {
      return db.prepare(`
        SELECT * FROM predictions WHERE match_id = ? AND user_id = ? ORDER BY innings DESC, over_num DESC
      `).all(matchId, userId);
    },
    getPendingPredictionsForOver(matchId, innings, overNum) {
      return db.prepare(`
        SELECT * FROM predictions WHERE match_id = ? AND innings = ? AND over_num = ? AND status = 'pending'
      `).all(matchId, innings, overNum);
    },
    scorePredictionRow(id, actualRuns, pointsAwarded) {
      const scoredAt = new Date().toISOString();
      db.prepare(`
        UPDATE predictions
        SET actual_runs = ?, points_awarded = ?, status = 'scored', scored_at = ?
        WHERE id = ?
      `).run(actualRuns, pointsAwarded, scoredAt, id);
      return db.prepare('SELECT * FROM predictions WHERE id = ?').get(id);
    },
    voidPredictionRow(id, actualRuns) {
      const scoredAt = new Date().toISOString();
      db.prepare(`
        UPDATE predictions
        SET actual_runs = ?, points_awarded = 0, status = 'void', scored_at = ?
        WHERE id = ?
      `).run(actualRuns, scoredAt, id);
      return db.prepare('SELECT * FROM predictions WHERE id = ?').get(id);
    },
    getLeaderboard(matchId) {
      return db.prepare(`
        SELECT
          user_id AS userId,
          user_name AS userName,
          COALESCE(SUM(CASE WHEN status = 'scored' THEN points_awarded ELSE 0 END), 0) AS points,
          SUM(CASE WHEN status != 'void' THEN 1 ELSE 0 END) AS totalPredictions,
          SUM(CASE WHEN status = 'scored' THEN 1 ELSE 0 END) AS scoredPredictions,
          SUM(CASE WHEN status = 'scored' AND points_awarded = 10 THEN 1 ELSE 0 END) AS exactHits,
          SUM(CASE WHEN status = 'scored' AND points_awarded = 3 THEN 1 ELSE 0 END) AS closeHits
        FROM predictions
        WHERE match_id = ? AND status != 'void'
        GROUP BY user_id, user_name
        ORDER BY points DESC, exactHits DESC, closeHits DESC, userName ASC
      `).all(matchId);
    },

    // Chat
    insertChatMessage({ matchId, userId, userName, userRole, text }) {
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      db.prepare(`
        INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(id, matchId, userId, userName, userRole, text, createdAt);
      return db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id);
    },
    getRecentChat(matchId, limit = 50) {
      const rows = db.prepare(`
        SELECT * FROM chat_messages WHERE match_id = ? ORDER BY created_at DESC LIMIT ?
      `).all(matchId, limit);
      return rows.reverse();
    },

    // Innings Summaries (G2)
    saveInningsSummary({ matchId, innings, summaryText, highlights }) {
      const id = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      db.prepare(`
        INSERT OR REPLACE INTO innings_summaries (id, match_id, innings, summary_text, highlights_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, matchId, innings, summaryText, JSON.stringify(highlights), createdAt);
      return {
        id,
        match_id: matchId,
        innings,
        summary: summaryText,
        highlights,
        created_at: createdAt,
      };
    },
    getInningsSummaries(matchId) {
      const rows = db.prepare('SELECT * FROM innings_summaries WHERE match_id = ? ORDER BY innings ASC').all(matchId);
      return rows.map((r) => ({
        id: r.id,
        match_id: r.match_id,
        innings: r.innings,
        summary: r.summary_text,
        highlights: JSON.parse(r.highlights_json || '[]'),
        created_at: r.created_at,
      }));
    },
  };

  return repo;
}
