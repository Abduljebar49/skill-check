#!/usr/bin/env node
// skill-check: what your Claude Code skills cost, and which ones Claude can't really see.
// No dependencies. Two modes:
//   node skill-check.js                        lint every SKILL.md Claude Code loads (personal, project, enabled plugins)
//   node skill-check.js --compare <m1> <m2>    ask Claude Code's own /context which skills keep their description on each model
// Rules come from https://code.claude.com/docs/en/skills (read Dec 3, 2026). Comments say which rule is which.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

// Frontmatter fields Claude Code knows. "A field name must match the table exactly, hyphens included:
// Claude Code ignores a field it doesn't recognize without reporting an error."
const KNOWN = ['name', 'description', 'when_to_use', 'argument-hint', 'arguments', 'disable-model-invocation',
  'user-invocable', 'allowed-tools', 'disallowed-tools', 'model', 'effort', 'context', 'agent', 'background',
  'hooks', 'paths', 'shell', 'metadata', 'license', 'compatibility'];
const LISTING_CAP = 1536; // description + when_to_use "is truncated at 1,536 characters in the skill listing"
const BODY_MAX_LINES = 500; // "Keep SKILL.md under 500 lines."

// Minimal frontmatter reader: top-level keys, quoted strings, and > / | blocks. Enough for SKILL.md.
function parseFrontmatter(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0].trim() !== '---') return { ok: false, fields: {}, bodyLines: lines.length };
  const end = lines.indexOf('---', 1);
  if (end < 0) return { ok: false, fields: {}, bodyLines: lines.length };
  const fields = {}; let key = null;
  for (const line of lines.slice(1, end)) {
    const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (m) {
      key = m[1]; let v = m[2].trim();
      if (v === '>' || v === '|' || v === '>-' || v === '|-') v = '';
      fields[key] = v.replace(/^(['"])(.*)\1$/, '$2');
    } else if (key && /^\s+\S/.test(line) && typeof fields[key] === 'string') {
      fields[key] = (fields[key] + ' ' + line.trim()).trim();
    }
  }
  return { ok: true, fields, bodyLines: lines.length - end - 1 };
}

function lint(file, text) {
  const { ok, fields, bodyLines } = parseFrontmatter(text);
  const issues = [];
  if (!ok) issues.push(['error', 'no frontmatter on line 1: Claude Code reads no fields']);
  for (const k of Object.keys(fields)) if (!KNOWN.includes(k)) {
    const near = KNOWN.find(x => x.replace(/[-_]/g, '') === k.toLowerCase().replace(/[-_]/g, ''));
    issues.push(['warn', `unknown field "${k}" is silently ignored${near ? ` (did you mean "${near}"?)` : ''}`]);
  }
  const desc = (fields.description || '') + (fields.when_to_use ? ' ' + fields.when_to_use : '');
  if (!fields.description) issues.push(['warn', 'no description: Claude gets the first line of the body instead']);
  if (desc.length > LISTING_CAP) issues.push(['warn', `description is ${desc.length} chars: cut at ${LISTING_CAP} in the listing`]);
  if (desc && !/\b(use (it |this )?(when|for|to|whenever|if)|when (the )?(user|you|someone|asked|working)|trigger)/i.test(desc))
    issues.push(['warn', 'description says what, not when: add "Use when ..."']);
  if (/^\s*(I |I'm |I can|You can|you can|This skill (will )?help(s)? you)/.test(desc))
    issues.push(['warn', 'write the description in third person ("Processes...", not "I can..."/"You can...")']);
  if (bodyLines > BODY_MAX_LINES) issues.push(['warn', `SKILL.md body is ${bodyLines} lines: docs say keep it under ${BODY_MAX_LINES}`]);
  if (fields['disable-model-invocation'] === 'true') issues.push(['info', 'disable-model-invocation: Claude never sees it (on purpose?)']);
  const name = fields.name || path.basename(path.dirname(file));
  return { name, file, descChars: Math.min(desc.length, LISTING_CAP), issues };
}

function skillDirs(cwd = process.cwd(), home = os.homedir()) {
  const dirs = [['personal', path.join(home, '.claude/skills')], ['project', path.join(cwd, '.claude/skills')]];
  try { // enabled plugins: installed_plugins.json ∩ enabledPlugins in ~/.claude/settings.json
    const inst = JSON.parse(fs.readFileSync(path.join(home, '.claude/plugins/installed_plugins.json'), 'utf8')).plugins || {};
    const en = JSON.parse(fs.readFileSync(path.join(home, '.claude/settings.json'), 'utf8')).enabledPlugins || {};
    for (const [id, arr] of Object.entries(inst)) if (en[id] && arr[0]) {
      const [plugin] = id.split('@'); const root = arr[0].installPath;
      dirs.push([`plugin ${plugin}`, path.join(root, 'skills'), pluginSkillList(root, plugin)]);
    }
  } catch {}
  return dirs;
}

// A marketplace can ship several plugins from one folder; its manifest says which skills belong to which plugin.
function pluginSkillList(root, plugin) {
  for (const f of ['.claude-plugin/marketplace.json', '.claude-plugin/plugin.json']) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
      const p = (j.plugins || []).find(x => x.name === plugin) || (j.name === plugin ? j : null);
      if (p && Array.isArray(p.skills)) return p.skills.map(s => path.basename(s));
    } catch {}
  }
  return null; // no list: every folder under skills/ counts
}

function scan(dirs) {
  const out = [];
  for (const [source, dir, only] of dirs) {
    let names = []; try { names = fs.readdirSync(dir); } catch { continue; }
    if (only) names = names.filter(n => only.includes(n));
    for (const n of names) {
      if (n === 'synced') continue; // claude.ai synced skills: listed separately by Claude Code
      const f = path.join(dir, n, 'SKILL.md');
      if (fs.existsSync(f)) out.push({ source, ...lint(f, fs.readFileSync(f, 'utf8')) });
    }
  }
  return out;
}

// Ground truth: Claude Code's own /context, which "reports the size of the listing after the budget is applied".
// Runs locally: /context prints a report and makes no model call.
function context(model, claude = 'claude') {
  const txt = execFileSync(claude, ['-p', '--model', model, '/context'], { encoding: 'utf8', timeout: 120000 });
  return parseContext(txt);
}
function parseContext(txt) {
  const window = (txt.match(/\*\*Tokens:\*\*\s*[\d.]+k?\s*\/\s*([\d.]+)(k|m)/i) || []);
  const skillsRow = txt.match(/^\| Skills \| ([^|]+) \| ([^|]+) \|/m);
  const rows = (txt.split('### Skills')[1] || '').split('\n').filter(l => /^\| /.test(l) && !/^\| Skill \||^\|[-\s|]+$/.test(l))
    .map(l => { const c = l.split('|').map(s => s.trim()); return { name: c[1], source: c[2], tokens: c[3] }; });
  return { window: window[1] ? window[1] + window[2] : '?', skillsTokens: skillsRow ? skillsRow[1].trim() : '?', share: skillsRow ? skillsRow[2].trim() : '?', rows };
}
const nameOnly = r => r.tokens === '< 20';

function compare(a, b) {
  const lost = b.rows.filter(r => nameOnly(r) && a.rows.some(x => x.name === r.name && !nameOnly(x)));
  return { lost, kept: b.rows.filter(r => !nameOnly(r)) };
}

module.exports = { lint, parseFrontmatter, parseContext, compare, scan, KNOWN, LISTING_CAP };

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args[0] === '--compare') {
    const [m1, m2] = [args[1] || 'claude-opus-5-5', args[2] || 'claude-haiku-5-5'];
    const a = context(m1), b = context(m2); const { lost, kept } = compare(a, b);
    console.log(`${m1}: ${a.rows.length} skills, listing ${a.skillsTokens} tokens (${a.share} of ${a.window})`);
    console.log(`${m2}: ${b.rows.length} skills, listing ${b.skillsTokens} tokens (${b.share} of ${b.window})`);
    console.log(`\nOn ${m2}, ${lost.length} skills are listed by name only (their description was dropped to fit the budget):`);
    const by = {}; for (const r of lost) (by[r.source] ||= []).push(r.name);
    for (const [s, n] of Object.entries(by)) console.log(`  ${s} (${n.length}): ${n.join(', ')}`);
    console.log(`\nKept their description on ${m2}: ${kept.map(r => r.name).join(', ') || 'none'}`);
    console.log('\nFixes: turn off plugins you don\'t use (/plugin), set "name-only" in skillOverrides for skills you rarely use,');
    console.log('shorten long descriptions, or raise skillListingBudgetFraction (costs that many tokens on every turn).');
  } else {
    const res = scan(skillDirs()).sort((x, y) => y.descChars - x.descChars);
    const total = res.reduce((s, r) => s + r.descChars, 0);
    console.log(`${res.length} skills · ${total.toLocaleString('en-US')} description characters in the listing (≈ ${Math.round(total / 4).toLocaleString('en-US')} tokens, rough: 4 chars per token)\n`);
    for (const r of res) {
      console.log(`${String(r.descChars).padStart(5)}  ${r.name}  [${r.source}]`);
      for (const [lvl, msg] of r.issues) console.log(`         ${lvl === 'error' ? '✗' : lvl === 'warn' ? '!' : '·'} ${msg}`);
    }
    const n = res.filter(r => r.issues.some(i => i[0] !== 'info')).length;
    console.log(`\n${n} of ${res.length} skills have something to fix. Exact numbers for your model: node skill-check.js --compare claude-opus-5-5 claude-haiku-5-5`);
  }
}
