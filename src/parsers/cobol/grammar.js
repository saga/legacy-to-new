// 自有 COBOL Tree-sitter 语法。语法节点优先保留源代码结构，不在解析阶段展开 COPY 或解析跨文件引用。
const kw = (value) => token(prec(2, new RegExp(value, "i")));
const commaSep1 = (rule) => seq(rule, repeat(seq(",", rule)));

module.exports = grammar({
  name: "cobol",

  word: ($) => $.identifier,

  extras: ($) => [
    /[ \t\r\n]+/,
    $.fixed_format_prefix,
    $.fixed_comment_line,
    $.inline_comment,
  ],

  externals: ($) => [
    $.fixed_format_prefix,
    $.fixed_comment_line,
  ],

  conflicts: ($) => [
    [$.identifier, $.paragraph_name],
    [$.expression, $.condition],
    [$.data_description_entry, $.paragraph],
  ],

  rules: {
    source_file: ($) => repeat($._source_item),

    _source_item: ($) => choice(
      $.division_header,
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
      ".",
      optional(seq(kw("USING"), commaSep1($.identifier))),
      optional(seq(kw("RETURNING"), $.identifier)),
      optional("."),
    ),

    section_header: ($) => seq(
      field("name", $.identifier),
      kw("SECTION"),
      ".",
    ),

    paragraph: ($) => seq(
      field("name", $.paragraph_name),
      ".",
    ),

    paragraph_name: ($) => /[A-Za-z][A-Za-z0-9-]*/,

    data_description_entry: ($) => seq(
      field("level", $.level_number),
      field("name", choice($.identifier, $.filler)),
      repeat($._data_clause),
      optional("."),
    ),

    level_number: ($) => token(prec(3, /(?:0[1-9]|[1-4][0-9]|66|77|88)/)),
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
      $.blank_when_zero_clause,
    ),

    picture_clause: ($) => seq(
      choice(kw("PIC"), kw("PICTURE")),
      optional(kw("IS")),
      $.picture_string,
    ),

    picture_string: ($) => token(/[AX9SVPZB0,.$+\-*\/()CRDBax9svpz]+/),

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
      choice($.literal, $.figurative_constant, $.expression),
      repeat(seq(kw("THRU"), choice($.literal, $.figurative_constant))),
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
    justified_clause: ($) => seq(optional(kw("JUSTIFIED")), kw("RIGHT")),
    synchronized_clause: ($) => choice(kw("SYNC"), kw("SYNCHRONIZED")),
    external_clause: ($) => kw("EXTERNAL"),
    global_clause: ($) => kw("GLOBAL"),
    based_clause: ($) => kw("BASED"),
    blank_when_zero_clause: ($) => seq(kw("BLANK"), kw("WHEN"), kw("ZERO")),

    copy_statement: ($) => seq(
      kw("COPY"),
      field("copybook", $.identifier),
      optional(seq(kw("OF"), $.identifier)),
      optional(seq(kw("IN"), $.identifier)),
      optional($.copy_replacing),
      optional("."),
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

    pseudo_text: ($) => seq("==", repeat(choice($.identifier, $.literal, $.integer, $.operator, $.punctuation)), "=="),

    replace_statement: ($) => seq(
      kw("REPLACE"),
      choice(kw("OFF"), commaSep1($.replacement_pair)),
      optional("."),
    ),

    exec_block: ($) => seq(
      kw("EXEC"),
      field("environment", choice(kw("SQL"), kw("CICS"), kw("DLI"))),
      repeat($._exec_token),
      kw("END-EXEC"),
      optional("."),
    ),

    _exec_token: ($) => choice(
      $.identifier, $.literal, $.integer, $.operator, $.punctuation,
    ),

    compiler_directive: ($) => seq(
      choice(kw("CBL"), kw("PROCESS"), kw(">>SOURCE"), kw(">>DEFINE"), kw(">>IF"), kw(">>END-IF")),
      repeat(choice($.identifier, $.literal, $.integer, $.operator, $.punctuation)),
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
      kw("MOVE"), $.expression, kw("TO"), commaSep1($.expression),
      optional(kw("CORRESPONDING")),
    ),

    if_statement: ($) => seq(
      kw("IF"), $.condition,
      optional(seq(kw("THEN"), $.statement)),
      optional(seq(kw("ELSE"), $.statement)),
      optional(kw("END-IF")),
    ),

    evaluate_statement: ($) => seq(
      kw("EVALUATE"), choice(kw("TRUE"), kw("FALSE"), $.expression),
      repeat($.when_clause),
      optional(kw("END-EVALUATE")),
    ),

    when_clause: ($) => seq(
      kw("WHEN"),
      choice(kw("OTHER"), $.condition, $.expression),
      optional($.statement),
    ),

    perform_statement: ($) => seq(
      kw("PERFORM"),
      optional(choice(
        seq($.paragraph_name, optional(seq(kw("THRU"), $.paragraph_name))),
        seq($.integer, kw("TIMES")),
        seq(kw("UNTIL"), $.condition),
        seq(kw("VARYING"), $.identifier, kw("FROM"), $.expression, kw("BY"), $.expression, kw("UNTIL"), $.condition),
      )),
    ),

    call_statement: ($) => seq(
      kw("CALL"), choice($.identifier, $.literal),
      optional(seq(kw("USING"), commaSep1($.expression))),
      optional(seq(kw("RETURNING"), $.identifier)),
      optional(seq(kw("ON"), kw("EXCEPTION"), $.statement)),
      optional(seq(kw("NOT"), kw("ON"), kw("EXCEPTION"), $.statement)),
      optional(kw("END-CALL")),
    ),

    go_to_statement: ($) => seq(
      kw("GO"), kw("TO"), commaSep1($.paragraph_name),
      optional(seq(kw("DEPENDING"), kw("ON"), $.expression)),
    ),
    display_statement: ($) => seq(kw("DISPLAY"), commaSep1($.expression)),
    accept_statement: ($) => seq(kw("ACCEPT"), $.identifier, optional(seq(kw("FROM"), $.identifier))),
    compute_statement: ($) => seq(kw("COMPUTE"), $.identifier, "=", $.expression),
    initialize_statement: ($) => seq(kw("INITIALIZE"), commaSep1($.identifier)),
    set_statement: ($) => seq(kw("SET"), commaSep1($.expression)),
    string_statement: ($) => seq(kw("STRING"), repeat($.expression), kw("INTO"), $.identifier),
    unstring_statement: ($) => seq(kw("UNSTRING"), $.expression, kw("INTO"), commaSep1($.identifier)),
    inspect_statement: ($) => seq(kw("INSPECT"), $.identifier, repeat($.expression)),
    read_statement: ($) => seq(kw("READ"), $.identifier, optional(seq(kw("INTO"), $.identifier)), optional(seq(kw("AT"), kw("END"), $.statement))),
    write_statement: ($) => seq(kw("WRITE"), $.identifier, optional(seq(kw("FROM"), $.expression))),
    open_statement: ($) => seq(kw("OPEN"), repeat1(choice(kw("INPUT"), kw("OUTPUT"), kw("I-O"), kw("EXTEND"), $.identifier))),
    close_statement: ($) => seq(kw("CLOSE"), commaSep1($.identifier)),
    delete_statement: ($) => seq(kw("DELETE"), $.identifier, optional(seq(kw("RECORD"), optional(seq(kw("INVALID"), kw("KEY"), $.statement))))),
    rewrite_statement: ($) => seq(kw("REWRITE"), $.identifier, optional(seq(kw("FROM"), $.expression))),
    stop_statement: ($) => seq(kw("STOP"), choice(kw("RUN"), kw("THREAD")), optional($.integer)),

    generic_statement: ($) => seq(
      field("verb", $.identifier),
      repeat(choice($.expression, $.operator, $.punctuation)),
    ),

    condition: ($) => choice(
      seq($.expression, choice(kw("IS"), "=", "<", ">", "<=", ">=", "<>", kw("EQUAL"), kw("GREATER"), kw("LESS")), optional(kw("THAN")), $.expression),
      seq(kw("NOT"), $.condition),
      seq("(", $.condition, ")"),
      $.expression,
    ),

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
    unary_expression: ($) => prec(2, seq(choice("+", "-", kw("NOT")), $.expression)),
    function_call: ($) => seq(kw("FUNCTION"), $.identifier, optional(seq("(", commaSep1($.expression), ")"))),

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
    identifier: ($) => /[A-Za-z][A-Za-z0-9-]*/,
    operator: ($) => choice(
      "+", "-", "*", "/", "**", "=", "<", ">", "<=", ">=", "<>",
      kw("AND"), kw("OR"), kw("NOT"), kw("IS"), kw("EQUAL"), kw("GREATER"), kw("LESS"),
    ),
    punctuation: ($) => choice(",", ":", ";", "(", ")"),
    sentence_terminator: ($) => ".",
    inline_comment: ($) => token(seq("*>", /.*/)),
  },
});
