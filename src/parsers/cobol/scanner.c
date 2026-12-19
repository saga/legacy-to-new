#include <tree_sitter/parser.h>
#include <stdbool.h>
#include <stdint.h>

enum TokenType {
  FIXED_FORMAT_PREFIX,
  FIXED_COMMENT_LINE,
};

void *tree_sitter_cobol_external_scanner_create(void) { return NULL; }
void tree_sitter_cobol_external_scanner_destroy(void *payload) { (void)payload; }
unsigned tree_sitter_cobol_external_scanner_serialize(void *payload, char *buffer) {
  (void)payload;
  (void)buffer;
  return 0;
}
void tree_sitter_cobol_external_scanner_deserialize(void *payload, const char *buffer, unsigned length) {
  (void)payload;
  (void)buffer;
  (void)length;
}

/*
 * 固定格式记录的前七列为序列区和指示区。仅当列 1–6 是数字或空格，
 * 且第 7 列是合法指示符时才跳过前缀；自由格式行通常不会命中此规则。
 */
bool tree_sitter_cobol_external_scanner_scan(
  void *payload,
  TSLexer *lexer,
  const bool *valid_symbols
) {
  (void)payload;

  if (lexer->get_column(lexer) != 0) return false;

  if (valid_symbols[FIXED_COMMENT_LINE]) {
    lexer->mark_end(lexer);
    bool valid_prefix = true;
    for (unsigned i = 0; i < 6; i++) {
      int32_t c = lexer->lookahead;
      if (c != ' ' && (c < '0' || c > '9')) {
        valid_prefix = false;
        break;
      }
      lexer->advance(lexer, false);
    }

    if (valid_prefix && (lexer->lookahead == '*' || lexer->lookahead == '/')) {
      lexer->advance(lexer, false);
      while (lexer->lookahead != 0 && lexer->lookahead != '\n') {
        lexer->advance(lexer, false);
      }
      lexer->mark_end(lexer);
      lexer->result_symbol = FIXED_COMMENT_LINE;
      return true;
    }
  }

  if (valid_symbols[FIXED_FORMAT_PREFIX]) {
    lexer->reset(lexer);
    bool valid_prefix = true;
    for (unsigned i = 0; i < 6; i++) {
      int32_t c = lexer->lookahead;
      if (c != ' ' && (c < '0' || c > '9')) {
        valid_prefix = false;
        break;
      }
      lexer->advance(lexer, false);
    }

    if (valid_prefix) {
      int32_t indicator = lexer->lookahead;
      if (indicator == ' ' || indicator == '-' || indicator == 'D' || indicator == 'd') {
        lexer->advance(lexer, false);
        lexer->mark_end(lexer);
        lexer->result_symbol = FIXED_FORMAT_PREFIX;
        return true;
      }
    }
  }

  return false;
}
