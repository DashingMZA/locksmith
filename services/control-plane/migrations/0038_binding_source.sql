-- Bindings with no configuration (change g2-zero-config-bindings, owner decision GW-2).
--
-- * `source`: `manual` (written on the Bindings page), `catalog` (made with a secret of a known service) or
--   `first_use` (the shared gateway pinned the secret to the first host it was relayed to).
-- * `pinned_by`: the agent whose relay set a `first_use` pin; null otherwise.
--
-- An edit on the Bindings page makes any binding `manual`.
SET LOCAL ROLE locksmith_owner;

ALTER TABLE gateway_binding_defs
    ADD COLUMN source    text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'catalog', 'first_use')),
    ADD COLUMN pinned_by uuid;

RESET ROLE;
