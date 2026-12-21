/**
 * The ONLY place the gate checks touch the TypeScript type checker.
 *
 * The three checks in this directory ask a handful of questions about types ("what is this
 * expression's type called", "does it hold a bigint", "can it be awaited"). Those questions are
 * phrased here as a small interface over an opaque type handle, and `createGateChecker` answers
 * them with the checker of the typecheck gate's own program. A different checker implementation
 * only has to provide this interface; the checks themselves never call the compiler API for types.
 */
import ts from "typescript";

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
  typeAt(node: ts.Node): GateType;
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

const wrap = (t: ts.Type): GateType => t as unknown as GateType;
const unwrap = (t: GateType): ts.Type => t as unknown as ts.Type;

export function createGateChecker(program: ts.Program): GateChecker {
  const checker = program.getTypeChecker();

  const typeOfProperty = (prop: ts.Symbol): ts.Type | undefined => {
    const decl = prop.valueDeclaration ?? prop.declarations?.[0];
    return decl === undefined ? undefined : checker.getTypeOfSymbolAtLocation(prop, decl);
  };

  return {
    typeAt: (node) => wrap(checker.getTypeAtLocation(node)),
    symbolName: (type) => unwrap(type).getSymbol()?.getName(),
    aliasName: (type) => unwrap(type).aliasSymbol?.getName(),
    aliasChain: (type) => {
      const names: string[] = [];
      const seen = new Set<ts.Symbol>();
      let sym = unwrap(type).aliasSymbol;
      while (sym !== undefined && !seen.has(sym)) {
        seen.add(sym);
        names.push(sym.getName());
        const decl = sym.declarations?.find(ts.isTypeAliasDeclaration);
        if (decl === undefined || !ts.isTypeReferenceNode(decl.type)) break;
        let target = checker.getSymbolAtLocation(decl.type.typeName);
        if (target !== undefined && (target.flags & ts.SymbolFlags.Alias) !== 0) {
          target = checker.getAliasedSymbol(target);
        }
        sym = target;
      }
      return names;
    },
    nonNullable: (type) => wrap(checker.getNonNullableType(unwrap(type))),
    isBigInt: (type) => (unwrap(type).flags & ts.TypeFlags.BigIntLike) !== 0,
    parts: (type) => {
      const t = unwrap(type);
      return t.isUnionOrIntersection() ? t.types.map(wrap) : null;
    },
    unionParts: (type) => {
      const t = unwrap(type);
      return t.isUnion() ? t.types.map(wrap) : [type];
    },
    numberIndexType: (type) => {
      const t = checker.getIndexTypeOfType(unwrap(type), ts.IndexKind.Number);
      return t === undefined ? undefined : wrap(t);
    },
    properties: (type) => {
      const t = unwrap(type);
      if ((t.getFlags() & ts.TypeFlags.Object) === 0) return [];
      const out: GateProperty[] = [];
      for (const prop of t.getProperties()) {
        const propType = typeOfProperty(prop);
        if (propType !== undefined) out.push({ name: prop.getName(), type: wrap(propType) });
      }
      return out;
    },
    propertyType: (type, name) => {
      const prop = unwrap(type).getProperty(name);
      const propType = prop === undefined ? undefined : typeOfProperty(prop);
      return propType === undefined ? undefined : wrap(propType);
    },
    returnTypes: (type) => unwrap(type).getCallSignatures().map((sig) => wrap(sig.getReturnType())),
  };
}
