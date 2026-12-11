/** A node of a parsed FHIRPath expression */
export type FhirPathNode =
  | LiteralNode
  | IdentifierNode
  | MemberNode
  | FunctionNode
  | IndexNode
  | UnaryNode
  | BinaryNode
  | TypeOpNode
  | VariableNode;

interface Base {
  /** Where the node starts in the expression (0-based) */
  start: number;
  /** Where the node ends in the expression (exclusive) */
  end: number;
}

/** The value of a literal, by its type; dates, times and decimals keep their text */
export type LiteralValue =
  | { type: 'empty' }
  | { type: 'boolean'; value: boolean }
  | { type: 'string'; value: string }
  | { type: 'integer'; value: number }
  | { type: 'decimal'; value: number; text: string }
  | { type: 'date' | 'dateTime' | 'time'; text: string }
  | { type: 'quantity'; value: number; text: string; unit: string };

/** A literal: `{}`, `true`, `'text'`, `12`, `1.5`, `@2024-05-01`, `5 'mg'`, `3 days` */
export interface LiteralNode extends Base {
  /** The node kind: `'literal'` */
  kind: 'literal';
  /** The value of the literal */
  literal: LiteralValue;
}

/** A name at the start of a path: Patient, name */
export interface IdentifierNode extends Base {
  /** The node kind: `'identifier'` */
  kind: 'identifier';
  /** The name, without backticks */
  name: string;
}

/** A member access: `target.name` */
export interface MemberNode extends Base {
  /** The node kind: `'member'` */
  kind: 'member';
  /** The expression before the dot */
  target: FhirPathNode;
  /** The name after the dot */
  name: string;
}

/** A function call: `name(args)` or `target.name(args)` */
export interface FunctionNode extends Base {
  /** The node kind: `'function'` */
  kind: 'function';
  /** The expression before the dot; undefined for `name(args)` */
  target?: FhirPathNode;
  /** The function name */
  name: string;
  /** The arguments */
  args: FhirPathNode[];
}

/** An indexer: `target[index]` */
export interface IndexNode extends Base {
  /** The node kind: `'index'` */
  kind: 'index';
  /** The collection indexed */
  target: FhirPathNode;
  /** The index expression */
  index: FhirPathNode;
}

/** A unary sign: `+x`, `-x` */
export interface UnaryNode extends Base {
  /** The node kind: `'unary'` */
  kind: 'unary';
  /** The sign */
  op: '+' | '-';
  /** The expression the sign applies to */
  operand: FhirPathNode;
}

/** The operators of a binary expression */
export type BinaryOp =
  | '*'
  | '/'
  | 'div'
  | 'mod'
  | '+'
  | '-'
  | '&'
  | '|'
  | '<'
  | '>'
  | '<='
  | '>='
  | '='
  | '~'
  | '!='
  | '!~'
  | 'in'
  | 'contains'
  | 'and'
  | 'or'
  | 'xor'
  | 'implies';

/** A binary expression: `left op right` */
export interface BinaryNode extends Base {
  /** The node kind: `'binary'` */
  kind: 'binary';
  /** The operator */
  op: BinaryOp;
  /** The left operand */
  left: FhirPathNode;
  /** The right operand */
  right: FhirPathNode;
}

/** A type operator: `x is Type`, `x as Type` */
export interface TypeOpNode extends Base {
  /** The node kind: `'typeop'` */
  kind: 'typeop';
  /** The operator */
  op: 'is' | 'as';
  /** The expression tested or cast */
  operand: FhirPathNode;
  /** 'Patient', 'FHIR.string', 'System.Boolean' */
  typeName: string;
}

/** A variable: `$this`, `$index`, `$total`, `%resource`, `%context` */
export interface VariableNode extends Base {
  /** The node kind: `'variable'` */
  kind: 'variable';
  /** With its sigil: '$this', '%resource' */
  name: string;
}
