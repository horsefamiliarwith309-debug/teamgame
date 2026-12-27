CREATE TABLE special_optima (
  week TEXT PRIMARY KEY NOT NULL REFERENCES special_boards(week),
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 160),
  moves TEXT NOT NULL,
  solved_at INTEGER NOT NULL
);
