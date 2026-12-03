-- A workspace's icon (its logo), shown beside its name in the console's workspace selector.
-- Stored as an image data URL on the org row: PNG, JPEG, WebP or SVG, base64, at most 64 KB of image (the base64
-- text of that is under 90,000 characters, so it fits the API's 100 KB request body). A console renders it only as
-- an <img>, where an SVG runs no script.
SET LOCAL ROLE locksmith_owner;

-- The app role already has UPDATE on orgs (0002).
ALTER TABLE orgs ADD COLUMN icon text CHECK (
    icon IS NULL
    OR (length(icon) <= 90000 AND icon ~ '^data:image/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$')
);

RESET ROLE;
