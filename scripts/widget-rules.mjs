// Copies the rules that the app and the widget share from calendar-model.js into widget/widget.js, whose runtime has no imports.
// node scripts/widget-rules.mjs writes them. tests/widget.test.js fails while they are out of date. Needs only Node.
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const model = new URL("../calendar-model.js", import.meta.url), widget = new URL("../widget/widget.js", import.meta.url);
const marked = /^\/\/ <shared>.*\n([\s\S]*?)^\/\/ <\/shared>$/gm;

export function withSharedRules(source, rules) {
  const blocks = [...rules.matchAll(marked)].map(([, block]) => block.replace(/^export /gm, "").trim());
  const places = [...source.matchAll(marked)];
  if (!blocks.length || places.length !== 1) throw new Error("calendar-model.js needs at least 1 <shared> block, and widget.js exactly 1");
  if (/^\/\/ <shared>/m.test(blocks.join("\n"))) throw new Error("a <shared> block in calendar-model.js is not closed");
  const text = `// <shared> Made from calendar-model.js by scripts/widget-rules.mjs. Change it there.\n${blocks.join("\n\n")}\n// </shared>`;
  return source.replace(places[0][0], () => text);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const before = readFileSync(widget, "utf8"), after = withSharedRules(before, readFileSync(model, "utf8"));
  if (after !== before) writeFileSync(widget, after);
  console.log(after === before ? "widget/widget.js already has the app's rules." : "widget/widget.js now has the app's rules. Publish the widget to put them on the phone.");
}
