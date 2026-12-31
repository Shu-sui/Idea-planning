// The grammar checker works here, away from the page, so that typing never waits for it. It runs on this PC.
import { Dialect, LocalLinter, SuggestionKind } from '/lib/harper/index.js';
import { binary } from '/lib/harper/binary.js';

const linter = new LocalLinter({ binary, dialect: Dialect.American }), ready = linter.setup();
onmessage = async ({ data: { id, text } }) => {
  try {
    await ready;
    const found = (await linter.lint(text, { language: 'plaintext' })).map(lint => {
      const { start, end } = lint.span(), old = lint.get_problem_text();
      const fixes = lint.suggestions().map(s => ({ [SuggestionKind.Replace]: s.get_replacement_text(), [SuggestionKind.Remove]: '', [SuggestionKind.InsertAfter]: old + s.get_replacement_text() })[s.kind()]);
      return { from: start, to: end, kind: lint.lint_kind(), message: lint.message(), fixes: [...new Set(fixes)].slice(0, 3) };
    });
    postMessage({ id, found });
  } catch (e) { postMessage({ id, error: String(e) }); }
};
