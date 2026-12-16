CREATE TABLE email_change_tokens (
  token_hash text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users ON DELETE CASCADE,
  new_login varchar(100) NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX email_change_user_idx ON email_change_tokens(user_id);
