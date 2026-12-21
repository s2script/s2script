/**
 * B1 (north-star §5.2): derive the manifest `publishes` name-set — and the dependency-usage
 * advisories — from CODE, off the tsc gate's own program. Receiver-typed matching (the object
 * before `.publish` / `.use` / `.tryUse` must be the SDK's `PluginContext`) keeps this exact
 * under renaming (`plugin((c) => c.publish(...))`) and immune to unrelated `.publish` methods.
 *
 * Free `publish` / `use` / `tryUse` (imported from `@s2script/sdk/plugin`) are collected the same
 * way, keyed off the aliased symbol's declaration file (`plugin.d.ts`) so a local helper named
 * `publish` is not a false positive. `importNames` are static import/re-export specifiers that are
 * not `@s2script/*` and not relative — producer-as-import (`import { greet } from "@demo/greeter"`).
 */

import type { Checker, Program } from "typescript/sync";
import {
  isCallExpression,
  isExportDeclaration,
  isIdentifier,
  isImportDeclaration,
  isStringLiteral,
  isStringLiteralLikeNode,
  type CallExpression,
  type Expression,
  type Node,
  type SourceFile,
} from "typescript/ast";
import { slashes } from "./tsapi.ts";

export interface PublishScan {
  /** String-literal names from `ctx.publish("name", …)` / free `publish("name", …)`, deduped, source order. */
  publishNames: string[];
  /** `file:line` of every publish whose first arg is NOT a string literal (kills derivation). */
  dynamicPublishSites: string[];
  /** String-literal names from `ctx.use` / `ctx.tryUse` / free `use` / `tryUse`, deduped. */
  useNames: string[];
  /** Non-`@s2script/*`, non-relative static import/re-export specifiers, deduped. */
  importNames: string[];
}

/** Resolve SDK authority from the selected signature, independent of local alias syntax. */
export function pluginApiName(
  checker: Checker,
  call: CallExpression
): string | undefined {
  const handle = checker.getResolvedSignature(call).declaration;
  // The handle names its file without fetching it, so the many calls that resolve elsewhere
  // cost one request each and nothing more.
  if (!handle || !handle.path.endsWith("/sdk/plugin.d.ts")) return undefined;
  const declaration = handle.resolve() as (Node & { name?: Node }) | undefined;
  const name = declaration?.name;
  return name && (isIdentifier(name) || isStringLiteral(name))
    ? name.text
    : undefined;
}

function recordPublishOrUse(
  out: PublishScan,
  method: string,
  arg0: Expression | undefined,
  sf: SourceFile,
  node: Node
): void {
  if (method === "publish") {
    if (arg0 !== undefined && isStringLiteralLikeNode(arg0)) {
      out.publishNames.push(arg0.text);
    } else {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      out.dynamicPublishSites.push(`${sf.fileName}:${line + 1}`);
    }
  } else if (arg0 !== undefined && isStringLiteralLikeNode(arg0)) {
    out.useNames.push(arg0.text);
  }
}

function recordImportSpecifier(out: PublishScan, spec: string): void {
  if (spec.startsWith(".") || spec.startsWith("@s2script/")) return;
  out.importNames.push(spec);
}

export function scanPluginProgram(
  program: Program,
  pluginDir: string
): PublishScan {
  const checker = program.getProject().checker;
  const out: PublishScan = {
    publishNames: [],
    dynamicPublishSites: [],
    useNames: [],
    importNames: [],
  };
  const dirPrefix = slashes(pluginDir).replace(/\/+$/, "") + "/";

  for (const fileName of program.getSourceFileNames()) {
    if (!fileName.startsWith(dirPrefix)) continue;
    const sf = program.getSourceFile(fileName);
    if (!sf || sf.isDeclarationFile) continue;

    const visit = (node: Node): void => {
      if (
        (isImportDeclaration(node) || isExportDeclaration(node)) &&
        node.moduleSpecifier !== undefined &&
        isStringLiteralLikeNode(node.moduleSpecifier)
      ) {
        recordImportSpecifier(out, node.moduleSpecifier.text);
      }

      if (isCallExpression(node)) {
        const name = pluginApiName(checker, node);
        if (
          name &&
          [
            "publish",
            "use",
            "tryUse",
            "watchOptional",
            "bindForwards",
          ].includes(name)
        )
          recordPublishOrUse(out, name, node.arguments[0], sf, node);
      }
      node.forEachChild(visit);
    };
    visit(sf);
  }

  out.publishNames = [...new Set(out.publishNames)];
  out.useNames = [...new Set(out.useNames)];
  out.importNames = [...new Set(out.importNames)];
  return out;
}
