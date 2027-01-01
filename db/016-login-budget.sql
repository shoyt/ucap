-- The table is a transient admission window, not an audit ledger. Preserve
-- existing outstanding attempts conservatively until their minute expires.
ALTER TABLE login_windows
    DROP CONSTRAINT login_windows_attempts_check,
    ADD COLUMN total_attempts smallint NOT NULL DEFAULT 1;
UPDATE login_windows SET total_attempts=attempts;
ALTER TABLE login_windows
    ADD CONSTRAINT login_windows_attempts_check CHECK (attempts BETWEEN 0 AND 5),
    ADD CONSTRAINT login_windows_total_attempts_check
        CHECK (total_attempts BETWEEN 1 AND 30 AND attempts <= total_attempts);
