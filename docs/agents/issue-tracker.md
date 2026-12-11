# GitHub issue tracker

The Matt Pocock skills use GitHub Issues in [Hirokizante/Taurinara-Engine](https://github.com/Hirokizante/Taurinara-Engine/issues) for fork work. Pass `--repo Hirokizante/Taurinara-Engine` to each `gh issue` command. In this clone, GitHub CLI resolves to upstream when the repository is omitted. For work intended for upstream or a downloadable agent package, follow the routing in [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Conventions

- Publish a spec or ticket with `gh issue create --repo Hirokizante/Taurinara-Engine --title "<prefixed title>" --body-file "<path>" --label "<type>" --assignee @me`. Follow the [issue templates](../../.github/ISSUE_TEMPLATE/) and the [title and label rules](../../CONTRIBUTING.md#labels). Add the triage label specified by the skill.
- Read a ticket with `gh issue view <number> --json number,title,body,labels,comments`.
- List tickets with `gh issue list --state open --json number,title,body,labels,comments`. Use `--label` and `--state` to narrow the list.
- Link a child issue with `gh issue create --parent <parent>` or `gh issue edit <parent> --add-sub-issue <child>`. If sub-issues are unavailable, put `Part of #<parent>` in the child body.
- Record dependencies with `gh issue create --blocked-by <blocker>` or `gh issue edit <child> --add-blocked-by <blocker>`. Count open blockers with `gh issue view <child> --json blockedBy --jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`. If native dependencies are unavailable, put `Blocked by: #<blocker>` in the child body.
- Update labels with `gh issue edit <number> --add-label "<label>"` or `--remove-label "<label>"`. If a closure needs an explanation, post it with `gh issue comment <number> --body-file "<path>"` before running `gh issue close <number>`.

## Pull requests as a triage surface

**PRs as a request surface: no.**

## Wayfinding operations

- Store the map in an issue with the `wayfinder:map` label. Link its tickets as sub-issues and give each the matching `wayfinder:<type>` label.
- List the children with `gh api --paginate repos/Hirokizante/Taurinara-Engine/issues/<map>/sub_issues`. In map order, find the first open child with no assignee and no open blocker.
- Claim a ticket with `gh issue edit <number> --add-assignee @me`. To resolve it, post the answer, close the issue, and add a link to the answer under Decisions-so-far in the map.
