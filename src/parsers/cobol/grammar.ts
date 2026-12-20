export {};
declare function grammar(definition: { name: string; word?: (symbols: any) => any; extras?: (symbols: any) => any[]; conflicts?: (symbols: any) => any[]; rules: Record<string, (symbols: any) => any> }): any;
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

// 段落/节标题标记由 prepareCobolSource 在 Area A 的标题行首注入，避免语句末尾句点被误判为段落定义。
const PARAGRAPH_MARKER = "~";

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
      $.division_section,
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
      optional(seq(kw("USING"), repeat1(choice($.identifier, ",")))),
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
      repeat(choice($.identifier, $.literal, $.integer, $.operator, ",", ":", ";")),
      ".",
    ),

    // PROGRAM-ID 是程序标识，不是普通段落名；允许 IS INITIAL / IS RECURSIVE 等修饰。
    program_id_clause: ($) => seq(
      kw("PROGRAM-ID"), ".", field("name", $.identifier),
      repeat(choice(kw("IS"), kw("INITIAL"), kw("RECURSIVE"), kw("COMMON"), kw("PROGRAM"))),
      ".",
    ),

    // FILE-CONTROL 中的 SELECT 声明允许 ASSIGN / ORGANIZATION 等子句跨行。
    select_clause: ($) => seq(
      kw("SELECT"), field("name", $.identifier),
      repeat(choice($.identifier, $.literal, $.integer, $.operator, ",", ":", ";")),
      ".",
    ),

    file_description_entry: ($) => seq(
      choice(kw("FD"), kw("SD")), field("name", $.identifier),
      repeat(choice($.identifier, $.literal, $.integer, $.operator, ",", ":", ";")),
      ".",
    ),

    section_header: ($) => seq(
      alias($._paragraph_marker, $.paragraph_marker),
      field("name", $.identifier),
      kw("SECTION"),
      ".",
    ),

    division_section: ($) => seq(
      alias($._section_marker, $.section_marker),
      field("name", $.identifier),
      optional(kw("SECTION")),
      ".",
    ),

    _section_marker: ($) => token("^"),

    paragraph: ($) => seq(
      alias($._paragraph_marker, $.paragraph_marker),
      field("name", alias($.identifier, $.paragraph_name)),
    ),

    _paragraph_marker: ($) => token(PARAGRAPH_MARKER),

    data_description_entry: ($) => prec.right(seq(
      field("level", $.level_number),
      field("name", choice($.identifier, $.filler)),
      repeat($._data_clause),
      optional("."),
    )),

    level_number: ($) => token(prec(3, /(?:0[1-9]|[1-4][0-9]|66|77|78|88)[ \t]/)),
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
      repeat(choice(seq("(", $.picture_repeat, ")"), $.picture_suffix)),
    ),

    picture_string: ($) => token(prec(2, /[AX9SVPZB0,.$+\-*\/CRDBax9svpz]+/)),
    picture_suffix: ($) => token(prec(2, /[Vv9Zz.,+\-]+/)),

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

    value_clause: ($) => prec.right(seq(
      choice(kw("VALUE"), kw("VALUES")),
      optional(kw("IS")),
      repeat1(choice($.value_item, ",", kw("THRU"), kw("THROUGH"))),
    )),

    value_item: ($) => choice(
      $.expression,
      seq(kw("ALL"), choice($.literal, $.figurative_constant)),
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

    copy_replacing: ($) => prec.right(seq(
      kw("REPLACING"),
      repeat1(choice($.replacement_pair, ",")),
    )),

    replacement_pair: ($) => seq(
      optional(choice(kw("LEADING"), kw("TRAILING"))),
      choice($.pseudo_text, $.identifier, $.literal),
      kw("BY"),
      choice($.pseudo_text, $.identifier, $.literal),
    ),

    pseudo_text: ($) => seq("==", repeat(choice($.identifier, $.literal, $.integer, $.operator, ",", ":", ";", "(", ")")), "=="),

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
      $.exec_identifier, $.literal, $.integer, $.operator, ",", ":", ";", $.exec_punctuation, "(", ")", $.exec_other,
    ),
    exec_punctuation: ($) => choice(".", "[" , "]"),
    exec_identifier: ($) => token(prec(1, /[A-Za-z_][A-Za-z0-9_]*/)),
    exec_other: ($) => token(prec(-2, /[@#$%?&\[\]~^|!]+/)),

    compiler_directive: ($) => choice(
      kw("CBL"), kw("PROCESS"), kw(">>SOURCE"), kw(">>DEFINE"), kw(">>IF"), kw(">>END-IF"),
    ),

    _body_item: ($) => choice($.statement, $.exec_block, $.sentence_terminator),

    statement: ($) => choice(
      $.move_statement,
      $.if_statement,
      $.evaluate_statement,
      $.perform_statement,
      $.search_statement,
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
      $.continue_statement,
      $.exit_statement,
      $.goback_statement,
      $.arithmetic_statement,
      $.generic_statement,
    ),

    move_statement: ($) => prec.right(seq(
      kw("MOVE"), optional(choice(kw("CORRESPONDING"), kw("CORR"))),
      $.expression, kw("TO"), repeat1($.expression), optional(","),
    )),

    if_statement: ($) => prec.right(seq(
      kw("IF"), $.condition,
      optional(kw("THEN")),
      repeat1($._body_item),
      optional(seq(kw("ELSE"), repeat1($._body_item))),
      optional(kw("END-IF")),
    )),

    evaluate_statement: ($) => prec.right(seq(
      kw("EVALUATE"), choice(kw("TRUE"), kw("FALSE"), $.expression),
      repeat(seq(kw("ALSO"), $.expression)),
      repeat($.when_clause),
      optional(kw("END-EVALUATE")),
    )),

    when_clause: ($) => prec.right(seq(
      kw("WHEN"),
      choice(kw("OTHER"), $.condition),
      repeat($._body_item),
    )),

    perform_statement: ($) => prec.right(seq(
      kw("PERFORM"),
      optional(choice(
        seq($.identifier, optional(seq(kw("THRU"), $.identifier))),
        seq($.integer, kw("TIMES")),
      )),
      optional(seq(kw("WITH"), kw("TEST"), choice(kw("BEFORE"), kw("AFTER")))),
      optional($.perform_loop),
      optional(seq(repeat1($._body_item), optional(kw("END-PERFORM")))),
    )),

    perform_loop: ($) => choice(
      seq(kw("UNTIL"), $.condition),
      seq(kw("VARYING"), $.identifier, kw("FROM"), $.expression, kw("BY"), $.expression,
        optional(seq(kw("UNTIL"), $.condition))),
    ),

    call_statement: ($) => prec.right(seq(
      kw("CALL"), choice($.identifier, $.literal),
      optional(seq(kw("USING"), repeat1(choice($._call_argument, ",", ":")))),
      optional(seq(kw("RETURNING"), $.identifier)),
      optional(seq(kw("ON"), kw("EXCEPTION"), repeat1($._body_item))),
      optional(seq(kw("NOT"), kw("ON"), kw("EXCEPTION"), repeat1($._body_item))),
      optional(kw("END-CALL")),
    )),
    _call_argument: ($) => choice($.expression, kw("BY"), kw("REFERENCE"), kw("CONTENT"), kw("VALUE")),

    go_to_statement: ($) => seq(
      kw("GO"), kw("TO"), commaSep1($.identifier),
      optional(seq(kw("DEPENDING"), kw("ON"), $.expression)),
    ),
    display_statement: ($) => prec.right(seq(kw("DISPLAY"), repeat1($._statement_atom), optional(kw("END-DISPLAY")))),
    accept_statement: ($) => prec.right(seq(kw("ACCEPT"), repeat1($._statement_atom), optional(kw("END-ACCEPT")))),
    compute_statement: ($) => prec.right(seq(kw("COMPUTE"), repeat1($._statement_atom), optional(kw("END-COMPUTE")))),
    initialize_statement: ($) => prec.right(seq(
      kw("INITIALIZE"),
      repeat1(choice($._statement_atom, kw("REPLACING"), kw("NUMERIC"), kw("ALPHABETIC"),
        kw("DATA"), kw("ALPHANUMERIC"), kw("ALPHANUMERIC-EDITED"), kw("NUMERIC-EDITED"))),
      optional(kw("END-INITIALIZE")),
    )),
    set_statement: ($) => seq(
      kw("SET"), commaSep1($.expression),
      optional(seq(kw("TO"), choice(kw("TRUE"), kw("FALSE"), $.expression))),
    ),
    string_statement: ($) => prec.right(seq(
      kw("STRING"), repeat1($._statement_atom), optional(kw("END-STRING")),
    )),
    unstring_statement: ($) => prec.right(seq(
      kw("UNSTRING"), repeat1($._statement_atom), optional(kw("END-UNSTRING")),
    )),
    inspect_statement: ($) => prec.right(seq(
      kw("INSPECT"), repeat1($._statement_atom), optional(kw("END-INSPECT")),
    )),
    read_statement: ($) => prec.right(seq(
      kw("READ"), repeat1($._statement_atom), optional(kw("END-READ")),
    )),
    write_statement: ($) => prec.right(seq(
      kw("WRITE"), repeat1($._statement_atom), optional(kw("END-WRITE")),
    )),
    open_statement: ($) => prec.right(seq(
      kw("OPEN"), repeat1($._statement_atom),
    )),
    close_statement: ($) => prec.right(seq(kw("CLOSE"), repeat1($._statement_atom))),
    delete_statement: ($) => prec.right(seq(
      kw("DELETE"), repeat1($._statement_atom), optional(kw("END-DELETE")),
    )),
    rewrite_statement: ($) => prec.right(seq(
      kw("REWRITE"), repeat1($._statement_atom), optional(kw("END-REWRITE")),
    )),
    stop_statement: ($) => seq(kw("STOP"), choice(kw("RUN"), kw("THREAD")), optional($.integer)),
    continue_statement: ($) => kw("CONTINUE"),
    exit_statement: ($) => seq(kw("EXIT"), optional(choice(kw("PROGRAM"), kw("PARAGRAPH"), kw("SECTION")))),
    goback_statement: ($) => seq(kw("GOBACK"), optional(seq(kw("RETURNING"), $.expression))),

    search_statement: ($) => prec.right(seq(
      kw("SEARCH"), optional(kw("ALL")), $.expression,
      repeat(choice($.when_clause, $._body_item)),
      optional(kw("END-SEARCH")),
    )),

    arithmetic_statement: ($) => prec.right(seq(
      choice(
        kw("ADD"), kw("SUBTRACT"), kw("MULTIPLY"), kw("DIVIDE"),
        kw("START"), kw("SORT"), kw("MERGE"), kw("RELEASE"), kw("RETURN"), kw("CANCEL"),
        kw("ALTER"), kw("SEND"), kw("RECEIVE"), kw("ENABLE"), kw("DISABLE"),
        kw("PURGE"), kw("INITIATE"), kw("GENERATE"), kw("TERMINATE"), kw("EXAMINE"),
      ),
      repeat1($._statement_atom),
      optional(choice(
        kw("END-ADD"), kw("END-SUBTRACT"), kw("END-MULTIPLY"), kw("END-DIVIDE"),
        kw("END-SEARCH"), kw("END-START"), kw("END-RETURN"), kw("END-RECEIVE"),
      )),
    )),

    generic_statement: ($) => prec.right(seq(
      field("verb", $.identifier),
      repeat1($._statement_atom),
    )),

    _statement_atom: ($) => choice(
      $.expression,
      $.operator,
      ",", ":", ";",
    ),

    condition: ($) => prec.right(1, seq(
      $.condition_term,
      repeat(seq(choice(kw("AND"), kw("OR")), $.condition_term)),
    )),

    condition_term: ($) => choice(
      seq(kw("NOT"), $.condition_term),
      seq("(", $.condition, ")"),
      $.simple_condition,
    ),

    simple_condition: ($) => prec.right(2, choice(
      seq($.expression, optional(kw("IS")), optional(kw("NOT")), $.comparison_operator,
        optional(choice(kw("THAN"), kw("TO"))), $.expression),
      seq($.expression, optional(kw("IS")), optional(kw("NOT")), $.class_condition),
      seq($.expression, optional(seq(kw("IS"), optional(kw("NOT")))),
        choice(kw("POSITIVE"), kw("NEGATIVE"), kw("ZERO"), kw("ZEROS"), kw("ZEROES"))),
      $.expression,
    )),

    comparison_operator: ($) => choice(
      "=", "<", ">", "<=", ">=", "<>",
      kw("EQUAL"), kw("GREATER"), kw("LESS"),
    ),

    class_condition: ($) => choice(
      kw("NUMERIC"), kw("ALPHABETIC"), kw("ALPHABETIC-UPPER"), kw("ALPHABETIC-LOWER"),
      kw("NUMERIC-EDITED"), kw("ALPHANUMERIC"), kw("ALPHANUMERIC-EDITED"),
      kw("DBCS"), kw("KANJI"),
    ),

    expression: ($) => choice(
      $.binary_expression,
      $.unary_expression,
      $.function_call,
      $.length_of_expression,
      $.qualified_expression,
      $.cics_expression,
      $.literal,
      $.integer,
      $.figurative_constant,
      seq("(", $.expression, ")"),
    ),

    binary_expression: ($) => prec.left(1, seq(
      $.expression,
      $.arithmetic_operator,
      $.expression,
    )),
    arithmetic_operator: ($) => choice("+", "-", "*", "/", "**"),
    unary_expression: ($) => prec(2, seq(choice("+", "-"), $.expression)),
    function_call: ($) => prec.right(seq(
      kw("FUNCTION"), $.identifier,
      optional(seq("(", optional(seq($.expression, repeat(seq(",", $.expression)))),
        optional(seq(":", optional($.expression))), ")")),
    )),
    length_of_expression: ($) => seq(kw("LENGTH"), kw("OF"), $.qualified_expression),
    qualified_expression: ($) => prec.right(seq(
      $.identifier,
      repeat(seq(choice(kw("OF"), kw("IN")), $.identifier)),
      repeat($.subscript_suffix),
    )),

    subscript_suffix: ($) => prec.right(4, seq(
      $.subscript_lparen, $.expression, repeat(seq(",", $.expression)),
      optional(seq(":", optional($.expression))), $.subscript_rparen,
    )),
    subscript_lparen: ($) => token(prec(5, "(")),
    subscript_rparen: ($) => token(prec(5, ")")),

    cics_expression: ($) => seq(
      $.cics_symbol,
      optional(seq(kw("OF"), $.cics_symbol)),
    ),
    cics_symbol: ($) => token(prec(2, /[A-Za-z0-9_-]+\([A-Za-z0-9-]+\)[A-Za-z0-9_-]+|\([A-Za-z0-9-]+\)[A-Za-z0-9_-]+/)),
    literal: ($) => choice(
      $.string_literal,
      $.hex_literal,
    ),
    string_literal: ($) => token(prec(2, /'([^'\r\n]|'')*'|"([^"\r\n]|"")*"/)),
    hex_literal: ($) => token(prec(2, /(?:X|N|G|Z|B)'[0-9A-Fa-f]*'/i)),
    integer: ($) => /[+-]?[0-9]+(?:\.[0-9]+)?/,
    figurative_constant: ($) => choice(
      kw("ZERO"), kw("ZEROS"), kw("ZEROES"), kw("SPACE"), kw("SPACES"),
      kw("HIGH-VALUE"), kw("HIGH-VALUES"), kw("LOW-VALUE"), kw("LOW-VALUES"),
      kw("QUOTE"), kw("QUOTES"), kw("NULL"), kw("NULLS"),
    ),
    // COBOL 用户词必须以字母/连字符开头，或数字后接字母/连字符；纯数字留给 integer。
    identifier: ($) => token(prec(1, /[A-Za-z_][A-Za-z0-9_-]*|[0-9]+[A-Za-z_-][A-Za-z0-9_-]*/)),
    operator: ($) => choice(
      "+", "-", "*", "/", "**", "=", "<", ">", "<=", ">=", "<>",
      kw("AND"), kw("OR"), kw("NOT"), kw("IS"), kw("EQUAL"), kw("GREATER"), kw("LESS"),
    ),
    sentence_terminator: ($) => ".",
    inline_comment: ($) => token(seq("*>", /.*/)),
  },
});
