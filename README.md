# skill-check

Claude Code tells Claude about your skills with a short listing: every skill's name and description. That listing has a budget: **1% of the model's context window**. When your skills don't fit, Claude Code keeps every name but drops descriptions, starting with the skills you use least. The description is how Claude decides to use a skill, and the only warning goes to the debug log.

`skill-check` shows you which skills that hits, on which model, and what to fix. No dependencies.

```bash
git clone https://github.com/Abduljebar49/skill-check && cd skill-check

# 1. Which skills lose their description on a smaller model (asks Claude Code's own /context; no model call, no cost)
node skill-check.js --compare claude-opus-5-5 claude-haiku-5-5

# 2. Lint every SKILL.md Claude Code loads: personal, project, enabled plugins
node skill-check.js
```

## What I found on my machine (Dec 3, 2026, Claude Code 2.1.220)
72 skills (58 installed + 14 built-in).

| Model | Context window | Skills listing | Skills that lost their description |
|---|---|---|---|
| Opus 5.5 | 1M | 7.8k tokens | 0 |
| Haiku 5.5 | 200k | 2.2k tokens | **55**: all 52 installed skills that have one, plus 3 built-in |

Raising `skillListingBudgetFraction` on Haiku: 2% → 41 still missing, 3% → 21, 4% → 0 (everything back, 7.8k tokens). On Opus the same 4% setting still costs 7.8k: the listing only uses what it needs.
Turning off two unused plugins left 27 without a description, and setting 11 more skills to `"name-only"` did **not** bring the rest back on Haiku: the built-in skills alone use about 1.7k of the ~2k budget.

## Fixes, cheapest first
1. **Turn off plugins you don't use** in `/plugin`. Plugin skills ignore `skillOverrides`.
2. **`"name-only"` for skills you rarely use**, in `settings.json`:
   ```json
   { "skillOverrides": { "founder-plan": "name-only" } }
   ```
3. **Shorter descriptions**: what it does + "Use when ...", key use case first. Each entry is cut at 1,536 characters anyway.
4. **Raise the budget** if you work on a smaller-window model: `{ "skillListingBudgetFraction": 0.04 }`. It costs up to that many tokens on every turn.

## What the linter checks (from the Claude Code skills docs)
| Check | Why |
|---|---|
| Frontmatter starts on line 1 | Otherwise Claude Code reads no fields |
| Unknown field names | "Claude Code ignores a field it doesn't recognize without reporting an error" (`disable_model_invocation` ≠ `disable-model-invocation`) |
| No description | Claude gets the first line of the body instead |
| Description says *when* | The docs: say what the skill does **and** when to use it |
| Third person | "Processes Excel files", not "I can help you…" |
| Description + `when_to_use` ≤ 1,536 chars | Cut in the listing |
| `SKILL.md` ≤ 500 lines | Docs recommendation; move reference material to other files |

Token counts in lint mode are rough (4 characters ≈ 1 token). `--compare` uses Claude Code's own numbers.

Sources: https://code.claude.com/docs/en/skills (skill listing budget, frontmatter fields, `skillOverrides`), https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices (description advice). Read December 3, 2026.

MIT license.
