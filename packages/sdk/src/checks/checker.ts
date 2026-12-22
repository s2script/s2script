/**
 * The ONLY place the gate checks touch the TypeScript type checker.
 *
 * The three checks in this directory ask a handful of questions about types ("what is this
 * expression's type called", "does it hold a bigint", "can it be awaited"). Those questions are
 * phrased here as a small interface over an opaque type handle, and `createGateChecker` answers
 * them with the checker of the typecheck gate's own program. A different checker implementation
 * only has to provide this interface; the checks themselves never call the compiler API for types.
 */
import { IndexKind, SymbolFlags, TypeFlags, type Program, type Symbol as TsSymbol, type Type } from "typescript/sync";
import { SyntaxKind, isTypeAliasDeclaration, isTypeReferenceNode, type Node } from "typescript/ast";

/** An opaque type handle. Only a {@link GateChecker} can produce or inspect one. */
export interface GateType {
  readonly __gateType: unique symbol;
}

export interface GateProperty {
  readonly name: string;
  readonly type: GateType;
}

export interface GateChecker {
  /** The type of an expression (or of the entity an identifier names). */
  typeAt(node: Node): GateType;
  /** The name of the type's own symbol (`interface Foo` -> "Foo"), if it has one. */
  symbolName(type: GateType): string | undefined;
  /** The name of the type alias this type was written through (`type Foo<T> = ...` -> "Foo"). */
  aliasName(type: GateType): string | undefined;
  /**
   * {@link aliasName}, then the name of every alias that one merely renames:
   * `type Mine = Foo<X>` -> ["Mine", "Foo"]. Empty when the type was not written through an alias.
   */
  aliasChain(type: GateType): readonly string[];
  /** The type with `null` and `undefined` removed. */
  nonNullable(type: GateType): GateType;
  /** True for `bigint` and bigint literal types. */
  isBigInt(type: GateType): boolean;
  /** The members of a union or intersection, or null for any other type. */
  parts(type: GateType): readonly GateType[] | null;
  /** The members of a union, or the type itself for anything else. */
  unionParts(type: GateType): readonly GateType[];
  /** The element type of an array, tuple or other number-indexed type. */
  numberIndexType(type: GateType): GateType | undefined;
  /** The properties of an object type, with their types. Empty for a non-object type. */
  properties(type: GateType): readonly GateProperty[];
  /** One property's type, by name. Unlike {@link properties} this also answers for non-objects. */
  propertyType(type: GateType, name: string): GateType | undefined;
  /** The return type of every call signature. Empty when the type is not callable. */
  returnTypes(type: GateType): readonly GateType[];
}

const wrap = (t: Type): GateType => t as unknown as GateType;
const unwrap = (t: GateType): Type => t as unknown as Type;

export function createGateChecker(program: Program): GateChecker {
  const checker = program.getProject().checker;

  // A property with no declaration has no type the checks should trust (the same rule as before).
  const declared = (prop: TsSymbol): boolean =>
    (prop.valueDeclaration ?? prop.declarations[0]) !== undefined;

  return {
    typeAt: (node) => wrap(checker.getTypeAtLocation(node)),
    symbolName: (type) => unwrap(type).getSymbol()?.name,
    aliasName: (type) => unwrap(type).getAliasSymbol()?.name,
    aliasChain: (type) => {
      const names: string[] = [];
      const seen = new Set<number>();
      let sym = unwrap(type).getAliasSymbol();
      while (sym !== undefined && !seen.has(sym.id)) {
        seen.add(sym.id);
        names.push(sym.name);
        const handle = sym.declarations.find((d) => d.kind === SyntaxKind.TypeAliasDeclaration);
        const decl = handle?.resolve();
        if (decl === undefined || !isTypeAliasDeclaration(decl) || !isTypeReferenceNode(decl.type)) break;
        let target = checker.getSymbolAtLocation(decl.type.typeName);
        if (target !== undefined && (target.flags & SymbolFlags.Alias) !== 0) {
          target = checker.getAliasedSymbol(target);
        }
        sym = target;
      }
      return names;
    },
    nonNullable: (type) => wrap(checker.getNonNullableType(unwrap(type))),
    isBigInt: (type) => (unwrap(type).flags & TypeFlags.BigIntLike) !== 0,
    parts: (type) => {
      const t = unwrap(type);
      return t.isUnionType() || t.isIntersectionType() ? t.getTypes().map(wrap) : null;
    },
    unionParts: (type) => {
      const t = unwrap(type);
      return t.isUnionType() ? t.getTypes().map(wrap) : [type];
    },
    numberIndexType: (type) => {
      const t = checker.getIndexTypeOfType(unwrap(type), IndexKind.Number);
      return t === undefined ? undefined : wrap(t);
    },
    properties: (type) => {
      const t = unwrap(type);
      if ((t.flags & TypeFlags.Object) === 0) return [];
      const props = t.getProperties().filter(declared);
      if (props.length === 0) return [];
      // One request for every property's type: the checker lives in another process.
      const types = checker.getTypeOfSymbol(props);
      return props.map((prop, i) => ({ name: prop.name, type: wrap(types[i]) }));
    },
    propertyType: (type, name) => {
      const prop = unwrap(type).getProperty(name);
      return prop === undefined || !declared(prop) ? undefined : wrap(checker.getTypeOfSymbol(prop));
    },
    returnTypes: (type) => unwrap(type).getCallSignatures().map((sig) => wrap(sig.getReturnType())),
  };
}
