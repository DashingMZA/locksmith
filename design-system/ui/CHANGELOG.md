# @locksmith-hq/ui

## 0.3.0

### Minor Changes

- 47c1465: Alert: a `warning` variant (amber), for something that needs attention but is not broken.
- - fix(ui): sidebar menu items stay on one line (#952)
  - fix(ui): user avatars are always fixed-size circles (#953)
  - feat(web): dashboard banners, users, heatmap, line chart, blocked key uses and redaction failures
  - feat(ui): MCP logo and globe icons on kind tags
  - feat: read-only email, login provider, user and project pictures, new project dialog

### Patch Changes

- d94e53c: Sidebar: menu buttons and sub-buttons never wrap their text onto a second line; a long label stays on one line and is cut with an ellipsis.

## 0.2.0

### Minor Changes

- - fix(ui): side panels never scroll sideways or overlap the close button
  - feat(console): say "user" instead of "person", and rebuild Give access as a search across users and agents
  - fix(ui): Alert action takes its own column so text never runs under it
  - feat(web): Grants and gateway Settings pages on real data
  - feat(ui): move generic console parts into the design system
  - feat(console): cleaner secret row, spinner on save and delete, faster sealed writes
  - fix(ui): style ConfirmDialog like the alert dialog it wraps
  - fix(design-system): the mark moves one part at a time and its ring only turns clockwise
  - feat(design-system): one @locksmith-hq/ui package where className wins; console and desktop on the kit; paid code leaves the repo
