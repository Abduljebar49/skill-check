const test = require('node:test');
const assert = require('node:assert');
const { lint, parseFrontmatter, parseContext, compare } = require('../skill-check');

const sk = (fm, body = 'Do the thing.\n') => `---\n${fm}\n---\n${body}`;
const msgs = r => r.issues.map(i => i[1]).join(' | ');

test('a good description passes', () => {
  const r = lint('/x/pdf/SKILL.md', sk('name: processing-pdfs\ndescription: Extracts text and tables from PDF files. Use when the user mentions PDFs or forms.'));
  assert.deepStrictEqual(r.issues, []);
  assert.strictEqual(r.name, 'processing-pdfs');
});

test('missing frontmatter on line 1 is an error', () => {
  const r = lint('/x/a/SKILL.md', '\n---\ndescription: x\n---\n');
  assert.match(msgs(r), /no frontmatter on line 1/);
});

test('a misspelled field is flagged as silently ignored, with the right spelling', () => {
  const r = lint('/x/a/SKILL.md', sk('description: Deploys the app. Use when asked to deploy.\ndisable_model_invocation: true'));
  assert.match(msgs(r), /unknown field "disable_model_invocation" is silently ignored \(did you mean "disable-model-invocation"\?\)/);
});

test('a description with no "when" is flagged', () => {
  assert.match(msgs(lint('/x/a/SKILL.md', sk('description: Helps with documents'))), /says what, not when/);
});

test('first and second person are flagged', () => {
  assert.match(msgs(lint('/x/a/SKILL.md', sk('description: I can help you process Excel files. Use when working with xlsx.'))), /third person/);
  assert.match(msgs(lint('/x/a/SKILL.md', sk('description: You can use this for Excel. Use when working with xlsx.'))), /third person/);
});

test('description + when_to_use over 1,536 characters is flagged and counted at the cap', () => {
  const r = lint('/x/a/SKILL.md', sk(`description: ${'a'.repeat(1000)} Use when x.\nwhen_to_use: ${'b'.repeat(600)}`));
  assert.match(msgs(r), /cut at 1536/);
  assert.strictEqual(r.descChars, 1536);
});

test('a body over 500 lines is flagged', () => {
  assert.match(msgs(lint('/x/a/SKILL.md', sk('description: X. Use when y.', 'line\n'.repeat(520)))), /under 500/);
});

test('folded descriptions are read in full', () => {
  const { fields } = parseFrontmatter(sk('description: >\n  Builds decks.\n  Use when asked for slides.'));
  assert.strictEqual(fields.description, 'Builds decks. Use when asked for slides.');
});

const ctx = (model, win, tok, rows) => `**Model:** ${model}  \n**Tokens:** 20k / ${win} (2%)\n\n| Category | Tokens | Percentage |\n|---|---|---|\n| Skills | ${tok} | 1.0% |\n\n### Skills\n\n| Skill | Source | Tokens |\n|-------|--------|--------|\n${rows.map(r => `| ${r[0]} | ${r[1]} | ${r[2]} |`).join('\n')}\n`;

test('/context output is parsed and compared across models', () => {
  const big = parseContext(ctx('opus', '1m', '7.8k', [['deploy', 'User', '~200'], ['tiny', 'User', '< 20'], ['loop', 'Built-in', '~120']]));
  const small = parseContext(ctx('haiku', '200k', '2.2k', [['deploy', 'User', '< 20'], ['tiny', 'User', '< 20'], ['loop', 'Built-in', '~120']]));
  assert.strictEqual(big.window, '1m'); assert.strictEqual(small.skillsTokens, '2.2k'); assert.strictEqual(small.rows.length, 3);
  const { lost, kept } = compare(big, small);
  assert.deepStrictEqual(lost.map(r => r.name), ['deploy']); // "tiny" was name-sized on both: not counted as lost
  assert.deepStrictEqual(kept.map(r => r.name), ['loop']);
});
