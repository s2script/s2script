import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { configOptions, format, typecheck } from "./ts-check.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

test("published hudkit example and previous-renderer delegation typecheck", () => {
  const docs = readFileSync(join(root, "packages/cs2/ui.d.ts"), "utf8");
  const example = docs.slice(docs.lastIndexOf(" * @example"))
    .split("\n").slice(1).filter(line => line.startsWith(" *"))
    .filter(line => line !== " */").map(line => line.replace(/^ \* ?/, "")).join("\n");
  const source = example + `
import { Menu, type MenuRenderer } from "@s2script/sdk/menu";
import type { BadgeView, Dashboard, HudKitPlayer, HudPlayer, ModalView, MotdHandle } from "@s2script/cs2";
declare const hudPlayer: HudPlayer;
declare const modalView: ModalView;
declare const badgeView: BadgeView;
declare const renderer: MenuRenderer;
const previous = Menu.registerRenderer("center", renderer);
const expected: MenuRenderer | undefined = previous;
if (expected) {
  const replacement: MenuRenderer = {
    open(session) { expected.open(session); },
    update(session) { expected.update(session); },
    close(slot) { expected.close(slot); },
  };
  Menu.registerRenderer("center", replacement);
}
// Called by the host after initialization; these handles are nonnullable.
export function OnMapStart(): void {
  const player: HudKitPlayer = hudkit.forSlot(1);
  const dashboard: Dashboard = hudkit.dashboard({ title: "Dashboard", tabs: [], rows: () => [] });
  const motd: MotdHandle = player.motd({ title: "Rules" });
  const valid: boolean[] = [hudPlayer.isValid(), modalView.isValid(), badgeView.isValid(),
    player.isValid(), dashboard.forSlot(1).isValid(), motd.isValid()];
  void valid;
  dashboard.close(1);
  motd.close();
}
`;
  const filename = join(root, "hud-api-contract-example.ts");
  const options = configOptions(join(root, "tsconfig.base.json"));
  assert.equal(format(typecheck([filename, join(root, "packages/sdk/globals.d.ts")], options, { [filename]: source })), "");
});
