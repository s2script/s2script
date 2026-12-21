/** Protocol 2 metadata is derived exclusively from the resolved, hashed declaration. */
import {
  ModuleKind,
  ModuleResolutionKind,
  ScriptTarget,
  SymbolFlags,
  TypeFlags,
  flattenDiagnosticMessage,
  type Checker,
  type Program,
  type StringLiteralType,
  type NumberLiteralType,
  type BooleanLiteralType,
  type Symbol as TsSymbol,
  type Type,
  type TypeReference,
} from "typescript/sync";
import {
  LanguageVariant,
  SyntaxKind,
  createScanner,
  isBindingElement,
  isCallExpression,
  isElementAccessExpression,
  isExportDeclaration,
  isExportSpecifier,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isImportTypeNode,
  isInterfaceDeclaration,
  isModuleDeclaration,
  isNamedImports,
  isObjectBindingPattern,
  isParameterDeclaration,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isStringLiteralLikeNode,
  isVariableDeclaration,
  type Node,
  type ParameterDeclaration,
} from "typescript/ast";
import { createHash } from "node:crypto";
import { pluginApiName } from "./publish-scan.ts";
import { join, resolve } from "node:path";
import { sharedSyncOptions } from "./tsconfig-shared.ts";
import { slashes, tsApi } from "./tsapi.ts";
export type WireSchema = { kind: string; [key: string]: unknown };
export interface ContractMetadata {
  version: 1;
  methods: Record<
    string,
    { args: { schema: WireSchema; optional: boolean }[]; result: WireSchema }
  >;
  forwards: Record<
    string,
    {
      kind: "notification" | "hook" | "transform";
      payload: WireSchema;
      writable?: string[];
    }
  >;
}
export interface WireContract {
  metadata: ContractMetadata;
  sha256: string;
}
/** RFC 8785 JCS: ECMAScript finite numbers/escaping and UTF-16 code-unit key order. */
export function canonical(value: unknown): string {
  if (typeof value === "string") {
    // JSON.stringify would escape lone surrogates, but JCS requires rejecting them.
    if (
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(
        value
      )
    )
      throw new Error(
        "canonical metadata requires well-formed Unicode strings"
      );
    return JSON.stringify(value);
  }
  if (typeof value === "number" && !Number.isFinite(value))
    throw new Error("canonical metadata requires finite numbers");
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map(
        (k) =>
          `${canonical(k)}:${canonical((value as Record<string, unknown>)[k])}`
      )
      .join(",")}}`;
  if (value === null || typeof value === "boolean" || typeof value === "number")
    return JSON.stringify(value);
  throw new Error("canonical metadata requires JSON values");
}
/** A symbol's value declaration as a node, when it has one. Declarations cross the API as
 *  handles; resolving one reads the node out of its (cached) source file. */
/**
 * A union's members in the order the wire metadata lists them: the order their types were first
 * created. That order is part of every published contract hash, so it has to survive the
 * compiler. TypeScript 5 created types while checking the file and kept union members in
 * creation order; TypeScript 7 hands them back sorted, and its API checker creates types only
 * as they are asked for. `resolveTypesInCheckOrder` restores the first half and the sort by id
 * here restores the second.
 */
function unionMembers(type: { getTypes(): readonly Type[] }): Type[] {
  return [...type.getTypes()].sort((a, b) => a.id - b.id);
}

/**
 * Ask for the contract's types in the order a TypeScript 5 check of the file first created
 * them, so type ids (see `unionMembers`) follow it. That order is not plain source order: the
 * check resolves a union, a type reference, an indexed access, a type parameter's constraint
 * and default, and the type of a property, parameter or return where it stands, but only walks
 * through the body of a type alias. A bare literal there (`type Mode = "fast"`) gets its type when something first
 * refers to the alias, which the extraction that follows does in the same order as before.
 */
function resolveTypesInCheckOrder(checker: Checker, sf: Node): void {
  const resolve = (node: Node): void => {
    checker.getTypeFromTypeNode(node as Parameters<Checker["getTypeFromTypeNode"]>[0]);
  };
  // A reference that passes type arguments is checked against the constraints of the generic it
  // names: each constraint is resolved, the arguments after the first one (a reference that is
  // itself the body of an alias leaves them unresolved until then), and each argument is
  // compared with its constraint. Comparing against `keyof P` creates the literal types of the
  // property names of the argument passed for `P`.
  type TypeParameterNode = Node & {
    name: Node & { text: string };
    constraint?: Node & { operator?: SyntaxKind; type?: Node & { typeName?: Node & { text?: string } } };
  };
  const checkTypeArguments = (name: Node | undefined, typeArguments: readonly Node[]): void => {
    let symbol = name && checker.getSymbolAtLocation(name);
    if (symbol && symbol.flags & SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    const declaration = symbol?.declarations
      .map((handle) => handle.resolve() as (Node & { typeParameters?: readonly TypeParameterNode[] }) | undefined)
      .find((node) => node?.typeParameters?.length);
    const parameters = declaration?.typeParameters ?? [];
    let argumentsResolved = false;
    for (const parameter of parameters) {
      const constraint = parameter.constraint;
      if (!constraint) continue;
      resolve(constraint);
      if (!argumentsResolved) {
        typeArguments.forEach(resolve);
        argumentsResolved = true;
      }
      if (constraint.kind !== SyntaxKind.TypeOperator || constraint.operator !== SyntaxKind.KeyOfKeyword) continue;
      const operand = constraint.type?.kind === SyntaxKind.TypeReference ? constraint.type.typeName?.text : undefined;
      const argument = typeArguments[parameters.findIndex((p) => p.name.text === operand)];
      if (!operand || !argument) continue;
      const type = checker.getTypeFromTypeNode(argument as Parameters<Checker["getTypeFromTypeNode"]>[0]);
      for (const property of checker.getPropertiesOfType(type)) checker.getStringLiteralType(property.name);
    }
  };
  const check = (node: Node | undefined): void => {
    if (!node) return;
    const n = node as Node & {
      typeName?: Node;
      objectType?: Node;
      indexType?: Node;
      typeParameter?: Node;
      nameType?: Node;
      templateSpans?: readonly (Node & { type?: Node })[];
      expression?: Node;
      type?: Node;
      constraint?: Node;
      defaultType?: Node;
      typeParameters?: readonly Node[];
      types?: readonly Node[];
      typeArguments?: readonly Node[];
      parameters?: readonly Node[];
      members?: readonly Node[];
      elements?: readonly Node[];
    };
    switch (node.kind) {
      case SyntaxKind.Parameter:
      case SyntaxKind.PropertySignature:
      case SyntaxKind.PropertyDeclaration:
      case SyntaxKind.VariableDeclaration:
        if (n.type) {
          check(n.type);
          resolve(n.type);
        }
        return;
      case SyntaxKind.MethodSignature:
      case SyntaxKind.MethodDeclaration:
      case SyntaxKind.FunctionDeclaration:
      case SyntaxKind.FunctionType:
      case SyntaxKind.ConstructorType:
      case SyntaxKind.CallSignature:
      case SyntaxKind.ConstructSignature:
      case SyntaxKind.IndexSignature:
        n.typeParameters?.forEach(check);
        n.parameters?.forEach(check);
        if (n.type) {
          check(n.type);
          resolve(n.type);
        }
        return;
      case SyntaxKind.TypeParameter:
        check(n.constraint);
        check(n.defaultType);
        if (n.constraint) resolve(n.constraint);
        if (n.defaultType) resolve(n.defaultType);
        return;
      case SyntaxKind.TypeReference:
      case SyntaxKind.ExpressionWithTypeArguments:
        n.typeArguments?.forEach(check);
        resolve(node);
        if (n.typeArguments?.length) checkTypeArguments(n.typeName ?? n.expression, n.typeArguments);
        return;
      case SyntaxKind.UnionType:
      case SyntaxKind.IntersectionType:
        n.types?.forEach(check);
        resolve(node);
        return;
      case SyntaxKind.TupleType:
        n.elements?.forEach(check);
        resolve(node);
        return;
      case SyntaxKind.NamedTupleMember:
        check(n.type);
        resolve(node);
        return;
      case SyntaxKind.TypeLiteral:
        n.members?.forEach(check);
        resolve(node);
        return;
      case SyntaxKind.IndexedAccessType:
        check(n.objectType);
        check(n.indexType);
        resolve(node);
        return;
      case SyntaxKind.MappedType:
        check(n.typeParameter);
        check(n.nameType);
        check(n.type);
        resolve(node);
        return;
      case SyntaxKind.TemplateLiteralType:
        for (const span of n.templateSpans ?? []) {
          check(span.type);
          if (span.type) resolve(span.type);
        }
        resolve(node);
        return;
      case SyntaxKind.TypeQuery:
      case SyntaxKind.ThisType:
        resolve(node);
        return;
      default:
        node.forEachChild(check);
    }
  };
  check(sf);
}

function valueDeclaration(symbol: TsSymbol): Node | undefined {
  return symbol.valueDeclaration?.resolve();
}

export function extractContract(
  path: string,
  packagesDir: string
): WireContract {
  // A program of its own, over the contract alone: `skipLibCheck: false` is what makes the
  // compiler check a declaration file at all. Everything is read out before it is released.
  const snapshot = tsApi().createSnapshot({
    createPrograms: [
      {
        rootFiles: [resolve(path)],
        compilerOptions: {
          ...sharedSyncOptions({ ModuleKind, ModuleResolutionKind, ScriptTarget }),
          skipLibCheck: false,
          paths: {
            "@s2script/sdk": [join(packagesDir, "sdk", "index.d.ts")],
            "@s2script/sdk/*": [join(packagesDir, "sdk", "*.d.ts")],
          },
        },
      },
    ],
  });
  try {
    return readContract(snapshot.operation.createdPrograms[0], path, packagesDir);
  } finally {
    snapshot.dispose();
  }
}

function readContract(
  program: Program,
  path: string,
  packagesDir: string
): WireContract {
  const checker = program.getProject().checker;
  const file = resolve(path);
  const sf = program.getSourceFile(file)!;
  const sdkFile = (name: string) =>
    program.getSourceFile(resolve(packagesDir, "sdk", name))?.path;
  const fail = (node: Node, reason: string): never => {
    const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    throw new Error(
      `${path}:${pos.line + 1}:${
        pos.character + 1
      }: InterfaceContractError: ${reason}`
    );
  };
  const visitImports = (node: Node): void => {
    if (isImportDeclaration(node)) {
      const module = isStringLiteral(node.moduleSpecifier)
        ? node.moduleSpecifier.text
        : "";
      const bindings = node.importClause?.namedBindings;
      const allowed =
        module === "@s2script/sdk/interfaces"
          ? ["Notification", "Hook", "Transform"]
          : module === "@s2script/sdk/events" || module === "@s2script/sdk"
          ? ["HookResultValue"]
          : module === "@s2script/sdk/entity"
          ? ["EntityRef"]
          : [];
      if (
        !bindings ||
        !isNamedImports(bindings) ||
        node.importClause?.name ||
        !bindings.elements.every((e) =>
          allowed.includes((e.propertyName ?? e.name).text)
        )
      )
        fail(
          node,
          "contracts must be self-contained; only SDK Notification, Hook, Transform, HookResultValue and EntityRef imports are supported"
        );
    }
    if (
      (isExportDeclaration(node) && node.moduleSpecifier) ||
      isImportTypeNode(node) ||
      isImportEqualsDeclaration(node) ||
      isModuleDeclaration(node)
    )
      fail(
        node,
        "external declarations and module augmentations are not supported in a contract"
      );
    node.forEachChild(visitImports);
  };
  visitImports(sf);
  if (sf.referencedFiles.length || sf.typeReferenceDirectives.length)
    fail(sf, "external declaration references are not supported");
  const diags = [
    ...program.getSyntacticDiagnostics(file),
    ...program.getSemanticDiagnostics(file),
  ];
  if (diags.length) fail(sf, flattenDiagnosticMessage(diags[0], "\n"));
  resolveTypesInCheckOrder(checker, sf);
  const module = checker.getSymbolOfSourceFile(file);
  const moduleExports = module ? checker.getExportsOfModule(module) : [];
  const symbol = moduleExports.find((s) => s.name === "Contract");
  if (!symbol) fail(sf, "protocol 2 requires an exported Contract");
  const contract = checker.getDeclaredTypeOfSymbol(symbol!);
  const typeOf = (symbol: TsSymbol, fallback: Node): Type =>
    checker.getTypeOfSymbolAtLocation(symbol, valueDeclaration(symbol) ?? fallback);
  const prop = (type: Type, name: string, node: Node) => {
    const p = type.getProperty(name);
    if (!p) fail(node, `missing ${name}`);
    return typeOf(p!, node);
  };
  for (const name of ["methods", "forwards"]) {
    const member = prop(contract, name, sf);
    if (
      !(member.flags & TypeFlags.Object) ||
      member.getCallSignatures().length ||
      checker.getIndexInfosOfType(member).length
    ) {
      fail(sf, `${name} must be a finite object record`);
    }
  }
  const entityFile = sdkFile("entity.d.ts");
  const stack = new Set<number>();
  const schema = (
    type: Type,
    node: Node,
    voidAllowed = false
  ): WireSchema => {
    const f = type.flags;
    if (
      f & TypeFlags.Any ||
      f & TypeFlags.Unknown ||
      f & TypeFlags.Never
    )
      fail(node, `unsupported wire type ${checker.typeToString(type)}`);
    if (f & TypeFlags.Void && voidAllowed) return { kind: "void" };
    if (f & TypeFlags.Null) return { kind: "null" };
    if (f & TypeFlags.StringLiteral)
      return { kind: "literal", value: (type as StringLiteralType).value };
    if (f & TypeFlags.NumberLiteral)
      return { kind: "literal", value: (type as NumberLiteralType).value };
    if (f & TypeFlags.BooleanLiteral)
      return { kind: "literal", value: (type as BooleanLiteralType).value };
    if (f & TypeFlags.String) return { kind: "string" };
    if (f & TypeFlags.Number) return { kind: "number" };
    if (f & TypeFlags.Boolean) return { kind: "boolean" };
    // Types are compared by id: the same type read twice is two client objects.
    if (stack.has(type.id)) fail(node, "recursive wire types are unsupported");
    stack.add(type.id);
    try {
      if (type.isUnionType()) {
        const variants = unionMembers(type).map((t) => schema(t, node));
        const objects = variants.filter((v) => v.kind === "object");
        if (
          objects.length > 1 &&
          !Object.keys(objects[0].fields as object).some((k) =>
            objects.every(
              (o) =>
                (
                  o.fields as Record<
                    string,
                    { schema: WireSchema; optional: boolean }
                  >
                )[k]?.schema.kind === "literal" &&
                !(o.fields as Record<string, { optional: boolean }>)[k].optional
            )
          )
        )
          fail(node, "object unions require a literal discriminant");
        return { kind: "union", variants };
      }
      if (checker.isArrayType(type))
        return {
          kind: "array",
          item: schema(
            checker.getTypeArguments(type as TypeReference)[0],
            node
          ),
        };
      if (
        !(f & TypeFlags.Object) ||
        checker.isTupleType(type) ||
        type.getCallSignatures().length ||
        checker.getIndexInfosOfType(type).length
      )
        fail(node, `unsupported wire type ${checker.typeToString(type)}`);
      const sym = type.getSymbol();
      if (
        sym?.name === "EntityRef" &&
        entityFile !== undefined &&
        sym.declarations.some((d) => d.path === entityFile)
      )
        return { kind: "entityRef" };
      if (
        sym?.declarations.some(
          (d) => d.kind === SyntaxKind.ClassDeclaration || d.path !== sf.path
        )
      )
        fail(
          node,
          "arbitrary class instances and imported domain types are unsupported"
        );
      const fields: Record<string, { schema: WireSchema; optional: boolean }> =
        Object.create(null);
      for (const p of [...type.getProperties()].sort((a, b) =>
        a.name.localeCompare(b.name)
      )) {
        const decl = valueDeclaration(p) ?? node;
        if (p.name === "__s2ref")
          fail(decl, "__s2ref is reserved for the EntityRef wire encoding");
        const optional = !!(p.flags & SymbolFlags.Optional);
        let t = checker.getTypeOfSymbolAtLocation(p, decl);
        if (optional && t.isUnionType()) {
          const parts = unionMembers(t).filter((t) => !(t.flags & TypeFlags.Undefined));
          if (parts.length === 1) t = parts[0];
          else {
            fields[p.name] = {
              schema: {
                kind: "union",
                variants: parts.map((t) => schema(t, decl)),
              },
              optional,
            };
            continue;
          }
        }
        fields[p.name] = { schema: schema(t, decl), optional };
      }
      return { kind: "object", fields };
    } finally {
      stack.delete(type.id);
    }
  };
  const methods: ContractMetadata["methods"] = Object.create(null);
  for (const p of prop(contract, "methods", sf).getProperties()) {
    const node = valueDeclaration(p) ?? sf,
      type = checker.getTypeOfSymbolAtLocation(p, node),
      sigs = type.getCallSignatures();
    const scanner = createScanner(false, LanguageVariant.Standard, p.name);
    const identifier =
      scanner.scan() === SyntaxKind.Identifier &&
      scanner.scan() === SyntaxKind.EndOfFile;
    if (!identifier || ["on", "off", "then"].includes(p.name))
      fail(node, `unsupported or reserved method name ${p.name}`);
    const exported = moduleExports.find((s) => s.name === p.name);
    if (exported) {
      const exportedType = typeOf(exported, sf);
      if (
        !checker.isTypeAssignableTo(exportedType, type) ||
        !checker.isTypeAssignableTo(type, exportedType)
      )
        fail(node, `export ${p.name} must agree with Contract.methods`);
    }
    if (
      sigs.length !== 1 ||
      sigs[0].typeParameters?.length ||
      p.flags & SymbolFlags.Optional
    )
      fail(node, "methods require one non-generic synchronous signature");
    const sig = sigs[0];
    methods[p.name] = {
      args: sig.getParameters().map((p) => {
        const d = valueDeclaration(p) as ParameterDeclaration;
        if (d.dotDotDotToken) fail(d, "rest parameters are unsupported");
        let t = checker.getTypeOfSymbolAtLocation(p, d);
        if (d.questionToken && t.isUnionType()) {
          const parts = unionMembers(t).filter((t) => !(t.flags & TypeFlags.Undefined));
          if (parts.length === 1) t = parts[0];
          else fail(d, "optional union arguments are unsupported");
        }
        return { schema: schema(t, d), optional: !!d.questionToken };
      }),
      result: schema(checker.getReturnTypeOfSignature(sig), node, true),
    };
  }
  const interfacesFile = sdkFile("interfaces.d.ts");
  const forwards: ContractMetadata["forwards"] = Object.create(null);
  for (const p of prop(contract, "forwards", sf).getProperties()) {
    const node = valueDeclaration(p) ?? sf,
      type = checker.getTypeOfSymbolAtLocation(p, node);
    const descriptors = [
      ["notification", "__notificationPayload"],
      ["hook", "__hookPayload"],
      ["transform", "__transformPayload"],
    ] as const;
    const descriptor = descriptors.filter(([, key]) => type.getProperty(key));
    if (descriptor.length !== 1)
      fail(
        node,
        "only SDK Notification<P>, Hook<P> and Transform<P,W> forwards are supported"
      );
    const [kind, key] = descriptor[0];
    const brand = type.getProperty(key)!;
    if (
      interfacesFile === undefined ||
      !brand.declarations.some((d) => d.path === interfacesFile)
    )
      fail(node, "forward descriptors must come from the SDK");
    const payload = schema(
      checker.getTypeOfSymbolAtLocation(brand, node),
      node
    );
    if (kind === "transform") {
      if (payload.kind !== "object")
        fail(node, "Transform requires a finite object payload");
      const writableType = prop(type, "__transformWritable", node);
      const keys =
        writableType.flags & TypeFlags.Never
          ? []
          : writableType.isUnionType()
          ? unionMembers(writableType)
          : [writableType];
      const writable = keys
        .map((t) => {
          if (!(t.flags & TypeFlags.StringLiteral))
            fail(node, "Transform writable keys must be string field names");
          const key = (t as StringLiteralType).value;
          if (!Object.hasOwn(payload.fields as object, key))
            fail(node, "Transform writable key is absent from payload");
          return key;
        })
        .sort();
      forwards[p.name] = { kind, payload, writable };
    } else forwards[p.name] = { kind, payload };
  }
  // Contract artifacts supply types, never runtime helpers. The generated provider module
  // implements only Contract.methods and on; resolve aliases so they cannot hide values.
  for (const exported of moduleExports) {
    const declarations = exported.declarations.map((d) => d.resolve());
    const typeOnly =
      declarations.length > 0 &&
      declarations.every(
        (d) =>
          d !== undefined &&
          isExportSpecifier(d) &&
          (d.isTypeOnly ||
            (isExportDeclaration(d.parent.parent) && d.parent.parent.isTypeOnly))
      );
    const target = exported.flags & SymbolFlags.Alias
      ? checker.getAliasedSymbol(exported)
      : exported;
    if (!typeOnly && target.flags & SymbolFlags.Value && !Object.hasOwn(methods, exported.name))
      fail(declarations[0] ?? sf, `unsupported value export ${exported.name}; only Contract.methods may export runtime values`);
  }
  const metadata: ContractMetadata = { version: 1, methods, forwards };
  return {
    metadata,
    sha256: createHash("sha256").update(canonical(metadata)).digest("hex"),
  };
}

/** Inspect locally available initializers as well as their annotations: a void annotation
 * can otherwise erase an async/value result under TS's callback assignment rules. */
function implementationExpression(
  checker: Checker,
  expression: Node,
  seen = new Set<Node>()
): Node {
  if (seen.has(expression)) return expression;
  seen.add(expression);
  const propertyValue = (
    receiver: Node,
    name: string
  ): Node | undefined => {
    const object = implementationExpression(checker, receiver, seen);
    const property = checker.getTypeAtLocation(object).getProperty(name);
    const declaration = property && valueDeclaration(property);
    return declaration && (declarationValue(declaration) ?? declaration);
  };
  const declarationValue = (declaration: Node): Node | undefined => {
    if (seen.has(declaration)) return undefined;
    seen.add(declaration);
    if (
      (isVariableDeclaration(declaration) ||
        isPropertyAssignment(declaration)) &&
      declaration.initializer
    )
      return implementationExpression(checker, declaration.initializer, seen);
    if (isShorthandPropertyAssignment(declaration)) {
      const symbol = checker.getShorthandAssignmentValueSymbol(declaration);
      const value = symbol && valueDeclaration(symbol);
      return value && declarationValue(value);
    }
    if (
      isBindingElement(declaration) &&
      isObjectBindingPattern(declaration.parent)
    ) {
      // Recover from the source object's initializer, not the binding's annotated void type.
      // The parent can itself be a BindingElement for nested object destructuring.
      const object = declarationValue(declaration.parent.parent);
      const name = declaration.propertyName ?? declaration.name;
      if (object && name && (isIdentifier(name) || isStringLiteral(name)))
        return propertyValue(object, name.text);
    }
    return undefined;
  };
  if (isParenthesizedExpression(expression))
    return implementationExpression(checker, expression.expression, seen);
  if (isPropertyAccessExpression(expression))
    return (
      propertyValue(expression.expression, expression.name.text) ?? expression
    );
  if (
    isElementAccessExpression(expression) &&
    isStringLiteralLikeNode(expression.argumentExpression)
  )
    return (
      propertyValue(
        expression.expression,
        expression.argumentExpression.text
      ) ?? expression
    );
  let symbol = checker.getSymbolAtLocation(expression);
  if (symbol && symbol.flags & SymbolFlags.Alias)
    symbol = checker.getAliasedSymbol(symbol);
  const declaration = symbol && valueDeclaration(symbol);
  return (declaration && declarationValue(declaration)) ?? expression;
}

/** One protocol 2 finding, already placed: the shape the gate reports. */
export interface InteropDiagnostic {
  file: string;
  line: number;
  col: number;
  code: number;
  message: string;
}

/** TypeScript's own library declarations, which a program always carries and no plugin
 *  authors. Recognised by name so they are never fetched; a miss only costs time. */
function isBundledLib(fileName: string): boolean {
  return /\/node_modules\/(?:@typescript\/[^/]+|typescript)\/lib\/lib\.[^/]*\.d\.ts$/.test(
    fileName
  );
}

/** The checker validates call sites against authoritative contracts even if overload fallback,
 * caller-supplied generics, any, or a local augmentation would otherwise hide a mismatch. */
export function checkInteropCalls(
  program: Program,
  paths: Record<string, string>,
  publishes: Set<string>,
  generatedPath: string,
  pluginDir: string,
  dependencies: Set<string>,
  optionalDependencies: Set<string>,
  packagesDir: string
): InteropDiagnostic[] {
  const checker = program.getProject().checker,
    out: InteropDiagnostic[] = [];
  const report = (node: Node, message: string) => {
    const sf = node.getSourceFile();
    const at = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    out.push({
      file: sf.fileName,
      line: at.line + 1,
      col: at.character + 1,
      code: 92002,
      message: `InterfaceContractError: ${message}`,
    });
  };
  const contracts = new Map<string, Type>();
  for (const [name, path] of Object.entries(paths)) {
    const sym =
      program.getSourceFile(path) && checker.getSymbolOfSourceFile(path);
    const c =
      sym && checker.getExportsOfModule(sym).find((s) => s.name === "Contract");
    if (c) contracts.set(name, checker.getDeclaredTypeOfSymbol(c));
  }
  const sdkInterfaces = slashes(resolve(packagesDir, "sdk/interfaces.d.ts"));
  const generated = slashes(resolve(generatedPath));
  const pluginPrefix = slashes(pluginDir) + "/";
  for (const fileName of program.getSourceFileNames()) {
    const inPlugin = fileName.startsWith(pluginPrefix);
    if (!inPlugin && isBundledLib(fileName)) continue;
    const sf = program.getSourceFile(fileName);
    // Outside the plugin only a declaration named InterfaceContracts matters, so a file that
    // never spells the name is not walked.
    if (!sf || (!inPlugin && !sf.text.includes("InterfaceContracts"))) continue;
    const visit = (node: Node): void => {
      if (
        isInterfaceDeclaration(node) &&
        node.name.text === "InterfaceContracts" &&
        sf.fileName !== generated &&
        sf.fileName !== sdkInterfaces
      )
        report(
          node,
          "InterfaceContracts associations are generated; local augmentation is not authority"
        );
      if (isCallExpression(node) && inPlugin) {
        const method = pluginApiName(checker, node);
        if (
          [
            "publish",
            "use",
            "tryUse",
            "watchOptional",
            "bindForwards",
          ].includes(method ?? "")
        ) {
          const arg = node.arguments[0];
          const name = arg && isStringLiteralLikeNode(arg) ? arg.text : null;
          if (!name || !contracts.has(name))
            report(
              node,
              `interface ${
                name ?? "(dynamic name)"
              } has no verified protocol 2 contract; declare the dependency and run s2s add`
            );
          else {
            if (node.typeArguments?.length)
              report(
                node,
                "protocol 2 infers Contract from the interface name; explicit generic arguments are forbidden"
              );
            if (method === "watchOptional" && !optionalDependencies.has(name))
              report(node, "watchOptional requires an optionalPluginDependencies entry");
            if (method === "bindForwards" && optionalDependencies.has(name))
              report(node, "bindForwards requires a pluginDependencies entry");
            if (method === "watchOptional" && node.arguments[1]) {
              const callback = node.arguments[1];
              const type = checker.getTypeAtLocation(implementationExpression(checker, callback));
              const asynchronous = (type: Type): boolean =>
                type.isUnionType() ? type.getTypes().some(asynchronous) :
                !!(type.flags & TypeFlags.Any) || !!type.getProperty("then");
              if (type.flags & TypeFlags.Any || type.getCallSignatures().some(signature =>
                asynchronous(checker.getReturnTypeOfSignature(signature))))
                report(callback, "watchOptional requires a synchronous attachment callback; thenables are forbidden");
            }
            if (method === "publish") {
              if (!publishes.has(name))
                report(node, `provider is not authorized to publish ${name}`);
              const c = contracts.get(name)!,
                m = c.getProperty("methods")!;
              const expected = checker.getTypeOfSymbolAtLocation(
                m,
                valueDeclaration(m)!
              );
              const impl = node.arguments[1];
              const actual = impl && checker.getTypeAtLocation(impl);
              const implementationType =
                impl &&
                checker.getTypeAtLocation(
                  implementationExpression(checker, impl)
                );
              if (
                !actual ||
                actual.flags & TypeFlags.Any ||
                !checker.isTypeAssignableTo(actual, expected)
              )
                report(
                  impl ?? node,
                  `producer implementation must agree with ${name} Contract.methods (${checker.typeToString(
                    expected
                  )})`
                );
              if (actual) {
                for (const property of actual.getProperties()) {
                  if (
                    !expected.getProperty(property.name) &&
                    checker
                      .getTypeOfSymbolAtLocation(property, impl)
                      .getCallSignatures().length
                  ) {
                    report(
                      impl,
                      `undeclared method ${property.name} is not in Contract.methods`
                    );
                  }
                }
              }
              if (actual) {
                for (const expectedMethod of expected.getProperties()) {
                  const implementation = implementationType?.getProperty(
                    expectedMethod.name
                  );
                  if (!implementation) continue; // Missing methods are diagnosed above.
                  const required = checker
                    .getTypeOfSymbolAtLocation(expectedMethod, impl)
                    .getCallSignatures()[0];
                  const declaration = valueDeclaration(implementation);
                  const value =
                    declaration && isPropertyAssignment(declaration)
                      ? declaration.initializer
                      : declaration &&
                        isShorthandPropertyAssignment(declaration)
                      ? declaration.name
                      : undefined;
                  const methodType = value
                    ? checker.getTypeAtLocation(
                        implementationExpression(checker, value)
                      )
                    : checker.getTypeOfSymbolAtLocation(implementation, impl);
                  const signatures = methodType.getCallSignatures();
                  if (
                    !required ||
                    signatures.length !== 1 ||
                    signatures[0].typeParameters?.length
                  ) {
                    report(
                      impl,
                      `producer method ${expectedMethod.name} signature must be a single non-generic function`
                    );
                    continue;
                  }
                  const provided = signatures[0];
                  const result = checker.getReturnTypeOfSignature(provided);
                  const expectedResult =
                    checker.getReturnTypeOfSignature(required);
                  // Ordinary TS callback assignability discards results for void and makes
                  // method parameters bivariant. Neither concession describes this wire boundary.
                  const resultMatches =
                    expectedResult.flags & TypeFlags.Void
                      ? !!(
                          result.flags &
                          (TypeFlags.Void |
                            TypeFlags.Undefined |
                            TypeFlags.Never)
                        )
                      : checker.isTypeAssignableTo(result, expectedResult);
                  if (result.flags & TypeFlags.Any || !resultMatches)
                    report(
                      impl,
                      `producer method ${expectedMethod.name} result must agree with its synchronous Contract signature`
                    );
                  const requiredParameters = required.getParameters();
                  for (const [i, parameter] of provided.getParameters().entries()) {
                    const declaration = valueDeclaration(parameter);
                    if (
                      declaration &&
                      isParameterDeclaration(declaration) &&
                      declaration.dotDotDotToken
                    ) {
                      report(
                        impl,
                        `producer method ${expectedMethod.name} signature cannot use rest parameters`
                      );
                      continue;
                    }
                    const input = checker.getTypeOfSymbolAtLocation(
                      parameter,
                      impl
                    );
                    const contractParameter = requiredParameters[i];
                    if (!contractParameter) {
                      if (
                        !(parameter.flags & SymbolFlags.Optional) &&
                        !(
                          declaration &&
                          isParameterDeclaration(declaration) &&
                          (declaration.questionToken || declaration.initializer)
                        )
                      )
                        report(
                          impl,
                          `producer method ${expectedMethod.name} requires an undeclared input`
                        );
                    } else {
                      const requiredInput = checker.getTypeOfSymbolAtLocation(
                        contractParameter,
                        impl
                      );
                      const variants = requiredInput.isUnionType()
                        ? requiredInput.getTypes()
                        : [requiredInput];
                      const hasDefault =
                        declaration &&
                        isParameterDeclaration(declaration) &&
                        declaration.initializer;
                      if (
                        !variants.every(
                          (type) =>
                            (hasDefault &&
                              !!(type.flags & TypeFlags.Undefined)) ||
                            checker.isTypeAssignableTo(type, input)
                        )
                      )
                        report(
                          impl,
                          `producer method ${expectedMethod.name} input ${parameter.name} is narrower than its Contract signature`
                        );
                    }
                  }
                }
              }
            } else if (!dependencies.has(name))
              report(node, `undeclared dependency ${name}`);
          }
        }
      }
      node.forEachChild(visit);
    };
    visit(sf);
  }
  return out;
}
