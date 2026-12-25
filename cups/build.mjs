// Pack the page into one file that opens anywhere. node cups/build.mjs
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const at = (name) => new URL(name, import.meta.url),
  text = (name) => readFileSync(at(name), "utf8"),
  packed = (name) => readFileSync(at(name)).toString("base64");

export function page() {
  const code = [text("../core.js"), text("cups.js"), text("page/page.js")].join("\n").replace(/^export /gm, "");
  const parts = { "@@LIGHTS@@": packed("page/BungeeInline.woff2"), "@@SIGN@@": packed("page/Bungee.woff2"), "@@TEXT@@": packed("page/Cabin.woff2"), "@@CODE@@": code };
  return Object.entries(parts).reduce((out, [key, value]) => out.replace(key, () => value), text("page/source.html"));
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) writeFileSync(at("index.html"), page());
