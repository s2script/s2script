/**
 * no-bigint-in-interface-payloads (north-star §5.3; Slice 5B.4 lock): inter-plugin values cross
 * as JSON — a BigInt anywhere throws inside the marshaller and the WHOLE payload silently drops.
 * Flags the three statically-visible wire crossings:
 *   (a) <publish handle>.emit / .dispatch(event, payload) — forward payload
 *   (b) <interface handle>.method(args...)                — consumer -> producer args
 *   (c) publish(name, impl) method return types           — producer -> consumer returns
 * Handles are recognised by type name, both the loose forms (`PublishHandle`, `InterfaceHandle`)
 * and the contract-typed ones (`TypedPublishHandle`, `TypedInterfaceHandle`).
 * Fix: carry 64-bit as a decimal string (String(v)).
 */
import {
  isCallExpression,
  isIdentifier,
  isPropertyAccessExpression,
  type Node,
} from "typescript/ast";
import type { GateChecker, GateType } from "./checker.ts";
import { walk, type CheckFinding, type GateCheck } from "./types.ts";

const MESSAGE =
  "BigInt cannot cross the inter-plugin wire: JSON marshalling throws and the WHOLE payload/call is silently dropped (Slice 5B.4). Carry 64-bit values as decimal strings — String(v) here, BigInt(s) on the far side.";

const PUBLISH_HANDLES: ReadonlySet<string> = new Set(["PublishHandle", "TypedPublishHandle"]);
const INTERFACE_HANDLES: ReadonlySet<string> = new Set(["InterfaceHandle", "TypedInterfaceHandle"]);
/** Handle methods whose second argument is a forward payload. */
const PAYLOAD_METHODS: ReadonlySet<string> = new Set(["emit", "dispatch"]);

type HandleKind = "publish" | "interface";

/** Which kind of wire handle a type is, seeing through `| null` and local renaming aliases. */
function handleKind(checker: GateChecker, type: GateType): HandleKind | undefined {
  const t = checker.nonNullable(type);
  const names = [...checker.aliasChain(t)];
  const own = checker.symbolName(t);
  if (own !== undefined) names.push(own);
  for (const name of names) {
    if (PUBLISH_HANDLES.has(name)) return "publish";
    if (INTERFACE_HANDLES.has(name)) return "interface";
  }
  return undefined;
}

function containsBigInt(checker: GateChecker, type: GateType, depth = 0): boolean {
  if (depth > 3) return false;
  if (checker.isBigInt(type)) return true;
  const parts = checker.parts(type);
  if (parts !== null) return parts.some((t) => containsBigInt(checker, t, depth + 1));
  const element = checker.numberIndexType(type); // arrays/tuples
  if (element !== undefined && containsBigInt(checker, element, depth + 1)) return true;
  return checker.properties(type).some((prop) => containsBigInt(checker, prop.type, depth + 1));
}

/** True when any method of a published implementation returns a value holding a bigint. */
function implReturnsBigInt(checker: GateChecker, implType: GateType): boolean {
  for (const prop of checker.properties(implType)) {
    for (const ret of checker.returnTypes(prop.type)) {
      if (containsBigInt(checker, ret)) return true;
    }
  }
  return false;
}

export const noBigintInInterfacePayloads: GateCheck = {
  name: "s2script/no-bigint-in-interface-payloads",
  run(sf, checker) {
    const findings: CheckFinding[] = [];
    const report = (node: Node): void => {
      findings.push({ node, message: MESSAGE });
    };

    walk(sf, (node) => {
      if (!isCallExpression(node)) return;
      const callee = node.expression;

      // A method call on a handle is a wire crossing whatever it returns, so it is decided first.
      if (isPropertyAccessExpression(callee) && isIdentifier(callee.name)) {
        const method = callee.name.text;
        const recv = handleKind(checker, checker.typeAt(callee.expression));

        // (a) forward payload — the second argument of emit/dispatch on a publish handle.
        if (recv === "publish" && PAYLOAD_METHODS.has(method)) {
          const payload = node.arguments[1];
          if (payload !== undefined && containsBigInt(checker, checker.typeAt(payload))) report(payload);
          return;
        }

        // (b) any method on an interface handle — check every argument. `on` takes a local handler.
        if (recv === "interface") {
          if (method === "on") return;
          for (const arg of node.arguments) {
            if (containsBigInt(checker, checker.typeAt(arg))) report(arg);
          }
          return;
        }
      }

      // (c) publish(name, impl) / ctx.publish(name, impl) — check each impl method's RETURN type.
      // Keyed on what the call returns, not on the callee's name, so the free function, the
      // context method, a renamed import and a thin wrapper all match.
      if (handleKind(checker, checker.typeAt(node)) === "publish") {
        const impl = node.arguments[1];
        if (impl !== undefined && implReturnsBigInt(checker, checker.typeAt(impl))) report(impl);
      }
    });
    return findings;
  },
};
