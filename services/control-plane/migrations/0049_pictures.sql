-- Pictures: a user's own profile (the name they choose and their picture, shown on their settings
-- page, in the sidebar and in member lists) and a project's picture.
--
-- Email is not here: it is the issuer's claim, refreshed at every sign-in (src/users.rs), and no
-- route changes it. The app role keeps its UPDATE on (email, email_verified) for that refresh
-- only; `PATCH /v1/me` refuses an `email`.
--
-- The picture is an image data URL on the user row, like a workspace's icon (0033): PNG, JPEG or
-- WebP, base64, at most 64 KB of image. No SVG: it can carry script and a picture never needs it.
-- The API checks the bytes match the declared type; a console renders it only as an <img>.
-- Clearing it sets NULL: the row stays.
SET LOCAL ROLE locksmith_owner;

ALTER TABLE users ADD COLUMN display_name text CHECK (
    display_name IS NULL
    OR (btrim(display_name) = display_name AND display_name <> '' AND char_length(display_name) <= 100)
);
ALTER TABLE users ADD COLUMN avatar text CHECK (
    avatar IS NULL
    OR (length(avatar) <= 90000 AND avatar ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$')
);

-- Writes still follow `tenant_isolation`: a user updates only their own row, signed in as it.
GRANT UPDATE (display_name, avatar) ON users TO locksmith_app;

RESET ROLE;

-- A project's picture, by the same rule. The app role already has UPDATE on projects (0002).
SET LOCAL ROLE locksmith_owner;

ALTER TABLE projects ADD COLUMN avatar text CHECK (
    avatar IS NULL
    OR (length(avatar) <= 90000 AND avatar ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$')
);

RESET ROLE;
