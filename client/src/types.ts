export interface User {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

export interface BatterStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: string;
  isOut: boolean;
  dismissal: string;
}

export interface BowlerStat {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  wides: number;
  noBalls: number;
  dots: number;
  economy: string;
}

export interface FallOfWicket {
  wicket: number;
  runs: number;
  overs: string;
  batter: string;
  bowler: string;
  type: string;
}

export interface BallMessage {
  type: 'ball';
  matchId: string;
  seq: number;
  innings: number;
  over: number;
  ballInOver: number;
  overLabel: string;
  isLegal: boolean;
  runsBat: number;
  extraType: string | null;
  extraRuns: number;
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  dismissedBatter: string | null;
  batter: string;
  bowler: string;
  label: string;
  commentary: string | null;
  createdAt: string;
}

export interface InningsState {
  innings: number;
  battingTeam: string;
  battingTeamName: string;
  bowlingTeam: string;
  bowlingTeamName: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: string;
  extras: { total: number; wd: number; nb: number; b: number; lb: number };
  striker: string;
  nonStriker: string;
  currentBowler: string;
  partnership: { runs: number; balls: number };
  isComplete: boolean;
  fallOfWickets: FallOfWicket[];
  overRuns: Record<string, number>;
  batters: BatterStat[];
  bowlers: BowlerStat[];
  recentBalls: BallMessage[];
}

export interface MatchState {
  matchId: string;
  title: string;
  venue: string;
  status: string;
  totalOvers: number;
  lastSeq: number;
  currentInnings: number;
  currentOver: number;
  nextBallInOver: number;
  target: number | null;
  runsNeeded: number | null;
  remainingBalls: number;
  requiredRunRate: string | null;
  result: string | null;
  isMatchComplete: boolean;
  innings1: InningsState;
  innings2: InningsState;
  currentScore: InningsState;
  updatedAt: string;
}

export interface MatchMeta {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  venue: string;
  toss?: string;
  totalOvers: number;
  status: string;
  edition?: number;
}

export interface Prediction {
  id: string;
  match_id: string;
  user_id: string;
  user_name: string;
  innings: number;
  over_num: number;
  bucket: '0-5' | '6-10' | '11+';
  actual_runs: number | null;
  points_awarded: number | null;
  status: 'pending' | 'scored' | 'void';
  created_at: string;
  scored_at: string | null;
}

export interface LeaderboardEntry {
  userId: string;
  userName: string;
  points: number;
  totalPredictions: number;
  scoredPredictions: number;
  exactHits: number;
  closeHits: number;
}

export interface ChatMessage {
  id: string;
  match_id: string;
  user_id: string;
  user_name: string;
  user_role: 'fan' | 'admin';
  text: string;
  created_at: string;
}

export interface InningsSummary {
  id: string;
  match_id: string;
  innings: number;
  summary: string;
  highlights: string[];
  created_at: string;
}
