/**
 * Decides where every row belongs, relative to an earlier row.
 *
 * A row that starts a statement, a declaration, a brace or a label gets a
 * number of indentation levels. Every other row continues something and keeps
 * its distance to the row where that starts, so that code aligned under an
 * opening bracket stays aligned when its statement moves.
 *
 * Next to a syntax error the tree is a guess. There, rows keep their distance
 * too, so that formatting half-written code does not flatten it.
 */

import type { Node } from "web-tree-sitter";

/** Indentation relative to `row` (-1: the left margin). `keep` keeps the distance in the source. */
export interface Place {
  readonly row: number;
  readonly levels: number | "keep";
}

/** A structural position that the parts of a construct are indented from. */
interface Base {
  readonly row: number;
  readonly levels: number;
}

/** One level further in. */
function inside(base: Base): Base {
  return { row: base.row, levels: base.levels + 1 };
}

/** Statements with a body that may be a single statement instead of a block. */
const CONTROL_FLOW = new Set([
  "if_statement", "for_statement", "while_statement", "do_while_statement", "foreach_statement", "switch_statement",
]);
const BODIES = new Set(["block", "class_body"]);
/** Declarations that have their braces themselves, instead of in a body. */
const BRACED = new Set(["enum_decl", "modifier_block"]);
const COMMENTS = new Set(["line_comment", "block_comment", "autodoc_comment"]);
/** Never placed here: the lexer finds directives, and their nodes reach into the next row. */
const DIRECTIVES = new Set([
  "preprocessor_directive",
  // Since tree-sitter-pike 1.5.
  "preproc_if", "preproc_branch", "preproc_endif", "preproc_define", "preproc_undef", "preproc_include",
]);
const CASE_LABELS = new Set(["case_clause", "default_clause"]);

const CONDITION_LEVELS = 2;

function isBroken(node: Node): boolean {
  return node.children.some((child) => child.type === "ERROR" || child.isMissing);
}

/** How a row starts. */
export interface RowStart {
  /** Number of blanks. */
  readonly blanks: number;
  /** Column after the blanks, with tabs expanded. */
  readonly column: number;
  /** First character after the blanks; empty when no token starts the row, or a directive does. */
  readonly first: string;
}

class LayoutBuilder {
  readonly places: (Place | undefined)[];

  constructor(private readonly rows: readonly RowStart[]) {
    this.places = new Array(rows.length);
  }

  private startsRow(node: Node): boolean {
    return node.startPosition.column === this.rows[node.startPosition.row].blanks;
  }

  private place(node: Node, base: Base): void {
    const { row } = node.startPosition;
    // A construct that keeps its place is the base of its own first token.
    if (!this.startsRow(node) || row === base.row) return;
    this.places[row] ??= base;
  }

  /** Every row of `node` that nothing else placed continues the row where `node` starts. */
  private keepRest(node: Node): void {
    const first = node.startPosition.row;
    for (let row = first + 1; row <= node.endPosition.row; row++) {
      this.places[row] ??= { row: first, levels: "keep" };
    }
  }

  program(root: Node): void {
    const margin: Base = { row: -1, levels: 0 };
    const broken = isBroken(root);
    for (const child of root.children) {
      if (broken) this.kept(child);
      else this.statement(child, margin);
    }
  }

  /**
   * Lay out a statement or declaration that belongs at `base`. When it does
   * not start its row, its parts are still indented from `base`.
   */
  private statement(node: Node, base: Base): void {
    if (DIRECTIVES.has(node.type)) return;
    const starts = this.startsRow(node);
    this.place(node, base);
    if (node.startPosition.row === node.endPosition.row) return;
    this.parts(node, starts ? { row: node.startPosition.row, levels: 0 } : base);
    this.keepRest(node);
  }

  /** Lay out a node that keeps its place, and whatever is well-formed inside it. */
  private kept(node: Node): void {
    if (DIRECTIVES.has(node.type)) return;
    const row = node.startPosition.row;
    if (row === node.endPosition.row) return;
    this.parts(node, { row, levels: 0 });
    this.keepRest(node);
  }

  private parts(node: Node, base: Base): void {
    if (isBroken(node)) for (const child of node.children) this.kept(child);
    else if (BODIES.has(node.type)) this.body(node, base);
    else if (BRACED.has(node.type)) this.braced(node, base);
    else if (CONTROL_FLOW.has(node.type)) this.controlFlow(node, base);
    else if (node.type === "labeled_statement") for (const child of node.children) this.statement(child, base);
    else for (const child of node.children) this.part(node, child, base);
  }

  /** Look for bodies anywhere inside a declaration or an expression. */
  private part(parent: Node, child: Node, base: Base): void {
    if (CONTROL_FLOW.has(child.type) && this.startsRow(child)) {
      // The argument of a macro.
      this.kept(child);
    } else if (!BODIES.has(child.type)) {
      if (child.startPosition.row !== child.endPosition.row) this.parts(child, base);
    } else if (parent.type.endsWith("_expr") || parent.type === "anon_class") {
      this.expressionBody(child, parent.startPosition.row);
    } else {
      this.place(child, base);
      this.parts(child, base);
    }
  }

  private body(node: Node, base: Base): void {
    for (const child of node.children) {
      if (child.type === "{" || child.type === "}") this.place(child, base);
      else this.statement(child, inside(base));
    }
  }

  /**
   * The body of a lambda, catch, gauge or class inside an expression. When its
   * statements line up to the right of the row it starts from, that is a layout
   * someone chose (Emacs aligns it to the bracket), and it is kept.
   */
  private expressionBody(node: Node, row: number): void {
    if (node.startPosition.row === node.endPosition.row) return;
    const columns = new Set<number>();
    for (const child of node.children) {
      const start = this.rows[child.startPosition.row];
      const isStatement = child.type !== "{" && child.type !== "}" && !COMMENTS.has(child.type) && !DIRECTIVES.has(child.type);
      if (isStatement && this.startsRow(child)) columns.add(start.column);
    }
    const isAligned = columns.size < 2 && [...columns].every((column) => column > this.rows[row].column);
    if (isAligned || isBroken(node)) {
      for (const child of node.children) this.kept(child);
    } else {
      this.parts(node, { row, levels: 0 });
    }
  }

  private braced(node: Node, base: Base): void {
    const open = node.children.findIndex((child) => child.type === "{");
    node.children.forEach((child, i) => {
      if (child.type === "{" || child.type === "}") this.place(child, base);
      else if (i > open) this.statement(child, inside(base));
    });
  }

  private controlFlow(node: Node, base: Base): void {
    const { children } = node;
    // `do` starts with its body and ends with its condition; the others the other way round.
    let inCondition = node.type !== "do_while_statement";
    // Where an `else` goes that follows the last body.
    let owner = base;
    children.forEach((child, i) => {
      if (inCondition) {
        this.part(node, child, base);
        if (child.type !== ")") return;
        inCondition = false;
        this.condition(node.startPosition.row, child.startPosition.row);
      } else if (child.type === "while") {
        this.place(child, base);
        inCondition = true;
      } else if (!child.isNamed) {
        this.place(child, owner);
      } else if (DIRECTIVES.has(child.type)) {
        return;
      } else if (COMMENTS.has(child.type)) {
        const next = children.slice(i + 1).find((sibling) => !COMMENTS.has(sibling.type) && !DIRECTIVES.has(sibling.type));
        this.statement(child, next?.type === "else" ? owner : inside(owner));
      } else if (child.type === "block") {
        this.place(child, owner);
        if (node.type === "switch_statement") this.switchBody(child, base);
        else this.parts(child, owner);
      } else {
        this.statement(child, this.startsRow(child) ? inside(owner) : owner);
        owner = this.openIf(child, owner) ?? owner;
      }
    });
  }

  /**
   * Where the innermost `if` starts that an `else` after `body` belongs to.
   * The grammar gives the `else` of some brace-less chains to an outer `if`;
   * in Pike it always belongs to the nearest one that has none.
   */
  private openIf(body: Node | undefined, base: Base): Base | null {
    if (body === undefined || !CONTROL_FLOW.has(body.type) || body.type === "do_while_statement") return null;
    const own = this.startsRow(body) ? { row: body.startPosition.row, levels: 0 } : base;
    const statements = body.namedChildren.filter((child) => !COMMENTS.has(child.type) && !DIRECTIVES.has(child.type));
    const inner = this.openIf(statements[statements.length - 1], own);
    if (inner !== null || body.type !== "if_statement") return inner;
    return body.children.some((child) => child.type === "else") ? null : own;
  }

  /**
   * A condition that continues at or left of its keyword would look like the
   * body, so such rows get two levels and the rows after them follow.
   */
  private condition(first: number, last: number): void {
    let moved = first;
    for (let row = first + 1; row <= last; row++) {
      const { column, first: character } = this.rows[row];
      if (character === "" || ")]}".includes(character)) continue;
      if (column <= this.rows[first].column) {
        this.places[row] ??= { row: first, levels: 2 };
        moved = row;
      } else if (moved !== first) {
        this.places[row] ??= { row: moved, levels: "keep" };
      }
    }
  }

  /** Labels are one level inside a switch and the statements after them two. */
  private switchBody(node: Node, base: Base): void {
    if (isBroken(node)) {
      for (const child of node.children) this.kept(child);
      return;
    }
    const labels = inside(base);
    let labelRow = -1;
    for (const child of node.children) {
      if (child.type === "{" || child.type === "}") {
        this.place(child, base);
      } else if (CASE_LABELS.has(child.type)) {
        this.statement(child, labels);
        labelRow = child.endPosition.row;
      } else {
        const followsLabel = child.startPosition.row === labelRow || labelRow < 0;
        this.statement(child, followsLabel ? labels : inside(labels));
      }
    }
  }
}

/**
 * Place every row that starts outside a multi-line token. Rows the tree says
 * nothing about are undefined and stay where they are.
 */
export function layOut(root: Node, rows: readonly RowStart[]): (Place | undefined)[] {
  const builder = new LayoutBuilder(rows);
  builder.program(root);
  return builder.places;
}
