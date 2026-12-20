export {};
declare function grammar(definition: { name: string; word?: (symbols: any) => any; extras?: (symbols: any) => any[]; rules: Record<string, (symbols: any) => any> }): any;
declare function token(value: any): any;
declare function prec(...args: any[]): any;
declare namespace prec {
  function right(...args: any[]): any;
  function left(...args: any[]): any;
}
declare function seq(...args: any[]): any;
declare function choice(...args: any[]): any;
declare function repeat(value: any): any;
declare function repeat1(value: any): any;
declare function optional(value: any): any;
declare function field(name: string, value: any): any;
declare function alias(value: any, name: any): any;

// 自有 COBOL Tree-sitter 语法。Tree-sitter CLI 运行时注入 DSL 函数；构建时由 TypeScript 转译为临时入口。
const kw = (value: string) => token(prec(2, new RegExp(value, "i")));
const commaSep1 = (rule: any) => seq(rule, repeat(seq(",", rule)));

module.exports = grammar({
  name: "cobol",

  word: ($) => $.identifier,

  extras: ($) => [
    /[ \t\r\n]+/,
    $.inline_comment,
  ],

  rules: {
    source_file: ($) => repeat($._source_item),

    _source_item: ($) => choice(
      $.division_header,
      $.identification_clause,
      $.program_id_clause,
      $.select_clause,
      $.file_description_entry,
      $.section_header,
      $.paragraph,
      $.data_description_entry,
      $.copy_statement,
      $.replace_statement,
      $.exec_block,
      $.compiler_directive,
      $.statement,
      $.sentence_terminator,
    ),

    division_header: ($) => seq(
      choice(
        seq(kw("IDENTIFICATION"), kw("DIVISION")),
        seq(kw("ID"), kw("DIVISION")),
        seq(kw("ENVIRONMENT"), kw("DIVISION")),
        seq(kw("DATA"), kw("DIVISION")),
        seq(kw("PROCEDURE"), kw("DIVISION")),
      ),
      optional(seq(kw("USING"), commaSep1($.identifier))),
      optional(seq(kw("RETURNING"), $.identifier)),
      ".",
    ),

    identification_clause: ($) => seq(
      choice(
        kw("AUTHOR"), kw("DATE-WRITTEN"), kw("DATE-COMPILED"),
        kw("INSTALLATION"), kw("REMARKS"), kw("SECURITY"),
        kw("SOURCE-COMPUTER"), kw("OBJECT-COMPUTER"),
      ),
      ".",
      repeat(choice($.identifier, $.literal, $.integer, $.punctuation)),
      ".",
    ),

    // PROGRAM-ID 是程序标识，不是普通段落名。
    program_id_clause: ($) => seq(
      kw("PROGRAM-ID"), ".", field("name", $.identifier), ".",
    ),

    // FILE-CONTROL 中的 SELECT 声明允许 ASSIGN / ORGANIZATION 等子句跨行。
    select_clause: ($) => seq(
      kw("SELECT"), field("name", $.identifier),
      repeat(choice($.identifier, $.literal, $.integer, $.operator, $.punctuation)),
      ".",
    ),

    file_description_entry: ($) => seq(
      choice(kw("FD"), kw("SD")), field("name", $.identifier),
      repeat(choice($.identifier, $.literal, $.integer, $.punctuation)),
      ".",
    ),

    section_header: ($) => seq(
      field("name", $.identifier),
      kw("SECTION"),
      ".",
    ),

    paragraph: ($) => seq(
      field("name", alias($.identifier, $.paragraph_name)),
      ".",
    ),

    data_description_entry: ($) => prec.right(seq(
      field("level", $.level_number),
      field("name", choice($.identifier, $.filler)),
      repeat($._data_clause),
      optional("."),
    )),

    level_number: ($) => token(prec(3, /(?:0[1-9]|[1-4][0-9]|66|77|78|88)/)),
    filler: ($) => kw("FILLER"),

    _data_clause: ($) => choice(
      $.picture_clause,
      $.usage_clause,
      $.value_clause,
      $.redefines_clause,
      $.occurs_clause,
      $.sign_clause,
      $.justified_clause,
      $.synchronized_clause,
      $.external_clause,
      $.global_clause,
      $.based_clause,
      $.renames_clause,
      $.blank_when_zero_clause,
    ),

    picture_clause: ($) => seq(
      choice(kw("PIC"), kw("PICTURE")),
      optional(kw("IS")),
      $.picture_string,
      repeat(seq("(", $.picture_repeat, ")")),
    ),

    picture_string: ($) => token(/[AX9SVPZB0,.$+\-*\/CRDBax9svpz]+/),

    picture_repeat: ($) => token(/[0-9]+/),

    usage_clause: ($) => seq(
      optional(kw("USAGE")),
      optional(kw("IS")),
      choice(
        kw("DISPLAY"), kw("BINARY"), kw("COMP"), kw("COMP-1"),
        kw("COMP-2"), kw("COMP-3"), kw("COMP-4"), kw("COMP-5"),
        kw("PACKED-DECIMAL"), kw("INDEX"), kw("POINTER"),
        kw("PROCEDURE-POINTER"), kw("FUNCTION-POINTER"),
      ),
    ),

    value_clause: ($) => seq(
      choice(kw("VALUE"), kw("VALUES")),
      optional(kw("IS")),
      commaSep1($.expression),
      repeat(seq(kw("THRU"), $.expression)),
    ),

    redefines_clause: ($) => seq(kw("REDEFINES"), $.identifier),
    occurs_clause: ($) => seq(
      kw("OCCURS"),
      $.integer,
      optional(seq(kw("TO"), $.integer)),
      optional(kw("TIMES")),
      optional(seq(kw("DEPENDING"), kw("ON"), $.identifier)),
      optional(seq(kw("INDEXED"), kw("BY"), commaSep1($.identifier))),
    ),
    sign_clause: ($) => seq(
      kw("SIGN"),
      optional(kw("IS")),
      choice(kw("LEADING"), kw("TRAILING")),
      optional(kw("SEPARATE")),
      optional(kw("CHARACTER")),
    ),
    justified_clause: ($) => seq(kw("JUSTIFIED"), optional(kw("RIGHT"))),
    synchronized_clause: ($) => choice(kw("SYNC"), kw("SYNCHRONIZED")),
    external_clause: ($) => kw("EXTERNAL"),
    global_clause: ($) => kw("GLOBAL"),
    based_clause: ($) => kw("BASED"),
    blank_when_zero_clause: ($) => seq(kw("BLANK"), kw("WHEN"), kw("ZERO")),
    renames_clause: ($) => seq(kw("RENAMES"), $.identifier, optional(seq(kw("THRU"), $.identifier))),

    copy_statement: ($) => seq(
      kw("COPY"),
      field("copybook", choice($.identifier, $.literal)),
      optional(seq(kw("OF"), $.identifier)),
      optional(seq(kw("IN"), $.identifier)),
      optional($.copy_replacing),
    ),

    copy_replacing: ($) => seq(
      kw("REPLACING"),
      commaSep1($.replacement_pair),
    ),

    replacement_pair: ($) => seq(
      choice($.pseudo_text, $.identifier, $.literal),
      kw("BY"),
      choice($.pseudo_text, $.identifier, $.literal),
    ),

    pseudo_text: ($) => seq("==", repeat(choice($.identifier, $.literal, $.integer, $.operator, $.punctuation, "(", ")")), "=="),

    replace_statement: ($) => seq(
      kw("REPLACE"),
      choice(kw("OFF"), commaSep1($.replacement_pair)),
    ),

    exec_block: ($) => seq(
      kw("EXEC"),
      field("environment", choice(kw("SQL"), kw("CICS"), kw("DLI"))),
      repeat($._exec_token),
      $.exec_end,
    ),
    exec_end: ($) => token(prec(20, /END!EXEC/i)),

    _exec_token: ($) => choice(
      $.exec_identifier, $.literal, $.integer, $.operator, $.punctuation, "(", ")", $.exec_other,
    ),
    exec_identifier: ($) => token(prec(1, /[A-Za-z_][A-Za-z0-9_]*/)),
    exec_other: ($) => token(prec(-2, /[@#$%?&]/)),

    compiler_directive: ($) => choice(
      kw("CBL"), kw("PROCESS"), kw(">>SOURCE"), kw(">>DEFINE"), kw(">>IF"), kw(">>END-IF"),
    ),

    statement: ($) => choice(
      $.move_statement,
      $.if_statement,
      $.evaluate_statement,
      $.perform_statement,
      $.call_statement,
      $.go_to_statement,
      $.display_statement,
      $.accept_statement,
      $.compute_statement,
      $.initialize_statement,
      $.set_statement,
      $.string_statement,
      $.unstring_statement,
      $.inspect_statement,
      $.read_statement,
      $.write_statement,
      $.open_statement,
      $.close_statement,
      $.delete_statement,
      $.rewrite_statement,
      $.stop_statement,
      $.generic_statement,
    ),

    move_statement: ($) => seq(
      kw("MOVE"), optional(kw("CORRESPONDING")), $.expression, kw("TO"), commaSep1($.expression),
    ),

    if_statement: ($) => prec.right(seq(
      kw("IF"), $.condition,
      optional(kw("THEN")),
      repeat1(choice($.statement, $.exec_block)),
      optional(seq(kw("ELSE"), repeat1(choice($.statement, $.exec_block)))),
      optional(kw("END-IF")),
    )),

    evaluate_statement: ($) => prec.right(seq(
      kw("EVALUATE"), choice(kw("TRUE"), kw("FALSE"), $.expression),
      repeat($.when_clause),
      optional(kw("END-EVALUATE")),
    )),

    when_clause: ($) => prec.right(seq(
      kw("WHEN"),
      choice(kw("OTHER"), $.condition),
      repeat1(choice($.statement, $.exec_block)),
    )),

    perform_statement: ($) => seq(
      kw("PERFORM"),
      choice(
        seq($.identifier, optional(seq(kw("THRU"), $.identifier))),
        seq($.integer, kw("TIMES")),
        seq(kw("UNTIL"), $.condition),
        seq(kw("VARYING"), $.identifier, kw("FROM"), $.expression, kw("BY"), $.expression, kw("UNTIL"), $.condition),
      ),
    ),

    call_statement: ($) => prec.right(seq(
      kw("CALL"), choice($.identifier, $.literal),
      optional(seq(kw("USING"), commaSep1($.expression))),
      optional(seq(kw("RETURNING"), $.identifier)),
      optional(seq(kw("ON"), kw("EXCEPTION"), $.statement)),
      optional(seq(kw("NOT"), kw("ON"), kw("EXCEPTION"), $.statement)),
      optional(kw("END-CALL")),
    )),

    go_to_statement: ($) => seq(
      kw("GO"), kw("TO"), commaSep1($.identifier),
      optional(seq(kw("DEPENDING"), kw("ON"), $.expression)),
    ),
    display_statement: ($) => seq(kw("DISPLAY"), commaSep1($.expression)),
    accept_statement: ($) => seq(kw("ACCEPT"), $.identifier, optional(seq(kw("FROM"), $.identifier))),
    compute_statement: ($) => seq(kw("COMPUTE"), $.identifier, "=", $.expression),
    initialize_statement: ($) => seq(kw("INITIALIZE"), commaSep1($.identifier)),
    set_statement: ($) => seq(kw("SET"), commaSep1($.expression)),
    string_statement: ($) => seq(kw("STRING"), repeat($.expression), kw("INTO"), $.identifier),
    unstring_statement: ($) => seq(kw("UNSTRING"), $.expression, kw("INTO"), commaSep1($.identifier)),
    inspect_statement: ($) => prec.right(seq(kw("INSPECT"), $.identifier, repeat($.expression))),
    read_statement: ($) => seq(kw("READ"), $.identifier, optional(seq(kw("INTO"), $.identifier)), optional(seq(kw("AT"), kw("END"), $.statement))),
    write_statement: ($) => seq(kw("WRITE"), $.identifier, optional(seq(kw("FROM"), $.expression))),
    open_statement: ($) => prec.right(seq(kw("OPEN"), repeat1(choice(kw("INPUT"), kw("OUTPUT"), kw("I-O"), kw("EXTEND"), $.identifier)))),
    close_statement: ($) => seq(kw("CLOSE"), commaSep1($.identifier)),
    delete_statement: ($) => seq(kw("DELETE"), $.identifier, optional(seq(kw("RECORD"), optional(seq(kw("INVALID"), kw("KEY"), $.statement))))),
    rewrite_statement: ($) => seq(kw("REWRITE"), $.identifier, optional(seq(kw("FROM"), $.expression))),
    stop_statement: ($) => seq(kw("STOP"), choice(kw("RUN"), kw("THREAD")), optional($.integer)),

    generic_statement: ($) => prec.right(seq(
      field("verb", $.identifier),
      repeat(choice($.expression, $.operator, $.punctuation)),
    )),

    condition: ($) => prec.right(2, choice(
      seq($.expression, optional(kw("IS")), optional(kw("NOT")),
        $.operator, optional(kw("THAN")), $.expression),
      seq(kw("NOT"), $.condition),
      seq("(", $.condition, ")"),
      $.expression,
    )),

    expression: ($) => choice(
      $.binary_expression,
      $.unary_expression,
      $.function_call,
      $.identifier,
      $.literal,
      $.integer,
      $.figurative_constant,
      seq("(", $.expression, ")"),
    ),

    binary_expression: ($) => prec.left(1, seq(
      $.expression,
      $.operator,
      $.expression,
    )),
    unary_expression: ($) => prec(2, seq(choice("+", "-"), $.expression)),
    function_call: ($) => prec.right(seq(kw("FUNCTION"), $.identifier, optional(seq("(", commaSep1($.expression), ")")))),

    literal: ($) => choice(
      seq("'", repeat(choice(/[^'\r\n]/, "''")), "'"),
      seq('"', repeat(choice(/[^"\r\n]/, '""')), '"'),
    ),
    integer: ($) => /[+-]?[0-9]+(?:\.[0-9]+)?/,
    figurative_constant: ($) => choice(
      kw("ZERO"), kw("ZEROS"), kw("ZEROES"), kw("SPACE"), kw("SPACES"),
      kw("HIGH-VALUE"), kw("HIGH-VALUES"), kw("LOW-VALUE"), kw("LOW-VALUES"),
      kw("QUOTE"), kw("QUOTES"), kw("NULL"), kw("NULLS"),
    ),
    identifier: ($) => token(prec(-1, /[A-Za-z0-9_][A-Za-z0-9_-]*/)),
    operator: ($) => choice(
      "+", "-", "*", "/", "**", "=", "<", ">", "<=", ">=", "<>",
      kw("AND"), kw("OR"), kw("NOT"), kw("IS"), kw("EQUAL"), kw("GREATER"), kw("LESS"),
    ),
    punctuation: ($) => choice(",", ":", ";"),
    sentence_terminator: ($) => ".",
    inline_comment: ($) => token(seq("*>", /.*/)),
  },
});
