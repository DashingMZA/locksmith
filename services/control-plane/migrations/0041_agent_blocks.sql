-- An agent blocked from the console (Sessions or Agents): the gateway refuses every request of the agent while
-- `blocked_until` is in the future, its tokens already handed out included (read through
-- `GET /internal/v1/agent-access`, within 10 seconds). `infinity` means until someone unblocks it. The agent keeps its
-- sign-in, so it resumes on its own when the block ends. NULL: not blocked.
ALTER TABLE agents ADD COLUMN blocked_until timestamptz;
