export type UserRole = "fan" | "admin";

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

export type ExtraType = "wide" | "noball" | "bye" | "legbye" | "penalty" | null;

export interface BallEvent {
  type: "ball";
  seq: number;
  matchId: string;
  innings: number;
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runs: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
  isLegal: boolean;
  commentary: string | null;
  createdAt: string;
}

export interface ScoreboardData {
  matchId: string;
  innings: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  lastSeq: number;
}

export interface MatchSummary {
  id: string;
  title: string;
  status: "upcoming" | "live" | "completed";
  currentInnings: number;
  lastSeq: number;
  createdAt: string;
  updatedAt: string;
  scoreboard: ScoreboardData;
}

export type PredictionBucket = "0-5" | "6-10" | "11+";
export type PredictionStatus = "open" | "locked" | "scored";

export interface PredictionRecord {
  id: string;
  matchId: string;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  points: number;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  scoredPredictions: number;
}

export interface ChatMessageRecord {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  moderationStatus: "approved" | "rejected" | "pending";
  createdAt: string;
}

export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "offline";

export type MatchRealtimeEvent =
  | BallEvent
  | { type: "chat"; message: ChatMessageRecord }
  | { type: "commentary"; matchId: string; ballSeq: number; text: string }
  | { type: "leaderboard"; matchId: string };
